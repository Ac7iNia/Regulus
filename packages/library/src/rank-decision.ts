import {constant,leading,Ring,univariate} from './ideal.ts';
import {decompose,extensionProduct,midpoint,one,rootTest,valueAt,zero,type Poly} from './roots.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import {realFibre,type Condition,type FibreTest,type Sign} from './rank-query.ts';
import {centreDecision} from './rank-centre.ts';
import {rankForms} from './rank-forms.ts';
import {realWitness} from './rank-witness.ts';

// Pseudo-remainders can contain large rational coefficients well before
// the monomial limit. Charge their height before costly products or sums.
const height=([n,d]:Q)=>Math.floor(Math.max(n.toString(2).length,d.toString(2).length)/(d===1n?96:32));
class DecisionRing extends Ring{
  private heights=new WeakMap<P,number>();
  private sizeOf(p:P){
    const old=this.heights.get(p);
    if(old!==undefined)return old;
    let h=0;
    for(const t of p.values())h=Math.max(h,height(t.value));
    this.heights.set(p,h);
    return h;
  }
  override mul(a:P,b:P){
    this.spend(a.size*b.size*Math.max(this.sizeOf(a),this.sizeOf(b))**2);
    return super.mul(a,b);
  }
  override scale(a:P,q:Q){
    this.spend(a.size*Math.max(this.sizeOf(a),height(q))**2);
    return super.scale(a,q);
  }
  override sum(a:P,b:P){
    this.spend((a.size+b.size)*Math.max(this.sizeOf(a),this.sizeOf(b))**2);
    return super.sum(a,b);
  }
}

type Atom={p:P;condition:Condition};
type Conditions=Map<string,Atom>;
class Split {
  readonly key:string;
  readonly p:P;
  readonly choices:Sign[];
  constructor(key:string,p:P,choices:Sign[]){this.key=key;this.p=p;this.choices=choices;}
}

function coefficients(p:P,axis:number){
  const row:P[]=[];
  for(const term of p.values()){
    const powers=term.powers.slice(),k=powers[axis];powers[axis]=0;
    while(row.length<=k)row.push(new Map());
    row[k].set(powers.join(),{powers,value:term.value});
  }
  return row;
}

// Eliminate the cheapest fibre first. A low-degree equation (especially
// a linear one) generally avoids the larger derivative of a sign product.
function variable(atoms:Conditions,count:number){
  const costs=Array.from({length:count},()=>({degree:Infinity,strict:0,weight:0}));
  for(const {p,condition} of atoms.values()){
    const degrees=Array<number>(count).fill(0);
    for(const {powers} of p.values())for(let i=0;i<count;i++)degrees[i]=Math.max(degrees[i],powers[i]);
    degrees.forEach((d,i)=>{
      if(!d)return;
      const c=costs[i];
      c.weight+=p.size+d;
      if(condition===0)c.degree=Math.min(c.degree,d);
      else if(condition!=='nonzero')c.strict+=d;
    });
  }
  let best=Infinity,axis=-1;
  costs.forEach(({degree,strict,weight},i)=>{
    const score=(Number.isFinite(degree)?degree:strict)*weight;
    if(weight&&score<best){axis=i;best=score;}
  });
  return axis;
}

// At the last coordinate, isolate the union of critical roots once.
// A nonvanishing test has constant sign through each isolating interval
// and each gap. This avoids expanding every combination of strict signs.
function finalAxis(r:Ring,atoms:Conditions,axis:number){
  const tests:{p:Poly;condition:Condition}[]=[];
  let degree=0;
  for(const {p,condition} of atoms.values()){
    for(const t of p.values())if(t.powers.some((k,i)=>i!==axis&&k)||height(t.value)>2)return;
    const q=univariate(p,axis);
    degree+=q.length-1;
    if(degree>64)return;
    tests.push({p:q,condition});
  }
  r.spend(degree*degree*2);
  const product=tests.reduce<Poly>((a,b)=>extensionProduct(a,b.p),[one]);
  const roots=decompose(product).roots;
  function check(sign:(p:Poly,i:number)=>number){
    return tests.every(({p,condition},i)=>{
      const s=sign(p,i);
      return condition==='nonzero'?s!==0:condition===s;
    });
  }
  const at=(p:Poly,x:Q)=>{
    const n=valueAt(p,x)[0];
    if(!n)throw new Error('隔根区间碰到临界点');
    return n>0n?1:-1;
  };
  if(!roots.length)return check(p=>at(p,zero));
  const vanishes=tests.map(t=>rootTest(t.p));
  for(const {interval} of roots)if(check((p,i)=>vanishes[i](interval)?0:at(p,interval[0])))return true;
  // All input polynomials are monic. The two tail signs depend only
  // on degree, even when a critical root lies at a rational endpoint.
  if(check(()=>1)||check(p=>p.length%2?1:-1))return true;
  for(let i=1;i<roots.length;i++){
    const x=midpoint(roots[i-1].interval[1],roots[i].interval[0]);
    if(check(p=>at(p,x)))return true;
  }
  return false;
}

