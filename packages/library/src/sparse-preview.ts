import type {Equation,KernelPort,SampledMap} from '@projective3d/contracts';
import {contour,extractGrid} from './contour.ts';
import {denseSurfaceGrid} from './dense-surface-grid.ts';
import {windowCorners} from './window-corners.ts';
import {isAlgebraicEquation,previewEquation} from './equations.ts';
import {inverse,previewWorldEquation,sparseWorldChart} from './preview-pullback.ts';
import {powerPreview} from './power-preview.ts';
import {localPowerPreview} from './local-power-chart.ts';
import {highLayerPreview} from './high-layer-preview.ts';
import {checkPowerFallback,localPowerForm,mixedPowerBasis,monomialCorners} from './local-power-form.ts';
import {liftTerms,packWeightLift,restoredPreviewLift,termCount} from './homogenize.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,numeric} from './polynomial.ts';
import {powerPlane,powerPlanePreview,sparseSupport} from './sparse-support.ts';
import type {GridPoint} from './adaptive-grid.ts';

type V=[number,number,number];

// Exact sparse input and display have different limits. Apply the same
// check before plane restriction, chart construction and worker dispatch.
export const previewBudget='高次曲面或截线超出当前显示预算';
export const exceedsPreviewBudget=(e:Equation)=>!Number.isSafeInteger(e.degree)||e.degree>65536||termCount(e)>8192;
export const algebraicPreview=isAlgebraicEquation;

// Barycentric homogenization can turn the constant term into thousands of
// cancelling monomials. An exact basis change can preserve term count
// while cancelling large shears in the individual coefficients.
export function compactChart(e:Equation){
  if(e.frame&&e.degree<=1024&&(termCount(e)>2*e.degree||e.degree>64&&termCount(e)>=16)){
    const source=restoredPreviewLift(e)??e;
    if(powerPlane(source))return e;
    try{
      if(packWeightLift(source)?.denseWorld&&localPowerForm(source))return e;
      const world=previewWorldEquation(source);
      const count=termCount(e);
      if(world.terms.length<count||world.terms.length===count&&count<=2*e.degree&&!liftTerms(source))return world;
    }catch{/* Keep the sparse chart if exact conversion exceeds its budget. */}
  }else if(e.frame&&e.degree<=1024&&!powerPlane(e)){
    const world=sparseWorldChart(e);
    if(world&&world.terms.length<=termCount(e))return world;
  }
  return e;
}

