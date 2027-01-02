import type {Equation,SampledMap} from '@projective3d/contracts';
import {adaptiveRing} from './ellipsoid-preview.ts';
import {isAlgebraicEquation} from './equations.ts';
import {checkOrderedFrame} from './frame-conditioned.ts';
import {liftTerms} from './homogenize.ts';
import {cornerContacts,localPowerForm,powerWindow,type PowerForm} from './local-power-form.ts';
import {powerShell,type Projection} from './power-preview.ts';

const xyz=[0,1,2];
const dot=(row:number[],x:number,y:number,z:number)=>row[0]*x+row[1]*y+row[2]*z;

// Normalize a ray without raising its overall scale to a large power.
function norm(x:number,y:number,z:number,d:number){
  const a=Math.max(Math.abs(x),Math.abs(y),Math.abs(z));
  if(!a)return 0;
  return a*(Math.abs(x/a)**d+Math.abs(y/a)**d+Math.abs(z/a)**d)**(1/d);
}

// An affine remainder adds a*t to the unit ray equation t^d = 1.
// Start Newton above the unique positive root of t^d + a*t - 1;
// convexity keeps the iterates on its increasing side.
function divisor(form:PowerForm,x:number,y:number,z:number){
  const {degree:d,tilt}=form;
  const length=norm(x,y,z,d);
  if(!tilt)return length;
  const a=dot(tilt,x,y,z)/length;
  let t=a>1?1/a:a>=0?1:(1-a)**(1/(d-1));
  for(let k=0;k<24;k++){
    const p=t**(d-1),next=t-(t*(p+a)-1)/(d*p+a);
    if(!(next<t))break;
    t=next;
  }
  return length/t;
}

// This is just the unit-domain parameterization. No coefficient, window,
// frame, world vertex, winding correction or proof survives a level change.
// Return private arrays since clipping can append vertices and indices.
const templates=new Map<string,{vertices:number[];indices:number[]}>();
let entries=0;
const capacity=768*1024;
export function normalizedShell(n:number,d:number,orientation:number){
  const key=[n,d,orientation>0].join();
  let shape=templates.get(key);
  if(!shape){
    const {vertices,indices}=powerShell(n,[d,d,d],[0,0,0],[1,1,1],orientation,false);
    const size=vertices.length+indices.length;
    if(size>capacity/2)return {vertices,indices};
    while(templates.size&&(entries+size>capacity||templates.size>=8)){
      const [first,old]=templates.entries().next().value!;
      templates.delete(first);
      entries-=old.vertices.length+old.indices.length;
    }
    shape={vertices,indices};
    templates.set(key,shape);
    entries+=size;
  }
  return {vertices:shape.vertices.slice(),indices:shape.indices.slice()};
}

function generate(form:PowerForm,n:number){
  const {vectors,center,sign,orientation,degree:d,curve}=form;
  const world=(j:number,x:number,y:number,z:number)=>center[j]+dot(vectors[j],x,y,z);
  if(curve){
    const vertices:number[]=[];
    const scale=Math.max(...vectors.map(v=>Math.hypot(v[0],v[1])));
    const ring=adaptiveRing(n,scale,vertices,([x,y])=>{
      const length=divisor(form,x,y,0),index=vertices.length/3;
      for(const j of xyz)vertices.push(world(j,x/length,y/length,0));
      return index;
    });
    return {vertices,...ring};
  }
  const {vertices,indices}=normalizedShell(n,d,orientation*sign);
  for(let i=0;i<vertices.length;i+=3){
    const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
    const length=form.tilt?divisor(form,x,y,z):1;
    vertices[i]=world(0,x/length,y/length,z/length);
    vertices[i+1]=world(1,x/length,y/length,z/length);
    vertices[i+2]=world(2,x/length,y/length,z/length);
  }
  return {vertices,indices};
}

// On a diagonal chart each orthant maps to a simplex in the d-th
// powers of its normalized coordinates. An axis cut is linear there.
// This keeps earlier cut planes fixed at a window edge, where radial
// projection would move the new vertex outside a previous half-space.
function simplexCuts(form:PowerForm,v:number[]){
  const {curve,tilt,degree:d,center,exact,matrix}=form;
  if(curve||tilt||exact.rows.some(row=>row.slice(0,3).filter(x=>x[0]).length!==1))return;
  const scale=xyz.map(j=>Math.max(...matrix.map(row=>Math.abs(row[j]))));
  return (a:number,b:number,axis:number,value:number)=>{
    const u=xyz.map(j=>v[3*a+j]-center[j]),w=xyz.map(j=>v[3*b+j]-center[j]);
    if(xyz.some(j=>u[j]<0&&w[j]>0||u[j]>0&&w[j]<0))return;
    const power=(x:number,j:number)=>(x*scale[j])**d;
    const left=power(u[axis],axis),right=power(w[axis],axis);
    const t=(power(value-center[axis],axis)-left)/(right-left);
    if(!(t>=0&&t<=1))return;
    return xyz.map(j=>{
      if(j===axis)return value;
      const x=v[3*a+j],y=v[3*b+j];
      if(x===y)return x;
      const p=(1-t)*power(u[j],j)+t*power(w[j],j);
      const s=center[j]+Math.sign(u[j]||w[j])*p**(1/d)/scale[j];
      return Math.max(Math.min(x,y),Math.min(Math.max(x,y),s));
    });
  };
}

