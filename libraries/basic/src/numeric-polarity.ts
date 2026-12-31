import type {ConstructionDefinition,ConstructionResult,GeometryValue,KernelPort} from '@projective3d/contracts';
import {geometryRequest,output} from '@projective3d/library';
import {apply,coefficients,finiteBasis,isIdealPoint,normalize,pointCoordinates,product,projectiveValue,quadraticForm,transformLine,wedge} from './numeric-projective.ts';
import {exactZero,knownZeros,sphereCenters} from './numeric-map-horizon.ts';
import {realBall} from './numeric-sphere-family.ts';
import {NumericCheck,dot,normal,shapeCondition,trusted,uncertain} from './numeric-vector.ts';

type Row=readonly number[];
type Matrix=readonly Row[];
export const polarTools=new Set(['IdealPoint','CrossRatio','CrossRatio_line','CrossRatio_plane','Harmonic',
  'PolarPlane','Pole','PolarLine','PolarPlaneSphere','PoleSphere','PolarLineSphere','ContactPoint','ContactPointSphere']);
const max=(v:Row)=>Math.max(...v.map(Math.abs));
export const matrixNorm=(m:Matrix)=>Math.max(...m.map(r=>r.reduce((s,v)=>s+Math.abs(v),0)));
export const dual=([a,b,c,d,e,f]:Row)=>[f,-e,d,c,-b,a];

// Require a stable inverse even for the forward map. A degenerate form
// does not define a polarity. Never report a rank from this computation.
export function checkedInverse(m:Matrix,check:NumericCheck,inverseUsed=true){
  const n=m.length,id=m.map((_,i)=>m.map((_,j)=>Number(i===j)));
  const a=m.map((r,i)=>[...r,...id[i]]),s=matrixNorm(m);
  for(let k=0;k<n;k++){
    let pivot=k;
    for(let i=k+1;i<n;i++)if(Math.abs(a[i][k])>Math.abs(a[pivot][k]))pivot=i;
    [a[k],a[pivot]]=[a[pivot],a[k]];
    const p=a[k][k];
    if(!(Math.abs(p)>s*check.resolution))return uncertain();
    a[k]=a[k].map(x=>x/p);
    for(let i=0;i<n;i++)if(i!==k){
      const t=a[i][k];
      a[i]=a[i].map((x,j)=>x-t*a[k][j]);
    }
  }
  const inv=a.map(r=>r.slice(n)),condition=s*matrixNorm(inv);
  if(!(condition*check.resolution<=1e-9))return uncertain();
  // A forward action still needs an invertibility check. Its propagated
  // gain is that of multiplication, not of differentiating the inverse.
  if(inverseUsed)check.amplify(condition);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)
    check.measure(product(m[i],inv.map(r=>r[j]))-id[i][j],product(inv[i],m.map(r=>r[j]))-id[i][j]);
  return {inv,condition};
}
export function form(v:GeometryValue,kernel:KernelPort,check:NumericCheck){
  if(v.kind==='sphere'){
    const {center:c,radius:r}=realBall(v,kernel);
    return quadraticForm([1,1,1,dot(c,c)-r*r,0,0,-2*c[0],0,-2*c[1],-2*c[2]]);
  }
  if(v.previewMatrix){
    const {entries,rows,columns,dimension}=v.previewMatrix;
    if(rows!==4||columns!==4||dimension!==0||entries.length!==4||entries.some(r=>r.length!==4)||!v.previewQuadric)return uncertain();
    entries.forEach((r,i)=>r.forEach((x,j)=>check.measure(x-entries[j][i])));
    check.measure(...coefficients(entries).map((x,i)=>x-v.previewQuadric![i]));
    return entries;
  }
  const r=output(kernel,v);
  if(r.status!=='valid'||!r.surface?.coefficients||r.surface.coefficients.length!==10)return uncertain();
  return quadraticForm(r.surface.coefficients);
}
export function projectiveInput(v:GeometryValue,kernel:KernelPort,check:NumericCheck):Row{
  if(v.kind==='point')return pointCoordinates(v,kernel);
  if(v.kind==='plane'&&v.previewHomogeneous)return v.previewHomogeneous;
  if(v.previewPlucker)return v.previewPlucker;
  const r=output(kernel,v);
  if(!v.approximate&&r.status==='valid'&&r.displayReason==='only-at-infinity'){
    if(v.kind==='plane')return [0,0,0,1];
    const [p,q]=v.points.map(coordinates=>pointCoordinates({kind:'point',coordinates,points:[coordinates]},kernel));
    return wedge(p,q);
  }
  const b=finiteBasis(v,kernel);
  check.amplify(shapeCondition(b));
  if(v.kind==='plane'){
    const n=normal(b);
    return [...n,-dot(n,b[0])];
  }
  return wedge([...b[0],1],[...b[1],1]);
}
function prepare(inputs:readonly GeometryValue[],kernel:KernelPort,check:NumericCheck){
  return inputs.map(v=>{
    const row=projectiveInput(v,kernel,check),s=max(row);
    if(!(s>0&&Number.isFinite(s)))return uncertain();
    return row.map(x=>x/s);
  });
}

