import type {ConstructionDefinition,Equation,ExactComplexInput as Z,GeometryValue as Value,
  HomogeneousInput as Point,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {compute} from '@projective3d/library';
import {determinant4} from '../hessian-surface.ts';
import {axes,basis,equation,FormArithmetic,localCoordinates,pair,type Form} from '../singular-polynomial.ts';
import {previewSteiner,steinerChart} from './steiner-preview.ts';
import {previewQuartic} from './tet-quartics.ts';

type Evaluate=ToolSpecification['evaluate'];
const pairs=axes.flatMap(i=>axes.filter(j=>i<j).map(j=>[i,j]));
const zero=(z:Z)=>pair(z).every(x=>x==='0');
function real(z:Z){
  const [a,b]=pair(z);
  if(b!=='0')throw new Error('当前隐式曲面需要实系数方程');
  return a;
}

function quartic(build:(d:ConstructionDefinition,inputs:readonly Value[],ops:FormArithmetic)=>
  {surface:Equation;singularCandidates?:readonly Point[]},preview:NonNullable<ToolSpecification['resample']>=previewQuartic):Evaluate{
  return (d,inputs,kernel)=>{
    try{
      if(inputs.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
        throw new Error('四次曲面需要精确输入');
      const {surface,singularCandidates}=build(d,inputs,new FormArithmetic(kernel));
      if(!surface.terms.length)return {status:'invalid',reason:'方程恒零, 不能确定曲面'};

      return preview(d,{kind:'surface',points:[],equations:[surface],
        ...(singularCandidates&&{singularCandidates})},kernel);
    }catch(error){
      if(!(error instanceof Error))throw error;
      return {status:error instanceof RangeError?'invalid':'unsupported',reason:error.message};
    }
  };
}

// B(y) = sum y_i^2 - 2 sum_{i<j} y_i y_j. Steiner uses y_i = x_i/p_i,
// while the even part of the Desmic pencil uses y_i = x_i^2.
function symmetricForm(ops:FormArithmetic,degree:number,weights:string[]){
  const form:Form=new Map();
  for(const i of axes)for(const j of axes)if(i<=j){
    const powers=axes.map(k=>degree*(Number(i===k)+Number(j===k)));
    ops.accumulate(form,powers,ops.mul(i===j?'1':'-2',ops.mul(weights[i],weights[j])));
  }
  return form;
}

function steiner(_:ConstructionDefinition,[tetrahedron,p]:readonly Value[],ops:FormArithmetic){
  const frame=tetrahedron.points;
  const weights=localCoordinates(ops.kernel,p.coordinates!,frame).map(real);
  if(weights.includes('0'))throw new RangeError('三重点不能位于四面体的面所在平面上');
  const c=weights.map(x=>ops.real('1/('+x+')'));
  const b=symmetricForm(ops,1,c),form=ops.multiply(b,b);
  ops.accumulate(form,[1,1,1,1],c.reduce((v,x)=>ops.mul(v,x),'-64'));
  return {surface:steinerChart(equation(form,4,frame),weights)};
}
export const steinerQuartic=quartic(steiner,previewSteiner);

const desmicCache=new WeakMap<readonly Point[],Point[]>();
function desmicNodes(frame:readonly Point[],kernel:KernelPort){
  const cached=desmicCache.get(frame);
  if(cached)return cached;
  const nodes=pairs.flatMap(([i,j])=>['1','-1'].map(sign=>{
    const scalars=axes.map(k=>k===i?'1':k===j?sign:'0');
    return (compute(kernel,{protocolVersion:1,op:'construct',tool:'BaryPoint',points:frame,scalars}) as Value).coordinates!;
  }));
  desmicCache.set(frame,nodes);
  return nodes;
}

export const desmicQuartic=quartic((d,[tetrahedron],ops)=>{
  const frame=tetrahedron.points;
  if(d.parameters.scalars?.length!==1)throw new RangeError('需要一个实曲面束参数');
  const lambda=ops.real(d.parameters.scalars[0]),form=symmetricForm(ops,2,axes.map(()=>'1'));
  ops.accumulate(form,[1,1,1,1],lambda);
  // At either split member the singular locus contains lines. The list
  // of twelve isolated nodes is exhaustive only away from these values.
  const singularCandidates=lambda==='8'||lambda==='-8'?undefined:desmicNodes(frame,ops.kernel);
  return {surface:equation(form,4,frame),singularCandidates};
});

function matrix(kernel:KernelPort,tool:string,entries:Z[][]){
  const result=compute(kernel,{protocolVersion:1,op:'construct',tool,matrices:[{entries,dimension:0}]}) as Value;
  return result.matrix!.entries;
}

export const weddleQuartic=quartic((_,inputs,ops)=>{
  if(inputs.length!==6)throw new RangeError('需要六个射影点');
  const points=inputs.map(p=>localCoordinates(ops.kernel,p.coordinates!));
  // Move a possible conjugate pair to the last two slots, where its two
  // constraints can still produce a real basis of quadrics.
  const nonreal=(p:Point)=>p.some(z=>pair(z)[1]!=='0');
  points.sort((a,b)=>Number(nonreal(a))-Number(nonreal(b)));
  const base=points.slice(0,4);
  if(base.some(nonreal))throw new Error('Weddle 四次曲面需要至少四个实点');
  const rows=axes.map(i=>points.map(p=>p[i]));
  const reduced=matrix(ops.kernel,'MatrixRref',rows);
  // In [I | e f] the 15 maximal minors are 1, the eight coordinates
  // and the six pairwise minors of [e f], up to signs.
  const invalid='六点须互异且任意四点不共面';
  if(axes.some(i=>zero(reduced[i][i])||zero(reduced[i][4])||zero(reduced[i][5])))
    throw new RangeError(invalid);
  const frame=base.some(p=>zero(p[3]))?undefined:base;
  // The tetrahedral chart uses affine columns. If a column is ideal,
  // retain the projective basis and pull its linear forms back to world.
  const [e,f]=[4,5].map(j=>axes.map(i=>ops.complexProduct(pair(reduced[i][j]),pair(frame?base[i][3]:'1'))));
  for(const [i,j] of pairs){
    const u=ops.complexProduct(e[i],f[j]),v=ops.complexProduct(e[j],f[i]);
    if(u.every((x,k)=>ops.add(x,ops.mul('-1',v[k]))==='0'))throw new RangeError(invalid);
  }
  // Passing through the four coordinate points removes all square terms.
  // The two remaining conditions cut a four-dimensional kernel in six variables.
  const constraints=[e,f].map(p=>pairs.map(([i,j])=>ops.complexProduct(p[i],p[j])));
  const coefficients=matrix(ops.kernel,'MatrixKernel',constraints);
  if(coefficients[0].length!==4)throw new RangeError('六点不能确定四维二次型空间');
  const forms=frame?basis:matrix(ops.kernel,'MatrixInverse',rows.map(row=>row.slice(0,4)));
  const linear=forms.map(row=>{
    const x:Form=new Map();
    for(const i of axes)ops.accumulate(x,basis[i].map(Number),real(row[i]));
    return x;
  });
  const products=pairs.map(([i,j])=>ops.multiply(linear[i],linear[j]));
  const jacobian=axes.map(k=>{
    const q:Form=new Map();
    products.forEach((p,i)=>ops.combine(q,p.values(),real(coefficients[i][k])));
    return basis.map(direction=>ops.derivative(q,direction));
  });
  return {surface:equation(determinant4(jacobian,ops),4,frame),singularCandidates:points};
});