// The chord of a convex power shell stays in the sublevel set. When
// both ends are already on one window face, intersect that chord with
// the new face, then leave the sublevel set along the common box edge.
// For a partial crossing, hold the interpolated coordinate instead.
// The one-dimensional restriction is convex even with a linear tilt.
function sectionPoint(form:PowerForm,v:number[],a:number,b:number,face:number,cut:number,value:number){
  const {matrix,center,degree:d,tilt}=form;
  const k=3-face-cut;
  const t=(value-v[3*a+cut])/(v[3*b+cut]-v[3*a+cut]);
  const point=xyz.map(j=>v[3*a+j]+t*(v[3*b+j]-v[3*a+j]));
  point[cut]=value;
  const base=point[k];
  let slope=0;
  function evaluate(x:number){
    point[k]=x;
    const p=point[0]-center[0],q=point[1]-center[1],r=point[2]-center[2];
    let f=-1;
    slope=0;
    for(let i=0;i<3;i++){
      const u=dot(matrix[i],p,q,r),linear=tilt?.[i]??0;
      const g=u**(d-1);
      f+=u*(g+linear);
      slope+=matrix[i][k]*(g+linear/d);
    }
    return f;
  }
  const start=evaluate(base);
  if(start>=0&&start<1e-12)return point;
  if(!(start<0))throw new Error('窗口棱边交点超出显示精度');
  const sign=Math.sign(slope)||1;
  let delta=Math.max(Math.abs(v[3*b+k]-v[3*a+k]),Math.abs(v[3*b+cut]-v[3*a+cut]));
  let lo=base,hi=base+sign*delta;
  for(let n=0;evaluate(hi)<0;n++){
    if(n>52)throw new Error('窗口棱边交点未分离');
    delta*=2;
    hi=base+sign*delta;
  }
  for(let n=0;n<64;n++){
    const mid=(lo+hi)/2;
    if(mid===lo||mid===hi)break;
    if(evaluate(mid)<0)lo=mid;
    else hi=mid;
  }
  const left=Math.abs(evaluate(lo)),right=Math.abs(evaluate(hi));
  point[k]=left<=right?lo:hi;
  return point;
}