const harmonicMidpoints=new WeakMap<object,readonly GeometryValue[]>();
function pencil(name:string,inputs:readonly GeometryValue[],kernel:KernelPort,check:NumericCheck){
  // The largest 2x2 minor selects a coordinate chart. Reconstruct every
  // original component to check incidence, also for Pluecker pencils.
  const rows=prepare(inputs,kernel,check),[a,b]=rows;
  let i=0,j=1,d=0;
  for(let u=0;u<a.length;u++)for(let v=0;v<u;v++){
    const x=a[u]*b[v]-a[v]*b[u];
    if(Math.abs(x)>Math.abs(d)){i=u;j=v;d=x;}
  }
  if(!(Math.abs(d)>check.resolution))return uncertain();
  const pairs=rows.map(p=>{
    const x=(p[i]*b[j]-p[j]*b[i])/d,y=(a[i]*p[j]-a[j]*p[i])/d;
    check.measure(...p.map((t,k)=>x*a[k]+y*b[k]-t));
    return [x,y];
  });
  let min=Infinity;
  for(let u=0;u<pairs.length;u++)for(let v=0;v<u;v++){
    const [x,y]=pairs[u],[z,w]=pairs[v];
    min=Math.min(min,Math.abs(x*w-y*z)/(Math.hypot(x,y)*Math.hypot(z,w)));
  }
  if(!(min>check.resolution))return uncertain();
  const gain=4/(Math.abs(d)*min);
  check.amplify(gain);
  const [x,y]=pairs[2];
  if(name==='Harmonic'){
    const h=a.map((t,k)=>x*t-y*b[k]);
    const [u,v,p]=inputs,anchors=p.previewHomogeneous&&harmonicMidpoints.get(p.previewHomogeneous);
    // The harmonic of a direction is the midpoint. The converse needs
    // the same two actual anchors, not merely coincident display points.
    const ideal=!!anchors&&(anchors[0]===u&&anchors[1]===v||anchors[0]===v&&anchors[1]===u);
    if(ideal){
      check.measure(h[3]/max(h));
      h[3]=0;
    }
    const value=projectiveValue('point',h,check,gain,undefined,ideal||inputs.every(isIdealPoint));
    if(isIdealPoint(p)&&!isIdealPoint(u)&&!isIdealPoint(v))harmonicMidpoints.set(value.previewHomogeneous!,[u,v]);
    return check.finish(output(kernel,value));
  }
  const [z,w]=pairs[3],approximation=(y*z)/(x*w);
  check.measure((approximation*x*w-y*z)/Math.max(1,Math.abs(y*z)));
  return check.finish({status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,scalar:{dimension:0,approximation}}});
}

