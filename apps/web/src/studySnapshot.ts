import {mathLimits} from '@projective3d/contracts';
import type {ExactComplexInput,GeometryValue,HomogeneousInput,ParameterTerm,SymbolicTerm} from '@projective3d/contracts';
import {Ring,affinePolynomial,coefficient,divide,encode,equationsOf,parsePolynomial,path,rationalForm,printFormalChain,
  type Rational as Q} from '@projective3d/library';
import type {Origin,ResearchInput} from './studyEntries.ts';

export type SnapshotUse='replace'|'append'|'target'|'probe';
type Snapshot={variables:string[];lines:string[];parameters?:string[];point?:string[];goal?:string};
const xyz=['x','y','z'];
const invalid=()=>{throw new Error('快照需要精确的有理实坐标');};
function scalar(q:ExactComplexInput):Q{
  const s=typeof q==='string'?q:q[1]==='0'?q[0]:invalid();
  if(!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(s))return invalid();
  return coefficient(s);
}
function point(p:HomogeneousInput){
  const a=p.map(scalar);
  if(!a[3][0])throw new Error('无穷远点没有有限仿射坐标');
  return a.map(q=>divide(q,a[3]));
}
const linesOf=(value:GeometryValue)=>value.symbolic||value.equations||value.parameterMap||value.surfaceSection||
  value.linearProblem?.condition||value.matrixForms||['point','sphere','quadric','plane','line','segment','circle'].includes(value.kind);
export const canSnapshot=(v:GeometryValue)=>!v.approximate&&!!linesOf(v);

function symbolic(v:GeometryValue,names:ReadonlyMap<string,string>):Snapshot{
  const variables=new Set<string>(),guards=new Set<string>();
  function label(id:string){
    const name=names.get(id);
    if(!name)throw new Error('无法定位自由符号');
    variables.add(name);return name;
  }
  function conditions(form:NonNullable<GeometryValue['algebra']>){
    for(const condition of form.conditions)guards.add(condition.replace(/@(\d+)/g,(_,i)=>label(form.ids[i])).replaceAll('≠','!='));
  }
  if(v.linearProblem?.condition)conditions(v.linearProblem.condition);
  v.matrixForms?.forEach(row=>row.forEach(conditions));
  v.imaginaryForms?.forEach(row=>row.forEach(conditions));
  v.linearProblem?.basis?.forEach(row=>row.forEach(conditions));
  v.linearProblem?.imaginaryBasis?.forEach(row=>row.forEach(conditions));
  let goal:string|undefined;
  if(v.symbolic){
    const {tree,ids}=v.symbolic;
    ids.forEach(label);
    conditions(rationalForm(tree,ids,'Expand'));
    // Render the original operations with explicit grouping. In particular,
    // a rational literal in the denominator must be a single operand.
    let budget:number=mathLimits.scalar;
    function show(t:SymbolicTerm):string{
      if(--budget<0)throw new Error('符号表达式过长, 请分段研究');
      if(t.op==='number')return '('+t.value.exact+')';
      if(t.op==='symbol')return label(t.id);
      if(t.op==='power')return '('+show(t.a)+')^'+t.exponent;
      if(t.op==='unary')return t.operator+'('+show(t.a)+')';
      return printFormalChain(t,show);
    }
    goal=show(tree)+'=0';
  }else if(!guards.size)throw new Error('此矩阵没有附加的非零条件');
  return {variables:[...variables],lines:[...(goal?[goal]:[]),...guards],goal};
}
function mapped(v:GeometryValue,includeRanges:boolean):Snapshot{
  const map=v.parameterMap,cut=v.surfaceSection;
  if(map?.homogeneous==='tetrahedron'&&!map.frame)throw new Error('缺少参数映射的标架');
  const parameters=map?[...map.variables]:cut?['u','v']:['t'];
  const ring=new Ring(parameters);
  const terms=(items:readonly ParameterTerm[])=>items.reduce((s,t)=>
    ring.sum(s,ring.term(t.powers.slice(0,parameters.length),coefficient(t.coefficient))),ring.scalar([0n,1n]));
  let world;
  if(cut)world=cut.world.map(terms);
  else if(parameters.length===1)world=path(v).map(p=>
    p.reduce((sum,q,i)=>ring.sum(sum,ring.term([i],q)),ring.scalar([0n,1n])));
  else if(map){
    const components=map.polynomials.map(terms);
    if(!map.homogeneous)components.push(ring.scalar());
    const frame=map.frame?.map(point);
    world=frame?[0,1,2,3].map(i=>components.reduce((s,p,j)=>
      ring.sum(s,ring.scale(p,frame[j][i])),ring.scalar([0n,1n]))):components;
  }else throw new Error('没有可读取的参数式');
  const weight=ring.print(world[3]);
  if(weight==='0')throw new Error('此参数式没有有限仿射像');
  // Keep W(t) explicitly. Cancelling a common factor would fill in a base
  // point and turning a plotting range into an assumption requires opt-in.
  const lines=xyz.map((name,i)=>name+(weight==='1'?'':'*('+weight+')')+'='+ring.print(world[i]));
  if(weight!=='1')lines.push(weight+'!=0');
  if(cut)lines.push(ring.print(terms(cut.polynomial))+'=0');
  const extent=v.extent??(v.kind==='segment'?'segment':'line');
  if(extent==='ray'||extent==='segment')lines.push('t>=0');
  if(extent==='segment')lines.push('t<=1');
  const ranges=map?.realPlotRanges??cut?.realPlotRanges;
  if(includeRanges&&ranges){
    const q=ranges.map(s=>parsePolynomial(s,[])[0]?.coefficient??'0');
    if(q.length!==2*parameters.length)throw new Error('显示参数范围不完整');
    parameters.forEach((name,i)=>lines.push(name+'>='+q[i*2],name+'<='+q[i*2+1]));
  }
  return {variables:[...parameters,...xyz],parameters,lines};
}

