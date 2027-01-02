import {changeVariables} from './ag-change.ts';
import {standardBoxes} from './ag-invariants.ts';
import {absoluteFactors} from './form-factors-absolute.ts';
import {constant,independent,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {outside} from './residual-ideal.ts';

type Projection={guard:P;other?:P}|{radical:P[];length:number};
type Factor=(r:Ring,p:P,extended:boolean)=>{pieces:{row:P}[];complete:boolean}|undefined;
type FieldTest=(r:Ring,rows:P[],n:number)=>boolean|undefined;

// Lex order X >> Y induces a Groebner basis over K=Q(Y) in X. The
// minimal projected leading monomials suffice for division over K.
// Only their actual initial coefficients in Q[Y] need to be inverted.
export function fibre(r:Ring,rows:P[],n:number){
  const heads=rows.map(p=>r.leading(p).powers.slice(0,n));
  if(heads.some(a=>!a.some(Boolean)))return;
  const minimal=heads.flatMap((a,i)=>heads.some((b,j)=>j!==i&&b.every((k,t)=>k<=a[t])&&
    (j<i||b.some((k,t)=>k<a[t])))?[]:[i]);
  r.spend(heads.length*heads.length);
  const dep=r.fork(r.names.slice(0,n));
  const {rank,degree}=standardBoxes(dep,minimal.map(i=>dep.term(heads[i])));
  if(rank!==0||degree<1n)return;
  const denominators=new Map<string,P>();
  for(const i of minimal){
    const lc:P=new Map();
    for(const {powers,value} of rows[i].values())if(heads[i].every((k,t)=>k===powers[t])){
      const b=powers.map((k,t)=>t<n?0:k);
      lc.set(b.join(),{powers:b,value});
    }
    r.spend(rows[i].size);
    if(!constant(lc))denominators.set(r.print(lc),lc);
  }
  return {degree,denominators:[...denominators.values()]};
}

function swap(p:P,i:number,j:number):P{
  if(i===j)return p;
  const q:P=new Map();
  for(const {powers,value} of p.values()){
    const b=powers.slice();
    [b[i],b[j]]=[b[j],b[i]];
    q.set(b.join(),{powers:b,value});
  }
  return q;
}

// Over K, a row of minimum positive degree involving only the last
// dependent variable is its minimal polynomial, up to K*. Gauss's
// lemma lets us discard pure parameter factors and work over Q[Y,T].
function projection(r:Ring,rows:P[],j:number,factor:Factor){
  let p:P|undefined,d=Infinity;
  for(const q of rows)if(independent(q,j)){
    if(independent(q,j+1))return;
    const k=r.leading(q).powers[j];
    if(k<d){p=q;d=k;}
  }
  if(!p)return;
  if(d===1)return {support:p,degree:1};
  const factors=factor(r,p,true);
  let pieces=factors?.complete?factors.pieces:undefined;
  if(!pieces){
    const orbits=absoluteFactors(r,p);
    if(!orbits.complete)return;
    pieces=orbits.factors;
  }
  const nonconstant=pieces.filter(h=>!independent(h.row,j+1));
  if(!nonconstant.length)return;
  const support=nonconstant[0].row;
  if(nonconstant.length>1)return {guard:support,other:nonconstant.slice(1).reduce((a,b)=>r.mul(a,b.row),r.scalar())};
  return {support,degree:r.leading(support).powers[j]};
}

// An injective map A -> K tensor A rules out embedded torsion over
// the parameter ring. If the reduced generic fibre is a field then
// K tensor A is local Artinian. Every zero-divisor of A is therefore
// nilpotent, and the contraction of the generic radical is its prime.
export function genericFibre(r:Ring,rows:P[],n:number,full:NonNullable<ReturnType<typeof fibre>>,factor:Factor,fieldTest:FieldTest):Projection|undefined{
  if(n<=0||r.monomialOrder!=='lex')return;
  for(const h of full.denominators){
    const contracted=outside(r,rows,h);
    if(contracted.some(p=>r.divide(p,rows).r.size))return {guard:h};
  }
  if(full.degree===1n)return {radical:rows,length:1};
  const last=n-1,equations:P[]=[],active:number[]=[];
  let largest=0;
  for(let i=last;i>=0;i--){
    const current=i===last?rows:r.basis(rows.map(p=>swap(p,i,last)));
    const image=projection(r,current,last,factor);
    if(!image)return;
    if(image.guard)return {guard:swap(image.guard,i,last),other:swap(image.other,i,last)};
    const {degree,support}=image;
    const eq=swap(support,i,last);
    // A subfield of the full dimension is the whole algebra.
    if(BigInt(degree)===full.degree)return {radical:rows,length:1};
    if(degree>1)active.push(i);
    largest=Math.max(largest,degree);
    if(r.divide(eq,rows).r.size)equations.push(eq);
  }
  // Adjoining all square-free coordinate polynomials kills exactly the
  // nilradical: the quotient is an image of a tensor product of finite
  // separable K-algebras. Contract it before reporting its support.
  let radical=equations.length?r.basis([...rows,...equations]):rows;
  const reduced=equations.length?fibre(r,radical,n):full;
  if(!reduced||full.degree%reduced.degree)return;
  if(equations.length)for(const h of reduced.denominators)radical=r.basis(outside(r,radical,h));
  const length=Number(full.degree/reduced.degree);
  if(!Number.isSafeInteger(length))throw new Error('泛长超出整数范围');
  if(BigInt(largest)===reduced.degree||fieldTest(r,radical,n))return {radical,length};
  if(active.length<2)return;

  // Each pair of geometric supports excludes at most a-1 integers on
  // this moment curve in the a nontrivial coordinates. An invertible
  // shear replaces one coordinate by T, without adding a ring axis.
  const limit=BigInt(active.length-1)*reduced.degree*(reduced.degree-1n)/2n;
  const first=active[0];
  const axes=r.names.map((_,i)=>r.variable(i));
  const reordered=radical.map(p=>swap(p,first,last));
  for(let k=1;BigInt(k)<=limit+1n;k++){
    r.spend(1);
    const c=BigInt(k%2?(k+1)/2:-k/2);
    let delta:P=new Map();
    for(let j=1;j<active.length;j++){
      const axis=active[j]===last?first:active[j];
      delta=r.sum(delta,r.scale(axes[axis],[c**BigInt(j),1n]));
    }
    const transform=axes.slice();
    transform[last]=r.sub(axes[last],delta);
    const changed=r.basis(changeVariables(r,reordered,r,transform));
    const image=projection(r,changed,last,factor);
    if(!image)continue;
    if(image.guard){
      transform[last]=r.sum(axes[last],delta);
      const [g,h]=changeVariables(r,[image.guard,image.other],r,transform);
      return {guard:swap(g,first,last),other:swap(h,first,last)};
    }
    if(BigInt(image.degree)===reduced.degree)return {radical,length};
  }
}
