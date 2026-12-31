import type {ConstructionResult,DisplayVector3 as Vec,GeometryValue,SampledMap,SphereFamilyData} from '@projective3d/contracts';
import {numericCertificate,numericPaths,surfaceCell} from '@projective3d/library';
import {cross,dot as dot3,sub} from '../numeric-vector.ts';
import {dot,polar,section,type Row} from './core.ts';

const tau=2*Math.PI;
const regular=(f:SphereFamilyData)=>f.type==='series'&&f.signature[0]===2&&f.signature[1]===1&&
  f.signature[2]===0&&f.basis.length===3&&f.basis.every(s=>s.length===6&&s.every(Number.isFinite))&&
  Number.isFinite(f.condition)&&f.condition>=1&&Number.isFinite(f.residual)&&f.residual>=0;

// Pember and Szewieczek, Channel surfaces in Lie sphere geometry, Sec. 2.2.
// Rörig and Szewieczek, The Ribaucour families of discrete R-congruences, Sec. 4.3.
// A contact element joins two null rays, one from each orthogonal (2,1)
// plane. Its point sphere is the unique combination with last entry zero.
// First boost each orthonormal frame so the two spacelike axes have r=0.
// Then S(u)=N+cos(u)P+sin(u)Q has constant r. A zero of r on either
// original circle would collapse a whole curvature line in the projection.
function align([p,q,n]:readonly Row[]){
  if(n[5]<0)n=n.map(x=>-x);
  const a=n[5],b=Math.hypot(p[5],q[5]),gap=a-b;
  if(!(gap>0))throw new Error('球列含点球或接近退化, Dupin 曲面的投影不稳定');
  const r=Math.sqrt(gap*(a+b));
  const normal=n.map((x,i)=>i===5?r:(a*x-p[5]*p[i]-q[5]*q[i])/r);
  const axis=(v:Row)=>v.map((x,i)=>i===5?0:x-v[5]*(n[i]+normal[i])/(a+r));
  const u=axis(p),v=axis(q);
  function at(t:number){
    const c=Math.cos(t),s=Math.sin(t);
    return normal.map((x,i)=>x+c*u[i]+s*v[i]);
  }
  return {r,u,v,normal,at,gain:Math.max(1,a+b)/gap};
}
type Circle=ReturnType<typeof align>;

function contact(s:Row,t:Row){
  const weight=s[3]*t[5]-s[5]*t[3];
  return [0,1,2].map(k=>(s[k]*t[5]-s[5]*t[k])/weight);
}

// x'=x-cw, w'=h w, q'=(q-c.(x+x'))/h preserves the Lie form. Centre
// the three x columns in least squares and scale the w column to unit
// length before solving the polar. Only convert back at the output.
function balance(basis:readonly Row[]){
  const h=1/Math.hypot(...basis.map(x=>x[3]));
  if(!(h>0&&Number.isFinite(h)))throw new Error('无法为球列选择有限的仿射坐标');
  const c=[0,1,2].map(i=>h*basis.reduce((s,x)=>s+x[i]*(x[3]*h),0));
  let scale=1;
  const rows=basis.map(x=>{
    const y=c.map((v,i)=>x[i]-v*x[3]);
    let q=x[4],size=Math.abs(q);
    for(let i=0;i<3;i++){
      q-=(x[i]+y[i])*c[i];
      size+=(Math.abs(x[i])+Math.abs(y[i]))*Math.abs(c[i]);
    }
    scale=Math.max(scale,size/h,...x.slice(0,3).map(Math.abs));
    return [...y,h*x[3],q/h,x[5]];
  });
  return {rows,scale,world:(p:Row)=>c.map((v,i)=>v+h*p[i])};
}

