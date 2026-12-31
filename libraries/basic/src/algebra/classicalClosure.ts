import type {HomogeneousInput} from '@projective3d/contracts';
import {affineChart,certifiedBasis,changeVariables,eliminateIdeal,intersectIdeals,projectiveClosure,
  reframeIdeal,Ring,saturateIdeal,type EliminationStep,type Polynomial as P} from '@projective3d/library';
import {isClassical,polynomialValue,ringOf,setValue,showForms,type Classical,type Evidence,type Space} from './classicalTypes.ts';
import {named,requireArgs,sequence,verdict,type Resolve} from './extendedCommon.ts';
import type {AlgebraValue} from './types.ts';

type Chart={space:Space;linear:P;pivot:number};
type Frame={frame?:readonly HomogeneousInput[];frameId?:string};
function targetFrame(name:string|undefined,space:Space,resolve:Resolve):Frame{
  if(name===undefined)return {frame:space.frame,frameId:space.frameId};
  if(name==='world')return {};
  const t=resolve(name);
  if(t?.kind!=='coordinateFrame'||!Array.isArray(t.frame)||typeof t.frameId!=='string')
    throw new Error('需要已拉入的四面体标架');
  return {frame:t.frame,frameId:t.frameId};
}
function derived(space:Space,r:Ring,key:string,frame:Frame={}):Space{
  // An elimination subring belongs to a specific source ring. Names alone
  // cannot identify it. Frame motion must not change a bound ring's ID.
  const base=frame.frameId??JSON.stringify(frame.frame)??'world';
  return {id:space.id+'/'+key+'/'+r.names.join(',')+'/'+base,names:r.names,order:r.monomialOrder,...frame};
}
function ideal(space:Space,r:Ring,forms:P[],detail:string,evidence:Evidence[]):Classical{
  return {kind:'ideal',classical:true,space,forms,display:showForms(r,forms),detail,evidence};
}
function proof(steps:EliminationStep[]):Evidence[]{
  return steps.map(({names,drop,certificate},i)=>({
    label:'消元 '+(i+1),value:'lex('+names.join(', ')+'), 消去 '+names.slice(0,drop).join(', ')+
      ', 已核验基 '+showForms(new Ring(names),certificate.basis)
  }));
}
function domain(r:Ring,forms:P[],guards:P[]):Evidence[]{
  const entries=[{label:'原方程',value:showForms(r,forms)}];
  for(const p of guards)entries.push({label:'原分母',value:r.print(p)+' ≠ 0'});
  return entries;
}
function transport(r:Ring,forms:P[],old:Frame,target:Frame){
  const axes=r.names.map((_,i)=>r.variable(i));
  const image=reframeIdeal(r,[...forms,...axes],old.frame,target.frame);
  const evidence=image.slice(forms.length).map((p,i)=>({label:'原坐标 '+r.names[i],value:r.print(p)}));
  return {forms:image.slice(0,forms.length),evidence};
}
// Every denominator must be nonzero. Keep individual factors to avoid
// raising the degree and to distinguish this from an ideal of guards.
function guarded(r:Ring,forms:P[],guards:P[],steps:EliminationStep[]){
  for(const g of guards)forms=saturateIdeal(r,forms,[g],steps);
  return forms;
}
function preimage(source:Classical,coordinates:string[]){
  const origin=source.origin;
  if(!origin||source.kind!=='ideal')throw new Error('原像查询需要消元理想');
  if(coordinates.length!==origin.retained.length)throw new Error('点的坐标数须与保留变量数一致');
  const r=new Ring(origin.space.names,origin.space.order),steps:EliminationStep[]=[];
  const constraints=coordinates.map((s,i)=>{
    if(!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:\s*\/\s*[+-]?\d+)?$/.test(s.trim()))
      throw new Error('原像查询需要有理坐标');
    return r.sub(r.variable(origin.retained[i]),r.parse(s));
  });
  // Restrict the original fibre BEFORE taking its closure. Over C a
  // nonempty open fibre is equivalent to a proper saturated ideal.
  const equations=guarded(r,[...origin.forms,...constraints],origin.guards,steps);
  const basis=certifiedBasis(r,equations).basis;
  const exists=!!r.divide(r.scalar(),basis).r.size;
  return {...verdict(exists,exists?'复数域上原像非空':'合法定义域内无原像'),classical:true,
    evidence:[...domain(r,origin.forms,origin.guards),{label:'坐标约束',value:showForms(r,constraints)},
      ...proof(steps),{label:'纤维理想的基',value:showForms(r,basis)}]};
}
function changeRing(source:Classical,target:AlgebraValue|undefined,expressions:string[]){
  if(!isClassical(target)||target.kind!=='ring')throw new Error('需要多元目标环');
  if(!['ideal','ringPolynomial'].includes(source.kind))throw new Error('换环需要多项式或理想');
  if(source.kind==='ideal'&&target.space.quotient)
    throw new Error('理想换环需要原多项式环, 请将商环关系一并列入生成元');
  const r=ringOf(source),q=ringOf(target),images=expressions.map(s=>q.parse(s));
  const map=(forms:P[])=>changeVariables(r,forms,q,images).map(p=>
    target.space.quotient?q.divide(p,target.space.quotient).r:p);
  if(map(source.space.quotient??[]).some(p=>p.size))throw new Error('变量替换不满足源商环关系');
  const forms=map(source.forms),guards=map(source.guards??[]);
  const evidence=images.map((p,i)=>({label:r.names[i],value:q.print(p)}));
  const result=source.kind==='ringPolynomial'?polynomialValue(q,target,forms[0]):
    ideal(target.space,q,forms,'显式换环',evidence);
  return {...result,guards,evidence};
}
function closure(source:Classical,names:string[],target:Frame):Classical{
  if(source.kind!=='ideal'&&source.kind!=='affineSet')throw new Error('射影闭包需要仿射理想或仿射零集');
  const r=ringOf(source),steps:EliminationStep[]=[],guards=source.guards??[];
  const chart=source.chart as Chart|undefined;
  const old=chart?.space??source.space;
  if((target.frame||old.frame)&&names.length!==4)throw new Error('四面体标架需要四个齐次坐标');
  if(chart&&names.length!==old.names.length)throw new Error('恢复射影图需要完整齐次坐标');
  let affine=r,forms=source.forms,denominators=guards;
  if(names.length===r.names.length){
    const h=old.frame?r.parse(r.names.join('+')):r.variable(r.names.length-1);
    const a=affineChart(r,[...forms,...guards],h);
    affine=a.ring;
    denominators=a.forms.slice(forms.length);
    forms=a.forms.slice(0,forms.length);
  }
  const input=guarded(affine,forms,denominators,steps);
  const result=projectiveClosure(affine,input,names,!!old.frame&&!chart,steps);
  const q=result.ring;
  const weight=chart?q.print(chart.linear):old.frame?names.join('+'):names.at(-1)!;
  const evidence:Evidence[]=[];
  if(source.origin){
    const {space,forms,guards}=source.origin;
    evidence.push(...domain(new Ring(space.names,space.order),forms,guards),
      {label:'投影闭包',value:showForms(r,source.forms)});
  }else evidence.push(...domain(r,source.forms,guards));
  evidence.push({label:'原图齐次化',value:weight+' ≠ 0'});
  let output=result.forms;
  // For a general chart l=1, the extra homogenising coordinate denotes l.
  // Restore the omitted axis in its original position before changing basis.
  if(chart){
    const axes=q.names.flatMap((_,i)=>i===chart.pivot?[]:[q.variable(i)]);
    output=changeVariables(q,output,q,[...axes,chart.linear]);
  }
  if(old.frame!==target.frame){
    const changed=transport(q,output,old,target);
    output=changed.forms;
    evidence.push(...changed.evidence);
    // A projective change transports the original open set. For finite
    // frames its weight is w or the sum of the four barycentric axes.
    if(!chart){
      const weight=target.frame?q.parse(q.names.join('+')):q.variable(3);
      output=saturateIdeal(q,output,[weight],steps);
    }
  }
  const space=derived(old,q,'closure',target);
  evidence.push(...proof(steps));
  if(target.frame)evidence.push({label:'目标重心标架',value:names.join('+')+' ≠ 0 为有限图'});
  return {...setValue(space,output,true),detail:'射影闭包',evidence};
}

