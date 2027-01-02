import {constant,leading} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import type {Pair,PolynomialMatrix} from './polynomial-matrix.ts';
import {pencilDiagonal} from './rank-diagonal.ts';
import {common,extensionProduct,negate,quotient,trim,zero,type Poly} from './roots.ts';

// At each parameter, OR and AND of two nonvanishing tests are represented
// by their gcd and lcm, respectively, in one variable. Insertion sort thus
// turns any diagonal into tests for rank >= 1, ..., rank >= r.
function thresholds(diagonal:Poly[]){
  const levels:Poly[]=[];
  for(let p of diagonal){
    let i=levels.length;
    while(i&&levels[i-1].length>1){
      const a=levels[i-1],g=common(a,p);
      levels[i--]=extensionProduct(quotient(a,g),p);
      p=g;
    }
    levels[i]=p;
  }
  return levels;
}

export function binaryBasis(entries:P[],ring:PolynomialMatrix['ring']){
  // A reduced coefficient basis gives coordinates by two lookups. Verify
  // membership, including coefficients of all the remaining monomials.
  const keys=new Set(entries.flatMap(p=>[...p.keys()]));
  let u:P,v:P;
  if(keys.size<=2){
    const powers=[...keys].map(k=>k.split(',').map(Number));
    u=ring.term(powers[0]);v=powers[1]?ring.term(powers[1]):new Map();
  }else{
    if(keys.size>32)return;
    u=ring.monic(entries[0]);
    const key=leading(u).powers.join();
    v=new Map();
    for(const p of entries){
      const c=p.get(key);
      const r=c?ring.sub(p,ring.scale(u,c.value)):p;
      if(!r.size)continue;
      if(!v.size)v=ring.monic(r);
      else{
        const q=r.get(leading(v).powers.join());
        if(!q||ring.sub(r,ring.scale(v,q.value)).size)return;
      }
    }
    if(v.size){
      const c=u.get(leading(v).powers.join());
      if(c)u=ring.sub(u,ring.scale(v,c.value));
    }
  }
  const first=leading(u).powers.join(),second=v.size?leading(v).powers.join():'';
  return {u,v,first,second};
}

// If all real entries lie in the Q-span of two forms U,V, then
// A=U C+V D. On V!=0 reduce (U/V) C+D over Q[t]. At V=0 test C
// separately, and at U=V=0 the original matrix has rank zero.
export function binaryLevels(rows:Map<number,Pair>[],width:number,matrix:PolynomialMatrix){
  if(!matrix.large||Math.min(rows.length,width)<6)return;
  const {ring}=matrix;
  const cells=rows.flatMap(row=>[...row.values()]);
  if(cells.length<4*Math.min(rows.length,width))return;
  const basis=binaryBasis(cells.flatMap(pair=>pair.filter(p=>p.size)),ring);
  if(!basis)return;
  const {u,v,first,second}=basis;
  // Realification sends each complex entry to [Re,-Im; Im,Re]. Its
  // real rank is twice the complex rank, including at V=0 and on [A|B].
  const stride=cells.some(([,im])=>im.size)?2:1;
  const raw=Array.from({length:rows.length*stride},(_,i)=>Array.from({length:width*stride},(_,j)=>{
    const p=rows[Math.floor(i/stride)].get(Math.floor(j/stride))?.[Number(i%stride!==j%stride)];
    const coeff=[p?.get(second)?.value??zero,p?.get(first)?.value??zero];
    return trim(i%stride<j%stride?coeff.map(negate):coeff);
  }));
  const pencil=pencilDiagonal(raw,width*stride);
  if(!pencil)return;
  if(pencil.infinity%stride||pencil.levels.length%stride)throw new Error('复矩阵实化秩校验失败');
  const infinity=pencil.infinity/stride;
  const any=[u,v].filter(p=>p.size),unit=[ring.scalar()];
  if(!v.size)return Array<P[]>(infinity).fill(constant(u)?unit:[u]);
  const levels=thresholds(pencil.levels).filter((_,i)=>(i+1)%stride===0);
  const seen=new Map<string,P[]>();
  return levels.map((p,index)=>{
    const atInfinity=index>=infinity;
    if(p.length===1&&!atInfinity)return any.some(constant)?unit:any;
    const key=Number(atInfinity)+'|'+p.join();
    let test=seen.get(key);
    if(test)return test;
    let form=ring.scalar(p.at(-1)!),power=ring.scalar();
    for(let i=p.length-2;i>=0;i--){
      power=ring.mul(power,v);
      form=ring.sum(ring.mul(form,u),ring.scale(power,p[i]));
    }
    if(atInfinity)form=ring.mul(form,v);
    test=[ring.monic(form)];
    seen.set(key,test);
    return test;
  });
}
