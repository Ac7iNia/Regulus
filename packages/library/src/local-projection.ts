import {standardBoxes} from './ag-invariants.ts';
import {univariate,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {common,divRem,extensionProduct,one,quotient,zero,type Poly} from './roots.ts';

// In lex order with t last, filter the quotient by the remaining
// monomials x^a. Multiplication by t preserves this filtration. Its
// block at a is Q[t]/p_a, where p_a is the leading coefficient in x
// of a basis row whose x-head divides x^a and whose t-order is least.
// Indeed the possible coefficients at a form an ideal; its minimum
// degree follows directly from the Gröbner leading ideal. That row
// realizes the minimum and so generates this coefficient ideal.
function blocks(r:Ring,basis:P[],full:Poly,length:number){
  const last=r.names.length-1;
  const rows=basis.map(p=>{
    const head=r.leading(p).powers;
    const t=head[last];
    if(t>=full.length)throw new Error('投影系数的次数超过消去式');
    const coefficient=Array<Poly[number]>(t+1).fill(zero);
    r.spend(p.size);
    for(const {powers,value} of p.values())if(powers.every((k,i)=>i===last||head[i]===k))
      coefficient[powers[last]]=value;
    return {head,t,coefficient};
  });
  const weights=new Map<Poly,bigint>();
  function visit(i:number,active:typeof rows,weight:bigint){
    r.spend(1+active.length);
    if(active.some(q=>!q.t&&q.head.slice(i,last).every(k=>!k)))return;
    if(i===last){
      const row=active.reduce((a,b)=>a.t<=b.t?a:b);
      weights.set(row.coefficient,(weights.get(row.coefficient)??0n)+weight);
      return;
    }
    const cuts=[...new Set([0,...active.map(q=>q.head[i])])].sort((a,b)=>a-b);
    // A pure power of x_i is in the leading ideal. The unbounded
    // interval therefore contributes zero, regardless of later axes.
    for(let j=1;j<cuts.length;j++){
      r.spend(active.length);
      visit(i+1,active.filter(q=>q.head[i]<=cuts[j-1]),weight*BigInt(cuts[j]-cuts[j-1]));
    }
  }
  visit(0,rows,1n);
  let total=0n;
  for(const [p,w] of weights){
    r.spend(p.length*full.length);
    if(divRem(full,p).r.length)throw new Error('投影系数未整除消去式');
    total+=w*BigInt(p.length-1);
  }
  if(total!==BigInt(length))throw new Error('投影分块总长度不符');
  return weights;
}

// Split only along actual factors of the block polynomials. This
// avoids both the full action matrices and a loop up to the length.
function partition(r:Ring,f:Poly,weights:Map<Poly,bigint>,length:number,restrict=false){
  let layers=[{p:f,m:0n}];
  for(const [coefficient,weight] of weights){
    let rest=coefficient;
    while(rest.length>1){
      r.spend(f.length*rest.length);
      const g=common(rest,f);
      if(g.length<2){
        if(restrict)break;
        throw new Error('投影块含未知支撑');
      }
      rest=quotient(rest,g);
      layers=layers.flatMap(({p,m})=>{
        r.spend(p.length*g.length);
        const q=common(p,g);
        if(q.length<2)return [{p,m}];
        const hit={p:q,m:m+weight};
        return q.length===p.length?[hit]:[hit,{p:quotient(p,q),m}];
      });
    }
  }
  const merged=new Map<number,Poly>();
  let total=0n;
  for(const {p,m} of layers){
    if(m<=0n||m>BigInt(length))throw new Error('投影分层局部长度无效');
    total+=BigInt(p.length-1)*m;
    const previous=merged.get(Number(m))??[one];
    r.spend(previous.length*p.length);
    merged.set(Number(m),extensionProduct(previous,p));
  }
  if(total!==BigInt(length))throw new Error('投影分层未恢复总长度');
  return [...merged].map(([m,layer])=>({m,layer})).sort((a,b)=>a.m-b.m);
}

const pure=(p:P,axis:number)=>[...p.values()].every(t=>t.powers.every((k,i)=>!k||i===axis));

function project(r:Ring,basis:P[],axis:number){
  const axes=r.names.map((_,i)=>i),last=axes.length-1;
  const order=[...axes.filter(i=>i!==axis),axis],lex=r.fork(order.map(i=>r.names[i]),'lex');
  const move=(p:P,indices:number[])=>{
    const q:P=new Map();
    r.spend(1+p.size);
    for(const t of p.values()){
      const powers=indices.map(i=>t.powers[i]);
      q.set(powers.join(),{powers,value:t.value});
    }
    return q;
  };
  const rows=r.monomialOrder==='lex'&&axis===last?basis:lex.sparseBasisRing().basis(basis.map(p=>move(p,order)));
  const polynomial=rows.find(p=>pure(p,last));
  // All arrays below are bounded by the degree in the separating
  // coordinate, never the possibly very large transverse powers.
  if(!polynomial||lex.leading(polynomial).powers[last]>64)return;
  const full=univariate(polynomial,last),back=axes.map(i=>order.indexOf(i));
  return {rows,lex,full,back,restore:(p:P)=>move(p,back)};
}

export function projectionLengths(r:Ring,basis:P[],length:number){
  if(!Number.isSafeInteger(length)||length<1||basis.some(p=>[...p.values()].some(t=>
    t.powers.reduce((s,k)=>s+k,0)>64)))return;
  const n=r.names.length,last=n-1,axes=r.names.map((_,i)=>i);
  const candidates=axes.map(axis=>{
    const p=basis.find(p=>pure(p,axis));
    return {axis,size:p?squareFree(univariate(p,axis)).length-1:0};
  }).filter(q=>q.size!==1).sort((a,b)=>b.size-a.size||b.axis-a.axis);
  for(const {axis} of candidates){
    const data=project(r,basis,axis);
    if(!data)continue;
    const {rows,lex,full,back,restore}=data,f=squareFree(full);
    if(f.length<3)continue;
    // Adjoin square-free consequences only to the support calculation.
    // A coordinate is a separator precisely when all coordinates become
    // polynomials in it, with the full projected support remaining.
    let reduced=rows;
    for(;;){
      const cuts:P[]=[];
      for(const i of axes){
        const p=reduced.find(p=>pure(p,i));
        if(!p||lex.leading(p).powers[i]>64)continue;
        const q=univariate(p,i),sf=squareFree(q);
        if(sf.length===q.length)continue;
        const cut:P=new Map();
        sf.forEach((v,k)=>lex.append(cut,axes.map(j=>i===j?k:0),v));
        cuts.push(cut);
      }
      if(!cuts.length)break;
      reduced=lex.basis([...cuts,...reduced]);
    }
    if(standardBoxes(lex,reduced).degree!==BigInt(f.length-1))continue;
    const coordinates=back.map(i=>lex.divide(lex.variable(i),reduced).r);
    if(coordinates.some(p=>!pure(p,last)))continue;
    const coords=coordinates.map(p=>univariate(p,last));
    const layers=partition(lex,f,blocks(lex,rows,full,length),length);
    const radical=r.basis(reduced.map(restore));
    return {f,coords,axis,layers,radical};
  }
}

// Only the closed slice needs a separating coordinate. Off the slice
// several points may share the same parameter. Subtract their whole
// contributions at that value before interpreting any local length.
export function projectedSlice(r:Ring,full:P[],away:P[],previous:P[],length:number){
  const slice=r.basis([...previous,...full]);
  const count=(rows:P[])=>{
    const {rank,degree}=standardBoxes(r,rows);
    if(rank>0||degree>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('截片长度不可用');
    return Number(degree);
  };
  const degree=count(slice),total=count(full),other=count(away);
  if(!degree||total-other!==length)return;
  const support=projectionLengths(r,slice,degree);
  if(!support)return;
  const {axis,f}=support,chart=project(r,full,axis);
  if(!chart)return;
  const weights=blocks(chart.lex,chart.rows,chart.full,total);
  if(other){
    const complement=project(r,away,axis);
    if(!complement)return;
    for(const [p,w] of blocks(complement.lex,complement.rows,complement.full,other))weights.set(p,-w);
  }
  const projected=partition(r,f,weights,length,true);
  return {support,projected};
}