// Conjunctions with disjoint variable supports can be decided separately.
// One open group is a disjunction and must stay together, even if each
// of its individual alternatives mentions a different set of variables.
function components(closed:P[],open:P[][],r:Ring){
  type Part={closed:P[];open:P[][]};
  const parent=r.names.map((_,i)=>i);
  function root(i:number):number{
    while(parent[i]!==i)i=parent[i];
    return i;
  }
  function link(group:P[]){
    let first=-1;
    for(const p of group){
      r.spend(1+p.size);
      for(const {powers} of p.values())for(let j=0;j<powers.length;j++)if(powers[j]){
        if(first<0)first=j;
        else parent[root(j)]=root(first);
      }
    }
    return first;
  }
  const equations=closed.map(p=>link([p])),groups=open.map(link);
  const parts=new Map<number,Part>();
  function part(axis:number){
    const id=axis<0?-1:root(axis);
    if(!parts.has(id))parts.set(id,{closed:[],open:[]});
    return parts.get(id)!;
  }
  equations.forEach((v,i)=>part(v).closed.push(closed[i]));
  groups.forEach((v,i)=>part(v).open.push(open[i]));
  return [...parts.values()];
}

// First factor the common monomial of each zero/nonzero test. Its zero
// set depends only on the support, so retain one copy of each factor.
// In one coordinate let d be the gcd of all the remaining exponents.
// The real image of x^d equals that of y for d odd, y^2 for d even.
// This transformation preserves each vanishing condition simultaneously.
function powerImage(r:Ring,closed:P[],open:P[][]){
  const gcd=(a:number,b:number)=>{while(b)[a,b]=[b,a%b];return a;};
  const degrees=r.names.map(()=>0);
  const factors=new Map<P,number[]>();
  for(const p of [...closed,...open.flat()]){
    const low=r.names.map(()=>Infinity);
    for(const {powers} of p.values())for(let j=0;j<powers.length;j++)low[j]=Math.min(low[j],powers[j]);
    factors.set(p,low);
    for(const {powers} of p.values())for(let j=0;j<powers.length;j++)
      degrees[j]=gcd(degrees[j],powers[j]-low[j]);
  }
  const divisors=degrees.map(d=>!d?1:d%2?d:d/2);
  if(divisors.every(d=>d===1))return {closed,open};
  function reduce(p:P){
    const out:P=new Map(),low=factors.get(p)!;
    for(const term of p.values()){
      const powers=term.powers.map((k,i)=>(k-low[i])/divisors[i]+Number(low[i]>0));
      out.set(powers.join(),{powers,value:term.value});
    }
    return out;
  }
  return {closed:closed.map(reduce),open:open.map(g=>g.map(reduce))};
}