const commands=new Set(['Eliminate','HasPreimage','Saturate','IdealIntersection','ProjectiveClosure',
  'AffineChart','Reframe','ChangeRing']);
export function closureOperation(id:string,source:Classical,args:string[],resolve:Resolve):AlgebraValue|undefined{
  if(!commands.has(id))return;
  requireArgs(id,args,id==='ChangeRing'||id==='ProjectiveClosure'&&args.length===3?3:2);
  const r=ringOf(source),space=source.space,key=args[1],steps:EliminationStep[]=[];
  if(id==='ChangeRing')return changeRing(source,resolve(key),sequence(args[2]));
  if(space.quotient)throw new Error('此操作需要多项式环, 请先提升商环关系');
  if(id==='HasPreimage')return preimage(source,sequence(key));
  if(id==='ProjectiveClosure')return closure(source,sequence(key),targetFrame(args[2],space,resolve));
  if(id==='AffineChart'||id==='Reframe'){
    if(source.kind!=='projectiveSet')throw new Error('需要射影零集');
    if(id==='Reframe'){
      const target=targetFrame(key,space,resolve);
      const {forms,evidence}=transport(r,source.forms,space,target);
      return {...setValue(derived(space,r,'reframe',target),forms,true),
        evidence:[{label:'原方程',value:showForms(r,source.forms)},...evidence]};
    }
    const linear=r.parse(key),a=affineChart(r,source.forms,linear);
    const local=derived(space,a.ring,'chart/'+r.print(linear),{frame:space.frame,frameId:space.frameId});
    return {...setValue(local,a.forms,false),chart:{space,linear,pivot:a.pivot},
      evidence:[{label:'仿射片',value:r.print(linear)+' = 1'},{label:'消去坐标',value:r.names[a.pivot]}]};
  }
  if(source.kind!=='ideal')throw new Error('需要多元理想');
  const guards=source.guards??[],forms=guarded(r,source.forms,guards,steps);
  const original=domain(r,source.forms,guards);
  if(id==='Eliminate'){
    const indices=sequence(key).map(name=>r.names.indexOf(name));
    const result=eliminateIdeal(r,forms,indices,steps);
    const retained=r.names.flatMap((_,i)=>indices.includes(i)?[]:[source.origin?.retained[i]??i]);
    const origin=source.origin?{...source.origin,retained}:{space,forms:source.forms,guards,retained};
    const subring=derived(space,result.ring,'subring');
    return {...ideal(subring,result.ring,result.forms,'投影的 Zariski 闭包',[...original,...proof(steps)]),origin};
  }
  const other=r.names.includes(key)?undefined:named(key,resolve);
  if(other&&(!isClassical(other)||space.id!==other.space.id))throw new Error('两个对象的母环不同');
  if(id==='IdealIntersection'){
    if(!other||other.kind!=='ideal')throw new Error('求交需要同一母环中的两个理想');
    const right=guarded(r,other.forms,other.guards??[],steps);
    const intersection=intersectIdeals(r,forms,right,steps);
    return ideal(space,r,intersection,'理想交',[...original,{label:'第二理想',value:showForms(r,right)},...proof(steps)]);
  }
  if(other&&!['ideal','ringPolynomial'].includes(other.kind))throw new Error('饱和需要多项式或理想');
  const divisors=other?guarded(r,other.forms,other.guards??[],steps):[r.parse(key)];
  const saturated=saturateIdeal(r,forms,divisors,steps);
  return ideal(space,r,saturated,'饱和理想',[...original,{label:'饱和因子理想',value:showForms(r,divisors)},...proof(steps)]);
}
