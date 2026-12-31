import type {Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';

// A monic staircase in the dependent variables is a free module over
// the polynomial ring in the free variables. For a single graph the
// trace of each dependent coordinate divided by the rank recovers its
// value on that graph. Verify nilpotence before using these averages.
export function graphThickening(lex:Ring,basis:P[],n:number){
  const heads=basis.map(p=>lex.leading(p).powers);
  if(heads.some(h=>h.slice(n).some(Boolean)))return;
  const monomials=[lex.names.map(()=>0)],seen=new Set<string>();
  for(const m of monomials)for(let i=0;i<n;i++){
    lex.spend(1+heads.length);
    const h=m.slice();h[i]++;
    if(seen.has(h.join())||heads.some(t=>t.every((k,j)=>k<=h[j])))continue;
    seen.add(h.join());monomials.push(h);
    if(monomials.length>256)return;
  }
  const length=monomials.length,radical:P[]=[];
  for(let i=0;i<n;i++){
    const trace:P=new Map();
    for(const m of monomials){
      const h=m.slice();h[i]++;
      for(const {powers,value} of lex.divide(lex.term(h),basis).r.values()){
        if(powers.slice(0,n).some((k,j)=>k!==m[j]))continue;
        lex.append(trace,powers.map((k,j)=>j<n?0:k),value);
      }
    }
    const g=lex.sub(lex.variable(i),lex.scale(trace,[1n,BigInt(length)]));
    let p=lex.scalar();
    for(let k=0;k<length&&p.size;k++)p=lex.divide(lex.mul(p,g),basis).r;
    if(p.size)return;
    radical.push(g);
  }
  if(basis.some(p=>lex.divide(p,radical).r.size))return;
  // Over the fraction field the quotient is local. Anything outside
  // the graph ideal acts invertibly there, hence injectively on the
  // original free module. This rules out hidden embedded components.
  return {radical,length};
}

// Try each choice of free axes. Rotating the dependent axes also
// exposes graph substitutions hidden in the initial graded basis.
export function* graphOrders(r:Ring,basis:P[],dimension:number){
  const n=r.names.length-dimension,axes=r.names.map((_,i)=>i);
  function* choices(start:number,prefix:number[]):Generator<number[]>{
    if(prefix.length===n){yield prefix;return;}
    for(let j=start;j<=axes.length-n+prefix.length;j++){
      r.spend(1);
      yield* choices(j+1,[...prefix,j]);
    }
  }
  const permute=(target:Ring,p:P,order:number[])=>{
    const out:P=new Map();
    for(const {powers,value} of p.values())target.append(out,order.map(i=>powers[i]),value);
    return out;
  };
  for(const dep of choices(0,[])){
    const free=axes.filter(i=>!dep.includes(i));
    for(let k=0;k<n;k++){
      const order=[...dep.slice(k),...dep.slice(0,k),...free],inverse=axes.map(i=>order.indexOf(i));
      const lex=r.fork(order.map(i=>r.names[i]),'lex');
      const rows=lex.basis(basis.map(p=>permute(lex,p,order)));
      const back=(p:P)=>permute(r,p,inverse);
      yield {lex,rows,back,n};
    }
  }
}
