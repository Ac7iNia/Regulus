import {Ring,constant,leading} from './ideal.ts';
import {accepts,constraints,readConstraint,type Constraint,type Relation} from './research-domain.ts';
import {intervals} from './research-interval.ts';
import {affine,affineConditions,linearFeasibility} from './research-affine.ts';
import {graphSection,liftSection,pullback,rationalSection} from './research-section.ts';
import {quadraticFeasibility} from './research-quadratic.ts';
import {finiteFeasibility} from './research-finite.ts';
import {fixedSquares} from './research-squares.ts';
import {fiberConditions,fiberDecision} from './research-fiber.ts';
import {realCertificate,sparseWitness} from './research-positivity.ts';
import {realEvidence,worldPoint,fixedWitness,type Evidence} from './research-proof.ts';
import {encode} from './roots.ts';
import type {StudyReport} from './research.ts';
import type {Rational as Q} from './polynomial.ts';

export type Decision=(
  |{kind:'example';lines:string[];witness:string[];sample?:Q[];coordinates?:string[];isolation?:string[]}
  |{kind:'excluded';lines:string[]}
  |{kind:'unknown';lines:string[]})&{chart?:Evidence;signs?:bigint[];steps?:string[];samples?:StudyReport['samples']};

export const opposite:Record<Relation,Relation>={'=':'!=','!=':'=','<':'>=','>':'<=','<=':'>','>=':'<'};

export function decide(r:Ring,rows:Constraint[],budget:{remaining:number;collect?:boolean}={remaining:64}):Decision{
  const result=basicDecision(r,rows,budget);
  if(result.kind==='unknown'&&r.names.length===2&&budget.remaining>0){
    try{return fiberDecision(r,rows)??result;}
    catch(e){return {kind:'unknown',lines:[...result.lines,(e as Error).message]};}
  }
  return result;
}
function basicDecision(r:Ring,rows:Constraint[],budget:{remaining:number;collect?:boolean}):Decision{
  try{
    if(--budget.remaining<0)throw new Error('实数分支检查超出预算');
    const next=(ring:Ring,conditions:Constraint[])=>decide(ring,conditions,budget);
    if(r.names.length===1){
      const {kind,lines,witness,sample,chart,signs,samples,isolation}=intervals(r,rows,budget.collect);
      return {kind,lines,witness,sample:sample?[sample]:undefined,chart,signs,samples,isolation};
    }
    const impossible=rows.find(({p,op})=>constant(p)&&!accepts(op,p.size?leading(p).value[0]:0n));
    if(impossible)return {kind:'excluded',lines:[r.print(impossible.p)+' '+impossible.op+' 0','常数条件矛盾']};
    if(rows.every(c=>affine(c.p)))return linearFeasibility(r,rows);
    const fixed=fixedSquares(r,rows);
    if(fixed)return fixed;
    const section=graphSection(r,rows);
    if(section)return liftSection(r,rows,section,next(section.ring,pullback(section,rows)));
    const quadratic=quadraticFeasibility(r,rows,next);
    if(quadratic)return quadratic;
    const finite=finiteFeasibility(r,rows);
    if(finite)return finite;
    const rational=rationalSection(r,rows,next);
    if(rational)return rational;
    return {kind:'unknown',lines:['多变量系统尚未获得实可行性证书']};
  }catch(e){return {kind:'unknown',lines:[(e as Error).message]};}
}

