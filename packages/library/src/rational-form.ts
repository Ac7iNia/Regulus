import type {SymbolicTerm as Term} from '@projective3d/contracts';
import {linearFactors} from './linear-factors.ts';
import {add,multiply,coefficient,gcd,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {divide,encode,negate,one} from './roots.ts';

type Ratio={n:P;d:P};
type Item={powers:number[];value:Q};
export type AlgebraMode='Expand'|'Simplify'|'Factor';
const degree=(t:Item)=>t.powers.reduce((s,x)=>s+x,0);
function order(a:Item,b:Item){
  const diff=degree(b)-degree(a);
  if(diff)return diff;
  for(let i=0;i<a.powers.length;i++)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
  return 0;
}
const sorted=(p:P)=>[...p.values()].sort(order);
const lead=(p:P)=>sorted(p)[0];
const single=(powers:number[],value:Q):P=>new Map(value[0]?[[powers.join(),{powers,value}]]:[]);
function scaled(p:P,v:Q):P{
  return new Map([...p].map(([k,t])=>[k,{...t,value:times(t.value,v)}]));
}
const monic=(p:P)=>p.size?scaled(p,divide(one,lead(p).value)):p;
const isConstant=(p:P)=>!p.size||degree(lead(p))===0;
const abs=(x:bigint)=>x<0n?-x:x;

function exactRoot(n:bigint){
  if(n<0n)return;
  let x=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  while(x*x>n)x=(x+n/x)/2n;
  return x*x===n?x:undefined;
}
type Arithmetic={sum:(a:P,b:P)=>P;sub:(a:P,b:P)=>P;mul:(a:P,b:P)=>P};
export function polynomialSquareRoot(p:P,ring:Arithmetic):P|undefined{
  if(!p.size)return new Map();
  const {value:[a,b],powers}=lead(p);
  if(powers.some(k=>k%2))return;
  const x=exactRoot(a),y=exactRoot(b);
  if(!x||!y)return;
  const first=single(powers.map(k=>k/2),[x,y]),t=lead(first);
  let root=first;
  for(let i=0;i<64;i++){
    const rem=ring.sub(p,ring.mul(root,root));
    if(!rem.size)return root;
    const r=lead(rem),ex=r.powers.map((k,j)=>k-t.powers[j]);
    if(ex.some(k=>k<0)||root.has(ex.join()))return;
    root=ring.sum(root,single(ex,divide(r.value,times([2n,1n],t.value))));
  }
}

// Sparse Q[X] arithmetic. The original expression remains the evaluation
// program, including all excluded values, even when the printed form is zero.
export function rationalForm(tree:Term,ids:readonly string[],mode:AlgebraMode='Simplify',reduce?:(p:P)=>P){
  return evaluateRational(tree,ids,mode,reduce).form;
}
export function rationalParts(tree:Term,ids:readonly string[]){
  const {n,d,poles}=evaluateRational(tree,ids,'Expand');
  return {n,d,poles};
}
function evaluateRational(tree:Term,ids:readonly string[],mode:AlgebraMode,reduce?:(p:P)=>P){
  if(ids.length>32)throw new Error('一次最多整理 32 个符号');
  let work=350000;
  const zero=()=>Array<number>(ids.length).fill(0);
  const unit=single(zero(),one);
  function checked(p:P){
    for(const [k,t] of p)if(!t.value[0])p.delete(k);
    work-=p.size+1;
    if(work<0||p.size>2048)throw new Error('多项式过大, 请分步整理');
    return p;
  }
  const sum=(p:P,q:P)=>checked(add(p,q));
  const mul=(p:P,q:P)=>{
    work-=p.size*q.size;
    if(work<0)throw new Error('多项式过大, 请分步整理');
    return checked(multiply(p,q,512));
  };
  const sub=(p:P,q:P)=>sum(p,scaled(q,negate(one)));
  function quotient(p:P,q:P){
    if(!q.size)throw new Error('分母恒等于零');
    const b=lead(q);
    let result:P=new Map();
    while(p.size){
      const a=lead(p),delta=a.powers.map((n,i)=>n-b.powers[i]);
      if(delta.some(x=>x<0))return;
      const t=single(delta,divide(a.value,b.value));
      result=sum(result,t);p=sub(p,mul(t,q));
    }
    return result;
  }
  // Primitive pseudo-remainder sequence, viewing each successive variable
  // as univariate over the remaining polynomial ring (Gauss's lemma).
  function coefficients(p:P,i:number){
    const rows=new Map<number,P>();
    let high=-1;
    for(const t of p.values()){
      const ex=t.powers[i],powers=t.powers.slice();powers[i]=0;
      if(!rows.has(ex))rows.set(ex,new Map());
      rows.get(ex)!.set(powers.join(),{powers,value:t.value});high=Math.max(high,ex);
    }
    return {rows,high,lc:rows.get(high)!};
  }
  function primitive(p:P,i:number){
    let content:P=new Map();
    for(const row of coefficients(p,i).rows.values()){
      content=common(content,row,i+1);
      if(isConstant(content))return {content:unit,part:monic(p)};
    }
    return {content,part:monic(quotient(p,content)!)};
  }
  function common(a:P,b:P,i=0):P{
    if(!b.size)return monic(a);
    if(!a.size)return monic(b);
    if(i>=ids.length||isConstant(a)||isConstant(b))return unit;
    if(quotient(a,b))return monic(b);
    if(quotient(b,a))return monic(a);
    const left=primitive(a,i),right=primitive(b,i);
    const c=common(left.content,right.content,i+1);
    let u=left.part,v=right.part;
    while(v.size){
      const y=coefficients(v,i);
      if(y.high===0)return c;
      while(u.size){
        const x=coefficients(u,i);
        if(x.high<y.high)break;
        const shift=zero();shift[i]=x.high-y.high;
        u=sub(mul(y.lc,u),mul(mul(x.lc,single(shift,one)),v));
      }
      [u,v]=[v,u.size?primitive(u,i).part:u];
    }
    return monic(mul(c,u));
  }
  function simplify({n,d}:Ratio):Ratio{
    if(!d.size)throw new Error('分母恒等于零');
    if(!n.size)return {n,d:unit};
    const h=common(n,d);
    if(!isConstant(h)){
      const a=quotient(n,h),b=quotient(d,h);
      if(!a||!b)throw new Error('未能验证公因式');
      n=a;d=b;
    }
    const scale=divide(one,lead(d).value);
    return {n:scaled(n,scale),d:scaled(d,scale)};
  }
  const label=(i:number)=>'@'+i;
  function print(p:P){
    return sorted(p).map(({value:[n,d],powers},index)=>{
      const vars=powers.flatMap((e,i)=>e?[label(i)+(e===1?'':'^'+e)]:[]);
      if(!vars.length||abs(n)!==d)vars.unshift(encode([abs(n),d]));
      return (n<0n?'-':index?'+':'')+vars.join('*');
    }).join('')||'0';
  }
  const conditions=new Set<string>(),poles:P[]=[];
  function exclude(p:P){
    if(!p.size)throw new Error('分母恒等于零或零的非正次幂');
    if(!isConstant(p)){
      const q=monic(p),key=print(q)+'≠0';
      if(!conditions.has(key))poles.push(q);
      conditions.add(key);
    }
  }
  const cache=new Map<Term,Ratio>();
  function visit(t:Term):Ratio{
    const prev=cache.get(t);if(prev)return prev;
    // A flat sum can have tens of thousands of terms. Walk the left
    // branch iteratively and still visit every denominator in source order.
    let node=t;
    const pending:Extract<Term,{op:'binary'}>[]=[];
    while(node.op==='binary'&&!cache.has(node)){
      pending.push(node);
      node=node.a;
    }
    let result=cache.get(node)??reduced(calculate(node));
    for(let i=pending.length-1;i>=0;i--)result=reduced(calculate(pending[i],result));
    cache.set(t,result);return result;
  }
  function reduced(value:Ratio):Ratio{
    // In a quotient algebra reduce each subexpression before checking its
    // use as a denominator. Reducing just the final quotient loses holes.
    return reduce?{n:reduce(value.n),d:reduce(value.d)}:value;
  }
  function calculate(t:Term,left?:Ratio):Ratio{
    if(t.op==='symbol'){
      const i=ids.indexOf(t.id);if(i<0)throw new Error('找不到自由符号');
      const powers=zero();powers[i]=1;return {n:single(powers,one),d:unit};
    }
    if(t.op==='number'){
      const q=t.value.exact;
      if(t.value.dimension||!q||!/^[-+]?\d+(?:\/\d+)?$/.test(q))throw new Error('此操作需要无量纲有理系数');
      const value=coefficient(q);
      // single() drops a zero numerator, so reject 0/0 before building it.
      if(!value[1])throw new Error('分母不能为 0');
      return {n:single(zero(),value),d:unit};
    }
    const a=left??visit(t.a);
    if(t.op==='unary'){
      if(t.operator==='+')return a;
      if(t.operator==='-')return {n:scaled(a.n,negate(one)),d:a.d};
      throw new Error('此操作只支持有理式');
    }
    if(t.op==='power'){
      if(!Number.isSafeInteger(t.exponent))throw new Error('有理式的指数必须为安全整数');
      if(t.exponent<=0)exclude(a.n);
      function power(base:P,k:number):P{
        if(!k||base===unit)return unit;
        if(k===1)return mul(unit,base);
        const half=power(base,Math.floor(k/2));
        // Dense expansions can exceed a single product's limit while
        // repeated multiplication by the sparse base still fits.
        if(half.size*half.size>50000){
          let result=half;
          for(let j=Math.floor(k/2);j<k;j++)result=mul(result,base);
          return result;
        }
        const square=mul(half,half);
        return k%2?mul(square,base):square;
      }
      const k=Math.abs(t.exponent),n=power(a.n,k),d=power(a.d,k);
      return t.exponent<0?{n:d,d:n}:{n,d};
    }
    const b=visit(t.b);
    if(t.operator==='/'){exclude(b.n);return {n:mul(a.n,b.d),d:mul(a.d,b.n)};}
    if(t.operator==='*')return {n:mul(a.n,b.n),d:mul(a.d,b.d)};
    if(!['+','-'].includes(t.operator))throw new Error('暂不支持此运算');
    const combine=t.operator==='+'?sum:sub;
    if(a.d===unit&&b.d===unit)return {n:combine(a.n,b.n),d:unit};
    return {n:combine(mul(a.n,b.d),mul(b.n,a.d)),d:mul(a.d,b.d)};
  }
  function factors(p:P):P[]{
    if(p.size<2)return [p];
    const terms=sorted(p),powers=zero().map((_,i)=>Math.min(...terms.map(t=>t.powers[i])));
    let n=0n,d=1n;
    for(const {value:[a,b]} of terms){n=gcd(n,a);d=d/gcd(d,b)*b;}
    if(terms[0].value[0]<0n)n=-n;
    if(powers.some(Boolean)||n!==d){
      const h=single(powers,[n,d]);
      return [h,...factors(quotient(p,h)!)];
    }
    if(degree(terms[0])<2)return [p];
    const active=zero().map((_,i)=>i).filter(i=>terms.some(t=>t.powers[i]));
    // Continue splitting the nonlinear remainder by coefficient content.
    for(const i of active){
      let h:P=new Map();
      for(const q of coefficients(p,i).rows.values()){
        h=common(h,q);if(isConstant(h))break;
      }
      if(!isConstant(h))return [...factors(h),...factors(quotient(p,h)!)];
    }
    const variable=(i:number)=>{const a=zero();a[i]=1;return single(a,one);};
    // A repeated multivariate factor divides a partial derivative.
    // A quadratic in one variable splits over Q[others] when its
    // discriminant is a polynomial square. Always verify by division.
    for(const i of active){
      const {rows,high,lc}=coefficients(p,i);
      if(high<2)continue;
      const derivative:P=new Map();
      for(const t of terms)if(t.powers[i]){
        const powers=t.powers.slice(),value=times(t.value,[BigInt(powers[i]--),1n]);
        derivative.set(powers.join(),{powers,value});
      }
      let factor=common(p,derivative);
      if(isConstant(factor)&&high===2){
        const b=rows.get(1)??new Map(),c=rows.get(0)??new Map();
        const root=polynomialSquareRoot(sub(mul(b,b),scaled(mul(lc,c),[4n,1n])),{sum,sub,mul});
        if(root)factor=common(p,sum(scaled(mul(variable(i),lc),[2n,1n]),sum(b,root)));
      }
      if(!isConstant(factor)&&degree(lead(factor))<degree(terms[0])){
        const q=quotient(p,factor);
        if(q)return [...factors(factor),...factors(q)];
      }
    }
    return [p];
  }
  let warning:string|undefined;
  function show(p:P){
    if(mode!=='Factor')return print(p);
    if(!p.size||isConstant(p))return print(p);
    const split=linearFactors(p);
    warning??=split.warning;
    const parts:string[]=[];
    const wrapped=(q:P)=>q.size>1?'('+print(q)+')':print(q);
    for(const {polynomial:q,multiplicity:m} of split.factors)
      parts.push(wrapped(q)+(m===1?'':'^'+m));
    const rest=factors(split.remainder);
    if(!parts.length&&rest.length===1)return print(p);
    if(rest.length>1||print(rest[0])!=='1')parts.push(...rest.map(wrapped));
    return parts.join('*');
  }
  const original=visit(tree);
  const {n,d}=mode==='Expand'?original:simplify(original);
  const text=print(d)==='1'?show(n):'('+show(n)+')/('+show(d)+')';
  return {n,d,poles,form:{text,conditions:[...conditions],ids,...(warning?{warning}:{})}};
}
