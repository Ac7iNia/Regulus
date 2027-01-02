import {constant,type Ring} from './ideal.ts';
import {PolynomialBudgetError,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {echelon} from './trace-quotient.ts';

const weight=(a:number[])=>a.reduce((sum,n)=>sum+n,0);
const degree=(p:P)=>Math.max(...[...p.values()].map(t=>weight(t.powers)));

// Horner in a single variable. Taking the coefficients before composing
// keeps cancellations between consecutive layers local to that variable.
function coefficients(r:Ring,p:P,i:number){
  const rows:P[]=[];
  r.spend(p.size*r.names.length);
  for(const {powers,value} of p.values()){
    const h=powers.slice(),k=h[i];
    h[i]=0;
    (rows[k]??=new Map()).set(h.join(),{powers:h,value});
  }
  return rows;
}
function compose(r:Ring,rows:P[],x:P){
  if(!rows.length)return new Map() as P;
  let value=rows.at(-1)!;
  for(let k=rows.length-2;k>=0;k--){
    value=r.mul(value,x);
    if(rows[k])value=r.sum(value,rows[k]);
  }
  return value;
}
function shift(r:Ring,i:number,c:P){
  if([...c.values()].some(t=>t.powers[i]))throw new Error('变量平移含自身');
  const forward=r.sub(r.variable(i),c),backward=r.sum(r.variable(i),c);
  return {
    reduce:(rows:P[])=>compose(r,rows,forward),
    lift:(p:P)=>compose(r,coefficients(r,p,i),backward)
  };
}

// F(X)=H(X+c) with H homogeneous iff (X+c).grad F=d F. This
// linear test avoids expanding a trial translation of a dense form.
function center(r:Ring,p:P,d:number,axes:number[]){
  const index=new Map<string,number>(),reduce=echelon(r);
  const key=(s:string)=>{
    if(!index.has(s))index.set(s,index.size);
    return index.get(s)!;
  };
  const independent:number[]=[];
  for(const i of axes){
    const v=new Map<number,Q>();
    for(const [s,t] of r.derivative(p,i))v.set(key(s),t.value);
    if(!reduce(v,true))independent.push(i);
  }
  const rhs=new Map<number,Q>();
  for(const [s,t] of p){
    const delta=d-weight(t.powers);
    if(delta)rhs.set(key(s),times(t.value,[BigInt(delta),1n]));
  }
  const offset=reduce(rhs);
  if(!offset?.length)return;
  // The homogeneous top is unchanged by translation. Its lift is
  // checked by the exact product against F at the public boundary.
  const source:P=new Map([...p].filter(([,t])=>weight(t.powers)===d));
  const moves=offset.flatMap((q,j)=>q[0]?[shift(r,independent[j],r.scalar(q))]:[]);
  return {source,lift:(q:P)=>moves.reduce((v,move)=>move.lift(v),q)};
}

function simplify(r:Ring,p:P,d:number){
  r.spend(p.size*r.names.length);
  const axes=r.names.map((_,i)=>i).filter(i=>[...p.values()].some(t=>t.powers[i]));
  if([...p.values()].some(t=>weight(t.powers)===d-1)){
    const translated=center(r,p,d,axes);
    if(translated)return translated;
  }
  for(const i of axes){
    const rows=coefficients(r,p,i),n=rows.length-1;
    if(n<2||!rows[n-1])continue;
    const lead=rows[n],next=rows[n-1];
    if(degree(next)-degree(lead)<2||n*(degree(next)-degree(lead))+degree(lead)>d)continue;
    const {q:[c],r:rest}=r.divide(next,[r.scale(lead,[BigInt(n),1n])]);
    if(rest.size||constant(c))continue;
    // If F=A X^n+B X^(n-1)+..., the unique shift cancelling B is
    // B/(n A). It must belong to the polynomial ring in the other
    // variables. Passing to a rational function field can lose divisors.
    const move=shift(r,i,c),source=move.reduce(rows);
    const e=degree(source);
    // A small support gain can cost far more than it saves if the
    // resulting coefficients have large denominators.
    if(e>0&&(e<d||e===d&&4*source.size<=3*p.size))return {source,lift:move.lift};
  }
}

// Degree then support size strictly decrease; the linear gradient
// projection likewise keeps a proper subset of the original support.
export function shear(r:Ring,p:P,d:number){
  if(d<8)return;
  try{return r.optional(425000,()=>simplify(r,p,d));}
  catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
  }
}