// The two Gram blocks certify the entire pair of null circles by bilinearity.
// Check both before and after boosting, including every cross term. The
// affine chart is admissible only if W has one strict sign on the whole
// parameter torus, not just at the eventual display vertices.
function projection(f:SphereFamilyData){
  const local=balance(f.basis),g=section(polar(local.rows));
  if(!regular(g))throw new Error('共轭球列不是非退化的实球列');
  const a=align(local.rows),b=align(g.basis);
  let residual=Math.max(f.residual,g.residual,Math.abs(a.r*a.r+b.r*b.r-1));
  let scale=local.scale;
  for(const frame of [[...local.rows,...g.basis],[a.u,a.v,a.normal,b.u,b.v,b.normal]]){
    for(let i=0;i<6;i++)for(let j=0;j<=i;j++){
      const u=frame[i],v=frame[j],target=i!==j?0:i%3===2?-1:1;
      residual=Math.max(residual,Math.abs(dot(u,v)-target));
      scale=Math.max(scale,Math.abs(u[0]*v[0])+Math.abs(u[1]*v[1])+Math.abs(u[2]*v[2])+
        (Math.abs(u[3]*v[4])+Math.abs(u[4]*v[3]))/2+Math.abs(u[5]*v[5]));
    }
  }
  const x=b.r*a.normal[3],y=a.r*b.normal[3];
  const du=b.r*Math.hypot(a.u[3],a.v[3]),dv=a.r*Math.hypot(b.u[3],b.v[3]);
  const margin=Math.abs(x-y)-du-dv;
  if(!(margin>0))throw new Error('无法排除 Dupin 曲面经过无穷远点');
  const weightGain=(Math.abs(x)+Math.abs(y)+du+dv)/margin;
  const gain=Math.max(a.gain,b.gain,1)*weightGain;
  const eps=128*Number.EPSILON;
  const source=f.condition*(f.residual+eps),polarError=g.condition*(g.residual+eps);
  const precision=numericCertificate('f64',residual,gain*(source+polarError+residual+eps*scale));
  if(!precision.certified)throw new Error('球列或仿射投影在当前精度下不稳定');
  return {a,b,du,dv,margin,sign:Math.sign(x-y),precision,world:local.world};
}

// The speed along either circle is proportional to 1/|W|. Sample more
// finely near the minimum, using the least weight over the opposite circle.
// Reuse the seam vertex instead of duplicating both ends of the interval.
function grid(c:Circle,sign:number,amplitude:number,margin:number,n:number){
  const start=amplitude?Math.atan2(-sign*c.v[3],-sign*c.u[3]):0;
  const half=[0];
  let t=0;
  while(t<Math.PI){
    const step=tau/n*Math.sqrt((margin+amplitude*(1-Math.cos(t)))/(margin+2*amplitude));
    if(!(step>0)||half.length>128)throw new Error('Dupin 曲面细分超出显示预算');
    t=t+step*1.2>=Math.PI?Math.PI:t+step;
    half.push(t);
  }
  const axis=half.concat(half.slice(1,-1).reverse().map(x=>tau-x));
  return axis.map((x,i)=>({point:c.at(start+x),mid:c.at(start+(x+(axis[i+1]??tau))/2)}));
}

function preview({a,b,du,dv,margin,sign,world}:ReturnType<typeof projection>,n:number):SampledMap{
  if(!Number.isSafeInteger(n)||n<8||n>256)throw new Error('Dupin 曲面细分超出显示预算');
  const rows=grid(a,sign,du,margin,n),cols=grid(b,-sign,dv,margin,n);
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  for(const {point:s} of rows)for(const {point:t} of cols){
    const p=contact(s,t),point=world(p);
    if(!point.every(x=>Math.abs(x)<=1e8))throw new Error('Dupin 曲面超出有限显示范围');
    vertices.push(...point);
    // (w X - centre)/r remains the contact normal even for a plane.
    for(let k=0;k<3;k++)normals.push((s[3]*p[k]-s[k])/s[5]);
  }
  const m=cols.length;
  for(let i=0;i<rows.length;i++)for(let j=0;j<m;j++){
    const x=i*m,y=(i+1)%rows.length*m,k=(j+1)%m;
    const center=world(contact(rows[i].mid,cols[j].mid));
    surfaceCell(indices,vertices,x+j,y+j,center[0],center[1],center[2],x+k,y+k);
  }
  if(indices.length!==6*rows.length*m)throw new Error('Dupin 曲面的显示细分退化');
  // Reversing either Lorentz frame can reverse parameter orientation.
  const vec=(v:number[],i:number):Vec=>[v[3*i],v[3*i+1],v[3*i+2]];
  const [p,q,r]=indices.slice(0,3).map(i=>vec(vertices,i));
  if(dot3(cross(sub(q,p),sub(r,p)),vec(normals,indices[0]))<0)indices.reverse();
  return {vertices:Float64Array.from(vertices),indices:Uint32Array.from(indices),normals};
}

export function dupin(f:SphereFamilyData,n=64):ConstructionResult{
  if(!regular(f))return {status:'unsupported',reason:'Dupin 曲面需要符号为 (2,1) 的非退化球列'};
  try{
    const chart=projection(f);
    const value:GeometryValue={kind:'surface',points:[],sphereFamily:f,approximate:true,precision:chart.precision};
    numericPaths.set(value,{ranges:[0,tau,0,tau],map:(u,v)=>chart.world(contact(chart.a.at(u),chart.b.at(v)))});
    try{
      return {status:'valid',value,display:[],sampledMap:preview(chart,n)};
    }catch(e){
      return {status:'valid',value,display:null,displayReason:e instanceof Error?e.message:String(e)};
    }
  }catch(e){
    return {status:'unsupported',reason:e instanceof Error?e.message:String(e)};
  }
}
