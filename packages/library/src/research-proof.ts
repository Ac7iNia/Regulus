import {Ring,leading} from './ideal.ts';
import {divide,encode} from './roots.ts';
import {evaluatePolynomial} from './solutions.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import type {Constraint,Relation} from './research-domain.ts';
import type {Decision} from './research-real.ts';

export type Evidence={title:string;lines:string[];table?:{headers:string[];rows:string[][]}};
export type StudyPoint={kind:'example'|'counter'|'solution';xyz:string[]};
export type StudyWitness={kind:'example'|'counter';rows:string[]};
// Emit a conjunction defining the selected real embedding. Its replay
// always appends to the full original premises and checks the same goal.
// Never infer coordinates by parsing formatted result or approximation lines.
export function fixedWitness(r:Ring,kind:StudyWitness['kind'],values?:readonly string[],isolation?:string[]):StudyWitness|undefined{
  if(!values)return r.names.length===1&&isolation?{kind,rows:isolation}:undefined;
  if(values.length!==r.names.length)return;
  const rows:string[]=[];
  for(const [i,v] of values.entries()){
    if(v.length>120)return;
    const x=r.names[i];
    if(/^-?\d+(?:\/[1-9]\d*)?$/.test(v)){rows.push(x+'='+v);continue;}
    const root=/^(-?)sqrt\(([1-9]\d*(?:\/[1-9]\d*)?)\)$/.exec(v);
    if(!root)return;
    rows.push(x+'^2='+root[2],x+(root[1]?'<0':'>0'));
  }
  return {kind,rows};
}
export function worldPoint(r:Ring,kind:StudyPoint['kind'],values?:readonly string[]):StudyPoint[]{
  if(!values||values.length!==r.names.length)return [];
  const xyz=['x','y','z'].map(k=>values[r.names.indexOf(k)]);
  if(!xyz.every(s=>s&&s.length<=120&&/^-?(?:\d+(?:\/[1-9]\d*)?|sqrt\(\d+(?:\/[1-9]\d*)?\))$/.test(s)))return [];
  return [{kind,xyz}];
}
export const relationText:Record<Relation,string>={'=':'=','!=':'≠','>':'>','<':'<','>=':'≥','<=':'≤'};
export const signText=(x:bigint)=>x>0n?'+':x<0n?'−':'0';

export function realEvidence(title:string,r:Ring,rows:Constraint[],result:Decision):Evidence[]{
  const evidence:Evidence[]=[];
  if(result.steps?.length)evidence.push({title:title+'代入步骤',lines:result.steps});
  if(result.chart)evidence.push({...result.chart,title:title+'判号表'});
  if(result.kind==='example'&&rows.length&&(result.sample||result.signs)){
    const sample=result.sample;
    const lines=['按原定义域清分母. 有序比较使用分子与分母的乘积判号.',...result.witness];
    const table={headers:['检验式',sample?'精确值':'符号','要求'],rows:rows.map(({p,op},i)=>[
      r.print(p),sample?encode(evaluatePolynomial(p,sample)):signText(result.signs![i]),relationText[op]+' 0'
    ])};
    evidence.push({title:title+'逐式检查',lines,table});
  }
  return evidence;
}
const empty=():P=>new Map();
type Row={p:P;factors:P[]};