// Exact existential elimination over the reals. A complete path records
// the signs needed by the univariate decision at one parameter fibre.
// The same computation holds on the WHOLE locus with those signs. Solve
// that sign conjunction recursively, including every degree-drop branch.
// One ring and one budget are shared by all strata of the rank profile.
export function rankDecision(count:number,rows?:object){
  const ring=new DecisionRing(Array.from({length:count},(_,i)=>'v'+i),'matrix');
  const forms=rankForms(ring,rows);
  function exists(atoms:Conditions):boolean{
    ring.spend(1+atoms.size);
    // Finitely many nonzero polynomials cannot cover real affine
    // space by their zero sets.
    if([...atoms.values()].every(a=>a.condition==='nonzero'))return true;
    const axis=variable(atoms,count);
    if(axis<0)throw new Error('实分支消元缺少变量');
    const line=finalAxis(ring,atoms,axis);
    if(line!==undefined)return line;
    const lower:Conditions=new Map(),fibre:FibreTest[]=[];
    for(const [key,a] of atoms){
      const row=coefficients(a.p,axis);
      if(row.length===1)lower.set(key,a);
      else fibre.push({row,condition:a.condition});
    }
    function sign(p:P):Sign{
      ring.spend(1+p.size);
      if(!p.size)return 0;
      const s=leading(p).value[0]>0n?1:-1;
      if(constant(p))return s;
      const q=ring.monic(p),key=ring.print(q),old=lower.get(key)?.condition;
      if(old!==undefined&&old!=='nonzero')return (s*old) as Sign;
      const terms=[...q.values()];
      const positive=terms.every(t=>t.value[0]>0n&&t.powers.every(k=>!(k%2)));
      if(positive&&(old==='nonzero'||terms.some(t=>t.powers.every(k=>!k))))return s;
      throw new Split(key,q,positive?[1,0]:old==='nonzero'?[1,-1]:[1,-1,0]);
    }
    function search():boolean{
      ring.spend(1+fibre.length);
      let holds:boolean;
      try{holds=realFibre(ring,fibre,sign);}
      catch(split){
        if(!(split instanceof Split))throw split;
        const {key,p,choices}=split,previous=lower.get(key);
        for(const condition of choices){
          lower.set(key,{p,condition});
          if(search())return true;
        }
        if(previous)lower.set(key,previous);else lower.delete(key);
        return false;
      }
      return holds&&exists(lower);
    }
    return search();
  }
  function direct(closed:P[],open:P[][]):boolean{
    const atoms:Conditions=new Map();
    function add(p:P,condition:0|'nonzero'){
      ring.spend(1+p.size);
      if(constant(p))return condition===0?!p.size:!!p.size;
      const q=ring.monic(p),key=ring.print(q),old=atoms.get(key);
      if(old)return old.condition===condition;
      atoms.set(key,{p:q,condition});
      return true;
    }
    for(const p of closed)if(!add(p,0))return false;
    for(const group of open){
      const p=group.length===1?group[0]:
        group.reduce<P>((sum,q)=>ring.sum(sum,ring.mul(q,q)),new Map());
      if(!add(p,'nonzero'))return false;
    }
    for(const {p,condition} of atoms.values())if(condition===0){
      const result=centreDecision(ring,p,atoms.size===1);
      if(result!==undefined)return result;
    }
    return exists(atoms);
  }
  function decide(closed:P[],open:P[][]){
    const loci=forms(closed);
    if(!loci)return direct(closed,open);
    return loci.some(set=>{
      const basis=ring.basis(set);
      if(basis.some(constant))return false;
      const narrowed=open.map(group=>group.map(p=>ring.divide(p,basis).r));
      return direct(basis,narrowed);
    });
  }
  function connected(closed:P[],open:P[][]):boolean{
    // A disjunction of nonzero minors is also a union of principal
    // opens. On g != 0, every exact quotient f/g has the same zero
    // test as f. Split only when this actually shrinks an equation.
    const index=open.findIndex(g=>g.length>1&&g.length<=8&&g.every(p=>p.size<=12));
    if(index>=0&&closed.length<=12&&closed.every(p=>p.size<=48)){
      const rest=open.filter((_,i)=>i!==index);
      let split=false;
      for(const guard of open[index]){
        const cut=closed.map(p=>{
          if(constant(guard)||!p.size)return p;
          const {q,r}=ring.divide(p,[guard]);
          if(r.size)return p;
          split=true;
          return q[0];
        });
        if(!split)break;
        if(decide(ring.basis(cut),[...rest,[guard]]))return true;
      }
      if(split)return false;
    }
    return decide(closed,open);
  }
  return (closed:P[],open:P[][])=>components(closed,open,ring).every(part=>{
    const reduced=powerImage(ring,part.closed,part.open);
    // A low-degree fibre may now isolate algebraic roots that were
    // unaffordable before compression. Use only the existence proof.
    // Coordinates in this image are not source parameter values.
    if(reduced.closed!==part.closed)try{
      if(realWitness(reduced.closed,reduced.open,count))return true;
    }catch{/* A failed section has no bearing on the remaining fibres. */}
    return connected(reduced.closed,reduced.open);
  });
}
