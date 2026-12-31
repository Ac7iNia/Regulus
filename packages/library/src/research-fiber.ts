import {Ring} from './ideal.ts';
import {intervalUnion,intervals} from './research-interval.ts';
import {parameterCells} from './research-cuts.ts';
import {relationText,type Evidence} from './research-proof.ts';
import {checkedPoint} from './research-affine.ts';
import {pullback} from './research-section.ts';
import {encode} from './roots.ts';
import type {Decision} from './research-real.ts';
import type {Constraint} from './research-domain.ts';

const bool=(v:boolean)=>v?'是':'否';
function setup(r:Ring,input:Constraint[],domainLength=input.length){
  const data=parameterCells(r,input);
  if(!data)return;
  const {x,t,cells,names,definitions}=data;
  const range=(values:boolean[])=>t+' ∈ '+intervalUnion(names,values).text;
  const lines=['固定 '+t+' 后检查 '+x+' 的实零点及其间各区间, 二次项系数为零时另查一次或常数项.',
    ...input.map(({p,op},i)=>(i===domainLength?'反例条件为 ':'')+r.print(p)+' '+relationText[op]+' 0'),...definitions];
  const feasible=cells.map(c=>!!c.pick(domainLength));
  const chart:Evidence={title:'参数分区',lines,table:{headers:[t,'存在 '+x],rows:cells.map((c,i)=>[c.label,bool(feasible[i])])}};
  return {...data,range,feasible,chart};
}

export function fiberConditions(r:Ring,domain:Constraint[],refutation:Constraint[]){
  const data=setup(r,refutation,domain.length);
  if(!data)return;
  const {t,cells,definitions,feasible,range,chart}=data;
  const bad=cells.map(c=>!!c.pick(refutation.length));
  const good=feasible.map((v,i)=>v&&!bad[i]);
  chart.table={headers:[t,'有可用实例','存在反例','有实例且恒成立'],
    rows:cells.map((c,i)=>[c.label,bool(feasible[i]),bool(bad[i]),bool(good[i])])};
  return {summary:'有可用实例且待证关系恒成立的实参数范围',evidence:[chart],
    lines:[range(good),'可用实例的参数范围',range(feasible),'存在反例的参数范围',range(bad),...definitions]};
}
export function fiberImage(r:Ring,rows:Constraint[]){
  try{
    const data=setup(r,rows);
    if(!data)return;
    const {range,feasible,definitions,chart}=data;
    return {lines:['实轨迹',range(feasible),...definitions],evidence:[chart],empty:!feasible.includes(true)};
  }catch{/* A projection without this extra certificate remains a candidate. */}
}

export function fiberDecision(r:Ring,rows:Constraint[]):Decision|undefined{
  const data=setup(r,rows);
  if(!data){
    // Existential feasibility is symmetric in the variables. Parameter
    // projection, in contrast, always preserves the declared order.
    if(r.names.length!==2||rows.some(c=>[...c.p.values()].some(t=>t.powers[1]>2)))return;
    const ring=new Ring([r.names[1],r.names[0]]),map=[ring.variable(1),ring.variable(0)];
    const result=fiberDecision(ring,pullback({ring,map},rows));
    if(result?.kind!=='example'||!result.sample)return result;
    return {...checkedPoint(r,rows,result.sample.slice().reverse()),chart:result.chart};
  }
  const {x,t,definitions,cells,feasible,chart}=data;
  const cell=cells.find((c,i)=>feasible[i]&&c.sample)??cells[feasible.indexOf(true)];
  if(!cell)return {kind:'excluded',lines:['每个实参数分区均无解'],chart};
  if(cell.sample){
    // Prefer a rational witness and check the original two-variable rows.
    const ring=new Ring([x]);
    const restriction=pullback({ring,map:[ring.variable(0),ring.scalar(cell.sample)]},rows);
    const result=intervals(ring,restriction);
    if(result.kind!=='example')throw new Error('参数分区与代入检查不一致');
    if(result.sample)return {...checkedPoint(r,rows,[result.sample,cell.sample]),chart};
    const witness=[t+' = '+encode(cell.sample),...result.witness];
    return {kind:'example',witness,lines:witness,signs:result.signs,chart};
  }
  const point=cell.pick(rows.length)!;
  const selected=definitions.filter((s,i)=>!i||s.startsWith(cell.label+' '));
  const witness=[t+' = '+cell.label,...selected,x+' = '+point.text];
  return {kind:'example',witness,lines:witness,signs:point.signs,chart};
}