// Find a short expression in *the original equations*. Ordinary division
// often suffices. Otherwise use linear combinations of a bounded family of
// monomial multiples, retaining each row's provenance.
export function combination(r:Ring,eqs:P[],target:P):P[]|undefined{
  function verified(factors:P[]){
    const rebuilt=eqs.reduce((p,f,i)=>r.sum(p,r.mul(f,factors[i])),empty());
    if(r.sub(rebuilt,target).size)throw new Error('等式乘回校验失败');
    return factors;
  }
  if(!target.size)return verified(eqs.map(empty));
  const indices=eqs.flatMap((p,i)=>p.size?[i]:[]);
  if(!indices.length)return;
  const direct=r.divide(target,indices.map(i=>eqs[i]));
  if(!direct.r.size){
    const result=eqs.map(empty);
    indices.forEach((j,i)=>result[j]=direct.q[i]);
    return verified(result);
  }
  const pivot=new Map<string,Row>();
  function reduce(row:Row){
    while(row.p.size){
      const head=leading(row.p),key=head.powers.join(),other=pivot.get(key);
      if(!other)break;
      const q=divide(head.value,leading(other.p).value);
      row={p:r.sub(row.p,r.scale(other.p,q)),factors:row.factors.map((c,j)=>
        other.factors[j].size?r.sub(c,r.scale(other.factors[j],q)):c)};
    }
    return row;
  }
  const variables=r.names.map((_,i)=>i).filter(i=>[target,...eqs].some(p=>[...p.values()].some(t=>t.powers[i])));
  const exponents=r.names.map(()=>0);
  let budget=360;
  function enumerate(left:number,start:number):P[]|undefined{
    if(left){
      for(let i=start;i<variables.length;i++){
        const j=variables[i];
        exponents[j]++;const result=enumerate(left-1,i);exponents[j]--;
        if(result||budget<=0)return result;
      }
      return;
    }
    const multiplier=r.term(exponents.slice());
    for(const i of indices){
      if(--budget<0)return;
      const row=reduce({p:r.mul(eqs[i],multiplier),factors:eqs.map((_,j)=>j===i?multiplier:empty())});
      if(!row.p.size)continue;
      pivot.set(leading(row.p).powers.join(),row);
      const rem=reduce({p:target,factors:eqs.map(empty)});
      if(!rem.p.size)return verified(rem.factors.map(p=>r.scale(p,[-1n,1n])));
    }
  }
  for(let degree=0;degree<=4&&budget>0;degree++){
    const result=enumerate(degree,0);
    if(result)return result;
  }
}
export function substitutionEvidence(r:Ring,eqs:P[],guards:P[],x:Q[],goal?:P):Evidence{
  const show=(p:P)=>r.print(p)+' = '+encode(evaluatePolynomial(p,x));
  return {title:'逐式回代',lines:[...x.map((q,i)=>r.names[i]+' = '+encode(q)),
    ...(eqs.length?['等式左减右的分子',...eqs.map(show)]:[]),
    ...(guards.length?['非零条件',...guards.map(show)]:[]),
    ...(goal?['待证式左减右的分子',show(goal)]:[])]};
}

// If G vanishes whenever all equations vanish and each guard is
// nonzero, then for some m, (G*product(guards))^m belongs to the ideal.
// Emit such a certificate only when its full polynomial identity checks.
export function idealEvidence(ring:Ring,eqs:P[],guards:P[],goal?:P):Evidence[]{
  const r=new Ring(ring.names);
  const lines=[...eqs.map(p=>r.print(p)+' = 0'),...guards.map(p=>r.print(p)+' ≠ 0')];
  if(goal)lines.push('待证式清分母后',r.print(goal)+' = 0');
  const result:Evidence[]=[{title:'等式与适用条件',lines}];
  const wrap=(p:P)=>'('+r.print(p)+')';
  try{
    const factors=[...(goal?[goal]:[]),...guards];
    const product=factors.reduce((p,g)=>r.mul(p,g),r.scalar());
    let power=r.scalar();
    for(let k=0;k<=4;k++){
      if(!k&&(!goal||!guards.length))continue;
      const value=k?(power=r.mul(power,product)):goal!;
      const coefficients=combination(r,eqs,value);
      if(!coefficients)continue;
      const terms=coefficients.flatMap((p,i)=>p.size?[wrap(p)+'*'+wrap(eqs[i])]:[]);
      const base=k?factors.map(wrap).join('*')||'1':wrap(goal!);
      const left=k>1?(factors.length>1?'('+base+')':base)+'^'+k:base;
      const proof=[left+' = '+(terms.join('+')||'0')];
      if(goal)proof.push(!goal.size?'合并同类项后待证分子为零':guards.length&&k?
        '右侧由前提等式归零, 各非零因子可约去':'右侧由前提等式归零');
      else proof.push('要求左侧非零且右侧为零, 条件矛盾');
      result.push({title:'已乘回核对的恒等式',lines:proof});return result;
    }
  }catch{/* The compact identity is optional and has a separate budget. */}
  result.push({title:'消元依据',lines:[
    goal?'加入待证分子非零的反例条件':'检查全部前提',
    '将非零条件的乘积与逆元相乘并令其为 1, 所得理想含 1']});
  return result;
}
