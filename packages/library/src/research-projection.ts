import {Ring,constant,independent,leading} from './ideal.ts';
import {encode,zero} from './roots.ts';
import {constraints,withGuards,type Constraint} from './research-domain.ts';
import {pullback} from './research-section.ts';
import {decide} from './research-real.ts';
import {realEvidence,worldPoint} from './research-proof.ts';
import {realImage} from './research-image.ts';
import {fiberImage} from './research-fiber.ts';
import type {Polynomial as P} from './polynomial.ts';
import type {StudyReport} from './research.ts';

function parameters(r:Ring,k:number,values=r.names.slice(k).map(()=>zero)){
  const ring=new Ring(r.names.slice(0,k));
  const map=r.names.map((_,i)=>i<k?ring.variable(i):ring.scalar(values[i-k]));
  return {ring,map};
}

// A point of the elimination closure need not have a real preimage.
// Test original equations, every hole, and parameter restrictions together.
function testPoint(r:Ring,k:number,rows:Constraint[],probe:string,gradient:P[]):Pick<StudyReport,'lines'|'points'|'evidence'>{
  let tuple=probe.trim();
  if(tuple.startsWith('(')&&tuple.endsWith(')')){
    let depth=0;
    for(let i=0;i<tuple.length;i++){
      if(tuple[i]==='(')depth++;
      if(tuple[i]===')')depth--;
      if(!depth){if(i===tuple.length-1)tuple=tuple.slice(1,-1);break;}
    }
  }
  const fields=tuple.split(',');
  if(fields.length!==r.names.length-k)throw new Error('请按保留变量顺序输入有理坐标, 用逗号分隔');
  const values=fields.map(s=>{
    if(!/^[0-9.()+* /-]+$/.test(s))throw new Error('待查点只接受有理数');
    const p=r.parse(s);
    if(!constant(p))throw new Error('待查点只接受有理数');
    return p.size?leading(p).value:zero;
  });
  const section=parameters(r,k,values),ring=section.ring;
  const restricted=pullback(section,rows),result=decide(ring,restricted);
  const point='('+r.names.slice(k).join(', ')+') = ('+values.map(encode).join(', ')+')';
  const evidence=realEvidence('候选点',ring,restricted,result);
  if(result.kind==='excluded')return {lines:[point,'原条件下没有实参数'],evidence};
  if(result.kind==='unknown')return {lines:[point,'实参数是否存在未决',...result.lines],evidence};
  if(!gradient.length)return {lines:[point,'原条件下有实参数',...result.lines],evidence,
    points:worldPoint(new Ring(r.names.slice(k)),'example',values.map(encode))};
  // Smoothness is a disjunction, not a requirement that every component
  // of the gradient be nonzero. Keep singular candidates separate.
  let unknown=false;
  for(const p of gradient){
    const guard=pullback(section,[{p,op:'!='}])[0];
    const regular=decide(ring,[...restricted,guard]);
    if(regular.kind==='example')return {lines:[point,'有正则成员满足包络候选条件',...regular.witness],
      evidence:realEvidence('正则候选点',ring,[...restricted,guard],regular)};
    if(regular.kind==='unknown')unknown=true;
  }
  return {lines:[point,unknown?'有实参数, 成员正则性未决':'仅有奇异成员满足候选条件',...result.lines],evidence};
}

export function projection(mode:'envelope'|'locus',r:Ring,lines:string[],k:number,probe:string):StudyReport{
  if(!Number.isInteger(k)||k<1||k>=r.names.length)throw new Error('至少需要一个参数和一个保留变量');
  const {rows,excluded}=constraints(r,lines);
  const parameterOnly=({p}:Constraint)=>[...p.values()].every(t=>t.powers.slice(k).every(x=>!x));
  const equations=rows.filter(c=>c.op==='=');
  const gradient:P[]=[];
  if(mode==='envelope'){
    const members=equations.filter(c=>!parameterOnly(c));
    if(members.length!==1)throw new Error('包络需要一个单参数方程族');
    const f=members[0].p;
    // On F=N/D=0 with D nonzero, dF/dt = (dN/dt)/D.
    const derivative=r.derivative(f,0);
    if(!derivative.size)throw new Error('方程中没有首变量');
    rows.push({p:derivative,op:'='});
    for(let i=k;i<r.names.length;i++)gradient.push(r.derivative(f,i));
  }
  const details:string[]=[];
  const subset=rows.filter(parameterOnly);
  if(subset.length){
    const section=parameters(r,k);
    const domain=decide(section.ring,pullback(section,subset));
    if(domain.kind==='excluded')return {summary:'参数条件没有实数解',lines:[...domain.lines,...excluded]};
    if(k===1&&domain.kind==='example')details.push('仅含参数的条件',...domain.lines);
    if(domain.kind==='unknown')details.push('参数可行性未决');
  }
  const checked=probe.trim()?testPoint(r,k,rows,probe,gradient):undefined;
  if(checked)details.unshift(...checked.lines);
  const ordered=rows.some(c=>c.op!=='='&&c.op!=='!=');
  const guards=new Map<string,P>();
  for(const {op,p} of rows)if(op==='!='||op==='>'||op==='<')guards.set(r.print(p),p);
  const notes=[...details,...excluded];
  try{
    const {ring,system,skip}=withGuards(r,rows.filter(c=>c.op==='=').map(c=>c.p),[...guards.values()]);
    const basis=ring.basis(system);
    if(basis.some(constant))return {summary:'消元系统无解',lines:notes};
    const retained=basis.filter(p=>independent(p,skip+k)).map(p=>ring.print(p));
    const plot=r.names.slice(k).join(',')==='x,y,z'&&retained.length>=1&&retained.length<=2?
      (retained.length===1?'ImplicitSurface':'ImplicitCurve')+'('+retained.join(',')+')':undefined;
    const summary=mode==='envelope'?'包络候选, 含可能的奇异分量':ordered?'轨迹的消元候选':'轨迹的代数闭包';
    const image=mode==='locus'?realImage(r,k,rows,basis,skip)??fiberImage(r,rows):undefined;
    const evidence=[...(image?.evidence??[]),...(checked?.evidence??[])];
    if(image?.empty)return {summary:'没有可达的实轨迹点',lines:[...image.lines,...notes],evidence};
    if(ordered&&!image)notes.push('消元方程未保留实数不等式');
    return {summary,lines:[...(retained.length?retained.map(p=>p+' = 0'):['零理想']),...(image?.lines??[]),...notes],
      plot,evidence,points:checked?.points};
  }catch(e){
    return {summary:'消元未决',lines:[(e as Error).message,...notes],evidence:checked?.evidence,points:checked?.points};
  }
}