// Evaluate in the original chart. Expanding four linear forms to order d
// before sampling turns even a diagonal surface into O(d^3) terms.
function compile(e:Equation,kernel?:KernelPort){
  // A source coefficient such as 1+B^(-d) can round to 1 although
  // substitution of the weight B*Y restores an entire Y^d term.
  // After both exact charts failed, do not silently lose that term
  // in a cancellation-prone sparse homogeneous expansion.
  if(e.frame&&!liftTerms(e)&&e.terms.length<=4*e.degree&&!isAlgebraicEquation(e)&&
    e.terms.some(t=>!t.powers.includes(e.degree))&&
    e.terms.some(t=>t.coefficient.length>1200&&oversizedCoefficient(coefficient(t.coefficient))))
    throw new Error('稀疏齐次式换基超出显示精度');
  const basis=mixedPowerBasis(e);
  const rows=basis?.rows??(e.frame?inverse(e.frame,kernel):undefined);
  const terms=(basis??previewEquation({...e,frame:undefined})).terms.map(({powers,coefficient})=>{
    const c=numeric(coefficient);
    if(!c)throw new Error('系数低于显示精度');
    return {c,powers};
  });
  const u=[0,0,0,0],g=[0,0,0,0],values=new Float64Array(terms.length);
  function evaluate(x:number,y:number,z:number,normal?:number[]){
    if(rows)for(let i=0;i<4;i++){
      const r=rows[i];
      u[i]=r[0]*x+r[1]*y+r[2]*z+r[3];
    }else{u[0]=x;u[1]=y;u[2]=z;u[3]=1;}
    // Positive, common rescaling leaves signs and zero-set normals unchanged.
    // Keep the scale fixed while differentiating in local coordinates.
    const scale=Math.max(Math.abs(u[0]),Math.abs(u[1]),Math.abs(u[2]),Math.abs(u[3]));
    if(!scale||!Number.isFinite(scale))throw new Error('标架超出显示精度');
    for(let i=0;i<4;i++)u[i]/=scale;
    let sum=0,weight=0,underflow=false;
    for(let k=0;k<terms.length;k++){
      const {c,powers:p}=terms[k];
      const v=c*u[0]**p[0]*u[1]**p[1]*u[2]**p[2]*u[3]**p[3];
      sum+=v;weight+=Math.abs(v);
      if(normal)values[k]=v;
      if(!v&&e.degree>128&&p.every((m,i)=>!m||u[i]!==0))underflow=true;
    }
    // In a chart with no pure power of the largest coordinate all terms
    // can be subnormal. Recover their relative magnitudes on that sample.
    if(underflow&&weight<1e-280){
      let largest=-Infinity;
      for(let k=0;k<terms.length;k++){
        const {c,powers}=terms[k];
        let log=Math.log(Math.abs(c));
        for(let i=0;i<4;i++)if(powers[i])log+=powers[i]*Math.log(Math.abs(u[i]));
        values[k]=log;
        largest=Math.max(largest,log);
      }
      if(!Number.isFinite(largest))throw new Error('高次曲面超出显示精度');
      sum=weight=0;
      for(let k=0;k<terms.length;k++){
        const {c,powers}=terms[k];
        let v=Math.sign(c)*Math.exp(values[k]-largest);
        for(let i=0;i<4;i++)if(u[i]<0&&powers[i]%2)v=-v;
        values[k]=v;
        sum+=v;weight+=Math.abs(v);
      }
    }
    if(!Number.isFinite(weight))throw new Error('稀疏项超出显示范围');
    if(normal){
      g.fill(0);
      for(let k=0;k<terms.length;k++){
        const {c,powers:p}=terms[k];
        for(let i=0;i<4;i++)if(p[i]){
          if(u[i])g[i]+=values[k]*p[i]/u[i];
          else if(p[i]===1){
            let a=c;
            for(let j=0;j<4;j++)if(j!==i)a*=u[j]**p[j];
            g[i]+=a;
          }
        }
      }
      const partial=(j:number)=>rows?rows.reduce((s,row,i)=>s+row[j]*g[i],0):g[j];
      const a=partial(0),b=partial(1),c=partial(2),length=Math.hypot(a,b,c);
      if(!Number.isFinite(length))throw new Error('法向超出显示精度');
      normal.push(a/(length||1),b/(length||1),c/(length||1));
    }
    return weight?sum/weight:0;
  }
  function onEdge(a:V,b:V,lo:number,hi:number,normals:number[]):V{
    let left=0,right=1;
    const p:V=[...b];
    for(let k=0;hi!==0&&k<46;k++){
      const t=k<5?left+(right-left)*lo/(lo-hi):(left+right)/2;
      // Interpolate from the nearer endpoint. Face coordinates are
      // fixed data, even when the cut is within one ulp of a corner.
      for(let i=0;i<3;i++)p[i]=a[i]===b[i]?a[i]:
        t<=.5?a[i]+t*(b[i]-a[i]):b[i]+(1-t)*(a[i]-b[i]);
      const f=evaluate(...p);
      if(Math.abs(f)<1e-13)break;
      if(f<0){left=t;lo=f;}else{right=t;hi=f;}
    }
    evaluate(...p,normals);
    return p;
  }
  return {evaluate,onEdge,terms,rows};
}

