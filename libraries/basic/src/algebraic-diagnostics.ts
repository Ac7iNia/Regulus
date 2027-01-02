import type {Equation,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,linearFactors,factorForm,Ring} from '@projective3d/library';
import {axes,basis,exactSurface,FormArithmetic,pair,polynomial,rational,type Form} from './singular-polynomial.ts';
import {independentBinaryForms} from './singular-blocks.ts';
import {inspectSingularities} from './singular-points.ts';
import type {SingularScheme} from './singular-scheme.ts';

import type {RealTopology} from './projective/quartic-topology.ts';
import {inspectCurve,type Direction,type Extraction} from './curve-diagnostics.ts';
import type {affineQuartic} from './projective/quartic-section.ts';
export type Step='section'|'factors'|'singular';
export type Report={title?:string;topology?:RealTopology;directions?:Direction[];affine?:ReturnType<typeof affineQuartic>;actions?:Extraction[];rows:[string,string][];extract?:number;completed?:Step[]};
const budget='超出实时诊断预算';
const unknown='未认证';

function tetrahedron(v:GeometryValue,ops:FormArithmetic){
  const {edges}=compute(ops.kernel,{protocolVersion:1,op:'construct',tool:'TetraMetrics',points:v.points}) as {
    edges:{vertices:[number,number];length:{squared:string}}[];
  };
  const lengths=axes.map(()=>axes.map(()=>String(0)));
  for(const {vertices:[i,j],length} of edges)lengths[i][j]=lengths[j][i]=length.squared;
  const equal=(a:string,b:string)=>ops.add(a,ops.mul('-1',b))==='0';
  const same=(values:string[])=>values.every(x=>equal(x,values[0]));
  const opposite=[[lengths[0][1],lengths[2][3]],[lengths[0][2],lengths[1][3]],[lengths[0][3],lengths[1][2]]];
  const types:string[]=[];
  if(same(opposite.flat()))types.push('正四面体');
  if(opposite.every(([a,b])=>equal(a,b)))types.push('等面');
  if(same(opposite.map(([a,b])=>ops.add(a,b))))types.push('垂心');
  // Twice the ij entry of the Gram matrix at vertex k is
  // |ki|² + |kj|² - |ij|². All three off-diagonal entries must vanish.
  for(const k of axes){
    const other=axes.filter(i=>i!==k);
    if(other.every((i,l)=>{
      const j=other[(l+1)%3];
      return equal(ops.add(lengths[k][i],lengths[k][j]),lengths[i][j]);
    }))types.push('直角顶点 '+'ABCD'[k]);
  }
  if(same(opposite.map(([a,b])=>ops.mul(a,b))))types.push('等力');
  return types.join(', ')||'一般';
}

function rationalForm(form:Form){
  const ring=new Ring([...'xyzw']);
  const p=ring.scalar([0n,1n]);
  for(const t of form.values()){
    if(!rational.test(t.coefficient))return;
    ring.append(p,t.powers.slice(),coefficient(t.coefficient));
  }
  return p;
}

function inertia(form:Form,n:number,ops:FormArithmetic){
  const directions=basis.slice(0,n);
  const entries=directions.map(u=>{
    const gradient=ops.derivative(form,u);
    return directions.map(v=>ops.derivative(gradient,v).get('0,0,0,0')?.coefficient??'0');
  });
  const result=compute(ops.kernel,{protocolVersion:1,op:'construct',tool:'MatrixInertia',matrices:[{dimension:0,entries}]}) as GeometryValue;
  return result.matrix!.entries[0].map(z=>Number(pair(z)[0]));
}

// Two projective hypersurfaces in P³ meet in at least a curve. Thus a
// finite singular locus certifies absolute irreducibility and reducedness.
// In the other cases state the field explicitly when using rational factors.
function factors(e:Equation,finite:boolean,ops:FormArithmetic){
  if(finite)return {summary:'不可约 (1 个, '+e.degree+' 次)',repeated:'无'};
  const form=polynomial(e);
  if(e.degree===2){
    const [plus,minus]=inertia(form,4,ops);
    return plus+minus===1?{summary:'1 个 (1 次, 重数 2)',repeated:'有'}:{summary:'2 个 (1 次, 1 次)',repeated:'无'};
  }
  if(e.terms.some(t=>!rational.test(t.coefficient)))return {summary:unknown,repeated:unknown};
  const {factors,complete}=factorForm(e);
  const repeated=factors.some(f=>f.multiplicity>1)?'有':complete?'无':unknown;
  const names=factors.map(f=>f.equation.degree+' 次'+(f.multiplicity===1?'':' (重数 '+f.multiplicity+')'));
  return {summary:'有理域 '+(complete?names.length+' 个 ':'分解未完成 ')+names.join(', '),repeated};
}

