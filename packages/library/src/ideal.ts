import {mathLimits} from '@projective3d/contracts';
import {add,coefficient,multiply,parseBudgetedTerms,parseTerms,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {divide,encode,negate,one,zero,trim,type Poly} from './roots.ts';
import {signedSubresultants} from './subresultants.ts';

type Item={powers:number[];value:Q};
// Preserve the 4096-character binary limit including a negative sign.
const upper=1n<<4096n,lower=-(upper>>1n);
export const oversizedCoefficient=([n,d]:Q)=>n>=upper||n<=lower||d>=upper||d<=lower;
const lex=(a:Item,b:Item)=>{
  for(let i=0;i<a.powers.length;i++)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
  return 0;
};
const total=(a:Item)=>a.powers.reduce((s,k)=>s+k,0);
const grevlex=(a:Item,b:Item)=>{
  const degree=total(b)-total(a);
  if(degree)return degree;
  for(let i=a.powers.length-1;i>=0;i--)if(a.powers[i]!==b.powers[i])return a.powers[i]-b.powers[i];
  return 0;
};
const shift=(a:Item,b:Item)=>a.powers.map((x,i)=>x-b.powers[i]);
const divides=(a:Item,b:Item)=>a.powers.every((x,i)=>x<=b.powers[i]);
function head(p:P,order:typeof lex){
  let a:Item|undefined;
  for(const b of p.values())if(!a||order(b,a)<0)a=b;
  if(!a)throw new Error('零多项式没有首项');
  return a;
}
export const leading=(p:P)=>head(p,lex);
export const constant=(p:P)=>!p.size||leading(p).powers.every(n=>!n);
export const independent=(p:P,count:number)=>[...p.values()].every(t=>t.powers.slice(0,count).every(x=>!x));
export function univariate(p:P,index:number){
  const row:Poly=[];
  for(const t of p.values()){
    if(t.powers.some((n,i)=>n&&i!==index))throw new Error('仍有其它变量');
    const n=t.powers[index];
    // Sparse exponents are safe integers, not dense array lengths.
    // Budget one native-width reference per coefficient, including gaps.
    if(!Number.isSafeInteger(n)||n<0||n>=mathLimits.requestBytes/8)
      throw new Error('稠密单变量系数表超出预算');
    while(row.length<=n)row.push(zero);
    row[n]=t.value;
  }
  return trim(row);
}

type MonomialOrder='lex'|'grevlex';
const newBudget=(shared=false)=>({remaining:550000,shared});
let requestBudget:ReturnType<typeof newBudget>|undefined;
export const ringBudgetActive=()=>!!requestBudget;
// One synchronous algebra request can change variables or construct many
// independent auxiliary rings. Nested helpers must not reset its meter.
export function withRingBudget<T>(fn:()=>T):T{
  if(requestBudget)return fn();
  requestBudget=newBudget(true);
  try{return fn();}finally{requestBudget=undefined;}
}

// Outside a request legacy callers keep their per-ring computation budget.
export class Ring{
  readonly names:string[];
  readonly monomialOrder:MonomialOrder;
  private budget=requestBudget??newBudget();
  private degree:number;
  private order:typeof lex;
  constructor(names:string[],mode?:'matrix'|MonomialOrder){
    this.monomialOrder=mode==='grevlex'?'grevlex':'lex';
    this.order=mode==='grevlex'?grevlex:lex;
    // Generic sparse elimination accepts the same inputs as rationalForm.
    // Ideal computations and rank loci keep their own smaller limits.
    const limit=32;
    this.degree=mode==='matrix'?512:64;
    if(!names.length||names.length>limit||new Set(names).size!==names.length||names.some(x=>!/^[_a-zA-Z][_a-zA-Z0-9]{0,30}$/.test(x)))throw new Error('请输入 1 到 '+limit+' 个互异的变量名');
    this.names=names;
  }
  fork(names:string[],mode:MonomialOrder=this.monomialOrder):Ring{
    const ring=new Ring(names,mode);
    ring.budget=requestBudget??this.budget;
    return ring;
  }
  // Keep fuel for assembling an already certified result. The callback
  // and its forks still spend on the original meters. On an overrun,
  // charge the entire optional allowance and restore only the reserve.
  optional<T>(reserve:number,run:()=>T):T{
    const meters=requestBudget&&requestBudget!==this.budget?[this.budget,requestBudget]:[this.budget];
    if(!Number.isSafeInteger(reserve)||reserve<0)throw new Error('无效的预留开销');
    if(meters.some(m=>m.remaining<reserve))throw new Error('可选消元超出预算');
    for(const meter of meters)meter.remaining-=reserve;
    try{return run();}
    finally{for(const meter of meters)meter.remaining=Math.max(0,meter.remaining)+reserve;}
  }
  spend(n:number):void{
    if(!Number.isSafeInteger(n)||n<0)throw new Error('无效的计算开销');
    this.budget.remaining-=n;
    if(this.budget.remaining<0)throw new Error('精确消元超出预算, 请减少次数或变量');
  }
  private charge(n:number){this.spend(n+1);}
  private read(source:string,ids:string[]){
    if(!this.budget.shared&&this.degree!==Number.MAX_SAFE_INTEGER)return parseTerms(source,ids);
    const meter={products:0,peakTerms:0,inputExponent:0,coefficientBits:0};
    // Stop *before* a product would exceed the request budget. The parser
    // records attempted products even on a syntax or arithmetic failure.
    try{
      return parseBudgetedTerms(source,ids,{
        maxProducts:this.budget.remaining,maxTerms:1200,maxCoefficientBits:4096,
        maxExponent:this.degree,maxDegree:this.degree,maxAxisDegree:this.degree
      },meter);
    }catch(error){
      if(meter.inputExponent>this.degree)throw new Error('当前多项式总次数上限为 '+this.degree);
      throw error;
    }finally{
      this.spend(meter.products);
    }
  }
  private checked(p:P){
    this.charge(p.size);
    if(p.size>1200)throw new Error('中间多项式过大');
    for(const [key,t] of p){
      if(!t.value[0])p.delete(key);
      else if(oversizedCoefficient(t.value))throw new Error('精确系数过大');
    }
    return p;
  }
  parse(source:string):P{
    if(this.budget.shared)this.charge(source.length);
    const ids=this.names.map((_,i)=>'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef'[i]);
    const parse=(s:string)=>{
      if(!s.trim()||s.length>mathLimits.scalar)throw new Error('请检查多项式长度');
      const encoded=s.replace(/[A-Za-z_]\w*/g,key=>{
        const i=this.names.indexOf(key);
        if(i<0)throw new Error('未声明变量 '+key+', 乘法请用 *');
        return ids[i];
      });
      const p:P=new Map();
      for(const term of this.read(encoded,ids)){
        const powers=term.powers.slice(0,ids.length);
        p.set(powers.join(),{powers,value:coefficient(term.coefficient)});
      }
      return this.checked(p);
    };
    const parts=source.split('=');
    if(parts.length>2)throw new Error('每行只接受一个等式');
    return parts.length===1?parse(source):this.sub(parse(parts[0]),parse(parts[1]));
  }
  term(powers:number[],value:Q=one):P{
    if(this.budget.shared)this.spend(1);
    if(powers.length!==this.names.length)throw new Error('多项式变量数不匹配');
    return new Map(value[0]?[[powers.join(),{powers,value}]]:[]);
  }
  scalar(value:Q=one){return this.term(this.names.map(()=>0),value);}
  variable(i:number){return this.term(this.names.map((_,j)=>Number(i===j)));}
  sum(a:P,b:P){return this.checked(add(a,b));}
  // For a private, initially empty accumulator. Charge the same fuel as a
  // sum with one monomial, without copying and rechecking the whole map.
  append(p:P,powers:number[],value:Q){
    if(powers.length!==this.names.length)throw new Error('多项式变量数不匹配');
    const key=powers.join(),old=p.get(key);
    if(value[0])p.set(key,{powers,value:old?plus(old.value,value):value});
    this.charge(p.size);
    if(p.size>1200)throw new Error('中间多项式过大');
    const item=p.get(key);
    if(item&&!item.value[0])p.delete(key);
    else if(item&&oversizedCoefficient(item.value))throw new Error('精确系数过大');
  }
  mul(a:P,b:P){this.charge(a.size*b.size);return this.checked(multiply(a,b,this.degree));}
  scale(p:P,q:Q){
    if(!q[0]||p.size>1200)return this.mul(p,this.scalar(q));
    this.charge(p.size);
    const result:P=new Map();
    for(const [key,{powers,value}] of p)if(value[0]){
      if(powers.reduce((x,y)=>x+y,0)>this.degree)throw new Error('当前多项式总次数上限为 '+this.degree);
      result.set(key,{powers:powers.slice(),value:times(value,q)});
    }
    return this.checked(result);
  }
  sub(a:P,b:P){return this.sum(a,this.scale(b,negate(one)));}
  leading(p:P){return head(p,this.order);}
  monic(p:P){return p.size?this.scale(p,divide(one,this.leading(p).value)):p;}
  derivative(p:P,i:number){
    const q:P=new Map();
    for(const t of p.values())if(t.powers[i]){
      const powers=t.powers.slice(),value=times(t.value,[BigInt(powers[i]--),1n]);
      q.set(powers.join(),{powers,value});
    }
    return this.checked(q);
  }
  print(p:P){
    return [...p.values()].sort(this.order).map(({value:[n,d],powers},i)=>{
      const a=n<0n?-n:n;
      const factors=powers.flatMap((k,j)=>k?[this.names[j]+(k===1?'':'^'+k)]:[]);
      if(!factors.length||a!==d)factors.unshift(encode([a,d]));
      return (n<0n?'-':i?'+':'')+factors.join('*');
    }).join('')||'0';
  }
  divide(p:P,basis:P[],sugars?:number[]){
    if(this.budget.shared)this.spend(1);
    const leads=basis.map(b=>this.leading(b)),q=basis.map(()=>new Map() as P),r:P=new Map();
    let sugar=0;
    p=new Map(p);
    while(p.size){
      this.charge(p.size+leads.length);
      const a=this.leading(p),i=leads.findIndex(b=>divides(b,a));
      if(i<0){const k=a.powers.join();r.set(k,a);p.delete(k);continue;}
      const t=this.term(shift(a,leads[i]),divide(a.value,leads[i].value));
      if(sugars)sugar=Math.max(sugar,sugars[i]+total(a)-total(leads[i]));
      q[i]=this.sum(q[i],t);
      p=this.sub(p,this.mul(t,basis[i]));
    }
    return {r,q,sugar};
  }
  // Buchberger with coprime and chain criteria. Reduce a
  // minimal basis only after all critical pairs have been exhausted.
  basis(input:P[],combinations?:P[][]){
    if(this.budget.shared)this.spend(1);
    const basis:P[]=[],heads:Item[]=[],sugars:number[]=[];
    const pairs:{j:number;k:number;l:Item;sugar:number}[]=[];
    const done:Set<number>[]=[];
    // Track rows only on request. Keys follow the actual reducer objects
    // through minimalisation and sorting. Every row is in ORIGINAL inputs.
    const rows=combinations?new Map<P,P[]>():undefined;
    const reduceRow=(row:P[],q:P[],reducers:P[])=>{
      this.charge(row.length);
      q.forEach((factor,j)=>{
        if(!factor.size)return;
        this.charge(row.length);
        rows!.get(reducers[j])!.forEach((c,i)=>{
          if(c.size)row[i]=this.sub(row[i],this.mul(factor,c));
        });
      });
      return row;
    };
    const insert=(p:P,initial:number,source:()=>P[])=>{
      const reduced=this.divide(p,basis,sugars),r=this.monic(reduced.r);
      if(!r.size)return;
      if(rows){
        this.charge(input.length);
        const row=reduceRow(source(),reduced.q,basis);
        const factor=divide(one,this.leading(reduced.r).value);
        rows.set(r,row.map(c=>c.size?this.scale(c,factor):c));
      }
      if(constant(r)){
        if(combinations)combinations.push(rows!.get(r)!);
        return true;
      }
      if(basis.length>=80)throw new Error('Gröbner 基超过预算');
      // Sugar tracks the degree before cancellation, including multiples
      // of reducers used while normalising an inhomogeneous S-polynomial.
      const a=this.leading(r),sugar=Math.max(initial,reduced.sugar);
      done.push(new Set());
      heads.forEach((b,j)=>{
        if(!a.powers.some((k,i)=>k&&b.powers[i])){
          done[j].add(heads.length);done[heads.length].add(j);return;
        }
        const l={powers:a.powers.map((n,i)=>Math.max(n,b.powers[i])),value:one};
        pairs.push({j,k:heads.length,l,sugar:total(l)+Math.max(sugar-total(a),sugars[j]-total(b))});
      });
      sugars.push(sugar);
      basis.push(r);heads.push(a);
    };
    for(const [i,p] of input.entries()){
      if(insert(p,Math.max(0,...[...p.values()].map(total)),
        ()=>input.map((_,j)=>i===j?this.scalar():new Map())))return [this.scalar()];
    }
    while(pairs.length){
      let next=0;
      for(let i=1;i<pairs.length;i++)if(pairs[i].sugar<pairs[next].sugar)next=i;
      const [{j,k,l,sugar}]=pairs.splice(next,1),a=heads[j],b=heads[k];
      // Only use two previously certified pairs. Their representations
      // telescope after multiplying to this lcm, even at equal sugar.
      const redundant=[...done[j]].some(i=>done[k].has(i)&&divides(heads[i],l));
      done[j].add(k);done[k].add(j);
      if(redundant)continue;
      const u=this.term(shift(l,a)),v=this.term(shift(l,b));
      const s=this.sub(this.mul(u,basis[j]),this.mul(v,basis[k]));
      if(insert(s,sugar,()=>{
        const right=rows!.get(basis[k])!;
        return rows!.get(basis[j])!.map((c,i)=>this.sub(this.mul(u,c),this.mul(v,right[i])));
      }))return [this.scalar()];
    }
    const minimal=basis.filter((_,i)=>!heads.some((a,j)=>i!==j&&divides(a,heads[i])));
    const result=minimal.map((p,i)=>{
      const reducers=minimal.filter((_,j)=>i!==j);
      const {r,q}=this.divide(p,reducers);
      if(rows)rows.set(r,reduceRow(rows.get(p)!.slice(),q,reducers));
      return r;
    }).sort((a,b)=>this.order(this.leading(a),this.leading(b)));
    if(combinations)for(const p of result)combinations.push(rows!.get(p)!);
    return result;
  }
  // Products preceding exact divisions can have much higher degree than
  // the input. Keep the sparse matrix ceiling and the same request meter.
  eliminationRing():Ring{
    const work=this.fork(this.names);
    work.degree=512;
    return work;
  }
  // Opt in only for sparse polynomial arithmetic and Groebner bases.
  // The parser and products enforce a safe *total* degree. Forks for
  // other algorithms retain their own limits; no dense array is sized
  // by an exponent in this path.
  sparseBasisRing(priority?:readonly number[]):Ring{
    const work=this.fork(this.names);
    work.degree=Number.MAX_SAFE_INTEGER;
    // Permute the tie break only, keeping the public coordinate order.
    // An affine graph can then eliminate its output instead of expanding
    // the millionth power of an input into a dense translated polynomial.
    if(priority){
      if(this.monomialOrder!=='grevlex'||priority.length!==this.names.length||
          new Set(priority).size!==priority.length||
          priority.some(i=>!Number.isInteger(i)||i<0||i>=this.names.length))
        throw new Error('分次序的变量排列无效');
      const reverse=Array.from(priority).reverse();
      work.order=(a,b)=>{
        const d=total(b)-total(a);
        if(d)return d;
        for(const i of reverse)if(a.powers[i]!==b.powers[i])return a.powers[i]-b.powers[i];
        return 0;
      };
    }
    return work;
  }
  // In a translated graph, compare output exponents before *all*
  // parameter exponents without permuting the public coordinate slots.
  sparseGraphRing(outputs:ReadonlySet<number>):Ring{
    const work=this.fork(this.names,'lex').sparseBasisRing();
    const order=this.names.map((_,i)=>i).sort((a,b)=>Number(outputs.has(b))-Number(outputs.has(a)));
    work.order=(a,b)=>{
      for(const i of order)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
      return 0;
    };
    return work;
  }
  subresultants(f:P,g:P,i=0):P[]{
    return signedSubresultants(this.eliminationRing(),f,g,i,Math.min(this.degree,512),oversizedCoefficient);
  }
  resultant(f:P,g:P,i=0):P{
    return this.subresultants(f,g,i)[0];
  }
}