export function sparsePreview(e:Equation,radius:number,n:number,kernel?:KernelPort):SampledMap{
  if(exceedsPreviewBudget(e)||!Number.isSafeInteger(n)||n<2||n>160||!(radius>0&&Number.isFinite(radius)))
    throw new Error(previewBudget);
  const coverage={status:'unverified' as const,unresolved:0};
  e=compactChart(e);
  const planar=powerPlanePreview(e,radius,n);
  if(planar)return planar;
  const corners=monomialCorners(e,radius)??windowCorners(e,radius);
  if(corners)return corners;
  if(e.degree>12&&e.degree%2===0){
    const form=previewEquation(e);
    const mesh=localPowerPreview(form,radius,2*Math.round(n*3/4),undefined,form!==e);
    if(mesh)return mesh;
    const layers=highLayerPreview(e,radius,n);
    if(layers)return layers;
  }
  const support=sparseSupport(e,radius,n,kernel);
  if(support){
    if(!('terms' in support))return support;
    if(support.degree>=e.degree)throw new Error('高次支撑没有降次');
    return sparsePreview(support,radius,n,kernel);
  }
  if(e.terms.length===1){
    const powers=e.terms[0].powers.map(x=>Number(x>0));
    const support={frame:e.frame,degree:powers.reduce<number>((s,x)=>s+x,0),terms:[{powers,coefficient:'1'}]};
    return {...contour([support],radius,n),coverage};
  }
  // A translated axis power has many terms but still separates. Recover
  // the centre over Q before evaluating a cancellation-prone expansion.
  if(!e.frame&&e.degree%2===0&&e.terms.every(t=>t.powers.slice(0,3).filter(Boolean).length<=1)){
    const form=previewEquation(e);
    const mesh=powerPreview(form,radius,2*Math.round(n*3/4),undefined,form!==e);
    if(mesh?.indices.length)return {...mesh,coverage:{status:'verified',unresolved:0}};
  }
  if(e.terms.length*(n+1)**3>16_000_000)
    throw new Error('高次曲面超出当前分辨率的采样预算');
  const field=compile(e,kernel),step=2*radius/n,s=n+1,area=s*s;
  const coords=Float64Array.from({length:s},(_,i)=>i===n?radius:i*step-radius);
  const dense=field.rows?undefined:denseSurfaceGrid(field.terms,e.degree,coords,field);
  const offsets=[0,1,s,s+1,area,area+1,area+s,area+s+1];
  const mesh=extractGrid(radius,false,emit=>{
    const planes=[new Float64Array(area),new Float64Array(area)];
    let cells=0;
    for(let z=0;z<=n;z++){
      const row=planes[z%2],prev=planes[1-z%2];
      if(dense)dense.sample(row,z);
      else for(let y=0;y<s;y++)for(let x=0;x<s;x++)row[y*s+x]=field.evaluate(coords[x],coords[y],coords[z]);
      if(!z)continue;
      for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const i=y*s+x,sign=prev[i]<0;
        if((prev[i+1]<0)===sign&&(prev[i+s]<0)===sign&&(prev[i+s+1]<0)===sign&&
          (row[i]<0)===sign&&(row[i+1]<0)===sign&&(row[i+s]<0)===sign&&(row[i+s+1]<0)===sign)continue;
        if(++cells*Math.max(8,e.terms.length)>800000)throw new Error('高次曲面网格超出预算');
        emit(offsets.map((offset,k):GridPoint=>({id:(z-1)*area+i+offset,f:k<4?prev[i+offset]:row[i+offset-area],g:0,
          p:[coords[x+(k&1)],coords[y+((k>>1)&1)],coords[z-1+(k>>2)]]})));
      }
    }
  },dense??field,false,true);
  // A Float32 transfer may move every boundary vertex outside the box.
  const keep=Math.fround(radius)!==radius&&mesh.vertices.some(x=>Math.abs(x)===radius);
  return checkPowerFallback(e,{...mesh,coverage,...keep&&{preserveVertexPrecision:true as const}},radius);
}