export function snapshot(v:GeometryValue,names:ReadonlyMap<string,string>,includeRanges=false):Snapshot{
  if(!canSnapshot(v))throw new Error('不能从预览数值提取研究条件');
  if(v.symbolic||v.matrixForms||v.linearProblem?.condition)return symbolic(v,names);
  if(v.kind==='point'&&v.coordinates){
    const coordinates=point(v.coordinates).slice(0,3).map(encode);
    return {variables:xyz,point:coordinates,lines:xyz.map((a,i)=>a+'='+coordinates[i])};
  }
  if(v.parameterMap||v.surfaceSection||v.kind==='line'||v.kind==='segment')return mapped(v,includeRanges);
  const ring=new Ring(xyz);
  const lines=equationsOf(v).map(e=>ring.print(affinePolynomial(ring,e))+'=0');
  return {variables:xyz,lines,goal:lines.length===1?lines[0]:undefined};
}

export function applySnapshot(query:ResearchInput,item:Snapshot,use:SnapshotUse,label?:string):ResearchInput{
  const names=query.variables.trim().split(/[,\s]+/);
  function record(next:ResearchInput,note:Omit<Origin,'label'>){
    if(!label)return next;
    const old=(query.origins??[]).filter(s=>use==='append'?s.part!=='probe':use!=='replace'&&s.part!==note.part);
    return {...next,origins:[...old,{...note,label}]};
  }
  if(use==='probe'){
    if(query.mode!=='locus'&&query.mode!=='envelope')throw new Error('请先选择轨迹或包络');
    const kept=names.slice(query.mode==='locus'?query.count??1:1);
    if(!item.point||!kept.length||kept.some(k=>!xyz.includes(k)))throw new Error('请选有限实点, 保留变量须为世界 x, y, z 中的坐标');
    return record({...query,probe:kept.map(k=>item.point![xyz.indexOf(k)]).join(',')},{part:'probe',variables:kept});
  }
  if(use==='target'){
    if(query.mode!=='verify'&&query.mode!=='conditions')throw new Error('请先选择命题或推导');
    if(!item.goal)throw new Error('请选择具有单个等式的对象');
    const variables=[...new Set([...names,...item.variables])];new Ring(variables);
    return record({...query,variables:variables.join(','),target:item.goal},{part:'target',variables:item.variables});
  }
  let {mode}=query;
  if(item.parameters&&!['real','verify','conditions','search','locus','envelope'].includes(mode))mode='locus';
  if(item.parameters&&mode==='envelope')mode='locus';
  if(item.goal&&item.lines.length>1&&!['real','verify','conditions','search','locus','envelope'].includes(mode))mode='search';
  const append=use==='append',prior=append?names:[],busy=new Set(prior);
  const rename=new Map<string,string>();
  for(const p of item.parameters??[]){
    let name=p;
    for(let i=2;busy.has(name);i++)name=p+'_'+i;
    rename.set(p,name);busy.add(name);
  }
  const lines=item.lines.map(s=>s.replace(/[a-zA-Z_]\w*/g,k=>rename.get(k)??k));
  const params=[...rename.values()];
  const variables=[...new Set([...params,...prior,...item.variables.filter(v=>!rename.has(v))])];
  new Ring(variables);
  const source=[...(append?[query.source]:[]),...lines].join('\n');
  if(source.split(/[\n;]/).filter(s=>s.trim()).length>16)throw new Error('合并后超过 16 行');
  if(lines.some(s=>s.split(/!=|<=|>=|[=<>]/).some(side=>side.length>mathLimits.scalar)))throw new Error('快照超过研究输入长度上限');
  const next:ResearchInput={mode,variables:variables.join(','),source};
  if(mode==='locus')next.count=params.length+(append&&query.mode==='locus'?query.count??1:0)||1;
  if(mode===query.mode){
    if(query.count!==undefined&&mode!=='locus')next.count=query.count;
    if(query.domain)next.domain=query.domain;
    if(query.target!==undefined)next.target=query.target;
  }
  if(append&&query.metric)next.metric=query.metric;
  const first=append?query.source.split(/[;\n]/).filter(s=>s.trim()).length+1:1;
  return record(next,{part:'source',variables:item.variables.map(k=>rename.get(k)??k),first,last:first+lines.length-1});
}