// Clip the actual radial chart. Straight line interpolation of mesh
// positions would put the new vertices strictly inside the power ball.
// Cache each crossing by the undirected edge to keep neighbouring faces
// connected, including edges crossing more than one window plane.
function clip(form:PowerForm,radius:number,vertices:number[],indices:number[]){
  const {center,matrix,curve}=form;
  const simplex=simplexCuts(form,vertices);
  for(const axis of xyz)for(const side of [-1,1]){
    const inside=(i:number)=>side*vertices[3*i+axis]<=radius;
    if(indices.every(inside))continue;
    const next:number[]=[],cache=new Map<number,number>(),stride=vertices.length/3;
    function cross(a:number,b:number){
      if(!inside(a))[a,b]=[b,a];
      const key=a*stride+b,known=cache.get(key);
      if(known!==undefined)return known;
      if(side*vertices[3*a+axis]===radius)return a;
      const common=curve?undefined:xyz.find(j=>j<axis&&Math.abs(vertices[3*a+j])===radius&&
        vertices[3*a+j]===vertices[3*b+j]);
      const projected=simplex?.(a,b,axis,side*radius)??
        (common!==undefined?sectionPoint(form,vertices,a,b,common,axis,side*radius):undefined);
      if(projected){
        const i=vertices.length/3;
        vertices.push(...projected);
        cache.set(key,i);
        return i;
      }
      const start=xyz.map(j=>vertices[3*a+j]-center[j]);
      const delta=xyz.map(j=>vertices[3*b+j]-vertices[3*a+j]);
      let lo=0,hi=1;
      let point=xyz.map(j=>vertices[3*a+j]);
      for(let k=0;k<52;k++){
        const t=(lo+hi)/2,x=start[0]+t*delta[0],y=start[1]+t*delta[1],z=start[2]+t*delta[2];
        const length=divisor(form,dot(matrix[0],x,y,z),dot(matrix[1],x,y,z),curve?0:dot(matrix[2],x,y,z));
        if(!(length>0&&Number.isFinite(length)))throw new Error('截取位置超出显示精度');
        if(side*(center[axis]+(start[axis]+t*delta[axis])/length)<=radius){
          lo=t;
          point[0]=center[0]+x/length;point[1]=center[1]+y/length;point[2]=center[2]+z/length;
        }else hi=t;
      }
      point[axis]=side*radius;
      if(!curve){
        const crossed=xyz.find(j=>j<axis&&Math.abs(point[j])>radius);
        if(crossed!==undefined)point=sectionPoint(form,vertices,a,b,crossed,axis,side*radius);
      }
      const i=vertices.length/3;
      vertices.push(...point);
      cache.set(key,i);
      return i;
    }
    if(curve){
      for(let i=0;i<indices.length;i+=2){
        const a=indices[i],b=indices[i+1],p=inside(a),q=inside(b);
        if(p&&q)next.push(a,b);
        else if(p!==q){
          const c=cross(a,b);
          if(p&&a!==c)next.push(a,c);
          if(q&&b!==c)next.push(c,b);
        }
      }
    }else for(let i=0;i<indices.length;i+=3){
      if(inside(indices[i])&&inside(indices[i+1])&&inside(indices[i+2])){
        next.push(indices[i],indices[i+1],indices[i+2]);
        continue;
      }
      const polygon:number[]=[];
      let a=indices[i+2];
      for(let j=i;j<i+3;j++){
        const b=indices[j];
        if(inside(a)!==inside(b))polygon.push(cross(a,b));
        if(inside(b))polygon.push(b);
        a=b;
      }
      for(let j=2;j<polygon.length;j++){
        const a=polygon[0],b=polygon[j-1],c=polygon[j];
        if(a!==b&&a!==c&&b!==c)next.push(a,b,c);
      }
    }
    indices=next;
  }
  const remap=new Int32Array(vertices.length/3).fill(-1),compact:number[]=[],out:number[]=[];
  let unresolved=0;
  const step=curve?2:3;
  pieces:for(let i=0;i<indices.length;i+=step){
    // A constrained crossing can still meet a third face. Never publish
    // out-of-window facets or silently claim completeness.
    for(let j=i;j<i+step;j++){
      const k=3*indices[j];
      if(Math.abs(vertices[k])>radius||Math.abs(vertices[k+1])>radius||Math.abs(vertices[k+2])>radius){
        unresolved++;
        continue pieces;
      }
    }
    for(let j=i;j<i+step;j++){
      const k=indices[j];
      if(remap[k]<0){
        remap[k]=compact.length/3;
        compact.push(vertices[3*k],vertices[3*k+1],vertices[3*k+2]);
      }
      out.push(remap[k]);
    }
  }
  if(!out.length)throw new Error('当前显示范围内未解析出可显示片段');
  return {vertices:compact,indices:out,unresolved};
}

// A cut ring can have several open arcs, with one crossing the former seam.
function arcs(indices:number[]){
  const parts:{start:number;count:number}[]=[];
  const start=indices.findIndex((k,i)=>i%2===0&&k!==indices[(i+indices.length-1)%indices.length]);
  if(start>0)indices.push(...indices.splice(0,start));
  for(let i=0;i<indices.length;i+=2){
    if(!i||indices[i]!==indices[i-1])parts.push({start:i,count:0});
    parts.at(-1)!.count+=2;
  }
  return parts;
}

// Check world-space vertices against the recovered input, including new
// cut points. Transform the gradient by the transpose of world -> local.
function validate({matrix:M,center,degree:d,curve,sign,tilt}:PowerForm,v:number[],indices:number[]){
  // Reuse the packed double layout and final size of the vertex array.
  // Each slot is overwritten below, including negative zero.
  const normals=curve?[]:v.slice();
  const [A,B,C]=M;
  // A symmetric shell repeats many local magnitudes after the world-space
  // round trip. Use at most 32 KiB for this validation. Fraction bits select
  // a slot, but only an identical magnitude can reuse its power.
  const powers=!curve&&!tilt&&v.length>=4096?new Float64Array(4096):undefined;
  function power(x:number){
    if(!powers)return x**(d-1);
    const a=Math.abs(x),i=2*((a*2**40)&2047);
    if(powers[i]!==a){
      powers[i]=a;
      powers[i+1]=a**(d-1);
    }
    // PowerForm has even degree, hence the odd power retains signed zero.
    return Math.sign(x)*powers[i+1];
  }
  for(let i=0;i<v.length;i+=3){
    const x=v[i]-center[0],y=v[i+1]-center[1],z=v[i+2]-center[2];
    const a=dot(A,x,y,z),b=dot(B,x,y,z),c=dot(C,x,y,z);
    let u=power(a),t=power(b),w=curve?0:power(c);
    if(!(Math.abs(a*u+b*t+c*w+(tilt?dot(tilt,a,b,c):0)-1)<1e-10)||curve&&!(Math.abs(c)<1e-11))
      throw new Error('幂曲面或截线回代误差过大');
    if(curve)continue;
    if(tilt){u+=tilt[0]/d;t+=tilt[1]/d;w+=tilt[2]/d;}
    const nx=sign*(A[0]*u+B[0]*t+C[0]*w);
    const ny=sign*(A[1]*u+B[1]*t+C[1]*w);
    const nz=sign*(A[2]*u+B[2]*t+C[2]*w);
    const length=Math.hypot(nx,ny,nz);
    if(!(length>0&&Number.isFinite(length)))throw new Error('法向超出显示精度');
    normals[i]=nx/length;normals[i+1]=ny/length;normals[i+2]=nz/length;
  }
  // Reprojection at the cut can change the winding of very thin triangles.
  if(!curve)for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
    const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
    const u=v[c]-v[a],t=v[c+1]-v[a+1],w=v[c+2]-v[a+2];
    const nx=normals[a]+normals[b]+normals[c];
    const ny=normals[a+1]+normals[b+1]+normals[c+1];
    const nz=normals[a+2]+normals[b+2]+normals[c+2];
    if((y*w-z*t)*nx+(z*u-x*w)*ny+(x*t-y*u)*nz<0)
      [indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
  }
  return normals;
}

