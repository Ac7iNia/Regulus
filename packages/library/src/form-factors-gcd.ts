import type {Equation} from '@projective3d/contracts';
import {integerQuotient,pack,unpack,weights} from './form-factors-integer.ts';
import {primes,residueField} from './form-factors-residue.ts';
import {coefficient,fraction,gcd,times,type Rational as Q} from './polynomial.ts';
import {divide,encode} from './roots.ts';

type Meter={left:number};
type Field=ReturnType<typeof residueField>;
type Image=Map<number,number>;
type Accumulator={modulus:bigint;terms:Map<number,bigint>};
type Factor={common:Equation;quotients:[Equation,Equation]};
// Extend the original small basis on demand. Trial division suffices
// for these 26-bit integers. Even the longest CRT product fits 4096 bits.
const certified=primes.slice();
function primeAt(i:number){
  if(i<certified.length)return certified[i];
  next:for(let p=certified.at(-1)!-2;p>2**25;p-=2){
    for(let j=3;j*j<=p;j+=2)if(p%j===0)continue next;
    certified.push(p);
    return p;
  }
  throw new Error('公共因子模数超出预算');
}
const spend=(work:Meter,n:number)=>{
  if((work.left-=n)<0)throw new Error('公共因子插值超出预算');
};
const mod=(x:number,p:number)=>x<0?(x%p+p)%p:x%p;
function put(f:Image,key:number,c:number,p:number){
  const value=mod((f.get(key)??0)+c,p);
  if(value)f.set(key,value);else f.delete(key);
  if(f.size>65536)throw new Error('公共因子换基超出项数预算');
}
function reduce(f:Equation,field:Field){
  const out:Image=new Map();
  for(const t of f.terms){
    const c=field.residue(coefficient(t.coefficient));
    if(c===undefined)return;
    put(out,pack(t.powers,f.degree),c,field.p);
  }
  return out;
}

// A shear X_j -> X_j + v_j T makes the leading coefficient in T a unit
// even when every pure power is absent. The inverse uses the same chart.
function shear(input:Image,pivot:number,v:number[],p:number,work:Meter){
  let f=input;
  for(const [j,c] of v.entries()){
    if(!c)continue;
    const rows=[[1]],out:Image=new Map();
    for(const [key,a] of f){
      const n=Math.floor(key/weights[j])%257;
      spend(work,n+1);
      while(rows.length<=n){
        const r=rows.at(-1)!;
        rows.push(Array.from({length:r.length+1},(_,i)=>mod((r[i]??0)+c*(r[i-1]??0),p)));
      }
      for(let k=0;k<=n;k++)put(out,key+k*(weights[pivot]-weights[j]),a*rows[n][k],p);
    }
    f=out;
  }
  return f;
}

function evaluator(f:Image,d:number,[t,x,y]:number[],p:number,work:Meter){
  const rows=[...f].map(([key,c])=>{
    const powers=unpack(key);
    return {t:powers[t],x:powers[x],y:powers[y],c};
  });
  return (a:number[],b:number[])=>{
    spend(work,rows.length*3);
    const result=Array<number>(d+1).fill(0);
    for(const r of rows)result[r.t]=(result[r.t]+r.c*a[r.x]%p*b[r.y])%p;
    return result;
  };
}

// Triangular Newton interpolation of the whole polynomial in T. Compute
// BOTH sets of divided differences before converting either axis back to
// ordinary powers. High-order mixed terms affect all the lower rows.
function interpolate(grid:number[][][],d:number,axes:number[],a:number,b:number,field:Field,work:Meter){
  const p=field.p;
  const rows=grid.map((_,j)=>grid.flatMap(row=>row[j]?[row[j]]:[]));
  const inverse=Array.from({length:d+1},(_,i)=>i?field.inverse(i):0);
  for(const direction of [grid,rows])for(const row of direction){
    spend(work,row.length**2*(d+1));
    for(let n=1;n<row.length;n++)for(let j=row.length-1;j>=n;j--){
      const t=row[j],u=row[j-1];
      for(let k=0;k<=d;k++)t[k]=mod((t[k]-u[k])*inverse[n],p);
    }
  }
  for(const [direction,offset] of [[grid,b],[rows,a]] as const)for(const row of direction){
    for(let n=row.length-2;n>=0;n--)for(let j=n;j<row.length-1;j++){
      const t=row[j],u=row[j+1];
      for(let k=0;k<=d;k++)t[k]=mod(t[k]-(offset+n)*u[k],p);
    }
  }
  const out:Image=new Map();
  for(const [i,row] of grid.entries())for(const [j,values] of row.entries())
    for(const [k,c] of values.entries()){
      if(!c)continue;
      const rest=d-i-j-k;
      if(rest<0)return;
      const key=[k,i,j,rest].reduce((s,n,l)=>s+n*weights[axes[l]],0);
      out.set(key,c);
    }
  return out;
}

