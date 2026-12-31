import {mathLimits} from '@projective3d/contracts';
import {certifiedBasis,certifiedNormalForm,discriminant,type Polynomial as P,type Ring} from '@projective3d/library';
import {isClassical,polynomialValue,ringOf,ringText,showForms,type Classical,type Evidence} from './classicalTypes.ts';
import {named,requireArgs,verdict,type Resolve} from './extendedCommon.ts';
import type {AlgebraValue} from './types.ts';

const arity=new Map([
  ['GroebnerBasis',1],['NormalForm',2],['IdealContains',2],['SameIdeal',2],['Resultant',3],['Discriminant',2]
]);

function sameRing(source:Classical,other:AlgebraValue|undefined,kind:string){
  if(!isClassical(other)||other.kind!==kind)throw new Error('请选择同一母环中的'+
    (kind==='ideal'?'理想':kind==='groebnerBasis'?'Gröbner 基':'多项式'));
  if(!source.space.id||source.space.id!==other.space.id)throw new Error('母环不同, 请先显式换环');
  return other;
}

// Keep generator indices stable even for empty and duplicate inputs.
function identity(r:Ring,target:P,factors:P[],remainder?:P){
  const parts=factors.flatMap((c,i)=>c.size?['('+r.print(c)+')*f_'+(i+1)]:[]);
  if(remainder?.size)parts.push('('+r.print(remainder)+')');
  return r.print(target)+' = '+(parts.join(' + ')||'0');
}

function ordered(r:Ring,forms:P[]):Evidence[]{
  return [{label:'单项式序',value:r.monomialOrder+', '+r.names.join(' > ')},
    ...forms.map((f,i)=>({label:'f_'+(i+1),value:r.print(f)}))];
}

function inclusion(r:Ring,forms:P[],basis:P[]){
  const remainders=forms.map(p=>r.divide(p,basis).r);
  return {included:remainders.every(p=>!p.size),text:'['+remainders.map(p=>r.print(p)).join(', ')+']'};
}

// t-leading coefficients belong to the coefficient subring, independently
// of the order used to print the multivariate polynomial.
function degreeEvidence(r:Ring,p:P,index:number,label:string):Evidence[]{
  if(!p.size)throw new Error('零多项式没有确定的次数与首项系数');
  const n=Math.max(...Array.from(p.values(),t=>t.powers[index]));
  const lc:P=new Map();
  for(const t of p.values())if(t.powers[index]===n){
    const powers=t.powers.slice();
    powers[index]=0;
    r.append(lc,powers,t.value);
  }
  return [{label,value:r.print(p)},{label:label+' 次数',value:String(n)},
    {label:label+' 首项系数',value:r.print(lc)}];
}

export function basisOperation(id:string,source:Classical,args:string[],resolve:Resolve):AlgebraValue|undefined{
  const count=arity.get(id);
  if(!count)return;
  requireArgs(id,args,count);
  const ideal=['GroebnerBasis','IdealContains','SameIdeal'].includes(id);
  if(!isClassical(source)||source.kind!==(ideal?'ideal':'ringPolynomial'))
    throw new Error(ideal?'请选择多元多项式理想':'请选择多元多项式');
  const {space,forms}=source;
  if(space.quotient)throw new Error('请在原多项式环中计算, 商环代表不唯一');
  const r=ringOf(source);
  const other=(kind:string)=>sameRing(source,resolve(args[1]),kind);
  if(id==='GroebnerBasis'){
    const certificate=certifiedBasis(r,forms),{basis,combinations}=certificate;
    const evidence=ordered(r,forms);
    basis.forEach((p,i)=>evidence.push({label:'乘回 '+(i+1),value:identity(r,p,combinations[i])}));
    evidence.push({label:'复核',value:'首一且不可互约, 原生成元和全部 S 多项式的余式均为 0'});
    return {kind:'groebnerBasis',classical:true,space,forms,certificate,evidence,
      display:showForms(r,basis),detail:ringText(space)+' 的约化 Gröbner 基'};
  }
  if(id==='SameIdeal'){
    const right=other('ideal').forms;
    const a=certifiedBasis(r,forms),b=certifiedBasis(r,right);
    const ab=inclusion(r,forms,b.basis),ba=inclusion(r,right,a.basis);
    return {...verdict(ab.included&&ba.included,'按两组生成元双向约化'),classical:true,evidence:[
      {label:'单项式序',value:r.monomialOrder},{label:'左侧约化基',value:showForms(r,a.basis)},
      {label:'右侧约化基',value:showForms(r,b.basis)},{label:'左式对右基的余式',value:ab.text},
      {label:'右式对左基的余式',value:ba.text}]};
  }
  if(id==='NormalForm'||id==='IdealContains'){
    const normal=id==='NormalForm',input=normal?other('groebnerBasis'):source;
    const certificate=normal?input.certificate:certifiedBasis(r,forms);
    if(!certificate)throw new Error('缺少 Gröbner 基证据');
    let f=forms[0];
    if(!normal){
      // A bare indeterminate takes precedence over a namesake worksheet row.
      const v=r.names.includes(args[1])?undefined:named(args[1],resolve);
      f=v?sameRing(source,v,'ringPolynomial').forms[0]:r.parse(args[1]);
    }
    const {remainder,factors}=certifiedNormalForm(r,input.forms,certificate,f);
    const evidence=[...ordered(r,input.forms),{label:'约化基',value:showForms(r,certificate.basis)},
      {label:'余式',value:r.print(remainder)},{label:'乘回',value:identity(r,f,factors,remainder)}];
    const result=normal?polynomialValue(r,source,remainder):verdict(!remainder.size,'按约化 Gröbner 基判定');
    return {...result,classical:true,evidence};
  }
  const t=args[count-1],index=r.names.indexOf(t);
  if(index<0)throw new Error('主变量不属于当前环');
  const names=r.names.filter((_,i)=>i!==index),f=forms[0];
  const evidence:Evidence[]=[{label:'主变量',value:t},
    {label:'系数环',value:names.length?'ℚ['+names.join(', ')+']':'ℚ'},...degreeEvidence(r,f,index,'f')];
  function record(sequence:P[]){
    let length=0;
    for(const [j,p] of sequence.entries()){
      const value=r.print(p);
      length+=value.length;
      if(length>mathLimits.requestBytes/2)throw new Error('子结式序列显示超出预算');
      evidence.push({label:'子结式 S_'+j,value});
    }
  }
  let result:P;
  if(id==='Resultant'){
    const g=other('ringPolynomial').forms[0];
    evidence.push(...degreeEvidence(r,g,index,'g'));
    const sequence=r.subresultants(f,g,index);
    result=sequence[0];
    record(sequence);
  }else{
    result=discriminant(r,f,index,{extended:true,record});
    evidence.push({label:'复核',value:'原式与导数的结式已按次数定号, 并经首项系数整除校验'});
  }
  evidence.push({label:'专化',value:'首项系数为 0 时可能降次, 须代回原式复核'});
  return {...polynomialValue(r,source,result),evidence};
}
