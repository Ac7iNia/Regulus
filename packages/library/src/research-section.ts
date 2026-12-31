import {Ring,constant} from './ideal.ts';
import {divide,negate,one,zero} from './roots.ts';
import {evaluatePolynomial} from './solutions.ts';
import {checkedPoint} from './research-affine.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import type {Constraint} from './research-domain.ts';
import type {Decision} from './research-real.ts';

export type Section={ring:Ring;map:P[];unused?:number};
export function pullback({ring,map}:Section,rows:Constraint[]){
  const powers=map.map(p=>[ring.scalar(),p]);
  return rows.map(({p,op})=>{
    let value=ring.scalar(zero);
    for(const term of p.values()){
      let q=ring.scalar(term.value);
      for(const [i,n] of term.powers.entries())if(n){
        const a=powers[i];
        if(n>64)throw new Error('限制到仿射子空间后次数过高');
        while(a.length<=n)a.push(ring.mul(a.at(-1)!,a[1]));
        q=ring.mul(q,a[n]);
      }
      value=ring.sum(value,q);
    }
    return {p:value,op};
  });
}
export function liftSection(r:Ring,rows:Constraint[],{ring,map,unused}:Section,result:Decision):Decision{
  const equations=map.flatMap((p,i)=>{
    const text=ring.print(p);
    return text===r.names[i]?[]:[r.names[i]+(unused===i?' 任意, 可取 ':' = ')+text];
  });
  const trace={steps:[...equations,...(result.steps??[])],chart:result.chart};
  if(result.kind!=='example')return {kind:result.kind,lines:[...equations,...result.lines],...trace};
  if(result.sample)return {...checkedPoint(r,rows,map.map(p=>evaluatePolynomial(p,result.sample!))),...trace};
  const witness=[...result.witness,...equations];
  return {kind:'example',witness,lines:witness,signs:result.signs,...trace};
}

// An equality linear in a coordinate with constant nonzero coefficient
// is equivalent to a polynomial graph, even for nonlinear remaining terms.
// Remove truly unused coordinates by choosing zero for a witness.
export function graphSection(r:Ring,rows:Constraint[]):Section|undefined{
  const n=r.names.length;
  let pivot=-1,eq:P|undefined,c:Q|undefined;
  for(const {op,p} of rows)if(op==='='){
    const terms=[...p.values()];
    for(const t of terms){
      const i=t.powers.indexOf(1);
      if(i>=0&&t.powers.reduce((s,k)=>s+k,0)===1&&terms.every(u=>u===t||!u.powers[i])){
        pivot=i;eq=p;c=t.value;break;
      }
    }
    if(c)break;
  }
  if(!c)pivot=r.names.findIndex((_,i)=>rows.every(c=>[...c.p.values()].every(t=>!t.powers[i])));
  if(pivot<0||n<2)return;
  const ring=new Ring(r.names.filter((_,i)=>i!==pivot));
  const map=r.names.map((_,i)=>i===pivot?ring.scalar(zero):ring.variable(i<pivot?i:i-1));
  if(eq&&c){
    const [{p}]=pullback({ring,map},[{op:'=',p:eq}]);
    map[pivot]=ring.scale(p,divide(negate(one),c));
  }
  return {ring,map,unused:eq?undefined:pivot};
}

// Substitute coordinate i = v/u. Callers must check u != 0 separately.
// Clearing an even power of u preserves the sign of every original row.
export function ratioPullback(ring:Ring,rows:Constraint[],i:number,u:P,v:P){
  const power=(p:P)=>{
    const terms=[ring.scalar()];
    return (k:number)=>{
      while(terms.length<=k)terms.push(ring.mul(terms.at(-1)!,p));
      return terms[k];
    };
  };
  const num=power(v),den=power(u);
  return rows.map(({p,op})=>{
    const degree=Math.max(0,...[...p.values()].map(t=>t.powers[i]));
    const even=degree+degree%2;
    let value=ring.scalar(zero);
    for(const t of p.values()){
      const k=t.powers[i];
      const factor=ring.mul(num(k),den(even-k));
      const powers=t.powers.filter((_,j)=>i!==j);
      value=ring.sum(value,ring.mul(ring.term(powers,t.value),factor));
    }
    return {p:value,op};
  });
}
// Split a*x=b into the graph over a!=0 and the exceptional fiber a=b=0.
export function rationalSection(r:Ring,rows:Constraint[],decide:(r:Ring,c:Constraint[])=>Decision):Decision|undefined{
  for(const equation of rows)if(equation.op==='='){
    const terms=[...equation.p.values()];
    const i=r.names.findIndex((_,i)=>terms.some(t=>t.powers[i]===1)&&terms.every(t=>t.powers[i]<=1));
    if(i<0)continue;
    let a=r.scalar(zero),b=r.scalar(zero);
    for(const t of terms){
      const powers=t.powers.slice();powers[i]=0;
      if(t.powers[i])a=r.sum(a,r.term(powers,t.value));
      else b=r.sub(b,r.term(powers,t.value));
    }
    if(!a.size||constant(a))continue;
    const ring=new Ring(r.names.filter((_,j)=>i!==j));
    const remove=(powers:number[])=>powers.filter((_,j)=>i!==j);
    const drop=(p:P)=>[...p.values()].reduce((q,t)=>ring.sum(q,ring.term(remove(t.powers),t.value)),ring.scalar(zero));
    const u=drop(a),v=drop(b);
    const graph=ratioPullback(ring,rows,i,u,v);
    const ratio=r.names[i]+' = ('+r.print(b)+')/('+r.print(a)+')';
    const result=decide(ring,[...graph,{p:u,op:'!='}]);
    const steps=[r.print(a)+' ≠ 0',ratio,...(result.steps??[])];
    if(result.kind==='example'){
      if(result.sample){
        const x=result.sample.slice();
        x.splice(i,0,divide(evaluatePolynomial(v,x),evaluatePolynomial(u,x)));
        return {...checkedPoint(r,rows,x),steps,chart:result.chart};
      }
      const witness=[...result.witness,ratio];
      return {kind:'example',witness,lines:witness,signs:result.signs?.slice(0,rows.length),steps,chart:result.chart};
    }
    const singular=[...rows.filter(c=>c!==equation),{p:a,op:'=' as const},{p:b,op:'=' as const}];
    const exceptional=decide(r,singular);
    const fiber=[r.print(a)+' = 0',r.print(b)+' = 0',...(exceptional.steps??[])];
    if(exceptional.kind==='example'){
      if(exceptional.sample)checkedPoint(r,rows,exceptional.sample);
      return {...exceptional,signs:undefined,steps:fiber};
    }
    const excluded=result.kind==='excluded'&&exceptional.kind==='excluded';
    return {kind:excluded?'excluded':'unknown',lines:[excluded?'分母非零与零系数两个分支均无解':'至少一个分支未决'],
      steps:['非零分支',...steps,...result.lines,'零系数分支',...fiber,...exceptional.lines]};
  }
}
export function lineSection(r:Ring,origin:Q[],direction:Q[]):Section{
  let name='t';
  while(r.names.includes(name))name+='_';
  const ring=new Ring([name]);
  const map=origin.map((c,i)=>ring.sum(ring.scalar(c),ring.scale(ring.variable(0),direction[i])));
  return {ring,map};
}
