import {Ring,constant} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {difference,divide,encode,negate,one,zero} from './roots.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {affine,checkedPoint,linearFeasibility} from './research-affine.ts';
import {liftSection,lineSection,pullback} from './research-section.ts';
import type {Decision} from './research-real.ts';

const degree=(powers:number[])=>powers.reduce((a,b)=>a+b,0);
const quadratic=(p:P)=>[...p.values()].every(t=>degree(t.powers)<=2)&&!affine(p);
const sign=(x:Q)=>x[0]<0n?-1n:x[0]>0n?1n:0n;
function bounded(q:Q){
  if(q.some(v=>v.toString(2).length>4096))throw new Error('二次型合同变换超出预算');
  return q;
}

// Congruence of the augmented symmetric matrix. The last basis column is
// the affine origin; only add spatial columns to it, never the converse.
export function normalForm(n:number,p:P){
  const matrix=(diagonal:Q)=>Array.from({length:n+1},(_,i)=>Array.from({length:n+1},(_,j)=>i===j?diagonal:zero));
  const a=matrix(zero),basis=matrix(one);
  for(const {powers,value} of p.values()){
    const indices=powers.flatMap((k,i)=>Array<number>(k).fill(i));
    const [i=n,j=n]=indices;
    if(indices.length>2)throw new Error('需要二次式');
    a[i][j]=a[j][i]=i===j?value:times(value,[1n,2n]);
  }
  function shear(j:number,i:number,t:Q){
    if(!t[0])return;
    for(const row of [...a,...basis])row[j]=bounded(plus(row[j],times(t,row[i])));
    a[j]=a[j].map((q,k)=>bounded(plus(q,times(t,a[i][k]))));
  }
  for(let i=0;i<n;i++){
    if(!a[i][i][0]){
      const j=a[i].findIndex((v,k)=>k>i&&k<n&&v[0]!==0n);
      if(j<0)continue;
      // For a zero diagonal with nonzero off-diagonal, one of e_i ± e_j
      // necessarily has nonzero square.
      const t=plus(a[j][j],plus(a[i][j],a[i][j]))[0]?one:negate(one);
      shear(i,j,t);
    }
    for(let j=i+1;j<=n;j++)shear(j,i,divide(negate(a[i][j]),a[i][i]));
  }
  const column=(i:number)=>basis.slice(0,n).map(row=>row[i]);
  const diagonal=a.slice(0,n).map((row,i)=>row[i]);
  const positive=diagonal.filter(v=>v[0]>0n).length,negative=diagonal.filter(v=>v[0]<0n).length;
  const linear=a.slice(0,n).findIndex(row=>row[n][0]!==0n);
  const c=a[n][n],s=sign(c),signs=new Set([s]);
  if(positive||linear>=0){signs.add(1n);if(s<0n)signs.add(0n);}
  if(negative||linear>=0){signs.add(-1n);if(s>0n)signs.add(0n);}
  const explanation=['二次部分惯性 (+, -, 0) = ('+[positive,negative,n-positive-negative].join(', ')+')',
    linear>=0?'零空间内有非零一次项, 值域为全体实数':(negative&&positive?'不定, 值域为全体实数':
      (positive?'最小值 ':'最大值 ')+encode(c))];
  // One axis per sign covers the whole value range. In the presence of
  // a free linear term, its axis alone suffices.
  const axes=linear>=0?[linear]:[diagonal.findIndex(v=>v[0]>0n),diagonal.findIndex(v=>v[0]<0n)].filter(i=>i>=0);
  return {origin:column(n),directions:axes.map(column),diagonal,c,linear,signs:[...signs],explanation};
}
function sameRangeParameter(r:Ring,p:P,q:P){
  const part=(a:P)=>r.monic(new Map([...a].filter(([,t])=>t.powers.some(Boolean))));
  return r.sub(part(p),part(q)).size===0;
}
type Decide=(r:Ring,rows:Constraint[])=>Decision;
export function quadraticFeasibility(r:Ring,rows:Constraint[],decide:Decide):Decision|undefined{
  const index=rows.findIndex(c=>quadratic(c.p));
  if(index<0)return;
  const n=r.names.length;
  const selected=rows[index].p,model=normalForm(n,selected);
  const kept:Constraint[]=[],notes:string[]=[];
  let simplified=false;
  for(const row of rows){
    const {op,p}=row;
    if(!quadratic(p)){kept.push(row);continue;}
    const data=p===selected?model:normalForm(n,p);
    const allowed=data.signs.filter(s=>accepts(op,s));
    const reason=[r.print(p)+' '+op+' 0',...data.explanation];
    if(!allowed.length)return {kind:'excluded',lines:reason};
    if(allowed.length===data.signs.length){
      simplified=true;notes.push(...reason);continue;
    }
    // A semidefinite quadratic attaining zero only at its extremum
    // vanishes exactly on the affine critical space. This equivalence
    // does not hold for an indefinite cone.
    if(allowed.length===1&&allowed[0]===0n&&data.signs.length===2&&!data.c[0]){
      for(let i=0;i<n;i++){
        const derivative=r.derivative(p,i);
        if(derivative.size)kept.push({p:derivative,op:'='});
      }
      simplified=true;notes.push(...reason);continue;
    }
    kept.push(row);
  }
  if(simplified){
    const result=decide(r,kept);
    if(result.kind==='example'&&result.sample)checkedPoint(r,rows,result.sample);
    return {...result,lines:[...result.lines,...notes],signs:undefined,chart:undefined};
  }
  const linear=rows.filter(row=>affine(row.p));
  const polyhedron=linear.length?linearFeasibility(r,linear):undefined;
  if(polyhedron?.kind==='excluded')return {kind:'excluded',lines:['仿射条件相互矛盾']};
  const complete=rows.every(({p})=>constant(p)||sameRangeParameter(r,selected,p));
  const directions=[...model.directions];
  if(polyhedron?.kind==='example'&&polyhedron.sample){
    const d=polyhedron.sample.map((v,i)=>difference(v,model.origin[i]));
    if(d.some(v=>v[0]))directions.push(d);
  }
  const details=[r.print(selected),...model.explanation];
  let unresolved=false;
  for(const direction of directions){
    const section=lineSection(r,model.origin,direction);
    const result=decide(section.ring,pullback(section,rows));
    if(result.kind==='unknown'){unresolved=true;continue;}
    if(result.kind==='example'){
      const point=liftSection(r,rows,section,result);
      return {...point,lines:[...point.lines,...details]};
    }
  }
  if(complete&&!unresolved)return {kind:'excluded',lines:[...details,'同一二次式的取值条件没有公共解']};
  return;
}
