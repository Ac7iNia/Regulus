import {mathLimits} from '@projective3d/contracts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import {fraction,times} from './polynomial.ts';
import {decompose,divide,encode,negate,zero,type Poly} from './roots.ts';
import {condition,realCheck,withGuards,type RealCheck} from './research-domain.ts';
import {realStudy} from './research-real.ts';
import type {RealSample} from './research-interval.ts';
import {complexEvidence} from './research-complex.ts';
import {projection} from './research-projection.ts';
import {idealEvidence,substitutionEvidence,worldPoint,fixedWitness,type Evidence,type StudyPoint,type StudyWitness} from './research-proof.ts';
import {Ring,independent,constant,leading} from './ideal.ts';
import {algebraicQuotient,evaluatePolynomial,polynomialIn,solveIdeal} from './solutions.ts';

const methods=['basis','solve','real','resultant','eliminate','extension','locus','envelope','verify','conditions','search','relations'] as const;
export type StudyMode=typeof methods[number];
export type StudyRequest={mode:StudyMode;variables:string;source:string;target?:string;count?:number;seed?:number;domain?:'real';probe?:string};
export type StudyReport={summary:string;lines:string[];plot?:string;evidence?:Evidence[];points?:StudyPoint[];samples?:RealSample[];witness?:StudyWitness};
const algebra=(s:string)=>s.replaceAll('²','^2').replaceAll('³','^3').replaceAll('−','-').replace(/[·×]/g,'*')
  .replaceAll('≠','!=').replaceAll('≤','<=').replaceAll('≥','>=');
