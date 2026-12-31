import {fraction,gcd,multiply,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,compare,difference,divide,negate,one,product,rationalRoots,zero,type Poly} from './roots.ts';

type LinearFactor={polynomial:P;multiplicity:number};
type Split={factors:LinearFactor[];remainder:P;warning?:string};
const degree=(p:number[])=>p.reduce((a,b)=>a+b,0);
function put(p:P,powers:number[],q:Q){
  if(!q[0])return;
  const key=powers.join(),old=p.get(key),value=old?plus(old.value,q):q;
  if(value.some(n=>n.toString(2).length>4096))throw new Error('一次因子系数超出计算预算');
  if(value[0])p.set(key,{powers,value});else p.delete(key);
}
function primitive(row:Q[]){
  const d=row.reduce((r,[,b])=>r/gcd(r,b)*b,1n);
  const v=row.map(([a,b])=>a*(d/b));
  const scale=v.reduce(gcd,0n)*(v.find(n=>n!==0n)!<0n?-1n:1n);
  return v.map(n=>fraction(n/scale));
}
function linear(row:Q[]){
  const p:P=new Map();
  row.forEach((c,i)=>put(p,row.slice(1).map((_,j)=>Number(i===j)),c));
  return p;
}
function compareRows(a:Q[],b:Q[]){
  const pivot=(v:Q[])=>v.findIndex(x=>x[0]!==0n);
  const diff=pivot(a)-pivot(b)||a.filter(q=>q[0]).length-b.filter(q=>q[0]).length;
  if(diff)return diff;
  for(let i=0;i<a.length;i++){
    const c=compare(a[i],b[i]);
    if(c)return c<0n?-1:1;
  }
  return 0;
}

// Recover a linear form normalized by L(v)=1. On each parallel slice
// F(e_i + tv), a factor L(x)+c gives the rational root -c-L(e_i).
// The full degree condition rules out factors parallel to the slices.
export function linearFactors(input:P,limit=450000):Split{
  const factors:LinearFactor[]=[];
  let remainder=input;
  function spend(cost:number){
    limit-=cost;
    if(limit<0)throw new Error('一次因子搜索超出计算预算');
  }
  try{
    const terms=[...input.values()].filter(t=>t.value[0]);
    if(!terms.length)throw new Error('零多项式没有确定的因子分解');
    const n=terms[0].powers.length,d=Math.max(...terms.map(t=>degree(t.powers)));
    if(!d)return {factors,remainder};
    if(d>36)throw new Error('一次因子搜索支持总次数不超过 36');
    const active=terms[0].powers.map((_,i)=>i).filter(i=>terms.some(t=>t.powers[i]));
    const v=Array<Q>(n).fill(zero);
    // Specialize the leading homogeneous part one variable at a time,
    // keeping it nonzero. At most d integer choices can fail per step.
    let top:P=new Map(terms.filter(t=>degree(t.powers)===d).map(t=>[t.powers.join(),t]));
    for(const i of active){
      for(let k=0;k<=d;k++){
        spend(top.size);
        const candidate:P=new Map(),a=BigInt(k);
        for(const {powers,value} of top.values()){
          const key=powers.slice();key[i]=0;
          put(candidate,key,times(value,[a**BigInt(powers[i]),1n]));
        }
        if(candidate.size){v[i]=fraction(a);top=candidate;break;}
      }
    }
    const pivot=v.findIndex(q=>q[0]!==0n);
    const slices=active.filter(i=>i!==pivot);
    function roots(i:number){
      spend(terms.length*(d+1)+d*d*d);
      const powers=v.map((c,j)=>{
        const list:Poly[]=[[one]],base:Poly=c[0]?[i===j?one:zero,c]:i===j?[one]:[];
        return (k:number)=>{
          while(list.length<=k)list.push(product(list.at(-1)!,base));
          return list[k];
        };
      });
      let p:Poly=[];
      for(const t of terms){
        let term=[t.value];
        for(const j of active)if(t.powers[j])term=product(term,powers[j](t.powers[j]));
        p=add(p,term);
      }
      if(p.length!==d+1)throw new Error('切片次数下降');
      return rationalRoots(p);
    }
    const origins=terms.every(t=>degree(t.powers)===d)?[zero]:roots(-1);
    if(!origins.length)return {factors,remainder};
    const choices:Q[][]=[];
    for(const i of slices){
      const r=roots(i);
      if(!r.length)return {factors,remainder};
      choices.push(r);
    }
    // Synthetic division in the first nonzero variable. A branch becomes
    // a factor only when every coefficient of the residue vanishes.
    function quotient(p:P,h:P):P|undefined{
      const [lead,...rest]=h.values(),i=lead.powers.indexOf(1);
      const rows:P[]=Array.from({length:d+1},()=>new Map());
      spend(p.size);
      for(const [key,t] of p)rows[t.powers[i]].set(key,t);
      const q:P=new Map();
      for(let k=d;k>0;k--){
        spend(rows[k].size*h.size);
        for(const t of rows[k].values()){
          const powers=t.powers.slice();powers[i]--;
          const value=divide(t.value,lead.value);
          put(q,powers,value);
          for(const m of rest)put(rows[k-1],powers.map((e,j)=>e+m.powers[j]),negate(times(value,m.value)));
        }
      }
      if(!rows[0].size)return q;
    }
    const row=Array<Q>(n+1).fill(zero),found:{row:Q[];polynomial:P;multiplicity:number}[]=[];
    function visit(a:Q,j:number,dot:Q){
      spend(1);
      if(j<slices.length){
        const i=slices[j];
        for(const b of choices[j]){
          row[i]=difference(a,b);
          visit(a,j+1,plus(dot,times(v[i],row[i])));
        }
        return;
      }
      row[pivot]=divide(difference(one,dot),v[pivot]);row[n]=negate(a);
      const normalized=primitive(row),h=linear(normalized);
      let multiplicity=0,q:P|undefined;
      while((q=quotient(remainder,h))!==undefined){remainder=q;multiplicity++;}
      if(multiplicity)found.push({row:normalized,polynomial:h,multiplicity});
    }
    for(const a of origins)visit(a,0,zero);
    let check=remainder;
    for(const {polynomial,multiplicity} of found.sort((a,b)=>compareRows(a.row,b.row))){
      for(let i=0;i<multiplicity;i++){
        spend(check.size*polynomial.size);
        check=multiply(check,polynomial,36);
        for(const [k,t] of check)if(!t.value[0])check.delete(k);
      }
      factors.push({polynomial,multiplicity});
    }
    if(check.size!==terms.length||terms.some(t=>compare(check.get(t.powers.join())?.value??zero,t.value)!==0n))
      throw new Error('一次因子乘回校验失败');
    return {factors,remainder};
  }catch(error){
    return {factors:[],remainder:input,warning:error instanceof Error?error.message:'一次因子分解未完成'};
  }
}
