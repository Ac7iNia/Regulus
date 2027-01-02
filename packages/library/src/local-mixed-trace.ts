import {standardBoxes} from './ag-invariants.ts';
import {oversizedCoefficient,univariate,type Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {negate,one,zero,type Poly} from './roots.ts';

type Echelon=(r:Ring)=>(v:Map<number,Q>,insert?:boolean)=>Poly|undefined;

// The first linear dependence of 1,x,... in the quotient supplies
// an axis eliminant even when no basis row is univariate. Each step
// uses only a sparse normal form. Never allocate by an input exponent.
function axisRelation(r:Ring,rows:P[],axis:number,echelon:Echelon){
  const reduce=echelon(r),indices=new Map<string,number>(),x=r.variable(axis);
  let v=r.scalar();
  for(let k=0;k<=64;k++){
    const column=new Map<number,Q>();
    for(const [key,{value}] of v){
      if(!indices.has(key))indices.set(key,indices.size);
      column.set(indices.get(key)!,value);
    }
    const relation=reduce(column,true);
    if(relation)return [...relation.map(negate),...Array<Q>(k-relation.length).fill(zero),one];
    if(k<64)v=r.divide(r.mul(v,x),rows).r;
  }
}

// Add consequences of the radical only to compute a smaller algebra
// with identical geometric support. Its own multiplicities do not enter
// the answer. A square-free axis relation may expose another one after
// elimination, even when the original basis was not triangular.
export function smallSupport(r:Ring,basis:P[],echelon:Echelon){
  const axes=r.names.map((_,i)=>i);
  let rows=basis,implicit=false;
  const tried=new Set<number>();
  for(;;){
    const cuts:P[]=[];
    let missing=false;
    for(const i of axes){
      r.spend(rows.reduce((s,p)=>s+p.size,0));
      const p=rows.find(q=>[...q.values()].every(t=>t.powers.every((k,j)=>i===j||!k)));
      if(!p){
        if(!implicit){missing=true;continue;}
        if(tried.has(i))continue;
        tried.add(i);
      }
      if(p&&p.size===1&&r.leading(p).powers[i]>1){
        cuts.push(r.variable(i));
        continue;
      }
      if(p&&r.leading(p).powers[i]>64)continue;
      const q=p?univariate(p,i):axisRelation(r,rows,i,echelon);
      if(!q)continue;
      const sf=squareFree(q);
      r.spend(q.length**2);
      if(sf.length===q.length)continue;
      const cut:P=new Map();
      sf.forEach((v,k)=>r.append(cut,axes.map(j=>i===j?k:0),v));
      cuts.push(cut);
    }
    if(!cuts.length){
      if(missing&&!implicit){implicit=true;continue;}
      break;
    }
    rows=r.sparseBasisRing().basis([...cuts,...rows]);
  }
  const {rank,degree}=standardBoxes(r,rows);
  if(rank===0&&degree<=2048n&&degree*BigInt(axes.length)<=16384n)return {basis:rows,length:Number(degree)};
}

type Box={lo:number[];hi:number[];volume:bigint};
function staircase(r:Ring,heads:number[][],length:number){
  const boxes:Box[]=[],lo:number[]=[],hi:number[]=[];
  let total=0n;
  function visit(i:number,active:number[][],volume:bigint){
    r.spend(active.length+1);
    if(active.some(t=>t.slice(i).every(k=>!k)))return;
    if(i===r.names.length){
      boxes.push({lo:lo.slice(),hi:hi.slice(),volume});
      total+=volume;
      return;
    }
    const cuts=[...new Set([0,...active.map(t=>t[i])])].sort((a,b)=>a-b);
    for(let j=1;j<cuts.length;j++){
      r.spend(active.length);
      lo[i]=cuts[j-1];hi[i]=cuts[j];
      visit(i+1,active.filter(t=>t[i]<=lo[i]),volume*BigInt(hi[i]-lo[i]));
    }
  }
  visit(0,heads,1n);
  if(total!==BigInt(length))throw new Error('局部迹分盒与原商长度不符');
  return boxes;
}

// Sum [x^a] NF(x^(a+b)) over the standard monomials a, without
// enumerating a. A reduction by x^h + sum c_j x^j simply replaces
// b by b+j-h on the whole box where h <= a+b. Split a box only at
// an actual divisibility threshold. Once b is below zero in the
// monomial order, all descendants are strictly below the diagonal.
export function mixedTrace(r:Ring,basis:P[],length:number,monomials:number[][]){
  if(!Number.isSafeInteger(length)||length<=0)throw new Error('原商长度无效');
  const exact=(v:number)=>{
    if(!Number.isSafeInteger(v))throw new Error('局部迹指数超出安全整数范围');
    return v;
  };
  const reducers=basis.map(p=>{
    r.spend(p.size*r.names.length);
    const lead=r.leading(p),head=lead.powers;
    if(lead.value[0]!==lead.value[1])throw new Error('局部迹要求首一基');
    const tail=[...p.values()].filter(t=>t!==lead).map(({powers,value})=>({
      shift:powers.map((k,i)=>k-head[i]),factor:negate(value)
    }));
    return {head,tail};
  }).sort((a,b)=>a.tail.length-b.tail.length);
  const boxes=staircase(r,reducers.map(g=>g.head),length);
  function sign(b:number[]){
    if(r.monomialOrder==='lex')return b.find(Boolean)??0;
    const d=b.reduce((s,k)=>exact(s+k),0);
    if(d)return d;
    for(let j=b.length-1;j>=0;j--)if(b[j])return -b[j];
    return 0;
  }
  function checked(v:Q){
    if(oversizedCoefficient(v))throw new Error('局部迹系数超出预算');
    return v;
  }
  const cache=new Map<string,Q>();
  function diagonal(b:number[],box:Box,depth=0):Q{
    r.spend(1);
    const order=sign(b);
    if(order<0)return zero;
    if(!order)return [box.volume,1n];
    if(depth>512)throw new Error('局部迹约化超出递归预算');
    const {lo,hi}=box,key=lo.join()+'|'+hi.join()+'|'+b.join(),known=cache.get(key);
    if(known)return known;
    r.spend(reducers.length);
    let axis=-1,cut=0;
    for(const {head,tail} of reducers){
      if(head.some((k,i)=>k>=exact(hi[i]+b[i])))continue;
      const i=head.findIndex((k,j)=>k>exact(lo[j]+b[j]));
      if(i>=0){
        if(axis<0){axis=i;cut=head[i]-b[i];}
        continue;
      }
      let sum=zero;
      for(const {shift,factor} of tail){
        const image=b.map((v,j)=>exact(v+shift[j]));
        const v=diagonal(image,box,depth+1);
        if(v[0])sum=checked(plus(sum,checked(times(factor,v))));
      }
      cache.set(key,sum);
      return sum;
    }
    if(axis<0)return zero;
    const lower=hi.slice(),upper=lo.slice();
    lower[axis]=upper[axis]=cut;
    const volume=box.volume/BigInt(hi[axis]-lo[axis])*BigInt(cut-lo[axis]);
    const left=diagonal(b,{lo,hi:lower,volume},depth+1);
    const right=diagonal(b,{lo:upper,hi,volume:box.volume-volume},depth+1);
    const sum=checked(plus(left,right));
    cache.set(key,sum);
    return sum;
  }
  const trace=new Map<number,Q>();
  for(const [i,b] of monomials.entries()){
    let sum=zero;
    for(const box of boxes)sum=checked(plus(sum,diagonal(b,box)));
    if(sum[0])trace.set(i,sum);
  }
  return trace;
}