type RealMode='verify'|'conditions'|'search'|'real';
export function realStudy(mode:RealMode,r:Ring,lines:string[],target:string):StudyReport{
  const {rows,excluded}=constraints(r,lines);
  const goal=mode==='verify'||mode==='conditions'?readConstraint(r,target):undefined;
  function check(input:Constraint[]){
    const result=decide(r,input,{remaining:64,collect:mode==='real'&&r.names.length===1});
    return result.kind==='unknown'?sparseWitness(r,input)??result:result;
  }
  const premise=check(rows);
  if(premise.kind==='excluded')return {summary:goal?'前提没有实数实例':'没有实数解',lines:[...premise.lines,...excluded],
    evidence:realEvidence('前提',r,rows,premise)};
  if(!goal){
    if(premise.kind==='unknown')return {summary:'实数可行性未决',lines:[...premise.lines,...excluded],
      evidence:realEvidence('前提',r,rows,premise)};
    const evidence=realEvidence('实例',r,rows,premise);
    const values=premise.sample?.map(encode)??premise.coordinates;
    const points=worldPoint(r,'example',values);
    const witness=fixedWitness(r,'example',values,premise.isolation);
    if(mode==='real'){
      const samples=premise.samples;
      if(samples)evidence.push({title:'各段的有理实例',lines:[],table:{
        headers:['解集分段',r.names[0]],rows:samples.map(s=>[s.range,s.kind==='rational'?s.value:
          s.kind==='irrational'?'孤立无理数':'孤立点有理性未决'])}});
      return {summary:r.names.length===1?'实数解集':'前提有实数解',lines:[...premise.lines,...excluded],evidence,points,samples,witness};
    }
    return {summary:premise.sample?'已核对的有理实例':'精确实代数实例',lines:[...premise.witness,...excluded],evidence,points,witness};
  }
  const guards=goal.poles.map(p=>({p,op:'!=' as const}));
  const conditions=[...new Set([...excluded,...goal.poles.map(p=>r.print(p)+' ≠ 0')])];
  const domain=[...rows,...guards];
  const defined=guards.length?check(domain):premise;
  if(defined.kind==='excluded')return {
    summary:premise.kind==='example'?'待证关系在实数前提下处处无定义':'在待证目标有定义的范围内未找到实数实例, 前提是否可行尚不确定',
    lines:[...defined.lines,...conditions],evidence:[...realEvidence('前提',r,rows,premise),...realEvidence('定义域',r,domain,defined)]};
  const refutation=[...domain,{p:goal.row.p,op:opposite[goal.row.op]}];
  if(mode==='conditions'&&r.names.length>1&&refutation.every(c=>affine(c.p))){
    try{
      const sets=affineConditions(r,domain,refutation);
      return {summary:'有可用实例且待证关系恒成立的实参数范围',
        lines:[sets.valid,'可用实例的参数范围',sets.domain,'存在反例的参数范围',sets.counter,...conditions]};
    }catch(e){return {summary:'实参数范围未决',lines:[(e as Error).message,...conditions]};}
  }
  if(mode==='conditions'&&r.names.length===2){
    try{
      const report=fiberConditions(r,domain,refutation);
      if(report)return {...report,lines:[...report.lines,...conditions]};
    }catch(e){return {summary:'实参数范围未决',lines:[(e as Error).message,...conditions]};}
  }
  const counter=check(refutation);
  const proof=counter.kind!=='example'&&mode==='verify'?realCertificate(r,domain,goal.row):undefined;
  if(counter.kind==='excluded'||proof){
    const summary=defined.kind==='example'?'实数域已证明, 在给定定义域内成立':'定义域内无实数反例, 前提可行性未决';
    return {summary,evidence:[...(proof?[proof]:[]),...realEvidence('前提与定义域',r,domain,defined),
      ...(counter.kind==='excluded'?realEvidence('反例',r,refutation,counter):[])],
      lines:[...conditions,...(r.names.length===1?['成立范围',...defined.lines]:
      [...(defined.kind==='example'?['满足前提的实例',...defined.witness]:[]),
        ...(counter.kind==='excluded'?['反例系统',...counter.lines]:[])])]};
  }
  if(mode==='conditions'&&r.names.length===1){
    const holds=decide(r,[...domain,goal.row]);
    if(holds.kind!=='unknown')return {summary:holds.kind==='example'?'前提下待证关系成立的全部实数范围':'前提下没有满足待证关系的实数',
      lines:[...holds.lines,...conditions],evidence:realEvidence('成立范围',r,[...domain,goal.row],holds)};
  }
  if(counter.kind==='example')return {summary:counter.sample?'有理反例':'精确实代数反例',
    witness:fixedWitness(r,'counter',counter.sample?.map(encode)??counter.coordinates,counter.isolation),
    points:worldPoint(r,'counter',counter.sample?.map(encode)??counter.coordinates),
    lines:[...counter.witness,...conditions,...(mode==='conditions'?['尚未推出完整的参数范围']:[])],
    evidence:realEvidence('反例',r,refutation,counter)};
  return {summary:'实数命题未决',lines:[...counter.lines,...conditions],evidence:realEvidence('反例',r,refutation,counter)};
}