function combine(a:Accumulator,b:Accumulator,field:Field):Accumulator{
  const m=a.modulus,p=b.modulus,inv=BigInt(field.inverse(Number(m%p)));
  const terms=new Map<number,bigint>();
  for(const key of new Set([...a.terms.keys(),...b.terms.keys()])){
    const c=a.terms.get(key)??0n,r=b.terms.get(key)??0n;
    terms.set(key,c+m*((r-c%p+p)*inv%p));
  }
  return {modulus:m*p,terms};
}
function reconstruct(c:bigint,p:bigint):Q|undefined{
  let a=p,b=c,x=0n,y=1n;
  while(2n*b*b>p){
    const k=a/b;
    [a,b]=[b,a-k*b];[x,y]=[y,x-k*y];
  }
  if(2n*y*y<=p&&gcd(y,p)===1n)return fraction(b,y);
}
function scale(e:Equation,c:Q):Equation{
  return {degree:e.degree,terms:e.terms.map(t=>{
    const value=times(coefficient(t.coefficient),c);
    if(value.some(x=>x.toString(2).length>4096))throw new Error('公共因子系数超出预算');
    return {...t,coefficient:encode(value)};
  })};
}

// Full-degree restrictions at a good prime give an upper bound on the
// rational gcd degree, including multiplicities. Reconstruct the smaller
// of the gcd and either cofactor. No modular coincidence, probable prime
// test or coefficient bound is used as evidence of divisibility.
export function modularGcd(f:Equation,g:Equation,budget:Meter):Factor|null|undefined{
  const available=Math.min(24_000_000,budget.left*96),work={left:available};
  const inputs=[f,g],active=[0,1,2,3].filter(i=>inputs.some(e=>e.terms.some(t=>t.powers[i])));
  const pure=active.find(i=>inputs.every(e=>e.terms.some(t=>t.powers[i]===e.degree)));
  const pivot=pure??active[0],others=active.filter(i=>i!==pivot),last=others.pop()!;
  if(last===undefined)return;
  const axes=[pivot,...others,...[0,1,2,3].filter(i=>!active.includes(i)),last];
  const images=new Map<string,Accumulator>();
  let height=0,retained=0;
  for(const e of inputs)for(const t of e.terms)height=Math.max(height,t.coefficient.length*4);
  // A height estimate schedules attempts only. A successful candidate
  // must still divide both inputs at the certified upper degree bound.
  const count=Math.min(Math.floor(4096/26),Math.max(primes.length,
    Math.ceil(2*(height+Math.max(f.degree,g.degree)+1)/25)));
  function verify(candidate:Equation,target:number,d:number):Factor|undefined{
    let common=candidate;
    const quotients:Equation[]=[];
    if(target!==0){
      const i=target-1;
      const h=integerQuotient(inputs[i],candidate,budget);
      if(!h||h.degree!==d)return;
      const lead=coefficient(h.terms[0].coefficient);
      common=scale(h,divide([1n,1n],lead));
      quotients[i]=scale(candidate,lead);
    }
    for(const [i,e] of inputs.entries())if(!quotients[i]){
      const q=integerQuotient(e,common,budget);
      if(!q)return;
      quotients[i]=q;
    }
    return {common,quotients:[quotients[0],quotients[1]]};
  }
  try{
    for(let index=0;index<count;index++){
      spend(work,f.terms.length+g.terms.length);
      const prime=primeAt(index);
      const field=residueField(prime,work),p=field.p;
      const left=reduce(f,field),right=reduce(g,field);
      if(!left||!right)continue;
      trials:for(const [trial,pattern] of [[1,2,-1],[3,-2,5],[-2,5,7]].entries()){
        const v=[0,0,0,0];
        if(pure===undefined)axes.slice(1).forEach((i,k)=>{if(active.includes(i))v[i]=pattern[k];});
        const F=shear(left,pivot,v,p,work),G=shear(right,pivot,v,p,work);
        if(!F.get(f.degree*weights[pivot])||!G.get(g.degree*weights[pivot]))continue;
        const lhs=evaluator(F,f.degree,axes,p,work),rhs=evaluator(G,g.degree,axes,p,work);
        const a=2+11*trial,b=5+17*trial;
        const tables=new Map<number,number[]>();
        function powers(x:number){
          let row=tables.get(x);
          if(!row){
            row=[1];
            for(let i=0;i<Math.max(f.degree,g.degree);i++)row.push(row[i]*x%p);
            tables.set(x,row);
          }
          return row;
        }
        function sample(i:number,j:number){
          const x=powers(a+i),y=powers(b+j),u=lhs(x,y),v=rhs(x,y);
          return {h:field.gcd(u,v),u,v};
        }
        const first=sample(0,0),d=first.h.length-1;
        if(!d)return null;
        const sizes=[d,f.degree-d,g.degree-d],n=Math.min(...sizes),target=sizes.indexOf(n);
        if(!n){
          const result=verify({degree:0,terms:[{powers:[0,0,0,0],coefficient:'1'}]},target,d);
          if(result)return result;
          continue;
        }
        const grid:number[][][]=[];
        for(let i=0;i<=(others.length?n:0);i++){
          const row:number[][]=[];
          for(let j=0;j<=(others.length>1?n-i:0);j++){
            const {h,u,v}=i||j?sample(i,j):first;
            if(h.length===1)return null;
            if(h.length!==d+1)continue trials;
            row.push(target?field.div(target===1?u:v,h).q:h);
          }
          grid.push(row);
        }
        const lifted=interpolate(grid,n,axes,a,b,field,work);
        if(!lifted)continue;
        const original=shear(lifted,pivot,v.map(c=>-c),p,work);
        const keys=[...original.keys()].sort((x,y)=>y-x);
        const inv=field.inverse(original.get(keys[0])!);
        const current={modulus:BigInt(p),terms:new Map(keys.map(k=>[k,BigInt(original.get(k)!*inv%p)]))};
        const id=[target,d,keys[0]].join();
        // For the true gcd degree, specialization preserving degree and
        // leading key forces the same normalized polynomial at each good
        // prime. One accumulator per class avoids enumerating all subsets.
        const old=images.get(id);
        if(old)spend(work,(old.terms.size+keys.length)*Math.ceil((index+1)/8));
        const image=old?combine(old,current,field):current;
        retained+=image.terms.size-(old?.terms.size??0);
        if(retained>131072)throw new Error('公共因子插值超出项数预算');
        images.set(id,image);
        // Near the height limit, repeated reconstruction and exact
        // division can dominate arithmetic. Always try the final image.
        if(index>=4&&index+1<count&&(index+1)%4)break;
        if(index>=primes.length)spend(work,image.terms.size*Math.ceil((index+1)/4)**2);
        // A spurious large coefficient can make the very first exact
        // long division overflow. Test the previous reconstruction at
        // this independent prime before spending work on that division.
        const probe=height>128||index>=primes.length;
        const basis=probe?old:image;
        if(!basis)break;
        for(const rational of [true,false]){
          const terms=[];
          for(const k of image.terms.keys()){
            const c=basis.terms.get(k)??0n,m=basis.modulus;
            const q=rational?reconstruct(c,m):fraction(2n*c>m?c-m:c);
            if(!q||probe&&field.residue(q)!==Number(current.terms.get(k)??0n)){terms.length=0;break;}
            if(!c)continue;
            terms.push({powers:unpack(k),coefficient:encode(q)});
          }
          if(!terms.length)continue;
          const result=verify({degree:n,terms},target,d);
          if(result)return result;
        }
        break;
      }
    }
  }finally{spend(budget,Math.ceil((available-work.left)/96));}
}
