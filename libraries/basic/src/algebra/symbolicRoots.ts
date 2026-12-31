import {coefficient,plus,times,univariate as q,type Rational as Q} from '@projective3d/library';
import {check,distinct,monic,type Domain,type RationalFunction} from './symbolicRational.ts';

type P=q.Poly;
const fields={C:'ℂ',Q:'ℚ',R:'ℝ'};
export function polynomial(p:P,x:string){
  let text='';
  for(let i=p.length-1;i>=0;i--){
    const [n,d]=p[i];
    if(!n)continue;
    const c=q.encode([n<0n?-n:n,d]);
    text+=(text?n<0n?' - ':' + ':n<0n?'-':'')+(i&&c==='1'?'':c)+(i?x:'')+(i>1?'^'+i:'');
  }
  return text||'0';
}
export function exclusion(p:P,x:string){
  return p.length<2?'':p.length===2?x+' ≠ '+q.encode(q.negate(p[0])):polynomial(p,x)+' ≠ 0';
}
export function condition(p:P,x:string){
  return p.length<2?'':', '+exclusion(p,x);
}
function sqrt(n:bigint){
  if(!n)return 0n;
  let root=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  for(;;){
    const next=(root+n/root)/2n;
    if(next>=root)return root;
    root=next;
  }
}
// The input is monic. Complete the square before taking a radical, so
// common factors such as the 4 in x² - 2 = 0 never enter the printed root.
function quadratic(p:P,domain:Domain){
  const center=times(p[1],[-1n,2n]),delta=q.difference(times(center,center),p[0]);
  const complex=delta[0]<0n;
  if(complex&&domain!=='C')return [];
  const [n,d]=complex?q.negate(delta):delta;
  const a=sqrt(n),b=sqrt(d),exact=a*a===n&&b*b===d;
  if(!exact&&domain==='Q')return [];
  if(!complex&&exact)return [q.encode(q.difference(center,[a,b])),q.encode(plus(center,[a,b]))];
  const radius=exact?a===b?'':q.encode([a,b]):'sqrt('+q.encode([n,d])+')';
  const offset=radius+(complex?'i':'');
  return center[0]?[q.encode(center)+' - '+offset,q.encode(center)+' + '+offset]:['-'+offset,offset];
}
function linear(root:Q){return [q.negate(root),q.one];}
function split(p:P){
  const roots=q.rationalRoots(p).sort((a,b)=>q.compare(a,b)<0n?-1:q.compare(a,b)>0n?1:0);
  const rest=roots.reduce<P>((r,t)=>q.quotient(r,linear(t)),p);
  return {roots,rest};
}
function factorFor(x:string,root:string){
  if(root==='0')return x;
  if(root.includes(' '))return '('+x+' - ('+root+'))';
  return '('+x+(root.startsWith('-')?' + '+root.slice(1):' - '+root)+')';
}
export function factored(p:P,x:string,domain:Domain){
  if(p.length<2)return polynomial(p,x);
  const lead=q.encode(p.at(-1)!);
  let text=lead==='1'?'':lead==='-1'?'-':lead;
  // Split square-free layers separately to keep each multiplicity.
  for(const layer of q.decompose(monic(p)).factors){
    const poly=layer.coefficients.map(coefficient);
    const {roots,rest}=split(poly);
    const suffix=layer.multiplicity===1?'':'^'+layer.multiplicity;
    for(const root of roots)text+=factorFor(x,q.encode(root))+suffix;
    if(rest.length>1){
      if(rest.length>3)throw new Error('剩余高次因子尚不能完整分解');
      const other=quadratic(rest,domain);
      if(other.length)for(const root of other)text+=factorFor(x,root)+suffix;
      else text+='('+polynomial(rest,x)+')'+suffix;
    }
  }
  return text;
}

