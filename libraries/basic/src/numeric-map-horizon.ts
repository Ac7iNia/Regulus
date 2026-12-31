import type {ConstructionDefinition,ExactComplexInput,GeometryValue,KernelPort} from '@projective3d/contracts';
import {quantities} from './quantities.ts';

// The evaluator wraps values with their certificate. Key facts by the
// actual carrier, never by a persistent node id or rounded coordinates.
export const sphereCenters=new WeakMap<object,GeometryValue>();
type Radius={literal?:string;expression?:string;refs:readonly GeometryValue[]};
const radii=new WeakMap<object,Radius>();
export function recordSphere(ball:object,center:GeometryValue,d:ConstructionDefinition,refs:readonly GeometryValue[]){
  sphereCenters.set(ball,center);
  // A direct numerical probe can lack a graph definition. Keep its
  // checked center but never infer equality from an unbound radius.
  if(d.tool.name==='SphereRadius'&&d.inputs?.length===1+refs.length)
    radii.set(ball,{literal:d.parameters.scalars?.[0],expression:d.parameters.expressions?.[0],refs});
}
export function equalRadii(a:GeometryValue,b:GeometryValue,kernel:KernelPort){
  const r=a.previewBall&&radii.get(a.previewBall),s=b.previewBall&&radii.get(b.previewBall);
  if(r?.expression||s?.expression)return !!r&&!!s&&r.expression===s.expression&&
    r.refs.length===s.refs.length&&r.refs.every((v,i)=>v===s.refs[i]);
  const q=quantities(kernel,[]);
  function squared(v:GeometryValue,source?:Radius){
    if(!v.approximate&&v.radiusSquared){
      const r=v.radiusSquared;
      return typeof r==='string'?r:r[1]==='0'?r[0]:undefined;
    }
    if(!source?.literal)return;
    const x=q.evalNode({op:'literal',text:source.literal});
    return q.binary('*',x,x).exact;
  }
  const x=squared(a,r);
  return x!==undefined&&x===squared(b,s);
}
export const structuralZeros=new WeakMap<object,readonly boolean[]>();
export const exactZero=(x:ExactComplexInput)=>x==='0'||typeof x!=='string'&&x[0]==='0'&&x[1]==='0';

export const affineMaps=new WeakMap<object,boolean>();
export function isAffine(v:GeometryValue,bary:boolean,kernel:KernelPort){
  if(v.approximate)return !!v.previewMatrix&&affineMaps.get(v.previewMatrix)===bary;
  const m=(v.projectiveMap?.world??v.matrix)?.entries;
  if(!m||m.length!==4)return false;
  if(!bary)return m[3].slice(0,3).every(exactZero);
  // h=(1,1,1,1) is a left eigenvector iff all four column sums agree.
  const q=quantities(kernel,[]);
  const sums=m[0].map((_,j)=>m.map(r=>q.evalNode({op:'literal',text:typeof r[j]==='string'?r[j]:r[j][0]}))
    .reduce((a,b)=>q.binary('+',a,b)));
  return sums.every(x=>x.exact!==undefined&&x.exact===sums[0].exact);
}

export function knownZeros(v:GeometryValue){
  if(!v.approximate)return (v.coordinates??v.plucker??v.coefficients)?.map(exactZero);
  const carrier=v.previewFrame??v.previewPlucker??v.previewLineFamily;
  return carrier&&structuralZeros.get(carrier);
}
