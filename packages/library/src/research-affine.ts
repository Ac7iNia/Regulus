import {Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,midpoint,negate,one,zero} from './roots.ts';
import {evaluatePolynomial} from './solutions.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {intervalUnion} from './research-interval.ts';
import type {Decision} from './research-real.ts';

export const affine=(p:P)=>[...p.values()].every(t=>t.powers.reduce((a,b)=>a+b,0)<=1);
export function coefficients(p:P,n:number){
  const row=Array<Q>(n+1).fill(zero);
  for(const term of p.values()){
    const i=term.powers.indexOf(1);
    row[i<0?n:i]=term.value;
  }
  return row;
}
function at(a:Q[],x:Q[]){
  return x.reduce((b,t,i)=>plus(b,times(a[i],t)),a.at(-1)!);
}
export function checkedPoint(r:Ring,rows:Constraint[],x:Q[]):Decision{
  if(x.length!==r.names.length||!rows.every(row=>accepts(row.op,evaluatePolynomial(row.p,x)[0])))
    throw new Error('精确回代未通过');
  const witness=x.map((q,i)=>r.names[i]+' = '+encode(q));
  return {kind:'example',lines:witness,witness,sample:x};
}

// The final coefficient is the constant. All rows mean a.x+b >= 0,
// with a separate bit for a strict bound.
type Bound={a:Q[];strict:boolean};
function checkSize(a:Q[]){
  if(a.some(q=>q.some(v=>v.toString(2).length>4096)))throw new Error('仿射消元系数过大');
  return a;
}
function compact(rows:Bound[]){
  const table=new Map<string,Bound>();
  for(const {a,strict} of rows){
    const pivot=a.slice(0,-1).find(q=>q[0]);
    if(!pivot){
      const [b]=a.at(-1)!;
      if(b<0n||(strict&&!b))return;
      continue;
    }
    const scale=pivot[0]>0n?pivot:negate(pivot);
    const normalized=checkSize(a.map(q=>divide(q,scale)));
    const key=normalized.slice(0,-1).map(encode).join(',');
    const old=table.get(key),d=old?compare(normalized.at(-1)!,old.a.at(-1)!):-1n;
    if(d<0n||(!d&&strict))table.set(key,{a:normalized,strict});
  }
  return [...table.values()];
}
function partition(rows:Bound[],j:number){
  const lower:Bound[]=[],upper:Bound[]=[],rest:Bound[]=[];
  for(const row of rows){
    const n=row.a[j][0];
    (n>0n?lower:n<0n?upper:rest).push(row);
  }
  return {lower,upper,rest,cost:lower.length*upper.length};
}

