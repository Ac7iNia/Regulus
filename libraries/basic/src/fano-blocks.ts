import type {Equation} from '@projective3d/contracts';
import {changeVariables,coefficient,plus,Ring,times,univariate as u,type Rational as Q} from '@projective3d/library';
import {axes,pair,rational} from './singular-polynomial.ts';
import {Linear,tr,unit,zero,type Mat,type Row} from './projective/dynamics-linear.ts';

const {one,divide,difference,negate,encode}=u;
const twice=(x:Q)=>plus(x,x);
const sq=(x:Q)=>times(x,x);

function characteristic(o:Linear,h:Mat){
  const f=[one],sums:Q[]=[u.zero];
  let power=h;
  for(let k=1;k<=4;k++){
    const [value,imaginary]=pair(o.trace(power));
    if(imaginary!=='0'||!rational.test(value))return;
    sums.push(coefficient(value));
    let v=u.zero;
    for(let j=1;j<=k;j++)v=difference(v,times(sums[j],f[k-j]));
    f.push(divide(v,[BigInt(k),1n]));
    if(k<4)power=o.mul(power,h);
  }
  return f.reverse();
}

function splitOverQ([c,b]:u.Poly){
  const [n,d]=difference(sq(b),twice(twice(c)));
  return n>=0n&&u.integerRoot(n)**2n===n&&u.integerRoot(d)**2n===d;
}

// Factor X⁴+aX³+bX²+cX+d=(X²-sX+p)(X²+(a+s)X+q).
// For y=s(a+s), p+q=b+y and pq=d imply the cubic resolvent
// y(b+y)²+ac(b+y)-c²-d(a²+4y)=0. Only rational factors are
// needed. Equal pair sums are handled without dividing by a+2s.
function quadratics(f:u.Poly){
  const [d,c,b,a]=f,ac=times(a,c);
  const resolvent=[difference(difference(times(ac,b),sq(c)),times(d,sq(a))),
    difference(plus(sq(b),ac),twice(twice(d))),twice(b),one];
  for(const y of u.rationalRoots(resolvent)){
    const sum=plus(b,y);
    for(const s of u.rationalRoots([negate(y),a,one])){
      const divisor=plus(a,twice(s));
      const products=divisor[0]?[divide(plus(c,times(s,sum)),divisor)]:u.rationalRoots([d,negate(sum),one]);
      for(const p of products){
        const left=[p,negate(s),one],right=[difference(sum,p),plus(a,s),one];
        if(u.product(left,right).some((q,i)=>u.compare(q,f[i])))continue;
        // Preserve the established eigenvector order on split cubics.
        if(splitOverQ(left)&&splitOverQ(right))return;
        return [left,right];
      }
    }
  }
}

function gcd(x:bigint,y:bigint){
  while(y)[x,y]=[y,x%y];
  return x<0n?-x:x;
}
function primitive(v:Q[]){
  const lcm=v.reduce((d,[,q])=>d/gcd(d,q)*q,1n);
  const values=v.map(([n,d])=>n*(lcm/d));
  const content=values.reduce(gcd,0n);
  if(!content)return;
  const sign=values.find(x=>x!==0n)!<0n?-1n:1n;
  return values.map(x=>x/content*sign);
}
const overQ=(m:Mat)=>m.every(row=>row.every(z=>pair(z)[1]==='0'&&rational.test(pair(z)[0])));

// A pivot row of a nullspace basis depends on elimination order. Intersect
// the rational plane with each coordinate hyperplane and choose short
// primitive integer columns. This avoids unreduced projective scales.
function columns(o:Linear,h:Mat,square:Mat,[p,b]:u.Poly){
  const q=o.add(o.add(square,o.scale(h,encode(b))),unit(4,encode(p)));
  if(o.rank(q)!==2)return;
  const basis=o.basis(q);
  if(basis.length!==4||basis.some(row=>row.length!==2)||!overQ(basis))return;
  const read=(row:Row)=>row.map(z=>coefficient(pair(z)[0]));
  const [x,y]=tr(basis).map(read);
  const vectors=new Map<string,bigint[]>();
  for(const i of axes){
    const v=primitive(axes.map(j=>difference(times(x[j],y[i]),times(y[j],x[i]))));
    if(v)vectors.set(v.join(','),v);
  }
  if(vectors.size<2)return;
  const norm=(v:bigint[])=>v.reduce((n,t)=>n+t*t,0n);
  return [...vectors.values()].sort((a,b)=>{
    const d=norm(a)-norm(b);
    return d>0n?1:d<0n?-1:0;
  }).slice(0,2).map(row=>row.map(String));
}

function splitForm(o:Linear,r:Ring,e:Equation,entries:string[][]){
  const f=r.scalar(u.zero);
  const basis=(m:Mat)=>m.map(row=>{
    const p=r.scalar(u.zero);
    for(const j of axes)r.append(p,axes.map(i=>+(i===j)),coefficient(pair(row[j])[0]));
    return p;
  });
  for(const t of e.terms)r.append(f,t.powers.slice(),coefficient(t.coefficient));
  const [g]=changeVariables(r,[f],r,basis(entries));
  if(!g.size)return;
  const terms=[];
  for(const {powers,value} of g.values()){
    if((powers[0]||powers[1])&&(powers[2]||powers[3]))return;
    terms.push({powers,coefficient:encode(value)});
  }
  // Reconstruct *every* original coefficient, including absent terms.
  const inverse=o.inv(entries);
  if(!overQ(inverse)||r.sub(f,changeVariables(r,[g],r,basis(inverse))[0]).size)return;
  return {degree:3,terms,frame:e.frame};
}

// In an invertible Hessian pencil the commuting operators act by scalars
// on the four complex diagonal directions. On the degree-three moment
// curve of combinations, at most 6*3 parameters collide. A square-free
// characteristic polynomial identifies the complementary invariant
// planes without isolating individual algebraic eigenvectors.
export function binaryBlocks(o:Linear,e:Equation,span:Mat[],sample:(i:number)=>Mat){
  const r=new Ring(['x','y','z','w']);
  for(let i=0;i<=18;i++){
    r.spend(4**4);
    const h=sample(i);
    if(!overQ(h))return;
    const f=characteristic(o,h);
    if(!f)return;
    if(u.common(f,f.slice(1).map((q,j)=>times(q,[BigInt(j+1),1n]))).length!==1)continue;
    const factors=quadratics(f);
    if(!factors)return;
    const h2=o.mul(h,h),left=columns(o,h,h2,factors[0]),right=columns(o,h,h2,factors[1]);
    if(!left||!right)return;
    const entries=axes.map(i=>[...left,...right].map(v=>v[i]));
    if(o.rank(entries)!==4)return;
    if(!span.every(m=>o.mul(o.mul(left,m),tr(right)).flat().every(zero)))return;
    const form=splitForm(o,r,e,entries);
    if(form)return {form,entries};
    return;
  }
}