function generator(seed:number){
  let state=seed>>>0;
  return ()=>{state=(Math.imul(1664525,state)+1013904223)>>>0;return state;};
}
function witness(r:Ring,eqs:P[],guards:P[],seed:number){
  const random=generator(seed),basis=r.basis(eqs);
  if(basis.some(constant))return;
  if(eqs.reduce((s,p)=>s+p.size,0)>400)throw new Error('搜索方程过大');
  // Sample free variables first. Solve linear triangular rows exactly,
  // then test the original equations and all excluded loci.
  const rules=basis.flatMap(p=>{
    const a=leading(p),j=a.powers.findIndex(Boolean);
    if(j<0||a.powers[j]!==1)return [];
    const u:P=new Map(),v:P=new Map();
    for(const t of p.values()){
      const powers=t.powers.slice();powers[j]=0;
      (t.powers[j]?u:v).set(powers.join(),{...t,powers});
    }
    return [{j,u,v}];
  }).reverse();
  for(let trial=0;trial<512;trial++){
    const x=r.names.map(()=>fraction(BigInt(trial<3?trial:random()%13-6)));
    for(const {j,u,v} of rules){
      const a=evaluatePolynomial(u,x);
      if(a[0])x[j]=divide(negate(evaluatePolynomial(v,x)),a);
      if(x[j].some(k=>k.toString(2).length>512))throw new Error('搜索实例过大');
    }
    if(eqs.every(p=>!evaluatePolynomial(p,x)[0])&&guards.every(p=>evaluatePolynomial(p,x)[0]))return x;
  }
}
function relationTable(r:Ring,lines:string[]):StudyReport{
  const terms=[r.scalar(),...r.names.map((_,i)=>r.variable(i))];
  for(let i=0;i<r.names.length;i++)for(let j=i;j<r.names.length;j++)terms.push(r.mul(r.variable(i),r.variable(j)));
  const matrix=lines.map(line=>{
    const values=line.split(/[,\s]+/).map(s=>{
      const p=r.parse(s);if(!constant(p))throw new Error('样本只接受有理数');
      return p.size?leading(p).value:zero;
    });
    if(values.length!==r.names.length)throw new Error('样本列数与变量数不一致');
    return terms.map(p=>evaluatePolynomial(p,values));
  });
  if(!matrix.length)throw new Error('请输入样本, 每行一组');
  const pivot:number[]=[];
  for(let j=0;j<terms.length;j++){
    const i=pivot.length,k=matrix.findIndex((row,h)=>h>=i&&row[j][0]!==0n);
    if(k<0)continue;
    [matrix[k],matrix[i]]=[matrix[i],matrix[k]];
    matrix[i]=matrix[i].map(v=>divide(v,matrix[i][j]));
    for(let h=0;h<matrix.length;h++)if(h!==i&&matrix[h][j][0]){
      const a=matrix[h][j];
      matrix[h]=matrix[h].map((q,c)=>{
        const b=times(matrix[i][c],a);
        const v=fraction(q[0]*b[1]-b[0]*q[1],q[1]*b[1]);
        if(v.some(k=>k.toString(2).length>2048))throw new Error('样本系数过大');
        return v;
      });
    }
    pivot.push(j);
  }
  const relations=terms.flatMap((p,j)=>pivot.includes(j)?[]:[r.print(
    pivot.reduce((s,k,i)=>r.sub(s,r.scale(terms[k],matrix[i][j])),p))+' = 0']);
  return {summary:relations.length?'样本上的候选关系, 需另行验证':'样本无非零二次及以下关系',lines:relations};
}
function extension(r:Ring,lines:string[],index:number):StudyReport{
  if(lines.length!==3||r.names.length!==1)throw new Error('按行输入定义多项式, 分子, 分母');
  const [p,a,b]=lines.map(s=>polynomialIn(r,s));
  const roots=decompose(p).roots,root=roots[index-1];
  if(!root)throw new Error('没有该序号的实根');
  const {residue,isZero,modulus}=algebraicQuotient(p,root.interval,a,b);
  const text=(v:Poly)=>r.print(v.reduce((s,c,i)=>r.sum(s,r.term([i],c)),new Map() as P));
  return {summary:isZero?'所选实根处精确为零':'所选实根处精确非零',lines:[
    r.names[0]+' ∈ ['+root.interval.map(encode).join(', ')+']',
    '重数 '+root.multiplicity,'模 '+text(modulus),'余式 '+text(residue),
    ...(root.multiplicity>1?['重根按所选实值计算']:[])]};
}
export function study(request:StudyRequest):StudyReport{
  const {mode,source,target='',count=1,seed=1}=request;
  if(!methods.includes(mode))throw new Error('未知研究方法');
  if(typeof source!=='string'||source.length>mathLimits.researchSource||typeof request.variables!=='string'||request.variables.length>360||
    typeof target!=='string'||target.length>mathLimits.researchTarget||request.probe!==undefined&&
    (typeof request.probe!=='string'||request.probe.length>mathLimits.researchTarget))throw new Error('研究输入无效或超出长度预算');
  if(!Number.isSafeInteger(count)||count<0||count>64||!Number.isInteger(seed)||seed<0||seed>0xffffffff)
    throw new Error('请检查研究序号与随机种子');
  const names=request.variables.trim().split(/[,\s]+/),r=new Ring(names);
  const lines=algebra(source).split(/[;\n]/).map(s=>s.trim()).filter(Boolean);
  if(lines.length>(mode==='relations'?100:16))throw new Error('输入行数超出计算预算');
  if(mode==='relations')return relationTable(r,lines);
  if(mode==='extension')return extension(r,lines,count);
  if(mode==='envelope'||mode==='locus')return projection(mode,r,lines,mode==='envelope'?1:count,algebra(request.probe??''));
  if(mode==='real'||((mode==='verify'||mode==='conditions'||mode==='search')&&
    (request.domain==='real'||/[<>]/.test(lines.join(''))||/!=|[<>]/.test(algebra(target)))))
    return realStudy(mode,r,lines,algebra(target));
  const eqs:P[]=[],guards:P[]=[],excluded:string[]=[];
  let real:RealCheck|undefined;
  if(mode==='verify'||mode==='conditions'||mode==='search'){
    function read(line:string){
      const {numerator,poles}=condition(r,line);
      for(const pole of poles){
        const key=r.print(pole)+' ≠ 0';
        if(!excluded.includes(key)){guards.push(pole);excluded.push(key);}
        if(guards.length>80)throw new Error('非零条件超出预算, 请分段研究');
      }
      return numerator;
    }
    for(const line of lines){
      if(line.includes('!='))guards.push(read(line.replace('!=','=')));
      else eqs.push(read(line));
    }
    const sourceCount=guards.length;
    const goal=mode==='search'?undefined:read(algebra(target));
    const format=(values:Q[])=>values.map((x,i)=>names[i]+' = '+encode(x));
    if(mode==='verify'&&goal&&eqs.length&&guards.length){
      // Direct ideal membership plus an admissible rational point can
      // certify identities without introducing a high-degree inverse.
      const check=new Ring(names);
      try{
        if(!check.divide(goal,check.basis(eqs)).r.size){
          const x=witness(check,eqs,guards,seed);
          if(x)return {summary:'已证明, 在给定条件下恒成立',lines:excluded.length?excluded:['保留所有非零条件'],
            evidence:[...idealEvidence(r,eqs,guards,goal),substitutionEvidence(r,eqs,guards,x,goal)]};
        }
      }catch{/* The full open-set calculation below is independent. */}
    }
    const initial=withGuards(r,eqs,guards);
    const basis=initial.ring.basis(initial.system);
    if(basis.some(constant)){
      if(sourceCount<guards.length){
        const before=withGuards(r,eqs,guards.slice(0,sourceCount));
        if(!before.ring.basis(before.system).some(constant))return {summary:'前提可满足, 但待证等式在此前提下处处无定义',
          lines:excluded,evidence:idealEvidence(r,eqs,guards)};
      }
      return {summary:'前提矛盾, 没有复数实例',lines:excluded,evidence:idealEvidence(r,eqs,guards)};
    }
    if(!goal){
      const p=witness(r,eqs,guards,seed);
      if(p)return {summary:'已逐式核对的有理实例',lines:[...format(p),...excluded],evidence:[substitutionEvidence(r,eqs,guards,p)],
        points:worldPoint(r,'example',p.map(encode)),witness:fixedWitness(r,'example',p.map(encode))};
      const result=realCheck(initial.ring,basis,initial.skip);
      return {summary:result.kind==='example'?'精确实代数实例':result.kind==='excluded'?
        '前提没有实数实例':'未找到有理实例, 不能推出无解',lines:[...result.lines,...excluded],
        evidence:result.kind==='excluded'?complexEvidence(r,eqs,guards,'复数实例'):undefined};
    }
    if(mode==='verify'){
      if(goal.size){
        const x=witness(r,eqs,[...guards,goal],seed);
        if(x)return {summary:'有理反例',lines:[...format(x),'清分母后的差 = '+encode(evaluatePolynomial(goal,x)),...excluded],
          witness:fixedWitness(r,'counter',x.map(encode)),
          evidence:[substitutionEvidence(r,eqs,guards,x,goal)],points:worldPoint(r,'counter',x.map(encode))};
      }
      real=realCheck(initial.ring,basis,initial.skip);
    }
    guards.push(goal);
  }else for(const line of lines){
    if(line.includes('!='))guards.push(r.parse(line.replace('!=','=')));
    else eqs.push(r.parse(line));
  }
  if(mode==='resultant'){
    if(eqs.length!==2||guards.length)throw new Error('结式需要两个多项式等式');
    const res=r.resultant(eqs[0],eqs[1]);
    return {summary:'关于 '+names[0]+' 的结式',lines:[r.print(res)]};
  }
  if(mode==='solve'){
    const {system,ring,skip}=withGuards(r,eqs,guards);
    const result=solveIdeal(ring,system);
    const namesText='('+names.join(', ')+')';
    if(result.status!=='finite')return {summary:({empty:'复数域无解',component:'含正维分量',unresolved:'零维, 未获得单参数表示'})[result.status],
      lines:result.basis.map(p=>p+' = 0')};
    return {summary:'实根 '+result.roots.length+' 个, 非实根计重 '+result.nonReal+' 个',
      points:result.roots.flatMap(x=>worldPoint(r,'solution',x.exact?.slice(skip))),lines:[
      result.polynomial+' = 0',namesText+' = ('+result.coordinates!.slice(skip).join(', ')+')',
      ...result.roots.map(x=>(x.exact&&x.interval[0]===x.interval[1]?'('+x.exact.slice(skip).join(', ')+')':'α ∈ ['+x.interval.join(', ')+']'+
        (x.approximation?' , ≈ ('+x.approximation.slice(skip).map(a=>Number(a.toPrecision(9))).join(', ')+')':''))+' , 重数 '+x.multiplicity)]};
  }
  const {ring,system,skip}=withGuards(r,eqs,guards);
  const basis=ring.basis(system);
  const certificate=()=>idealEvidence(r,eqs,guards.slice(0,-1),guards.at(-1));
  if(mode==='verify'){
    const proven=basis.some(constant);
    if(real?.kind==='excluded')return {summary:'给定定义域内无实数实例, '+(proven?'复数域已证明':'存在复数反例'),
      lines:[...real.lines,...excluded],evidence:proven?certificate():complexEvidence(r,eqs,guards,'复数反例')};
    if(proven)return {summary:'已证明, 在给定条件下恒成立',
      lines:excluded.length?excluded:guards.length>1?['保留所有非零条件']:[],evidence:certificate()};
    const counter=realCheck(ring,basis,skip);
    if(counter.kind==='example')return {summary:'精确实代数反例',lines:[...counter.lines,...excluded]};
    if(counter.kind==='excluded')return {
      summary:'实数域已证明, 存在复数反例'+(real?.kind==='example'?'':', 前提的实可行性未决'),
      lines:['反例需满足',...counter.lines,...excluded],evidence:complexEvidence(r,eqs,guards,'复数反例')};
    return {summary:'存在复数反例, 尚未确定是否有实反例',lines:excluded,evidence:complexEvidence(r,eqs,guards,'复数反例')};
  }
  const k=mode==='basis'?0:count;
  if(!Number.isInteger(k)||k<0||k>=names.length)throw new Error('消元后至少保留一个变量');
  const retained=basis.filter(p=>independent(p,skip+k)).map(p=>ring.print(p));
  if(mode==='conditions'){
    if(basis.some(constant))return {summary:'给定条件已足够',lines:excluded,evidence:certificate()};
    return {summary:retained.length?'下列多项式至少一个非零时命题成立, 需另查前提可实现性':'未推出额外的开条件',lines:[...retained,...excluded.map(s=>'另需 '+s)]};
  }
  const plot=names.slice(k).join(',')==='x,y,z'&&retained.length>=1&&retained.length<=2&&!basis.some(constant)?
    (retained.length===1?'ImplicitSurface':'ImplicitCurve')+'('+retained.join(',')+')':undefined;
  return {summary:mode==='basis'?(skip?'饱和理想的字典序 Gröbner 基':'字典序 Gröbner 基'):
    '消元理想的基',
    lines:retained.length?retained.map(p=>p+' = 0'):['零理想'],plot};
}
