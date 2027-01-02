import {standardBoxes} from './ag-invariants.ts';
import {residueField} from './form-factors-residue.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {fraction,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {negate} from './roots.ts';

type Factor={p:P;degree:number;multiplicity:number};
type Column=Map<number,number>;
const prime=65521;
const mod=(n:number)=>(n%prime+prime)%prime;

// Work in a small prime image of the *same* graded normal forms as
// recover(). No field result is accepted without a separate check in Q.
function image(r:Ring,basis:P[]){
  const field=residueField(prime,{left:0});
  let left=0,blocks=0;
  const spend=(n:number)=>{
    left-=n;
    if(left>=0)return;
    const cost=Math.ceil(-left/64);
    r.spend(cost);
    if((blocks+=cost)>16384)throw new Error('投影候选计算超限');
    left+=cost*64;
  };
  function residue(q:Q){
    const c=field.residue(q);
    if(c===undefined)throw new Error('投影约化在此素数有极点');
    return c;
  }
  function reconstruct(c:number){
    let a=prime,b=c,x=0,y=1;
    while(2*b*b>prime){
      const q=Math.floor(a/b);
      [a,b]=[b,a-q*b];
      [x,y]=[y,x-q*y];
    }
    if(!y||2*y*y>prime)throw new Error('投影系数未恢复');
    return fraction(BigInt(b),BigInt(y));
  }
  const rules=basis.map(p=>{
    const head=r.leading(p);
    if(residue(head.value)!==1)throw new Error('投影基不首一');
    return {h:head.powers,tail:[...p.values()].filter(t=>t!==head).map(t=>
      ({powers:t.powers,c:-residue(t.value)}))};
  });
  function add(to:Column,from:Column,c:number){
    spend(1+from.size);
    for(const [i,u] of from){
      const v=mod((to.get(i)??0)+u*c);
      if(v)to.set(i,v);else to.delete(i);
    }
    if(to.size>1200)throw new Error('投影系数列超限');
  }
  const cache=new Map<string,Column>();
  let entries=0;
  function normal(h:number[],depth=0):Column{
    const key=h.join(),saved=cache.get(key);
    if(saved)return saved;
    if(depth>512||cache.size>8192)throw new Error('投影约化超限');
    spend(1+rules.length);
    const rule=rules.find(t=>t.h.every((a,i)=>a<=h[i]));
    const column:Column=new Map();
    if(!rule)column.set(cache.size,1);
    else for(const {powers,c} of rule.tail)if(c){
      const next=h.map((a,i)=>a-rule.h[i]+powers[i]);
      add(column,normal(next,depth+1),c);
    }
    if((entries+=column.size)>262144)throw new Error('投影候选列超限');
    cache.set(key,column);
    return column;
  }
  function recover(guard:P,d:number):[P,P]|undefined{
    const terms=[...guard.values()].map(t=>({h:t.powers,c:residue(t.value)}));
    let first:P|undefined,degree=0;
    for(let n=1;n<=d;n++){
      if(first?n*degree>d:n*n>d)return;
      if(d%n||first&&n*degree!==d)continue;
      const rows:{h:number[];pivot:number;vector:Column;map:Column}[]=[];
      // Keep exactly the old monomial traversal. A zero or ambiguous
      // pivot never authorizes skipping a relation. Recover its rational
      // coefficients or abandon the entire speculative computation.
      for(let i=0;i<=n;i++)for(let j=0;j<=n-i;j++)for(let k=0;k<=n-i-j;k++){
        const h=[i,j,k,n-i-j-k],vector:Column=new Map(),map:Column=new Map();
        spend(terms.length+rows.length);
        for(const t of terms)if(t.c)add(vector,normal(h.map((a,i)=>a+t.h[i])),t.c);
        for(const row of rows){
          const q=vector.get(row.pivot);
          if(!q)continue;
          add(vector,row.vector,-q);
          add(map,row.map,q);
        }
        if(vector.size){
          const [pivot,c]=vector.entries().next().value!,inv=field.inverse(c);
          spend(vector.size+map.size);
          for(const [u,v] of vector)vector.set(u,mod(v*inv));
          for(const [u,v] of map)map.set(u,mod(-v*inv));
          map.set(rows.length,inv);
          rows.push({h,pivot,vector,map});
          continue;
        }
        const p=r.term(h);
        for(const [index,c] of map)r.append(p,rows[index].h,reconstruct(prime-c));
        if(!first){first=p;degree=n;continue;}
        if(!r.divide(p,[first]).r.size)continue;
        if(degree*n!==d)return;
        return [first,p];
      }
    }
  }
  function vanishes(guard:P){
    const vector:Column=new Map();
    for(const t of guard.values())add(vector,normal(t.powers),residue(t.value));
    return !vector.size;
  }
  return {recover,vanishes};
}

