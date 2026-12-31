import type {Equation,ExactComplexInput,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {compute} from './geometry.ts';
import {coefficient,fraction,times,type Rational as Q} from './polynomial.ts';
import {difference,encode,divide,one,zero} from './roots.ts';

export type Chart='world'|'tetrahedron';

// The affine weight is the last row of the frame matrix. Columns of a
// finite tetrahedral frame have world W=1. Keep the caller's arithmetic
// (exact polynomials, intervals or numerical samples) when taking the sum.
export function affineWeight<T>(chart:Chart,components:readonly T[],sum:(values:readonly T[])=>T):T{
  return chart==='world'?components[3]:sum(components);
}

// Both an ordered point selection and a tetrahedron use the same kernel
// validation, including before a purely numerical preview.
export function checkedFrame(inputs:readonly GeometryValue[],kernel:KernelPort){
  const points=inputs.flatMap(x=>x.kind==='point'?[x.coordinates!]:x.points);
  compute(kernel,{protocolVersion:1,op:'construct',tool:'Frame',points});
  return points;
}

export function displayVertices(points:readonly HomogeneousInput[],kernel:KernelPort){
  return points.map(point=>{
    const reply=kernel.evaluate({protocolVersion:1,op:'display-point',point});
    if(reply.status!=='approximate')throw new Error('无法显示标架顶点');
    return (reply.value as {coordinates:number[]}).coordinates;
  });
}

// The exact polynomial algorithms use Q. Do not use a display approximation
// of an algebraic or complex vertex to manufacture a rational basis.
export function rationalScalar(x:ExactComplexInput):Q{
  const s=typeof x==='string'?x:x[0];
  if((typeof x!=='string'&&x[1]!=='0')||!/^[-+]?\d+(?:\/\d+)?$/.test(s))throw new Error('高次求交当前要求有理实系数和有理实标架');
  return coefficient(s);
}
export function normalized(v:HomogeneousInput){
  const a=v.map(rationalScalar),w=a[3];
  if(!a.some(x=>x[0]))throw new Error('齐次坐标不能全为零');
  return w[0]?a.map(x=>divide(x,w)):a;
}
export function frameMatrix(frame:readonly HomogeneousInput[]){
  const vertices=frame.map(normalized);
  if(vertices.length!==4||vertices.some(v=>!v[3][0]))throw new Error('标架需要四个有限实点');
  return vertices.map((_,i)=>vertices.map(v=>v[i]));
}
export function inverseFrame(frame:readonly HomogeneousInput[]){
  const h=frameMatrix(frame);
  const m=h.map((r,i)=>[...r,...r.map((_,j)=>i===j?one:zero)]);
  for(let i=0;i<4;i++){
    const pivot=m.findIndex((r,k)=>k>=i&&r[i][0]!==0n);
    if(pivot<0)throw new Error('四个顶点共面');
    [m[i],m[pivot]]=[m[pivot],m[i]];
    m[i]=m[i].map(x=>divide(x,m[i][i]));
    for(let k=0;k<4;k++)if(i!==k)m[k]=m[k].map((x,j)=>difference(x,times(m[k][i],m[i][j])));
  }
  return m.map(r=>r.slice(4));
}

// For display and numerical picking only. This fraction cannot be used
// as evidence that an algebraic coordinate is rational.
export function displayFraction(x:number){
  if(!Number.isFinite(x))throw new Error('数值超出显示范围');
  const [a,n]=x.toExponential(15).split('e'),k=Number(n)-15;
  const integer=BigInt(a.replace('.',''));
  return encode(fraction(integer*10n**BigInt(Math.max(k,0)),10n**BigInt(Math.max(-k,0))));
}

// Only contouring and approximate picking may request this view. The
// defining equation retains the original exact homogeneous columns.
export function displayEquation(e:Equation,kernel?:KernelPort):Equation{
  if(!e.frame||!kernel)return e;
  try{e.frame.forEach(p=>p.forEach(rationalScalar));return e;}
  catch{
    const frame=displayVertices(e.frame,kernel).map(([x,y,z]):HomogeneousInput=>[displayFraction(x),displayFraction(y),displayFraction(z),'1']);
    return {...e,frame};
  }
}