function singularComponents(scheme:SingularScheme){
  const multiple=(n?:number)=>n&&n>1?' (重数 '+n+')':'';
  const names=scheme.divisors.map(q=>q.equation.degree+' 次曲面'+multiple(q.multiplicity));
  for(const layer of scheme.layers){
    if(layer.role==='correction'){
      names.push('额外嵌入长度 '+layer.excessLength);
      continue;
    }
    const embedded=layer.role==='embedded';
    if(layer.dimension===0){
      if(embedded)names.push('嵌入点 (长度 '+layer.degree+')');
      continue;
    }
    const prefix=embedded?'嵌入 ':'';
    names.push(prefix+(layer.supportDegree?
      layer.supportDegree+' 次曲线'+(layer.multiplicity?multiple(layer.multiplicity):' (计重 '+layer.degree+' 次)'):
      layer.degree+' 次曲线 (计重, 支撑未认证)'));
  }
  if(scheme.warning)names.push('部分未认证');
  return names.join(', ')||unknown;
}

// A nonzero restriction retains the full homogeneous degree. One exact
// witness suffices. Failed witnesses never certify identical vanishing.
const probes:HomogeneousInput[]=[
  ['1','-1','0','0'],['0','0','1','-1'],['1','1','-1','-1'],['1','2','3','-6']
];
function nonzeroRestriction(e:Equation,kernel:KernelPort){
  const form=polynomial(e),ops=new FormArithmetic(kernel);
  return probes.some(point=>ops.at(point)(form).some(s=>s!=='0'));
}

// All four barycentric coordinates have equal weight in h. Eliminate
// the one of least degree, then relabel the remaining axes x,y,z.
function infinity(e:Equation,ops:FormArithmetic){
  if(e.degree>12){
    const label=e.degree+' 次平面曲线 (未细分)';
    if(!e.frame)return e.terms.some(t=>!t.powers[3])?label:'整个无穷远平面';
    if(nonzeroRestriction(e,ops.kernel))return label;
  }
  const max=[0,0,0,0];
  if(e.frame)for(const t of e.terms)for(const i of axes)max[i]=Math.max(max[i],t.powers[i]);
  const pivot=e.frame?max.indexOf(Math.min(...max)):3;
  if(max[pivot]>4096)throw new Error(budget);
  const rows:Form[]=Array.from({length:max[pivot]+1},()=>new Map());
  for(const t of e.terms){
    const n=t.powers[pivot];
    if(!e.frame&&n)continue;
    const powers=t.powers.filter((_,i)=>i!==pivot);
    ops.accumulate(rows[n],[...powers,0],t.coefficient);
  }
  let form=rows[0];
  if(e.frame){
    const linear:Form=new Map();
    for(const i of [0,1,2])ops.accumulate(linear,axes.map(j=>Number(i===j)),'-1');
    form=rows.reduceRight((sum,row)=>ops.combine(ops.multiply(sum,linear),row.values()));
  }
  if(!form.size)return '整个无穷远平面';
  if(e.degree===1)return '直线';
  if(e.degree===2){
    const [p,m]=inertia(form,3,ops);
    if(p+m===1)return '重直线';
    if(p+m===2)return p*m?'两条实相交直线':'两条共轭相交直线';
    return p*m?'非退化实圆锥曲线':'非退化圆锥曲线 (无实点)';
  }
  if(e.degree>12||form.size>256)return e.degree+' 次平面曲线 (未细分)';
  const input=rationalForm(form);
  if(input){
    const {factors,warning}=linearFactors(input,45000);
    if(!warning&&factors.length){
      const total=factors.reduce((s,q)=>s+q.multiplicity,0);
      const lines=factors.map(q=>q.multiplicity===1?'直线':q.multiplicity+' 重直线');
      if(total<e.degree)lines.push((e.degree-total)+' 次曲线');
      return lines.join(' + ');
    }
  }
  return e.degree+' 次平面曲线';
}