// Sturm intervals order the real roots, even when two endpoints have
// different minimal polynomials. No approximate comparison is involved.
function realLabels(poly:P,intervals:q.Interval[],x:string){
  const {roots,rest}=split(poly);
  const labels=new Map<q.Interval,string>();
  for(const root of roots){
    const interval=intervals.find(q.rootTest(linear(root)));
    if(!interval)throw new Error('未能核验有理根');
    labels.set(interval,q.encode(root));
  }
  if(rest.length>1){
    const remaining=intervals.filter(q.rootTest(rest));
    const names=rest.length===3?quadratic(rest,'R'):remaining.map((_,i)=>'RootR('+polynomial(rest,x)+', '+(i+1)+')');
    if(names.length!==remaining.length)throw new Error('未能核验实根');
    remaining.forEach((interval,i)=>labels.set(interval,names[i]));
  }
  return labels;
}
function equation(f:RationalFunction,x:string,domain:Domain){
  if(!f.num.length)return fields[domain]+condition(f.guard,x);
  const numerator=distinct(f.num);
  const p=q.quotient(numerator,q.common(numerator,f.guard));
  if(p.length<2)return '∅';
  let result:string[];
  if(domain==='R'){
    const intervals=q.decompose(p).roots.map(r=>r.interval);
    const labels=realLabels(p,intervals,x);
    result=intervals.map(i=>labels.get(i)!);
  }else{
    const {roots,rest}=split(p);
    result=roots.map(q.encode);
    if(domain==='C'){
      if(rest.length>3)throw new Error('剩余高次方程尚不能完整求出复根');
      if(rest.length===3)result.push(...quadratic(rest,domain));
    }
  }
  return result.length?'{'+result.join(', ')+'}':'∅';
}

export function solution(f:RationalFunction,x:string,op:string,domain:Domain){
  if(op==='='||op==='==')return equation(f,x,domain);
  if(op==='!='){
    if(!f.num.length)return '∅';
    const zeros=distinct(f.num);
    const legal=q.quotient(zeros,q.common(zeros,f.guard));
    return fields[domain]+condition(q.product(f.guard,legal),x);
  }
  if(domain==='C')throw new Error('复数域不支持有序不等式');
  return jointSolution([{f,op}],x,domain);
}

export function accepts(op:string,sign:bigint){
  switch(op){
    case '=':case '==':return sign===0n;
    case '!=':return sign!==0n;
    case '<':return sign<0n;
    case '<=':return sign<=0n;
    case '>':return sign>0n;
    case '>=':return sign>=0n;
    default:throw new Error('不支持此关系符号');
  }
}
export type Relation={f:RationalFunction;op:string};
export function jointSolution(relations:Relation[],x:string,domain:Domain){
  if(domain==='C')throw new Error('复数域不支持有序不等式');
  const unionRoots=(a:P,b:P)=>check(q.product(a,q.quotient(b,q.common(a,b))));
  let zeros=[q.one],guard=[q.one];
  const tests=relations.map(({f,op})=>{
    if(f.num.length)zeros=unionRoots(zeros,distinct(f.num));
    guard=unionRoots(guard,f.guard);
    return {f,op,zero:q.rootTest(f.num)};
  });
  const legal=q.quotient(zeros,q.common(zeros,guard));
  const cuts=q.decompose(q.product(legal,guard)).roots.map(r=>r.interval);
  const holes=realLabels(guard,cuts,x),roots=realLabels(legal,cuts,x);
  const labels=cuts.map(t=>holes.get(t)??roots.get(t));
  if(labels.some(label=>!label))throw new Error('未能核验不等式端点');
  // Alternate open cells and endpoints. Merge consecutive true cells,
  // including singleton solutions at even-multiplicity roots.
  const included:boolean[]=[];
  for(let i=0;i<=cuts.length;i++){
    const lo=cuts[i-1]?.[1],hi=cuts[i]?.[0];
    const t=lo&&hi?q.midpoint(lo,hi):lo?plus(lo,q.one):hi?q.difference(hi,q.one):q.zero;
    const signs=tests.map(({f})=>q.valueAt(f.num,t)[0]*q.valueAt(f.den,t)[0]);
    included.push(tests.every(({op},j)=>accepts(op,signs[j])));
    // At a legal cut the sign of each non-vanishing relation continues
    // from the cell immediately to the left, including irrational cuts.
    if(i<cuts.length)included.push(!holes.has(cuts[i])&&tests.every(({op,zero},j)=>
      accepts(op,zero(cuts[i])?0n:signs[j])));
  }
  if(included.every(Boolean))return fields[domain];
  const parts:string[]=[];
  for(let i=0;i<included.length;i++){
    if(!included[i])continue;
    const start=i;
    while(included[i+1])i++;
    const left=labels[Math.floor((start-1)/2)]??'-∞',right=labels[Math.floor(i/2)]??'∞';
    if(i===start&&i%2){
      if(domain==='R'||/^-?\d+(?:\/\d+)?$/.test(left))parts.push('{'+left+'}');
    }else parts.push((start%2?'[':'(')+left+', '+right+(i%2?']':')'));
  }
  if(!parts.length)return '∅';
  const union=parts.join(' ∪ ');
  return domain==='Q'?'ℚ ∩ ('+union+')':union;
}