function centerIncidence(v:GeometryValue,surface:GeometryValue,kernel:KernelPort){
  const center=surface.previewBall&&sphereCenters.get(surface.previewBall);
  if(center===v)return true;
  const z=knownZeros(surface),coords=center?.coordinates??surface.center;
  const origin=coords?coords.slice(0,3).every(exactZero):z?.[6]&&z[8]&&z[9];
  if(origin){
    const zeros=knownZeros(v);
    if(zeros)return (v.kind==='point'?[0,1,2]:v.kind==='plane'?[3]:[0,1,3]).every(i=>zeros[i]);
  }
  if(v.approximate||!origin&&!coords)return false;
  // For a nonsingular central form the polar lies at infinity iff the
  // source contains its center. A unit sphere tests that incidence in
  // the exact kernel, independent of all approximate shape parameters.
  const sphere=kernel.evaluate({protocolVersion:1,op:'construct',tool:'SphereRadius',
    points:[coords??['0','0','0','1']],scalars:['1']});
  if(sphere.status!=='exact')return false;
  const name=v.kind==='point'?'PolarPlane':v.kind==='plane'?'Pole':'PolarLine';
  const r=kernel.evaluate(geometryRequest(name,[v,sphere.value as GeometryValue]));
  if(r.status!=='exact')return false;
  const polar=output(kernel,r.value as GeometryValue);
  return polar.status==='valid'&&polar.displayReason==='only-at-infinity';
}

export function numericalPolarity(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  if(!inputs.every(trusted))return uncertain();
  const check=new NumericCheck(inputs),name=d.tool.name;
  if(name.startsWith('TangentPlane')||name.startsWith('ContactPoint')){
    const [surface,x]=inputs,m=form(surface,kernel,check),s=matrixNorm(m);
    const q=m.map(r=>r.map(t=>t/s)),h=normalize(projectiveInput(x,kernel,check));
    // Tangency at a smooth point needs a resolved gradient, even on a
    // singular quadric. Recovering a unique contact from a plane needs more.
    const pole=d.kind==='point';
    const p=pole?normalize(apply(checkedInverse(q,check).inv,h)):h;
    const gradient=apply(q,p),length=max(gradient);
    if(!(length>check.resolution))return uncertain();
    check.amplify(2/length);
    const incidence=product(p,gradient);
    if(!(Math.abs(incidence)<=8*check.resolution))return uncertain();
    check.measure(incidence);
    if(pole)check.measure(...wedge(h,gradient));
    return check.finish(output(kernel,projectiveValue(pole?'point':'plane',pole?p:gradient,check,1,undefined,false)));
  }
  if(name.startsWith('CrossRatio')||name==='Harmonic')return pencil(name,inputs,kernel,check);
  const [p]=prepare([inputs[0]],kernel,check);
  if(name==='IdealPoint')return check.finish(output(kernel,projectiveValue('point',[p[2],p[4],p[5],0],check)));
  const m=form(inputs[1],kernel,check);
  const s=matrixNorm(m),q=m.map(r=>r.map(x=>x/s)),{inv,condition}=checkedInverse(q,check);
  if(d.kind==='line'){
    const l=dual(transformLine(q,p));
    const back=dual(transformLine(q,l)),t=product(back,p)/product(p,p);
    if(!(Math.abs(t)>check.resolution))return uncertain();
    check.measure(...back.map((x,i)=>x/t-p[i]));
    const ideal=l[2]===0&&l[4]===0&&l[5]===0&&centerIncidence(inputs[0],inputs[1],kernel);
    return check.finish(output(kernel,projectiveValue('line',l,check,2,undefined,ideal)));
  }
  const pole=d.kind==='point',out=apply(pole?inv:q,p);
  check.measure(...apply(pole?q:inv,out).map((x,i)=>x-p[i]));
  const ideal=(pole?out[3]===0:max(out.slice(0,3))===0)&&centerIncidence(inputs[0],inputs[1],kernel);
  return check.finish(output(kernel,projectiveValue(pole?'point':'plane',out,check,pole?condition:1,undefined,ideal)));
}