export function localPowerPreview(e:Equation,radius:number,n:number,plane?:Projection,rounded=false):SampledMap|undefined{
  const chart=localPowerForm(e,plane);
  if(!chart)return;
  return sampleChart(chart,radius,n,rounded);
}

// Before expanding a sheared weight row into a world multinomial, try the
// checked affine lift. Only a whole, well-conditioned shell is eligible.
// All other inputs retain the regular exact conversion and clipping path.
export function liftedPowerPreview(e:Equation,radius:number,n:number):SampledMap|undefined{
  if(!e.frame||e.degree<=12||e.degree>1024||e.degree%2||!Number.isSafeInteger(n)||n<2||n>160||
    !(radius>0&&Number.isFinite(radius)))return;
  const terms=liftTerms(e);
  if(!terms||terms.length>2*e.degree||terms.some(({powers:p})=>{
    const d=p[0]+p[1]+p[2];
    return p[3]||d&&d!==e.degree;
  }))return;
  checkOrderedFrame(e);
  if(isAlgebraicEquation(e))return;
  try{
    const chart=localPowerForm(e);
    if(!chart||chart.tilt||!chart.exact.level[0])return;
    const {exact,matrix,vectors,center}=chart;
    if(!matrix.some(row=>row.filter(Boolean).length>1))return;
    // This bound only declines the shortcut. powerWindow and validate
    // still check the exact chart and every emitted world-space vertex.
    const span=vectors.map(([x,y,z],i)=>Math.abs(center[i])+Math.abs(x)+Math.abs(y)+Math.abs(z));
    for(const i of xyz){
      if(!center[i]&&exact.inverse[i][3][0])return;
      let scale=0;
      for(const j of xyz){
        if(!matrix[i][j]&&exact.rows[i][j][0]||!vectors[i][j]&&exact.inverse[i][j][0])return;
        scale+=Math.abs(matrix[i][j])*span[j];
      }
      if(!(16*Number.EPSILON*e.degree*scale<1e-10))return;
    }
    return sampleChart(chart,radius,2*Math.round(n*3/4),false,true);
  }catch{return;}
}

function sampleChart(chart:PowerForm,radius:number,n:number,rounded:boolean,whole=false):SampledMap|undefined{
  const {vectors,degree:d,curve}=chart;
  const bounds=vectors.map(([x,y,z])=>norm(x,y,curve?0:z,d/(d-1)));
  const {fits,contact}=powerWindow(chart,radius,bounds,rounded);
  if(whole&&!fits)return;
  if(contact)return {vertices:[],normals:[],indices:[],isolated:[contact],coverage:{status:'verified',unresolved:0}};
  const isolated=!fits&&cornerContacts(chart,radius,rounded);
  if(isolated)return {vertices:[],normals:[],indices:[],isolated,coverage:{status:'verified',unresolved:0}};
  const full=generate(chart,n);
  const {vertices,indices,unresolved}=fits?{...full,unresolved:0}:clip(chart,radius,full.vertices,full.indices);
  const normals=validate(chart,vertices,indices);
  const coverage:SampledMap['coverage']=unresolved?
    {status:'partial',unresolved,reason:'部分窗口边界片段未分离'}:
    {status:fits?'verified':'unverified',unresolved:0};
  const keep=d>1024||!fits&&Math.fround(radius)!==radius&&vertices.some(x=>Math.abs(x)===radius);
  return {vertices,indices,normals,coverage,parts:curve?arcs(indices):undefined,
    ...keep&&{preserveVertexPrecision:true as const}};
}