function boundsOf(n:number,rows:Constraint[]){
  const bounds:Bound[]=[],avoid:Q[][]=[];
  for(const {op,p} of rows){
    if(!affine(p))throw new Error('该式含非线性项');
    const a=coefficients(p,n);
    if(op==='!=')avoid.push(a);
    if(op==='='||op==='>='||op==='>')bounds.push({a,strict:op==='>'});
    if(op==='='||op==='<='||op==='<')bounds.push({a:a.map(negate),strict:op==='<'});
  }
  return {bounds,avoid};
}
function eliminate(rows:Bound[],axes:number[],budget:{fuel:number}){
  const {j,lower,upper,rest,cost}=axes.map(j=>({j,...partition(rows,j)})).sort((a,b)=>a.cost-b.cost)[0];
  budget.fuel-=rows.length+cost;
  if(budget.fuel<0||cost>3000)throw new Error('仿射不等式消元超出预算');
  for(const l of lower)for(const u of upper){
    const a=l.a.map((v,i)=>difference(times(u.a[i],l.a[j]),times(v,u.a[j])));
    rest.push({a:checkSize(a),strict:l.strict||u.strict});
  }
  return {j,lower,upper,rest};
}
export function linearFeasibility(r:Ring,rows:Constraint[]):Decision{
  const n=r.names.length,{bounds,avoid}=boundsOf(n,rows);
  const budget={fuel:18000};
  // Fourier-Motzkin elimination. A lower and upper bound can coincide
  // only if both allow equality. Reconstruct a point in reverse order.
  function solve(input:Bound[],axes=r.names.map((_,i)=>i)):Q[]|undefined{
    const rows=compact(input);
    if(!rows)return;
    if(!rows.length)return Array<Q>(n).fill(zero);
    const {j,lower,upper,rest}=eliminate(rows,axes,budget);
    const point=solve(rest,axes.filter(i=>i!==j));
    if(!point)return;
    let lo:Q|undefined,hi:Q|undefined;
    for(const {a} of lower){
      const q=divide(negate(at(a,point)),a[j]);
      if(!lo||compare(q,lo)>0n)lo=q;
    }
    for(const {a} of upper){
      const q=divide(negate(at(a,point)),a[j]);
      if(!hi||compare(q,hi)<0n)hi=q;
    }
    point[j]=lo&&hi?midpoint(lo,hi):lo?plus(lo,one):hi?difference(hi,one):zero;
    return checkSize(point);
  }
  let x=solve(bounds);
  if(!x)return {kind:'excluded',lines:['线性边界相互矛盾']};
  // A convex rational polyhedron can avoid finitely many hyperplanes if
  // it is contained in none of them. A segment to a point off the next
  // plane has at most one forbidden ratio for each previous plane.
  for(let i=0;i<avoid.length;i++){
    const a=avoid[i];
    if(at(a,x)[0])continue;
    const y=solve([...bounds,{a,strict:true}])??solve([...bounds,{a:a.map(negate),strict:true}]);
    if(!y)return {kind:'excluded',lines:['线性条件强制非零项为零']};
    const start=x;
    for(let k=1;k<=i+1;k++){
      const t:Q=[1n,BigInt(k)];
      const candidate=start.map((v,j)=>plus(v,times(t,difference(y[j],v))));
      if(avoid.slice(0,i+1).every(h=>at(h,candidate)[0])){x=checkSize(candidate);break;}
    }
  }
  return checkedPoint(r,rows,x);
}

// The projection of a convex polyhedron is an interval. A disequality
// can split that interval, so project both strict branches independently.
function projected(n:number,rows:Constraint[],budget:{fuel:number}){
  const {bounds,avoid}=boundsOf(n,rows),result:Bound[][]=[];
  if(avoid.length>8)throw new Error('非零分支过多, 未能推出完整参数范围');
  function branch(input:Bound[],i:number){
    let rows=compact(input);
    if(!rows)return;
    if(i<avoid.length){
      branch([...rows,{a:avoid[i],strict:true}],i+1);
      branch([...rows,{a:avoid[i].map(negate),strict:true}],i+1);
      return;
    }
    let axes=Array.from({length:n-1},(_,i)=>i);
    while(axes.length&&rows.length){
      const {j,rest}=eliminate(rows,axes,budget);
      axes=axes.filter(i=>i!==j);rows=compact(rest);
      if(!rows)return;
    }
    result.push(rows);
  }
  branch(bounds,0);
  return result;
}
export function affineConditions(r:Ring,domain:Constraint[],counter:Constraint[]){
  const n=r.names.length,budget={fuel:24000};
  const feasible=projected(n,domain,budget),bad=projected(n,counter,budget);
  const endpoints=new Map<string,Q>();
  for(const {a} of [...feasible,...bad].flat()){
    const v=divide(negate(a[n]),a[n-1]);
    endpoints.set(encode(v),v);
  }
  if(endpoints.size>256)throw new Error('投影区间过多');
  const cuts=[...endpoints.values()].sort((a,b)=>Number(compare(a,b)));
  const samples:Q[]=[];
  for(let i=0;i<=cuts.length;i++){
    const a=cuts[i-1],b=cuts[i];
    samples.push(a&&b?midpoint(a,b):a?plus(a,one):b?difference(b,one):zero);
    if(b)samples.push(b);
  }
  const contains=(branches:Bound[][])=>samples.map(t=>branches.some(rows=>rows.every(({a,strict})=>{
    const v=plus(times(t,a[n-1]),a[n])[0];
    return strict?v>0n:v>=0n;
  })));
  const ok=contains(feasible),no=contains(bad);
  const format=(cells:boolean[])=>r.names[n-1]+' ∈ '+intervalUnion(cuts.map(encode),cells).text;
  return {domain:format(ok),counter:format(no),valid:format(ok.map((v,i)=>v&&!no[i]))};
}