export function inspectAlgebraic(value:GeometryValue,kernel:KernelPort,extended=false,progress?:(report:Report)=>void,
  finished:readonly Step[]=[]):Report{
  if(value.approximate||value.precision&&value.precision.tier!=='exact')
    throw new Error('代数诊断需要精确对象');
  if(value.kind==='curve'||value.kind==='circle')return inspectCurve(value,kernel,extended,progress,finished);
  if(value.kind==='tetrahedron')return {rows:[['类型',tetrahedron(value,new FormArithmetic(kernel))]]};
  const e=exactSurface(value);
  if(!extended&&(e.degree>6||e.terms.length>84||e.terms.reduce((s,t)=>s+t.coefficient.length,0)>16384))throw new Error(budget);
  const reason=(err:unknown)=>err instanceof Error?unknown+' ('+err.message+')':unknown;
  // On resumption the caller retains its own certified rows. Accept
  // only names of stages to skip and return a delta, never accept
  // previously formatted text as a premise for an algebraic predicate.
  const done=new Set(finished);
  const rows=new Map<string,string>([['次数',String(e.degree)]]);
  let extract=0;
  const emit=()=>progress?.({rows:[...rows],completed:[...done],...(extract&&{extract})});
  emit();
  // Each stage owns its arithmetic budget. Publish independent rows before
  // entering elimination so a worker deadline cannot discard those proofs.
  if(!done.has('section')){
    try{rows.set('无穷远截面',infinity(e,new FormArithmetic(kernel)));}
    catch(err){rows.set('无穷远截面',reason(err));}
    done.add('section');
    emit();
  }
  const split=(finite:boolean)=>{
    let summary=unknown,repeated=unknown;
    try{({summary,repeated}=factors(e,finite,new FormArithmetic(kernel)));}
    catch(err){summary=reason(err);}
    rows.set('因子',summary).set('重因子',repeated);
    done.add('factors');
  };
  // For sparse diagonal forms and ordinary low-order models, a finite
  // gradient ideal is already an absolute irreducibility certificate.
  const early=extended&&e.degree>=4&&e.terms.length>4&&!value.singularCandidates&&!independentBinaryForms(e);
  if(early&&!done.has('factors')){
    split(false);
    emit();
  }
  if(!done.has('singular'))try{
    const {points,positiveDimensional,incomplete,linearComponents,scheme,schemeReason}=inspectSingularities(value,kernel);
    if(linearComponents?.length){
      const lines=linearComponents.filter(span=>span.length===2).length,planes=linearComponents.length-lines;
      rows.set('奇异分量',[lines&&lines+' 条直线',planes&&planes+' 个平面'].filter(Boolean).join(', '));
    }else if(scheme)rows.set('奇异分量',singularComponents(scheme));
    else if(schemeReason)rows.set('奇异分量',unknown+' ('+schemeReason+')');
    const count=(kind:'node'|'degenerate'|'higher')=>points.filter(p=>p.kind===kind).length;
    const higher=count('higher');
    const classes='普通二重点 '+count('node')+', 退化/尖点 '+count('degenerate')+(higher?', 高重数 '+higher:'');
    let isolated=incomplete?points.length?'已认证 '+classes:'未完全分离':classes;
    if(points.some(p=>p.localReason))isolated+=' (部分局部量未认证)';
    rows.set('孤立奇点',isolated).set('奇异线或面',positiveDimensional?'有':incomplete?unknown:'无');
    extract=points.length;
    if(!positiveDimensional&&!incomplete)split(true);
  }catch(err){
    rows.set('孤立奇点',reason(err)).set('奇异线或面',unknown);
  }
  done.add('singular');
  if(!done.has('factors')){
    emit();
    split(false);
  }
  const order=['次数','因子','重因子','孤立奇点','奇异线或面','奇异分量','无穷远截面'];
  return {rows:[...rows].sort(([a],[b])=>order.indexOf(a)-order.indexOf(b)),...(extract&&{extract,actions:[{row:'孤立奇点',tool:'SingularPoints'+(value.kind==='sphere'?'Sphere':value.kind==='quadric'?'Quadric':'')}]})};
}
