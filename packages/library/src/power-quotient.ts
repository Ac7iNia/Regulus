import {standardBoxes} from './ag-invariants.ts';
import type {Ring} from './ideal.ts';
import {gcd,type Polynomial as P} from './polynomial.ts';
import {divide} from './roots.ts';

// Degrees and orders on each axis (and total degree and order) are
// additive under multiplication. Only divisors of their gcd can occur.
function possibleExponent(r:Ring,p:P){
  const max=Array<number>(r.names.length+1).fill(0),min=max.map(()=>Infinity);
  r.spend(1+p.size*max.length);
  for(const {powers} of p.values()){
    const degree=powers.reduce((a,b)=>a+b,0);
    if(degree>64)return 1;
    for(let i=0;i<max.length;i++){
      const n=powers[i]??degree;
      max[i]=Math.max(max[i],n);min[i]=Math.min(min[i],n);
    }
  }
  let e=0n;
  for(const k of max.concat(min))e=gcd(e,BigInt(k));
  return Number(e);
}

// Work with monic rows, so scalar multiples need no algebraic root.
// If H is the known leading part of the proposed root, the first term
// of F-H^k must be k*LT(H)^(k-1) times the next term. Only a full
// multiplication with zero remainder accepts the proposed power.
function rootOf(r:Ring,f:P,k:number){
  const powers=r.leading(f).powers.map(n=>n/k);
  if(!powers.every(Number.isInteger))return;
  const h=r.term(powers);
  let power=r.term(powers.map(n=>k*n));
  for(;;){
    const rest=r.sub(f,power);
    if(!rest.size)return h;
    const t=r.leading(rest),next=t.powers.map((n,i)=>n-(k-1)*powers[i]);
    if(next.some(n=>n<0)||h.has(next.join()))return;
    r.append(h,next,divide(t.value,[BigInt(k),1n]));
    power=h;
    for(let i=1;i<k;i++)power=r.mul(power,h);
  }
}

// Generators of (u_1,...,u_c)^e, enumerated as multisets so no
// permutation of the same monomial is ever expanded twice.
export function ordinaryProducts(r:Ring,rows:P[],e:number){
  const result:P[]=[];
  function visit(p:P,start:number,k:number){
    if(!k){result.push(p);return;}
    for(let i=start;i<rows.length;i++)visit(r.mul(p,rows[i]),i,k-1);
  }
  visit(r.scalar(),0,e);
  return result;
}

export function ordinaryPower(r:Ring,source:P[],height:number){
  if(height<2||source.length>80||source.length<height*(height+1)/2||source.some(p=>!p.size))return;
  let e=1,count=height;
  while(count<source.length){
    count=count*(height+e)/(e+1);
    e++;
  }
  if(count!==source.length)return;
  const rows=source.map(p=>r.monic(p));
  const roots=rows.flatMap(p=>{
    const h=possibleExponent(r,p)%e===0&&rootOf(r,p,e);
    return h?[h]:[];
  });
  if(roots.length!==height)return;
  const actual=new Set(rows.map(p=>r.print(p)));
  for(const p of ordinaryProducts(r,roots,e))if(!actual.delete(r.print(p)))return;
  if(!actual.size)return {roots,e,weight:count*e/height};
}

// A further row can cut a corner off the rectangular staircase, e.g.
// (u^a,v^b,u^c v^d). Its leading exponents only propose monomials in
// the parameters. Require an exact product identity in the input ring.
function monomial(r:Ring,p:P,parameters:P[]){
  if(!parameters.length)return;
  const heads=parameters.map(q=>r.leading(q).powers);
  const exponents:number[]=[];
  function search(i:number,left:number[]):number[]|undefined{
    r.spend(left.length+1);
    if(i===heads.length){
      if(left.some(Boolean))return;
      let q=r.scalar();
      exponents.forEach((e,j)=>{
        for(let k=0;k<e;k++)q=r.mul(q,parameters[j]);
      });
      if(!r.sub(q,p).size)return exponents.slice();
      return;
    }
    const head=heads[i];
    const max=Math.min(...head.map((n,j)=>n?Math.floor(left[j]/n):Infinity));
    for(let k=max;k>=0;k--){
      exponents[i]=k;
      const found=search(i+1,left.map((n,j)=>n-k*head[j]));
      if(found)return found;
    }
  }
  return search(0,r.leading(p).powers);
}

// Constant row operations expose powers hidden by sums of equations.
// The pivot columns become an identity matrix. Consequently the pivot
// entries of an input row must reconstruct it from the final rows.
function echelon(r:Ring,source:P[]){
  const pivots:{key:string;row:P}[]=[];
  function clear(p:P,{key,row}:{key:string;row:P}){
    r.spend(1);
    const q=p.get(key);
    return q?r.sub(p,r.scale(row,q.value)):p;
  }
  for(const input of source){
    let current=input;
    for(const pivot of pivots)current=clear(current,pivot);
    if(!current.size)continue;
    const pivot={key:r.leading(current).powers.join(),row:r.monic(current)};
    for(const previous of pivots)previous.row=clear(previous.row,pivot);
    pivots.push(pivot);
  }
  for(const input of source){
    let remainder=input;
    for(const pivot of pivots)remainder=clear(remainder,pivot);
    if(remainder.size)throw new Error('幂式行组合未通过原方程回代');
  }
  return pivots.map(p=>p.row);
}

export function powerRows(r:Ring,source:P[],count=r.names.length){
  if(count<1||count>r.names.length||source.length<count)return;
  const direct=parameters(r,source,count);
  if(direct)return direct;
  if(source.length>80||source.some(p=>!p.size))return;
  const keys=source.map(p=>r.leading(p).powers.join());
  if(new Set(keys).size<keys.length)return parameters(r,echelon(r,source),count);
}

function parameters(r:Ring,source:P[],n:number){
  if(source.length<n||source.length>80||source.some(p=>!p.size||!r.leading(p).powers.some(Boolean)))return;
  const factors:{root:P;exponent:number}[]=[];
  let weight=1n;
  for(const p of source){
    const e=possibleExponent(r,p);
    let exponent=1,root=r.monic(p);
    if(e>1){
      for(let k=e;k>=2;k--)if(e%k===0){
        const h=rootOf(r,root,k);
        if(h){exponent=k;root=h;break;}
      }
    }
    factors.push({root,exponent});weight*=BigInt(exponent);
  }
  if(weight===1n)return;
  if(factors.length===n)return {rows:factors.map(f=>f.root),weight,factors};

  // Count the transverse staircase only. Unused parameters stay in
  // the coefficient ring; they must not create spurious free axes.
  const transverse=n===r.names.length?r:r.fork(r.names.slice(0,n));
  const rows:P[]=[],staircase:P[]=[];
  const degree=({root}:{root:P})=>r.leading(root).powers.reduce((a,b)=>a+b,0);
  for(const {root,exponent} of factors.slice().sort((a,b)=>degree(a)-degree(b))){
    const powers=Array<number>(n).fill(0),m=monomial(r,root,rows);
    if(m)m.forEach((v,i)=>powers[i]=v*exponent);
    else{
      if(rows.length===n)return;
      powers[rows.length]=exponent;
      rows.push(root);
    }
    staircase.push(transverse.term(powers));
  }
  if(rows.length!==n)return;
  const boxes=standardBoxes(transverse,staircase);
  if(boxes.rank===0)return {rows,weight:boxes.degree,factors};
}
