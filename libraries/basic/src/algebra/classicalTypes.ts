import {mathLimits,type Equation,type HomogeneousInput} from '@projective3d/contracts';
import {Ring,coefficient,encode,type Polynomial as P,type BasisCertificate} from '@projective3d/library';
import type {AlgebraValue} from './types.ts';

export type Space={
  id:string; names:string[]; order:'lex'|'grevlex'; quotient?:P[];
  frame?:readonly HomogeneousInput[]; frameId?:string;
};
export type Evidence={label:string;value:string};
export interface Classical extends AlgebraValue{
  space:Space;
  forms:P[];
  certificate?:BasisCertificate;
  guards?:P[];
  origin?:{space:Space;forms:P[];retained:number[];guards:P[]};
  evidence?:Evidence[];
}

export const isClassical=(v?:AlgebraValue):v is Classical=>!!v?.space&&Array.isArray(v.forms)&&v.classical===true;
export function ringOf(v:Pick<Classical,'space'>){
  return new Ring(v.space.names,v.space.order==='grevlex'?'grevlex':undefined);
}
export function ringText(space:Space){return 'ℚ['+space.names.join(', ')+']';}
export function polynomialValue(r:Ring,source:Classical,p:P):Classical{
  const {space}=source;
  const f=space.quotient?r.divide(p,space.quotient).r:p;
  return {kind:'ringPolynomial',classical:true,space,forms:[f],display:r.print(f),
    detail:space.quotient?'商环正规形':ringText(space)};
}
export function showForms(r:Ring,forms:P[]){
  return '⟨'+(forms.length?forms.map(p=>r.print(p)).join(', '):'0')+'⟩';
}
export function equationForm(r:Ring,e:Equation){
  if(!Number.isInteger(e.degree)||e.degree<1||e.degree>64||!e.terms.length)throw new Error('需要非零的齐次方程');
  const f:P=new Map();
  for(const t of e.terms){
    if(t.powers.length!==r.names.length||t.powers.some(n=>!Number.isSafeInteger(n)||n<0)||
      t.powers.reduce((s,n)=>s+n,0)!==e.degree)throw new Error('齐次方程的次数或坐标无效');
    if(t.coefficient.length>mathLimits.scalar||!/^-?\d+(?:\/[1-9]\d*)?$/.test(t.coefficient))
      throw new Error('几何系数需为精确有理数');
    r.append(f,[...t.powers],coefficient(t.coefficient));
  }
  if(!f.size)throw new Error('几何方程不能恒为零');
  return f;
}
function asEquation(p:P,space:Space):Equation{
  const terms=[...p.values()].map(t=>({powers:t.powers,coefficient:encode(t.value)}));
  const degree=terms[0].powers.reduce((s,k)=>s+k,0);
  return {terms,degree,...space.frame&&{frame:space.frame}};
}
export function setValue(space:Space,forms:P[],projective:boolean,original?:Equation[]):Classical{
  const r=ringOf({space});
  const generators=projective&&space.names.length===4?forms.filter(p=>p.size).map(f=>asEquation(f,space)):undefined;
  return {kind:projective?'projectiveSet':'affineSet',classical:true,space,forms,
    display:'V('+forms.map(f=>r.print(f)).join(', ')+')',detail:(projective?'射影':'仿射')+'零集',
    ...generators&&{equations:original??generators,generators},...space.frame&&{frame:space.frame,frameId:space.frameId}};
}
// Drawing inputs are already homogeneous. Keep their exact unsaturated
// equations. Only operations that need an ideal run saturation in the worker.
export function geometrySet(equations:Equation[],frameId?:string):Classical{
  if(!equations.length)throw new Error('没有可用的精确方程');
  const frame=equations[0].frame;
  if(equations.some(e=>JSON.stringify(e.frame)!==JSON.stringify(frame)))throw new Error('几何方程的标架不同');
  const r=new Ring([...'xyzw']);
  const space:Space={id:'geometry/'+(frameId??JSON.stringify(frame)??'world'),names:r.names,order:'lex',frame,frameId};
  return setValue(space,equations.map(e=>equationForm(r,e)),true,equations);
}