// Only zero is useful here. Reduce the single homogeneous row in
// descending grevlex order, without materializing any quotient columns.
// The number of degree-17 monomials in four variables is 1140.
function vanishingGuard(r:Ring,basis:P[],guard:P,d:number){
  if(r.monomialOrder!=='grevlex'||d>17)return !r.divide(guard,basis).r.size;
  const vector=new Map<string,Q>();
  for(const [key,t] of guard)vector.set(key,t.value);
  const rules=basis.map(p=>{
    const head=r.leading(p);
    return {head,tail:[...p.values()].filter(t=>t!==head)};
  });
  r.spend(guard.size+(d+1)*(d+2)*(d+3)/6);
  for(let l=0;l<=d;l++)for(let k=0;k<=d-l;k++)for(let j=0;j<=d-l-k;j++){
    const h=[d-l-k-j,j,k,l],key=h.join(),q=vector.get(key);
    if(!q)continue;
    r.spend(rules.length);
    const rule=rules.find(t=>t.head.powers.every((v,i)=>v<=h[i]));
    if(!rule||rule.head.value[0]!==rule.head.value[1])return false;
    vector.delete(key);
    r.spend(1+2*rule.tail.length);
    for(const term of rule.tail){
      const row=h.map((a,i)=>a-rule.head.powers[i]+term.powers[i]).join();
      const value=times(negate(q),term.value),old=vector.get(row),c=old?plus(old,value):value;
      if(oversizedCoefficient(value)||oversizedCoefficient(c))throw new Error('投影约化系数超限');
      if(c[0])vector.set(row,c);else vector.delete(row);
    }
  }
  return !vector.size;
}

// At the generic point of the certified prime J=(a,b), write
// F=Aa+Bb with A a unit (swap forms or generators if necessary).
// Modulo F, b generates the maximal ideal and A*(Ca+Db)=(AD-BC)b.
// Check the determinant belongs to J at EVERY step. Thus G vanishes
// modulo b^m in this regular local curve, giving length at least m.
// The combinations are in the ORIGINAL pair, not its Groebner basis.
export function contactOrder(r:Ring,forms:P[],pair:P[],m:number){
  if(forms.length!==2||pair.length!==2||!Number.isSafeInteger(m)||m<2||m>64)return false;
  const combinations:P[][]=[],rows=r.basis(pair,combinations);
  function coefficients(p:P){
    const {r:rem,q}=r.divide(p,rows);
    if(rem.size)return;
    const sum=[new Map() as P,new Map() as P];
    for(const [i,t] of q.entries())if(t.size)for(const [j,s] of combinations[i].entries())
      if(s.size)sum[j]=r.sum(sum[j],r.mul(t,s));
    return sum;
  }
  // F participates in all m-1 determinants. Prefer the lower degree
  // unit pivot so a generator swap cannot inflate every subsequent row.
  const degree=(p:P)=>p.values().next().value?.powers.reduce((a,b)=>a+b,0)??0;
  const [first,second]=forms.slice().sort((a,b)=>degree(a)-degree(b)||a.size-b.size);
  const left=coefficients(first),right=coefficients(second);
  if(!left||!right)return false;
  const unit=(p:P)=>p.size&&r.divide(p,rows).r.size;
  let f=left,h=right;
  if(!f.some(unit)){
    if(!h.some(unit))return false;
    f=right;h=left;
  }
  for(let j=1;j<m;j++){
    const det=r.sub(r.mul(f[0],h[1]),r.mul(f[1],h[0]));
    if(j===m-1)return !r.divide(det,rows).r.size;
    const step=coefficients(det);
    if(!step)return false;
    h=step;
  }
  return false;
}

// Precondition: a finite linear projection from a center outside V(I)
// has certified, pairwise distinct absolute image factors H_i of degree
// d_i and sum m_i d_i = deg(I). A candidate J_i contains I and H_i. Certify
// height two and degree d_i before using it. A curve in V(J_i) cannot
// collapse to a point: the fiber line contains the missing center.
// Hence it dominates H_i and has degree at least d_i. Equality forces
// a unique reduced branch and a degree-one map. Distinct images and the
// local length bounds exhaust Bezout, including branches at infinity.
export function simpleProjection(r:Ring,forms:P[],basis:P[],factors:Factor[],total:number){
  if(total<8||factors.length<2||factors.length>6||factors.some(f=>f.degree>6)||
    factors.reduce((sum,f)=>sum+f.degree*f.multiplicity,0)!==total)return;
  const {recover,vanishes}=image(r,basis);
  const branches:{pair:[P,P];degree:number;multiplicity:number}[]=[];
  const guards=factors.map(factor=>{
    let guard=r.scalar();
    for(const other of factors)for(let k=other===factor?1:0;k<other.multiplicity;k++)
      guard=r.mul(guard,other.p);
    return guard;
  });
  // A vanished R/H can indicate coincident sheets or a multiple cover.
  // Skip this center only after confirming the zero over the rationals.
  for(const [i,factor] of factors.entries())if(factor.multiplicity>1&&vanishes(guards[i])&&
    vanishingGuard(r,basis,guards[i],total-factor.degree))return 'collision' as const;
  for(const [i,factor] of factors.entries()){
    const pair=recover(guards[i],factor.degree);
    if(!pair)return;
    const rows=r.basis(pair),boxes=standardBoxes(r,rows);
    if(boxes.rank!==2||boxes.degree!==BigInt(factor.degree))return;
    if(r.divide(factor.p,rows).r.size)return;
    if(factor.multiplicity>1){
      if(!contactOrder(r,forms,pair,factor.multiplicity))return;
    }else if(forms.some(q=>r.divide(q,rows).r.size))return;
    branches.push({pair,degree:factor.degree,multiplicity:factor.multiplicity});
  }
  return branches;
}
