import type {MultiRankProfile} from '@projective3d/contracts';
import {leading} from './ideal.ts';
import {realCurveWitness} from './rank-real.ts';
import {coefficient,plus,times,type Polynomial as P} from './polynomial.ts';
import {common,decompose,divide,encode,negate,rootTest,trim,valueAt,zero,type Poly} from './roots.ts';

type Certificate=Pick<MultiRankProfile['strata'][number],'feasibility'|'witness'>;
const degree=(powers:number[])=>powers.reduce((n,k)=>n+k,0);
const known=(witness?:string[]):Certificate=>witness&&witness.join().length<=1024?
  {feasibility:'nonempty',witness}:{feasibility:'nonempty'};

// With lex order a reduced basis having only single variables as leading
// monomials is a graph over the free coordinates. The open tests are already
// reduced modulo that basis. Pick integer free coordinates one at a time,
// keeping one polynomial in each group nonzero as a formal polynomial.
function graphWitness(equations:P[],open:P[][],count:number){
  let budget=50000;
  function plug(p:P,i:number,x:bigint){
    const result:P=new Map();
    for(const {powers,value} of p.values()){
      if(--budget<0)throw new Error('取值预算已用尽');
      const rest=powers.slice(),k=rest[i];rest[i]=0;
      const key=rest.join(),sum=plus(result.get(key)?.value??zero,times(value,[x**BigInt(k),1n]));
      if(sum.some(n=>n.toString(2).length>2048))throw new Error('样值过长');
      if(sum[0])result.set(key,{powers:rest,value:sum});else result.delete(key);
    }
    return result;
  }
  const pivot=equations.map(p=>leading(p).powers.indexOf(1));
  const values=Array<string>(count).fill('0');
  let tests=open.map(group=>group[0]);
  for(let i=0;i<count;i++){
    if(pivot.includes(i))continue;
    for(let trial=0;;trial++){
      const x=BigInt(trial%2?(1+trial)/2:-trial/2);
      const next=tests.map(p=>plug(p,i,x));
      if(next.some(p=>!p.size))continue;
      values[i]=String(x);tests=next;
      equations=equations.map(p=>plug(p,i,x));
      break;
    }
  }
  for(const [i,p] of equations.entries()){
    const head=leading(p),tail=[...p.values()].filter(t=>t!==head);
    if(degree(head.powers)!==1||tail.some(t=>degree(t.powers)))return;
    values[pivot[i]]=encode(divide(negate(tail[0]?.value??zero),head.value));
  }
  return values;
}

// Look for real algebraic witnesses by leaving one parameter free and
// fixing the others to 0 or 1. For independent one-variable conditions
// one may choose the parameters separately. A failed slice gives no
// information about the rest of a coupled locus.
export function realWitness(equations:P[],open:P[][],count:number){
  const all=[...equations,...open.flat()];
  if(all.reduce((n,p)=>n+p.size,0)>120||all.some(p=>[...p.values()].some(t=>
    degree(t.powers)>16||t.value.some(n=>n.toString(2).length>128))))return;
  function choose(closed:P[],groups:P[][],i:number,fixed:number){
    function slice(p:P){
      const row:Poly=[];
      for(const {powers,value} of p.values()){
        if(!fixed&&powers.some((k,j)=>k&&j!==i))continue;
        const k=powers[i];
        while(row.length<=k)row.push(zero);
        row[k]=plus(row[k],value);
      }
      return trim(row);
    }
    const gcd=(list:P[])=>list.reduce<Poly>((g,p)=>g.length===1?g:common(g,slice(p)),[]);
    const g=gcd(closed),excluded=groups.map(gcd);
    if(g.length===1||excluded.some(h=>!h.length))return;
    if(!g.length){
      const bound=excluded.reduce((n,p)=>n+p.length-1,0);
      for(let x=0;x<=bound;x++)if(excluded.every(p=>valueAt(p,[BigInt(x),1n])[0]))return String(x);
      return;
    }
    const forbidden=excluded.map(p=>rootTest(common(g,p)));
    const {roots,factors}=decompose(g);
    const root=roots.find(({interval})=>forbidden.every(test=>!test(interval)));
    if(!root)return;
    const [lo,hi]=root.interval.map(encode);
    if(lo===hi)return lo;
    const poly=factors.find(f=>f.multiplicity===root.multiplicity)!.coefficients;
    if(poly.length===3&&poly[1]==='0'&&(root.interval[1][0]<=0n||root.interval[0][0]>=0n)){
      const radicand=divide(negate(coefficient(poly[0])),coefficient(poly[2]));
      return (root.interval[1][0]<=0n?'-':'')+'sqrt('+encode(radicand)+')';
    }
    return 'alg('+poly.join(',')+';'+lo+';'+hi+';0,1)';
  }
  function variable(list:P[]){
    const active=new Set<number>();
    for(const p of list)for(const {powers} of p.values())powers.forEach((k,j)=>{if(k)active.add(j);});
    return active.size>1?-1:active.values().next().value??0;
  }
  const closed=equations.map(p=>variable([p])),groups=open.map(variable);
  if(!closed.includes(-1)&&!groups.includes(-1)){
    const values:string[]=[];
    for(let i=0;i<count;i++){
      const v=choose(equations.filter((_,k)=>closed[k]===i),open.filter((_,k)=>groups[k]===i),i,0);
      if(v===undefined)return false;
      values.push(v);
    }
    return values;
  }
  for(let i=0;i<count;i++)for(const fixed of [0,1]){
    const v=choose(equations,open,i,fixed);
    if(v!==undefined)return Array.from({length:count},(_,j)=>j===i?v:String(fixed));
  }
}

// Undefined excludes a proven empty region. Unknown real feasibility
// retains the exact rank implication but never invents a parameter value.
export function feasibility(equations:P[],open:P[][],count:number,large=false,
  decide?:(closed:P[],open:P[][])=>boolean):Certificate|undefined{
  if(equations.every(p=>degree(leading(p).powers)===1)){
    try{return known(graphWitness(equations,open,count));}
    catch{return known();} // Nonempty by the graph argument even if the witness exceeds its budget.
  }
  // Monomials depend only on the support. Add one required nonzero
  // monomial at a time. A support containing a forbidden one is dead
  // together with every superset, even when there are 32 parameters.
  if([...equations,...open.flat()].every(p=>p.size===1)){
    const mask=(p:P)=>leading(p).powers.reduce((n,k,i)=>k?n|(1n<<BigInt(i)):n,0n);
    const closed=equations.map(mask),groups=open.map(g=>g.map(mask));
    groups.sort((a,b)=>a.length-b.length);
    const seen=new Set<bigint>();
    let budget=200000;
    function search(point:bigint):Certificate|undefined{
      if(seen.has(point))return;
      seen.add(point);
      budget-=1+closed.length+groups.length;
      if(budget<0)return {feasibility:'undetermined'};
      const active=(m:bigint)=>(point&m)===m;
      if(closed.some(active))return;
      const next=groups.find(group=>!group.some(active));
      if(!next)return known(Array.from({length:count},(_,i)=>String((point>>BigInt(i))&1n)));
      for(const choice of next){
        const found=search(point|choice);
        if(found)return found;
      }
    }
    return search(0n);
  }
  const witness=integerWitness(equations,open,count,large);
  if(witness)return witness;
  try{
    const result=realWitness(equations,open,count);
    if(result!==undefined)return result?known(result):undefined;
  }catch{
    // Root isolation has an independent limit. Keep the valid rank conditions.
  }
  if(large)try{
    // A transverse pole can destroy a common projection of all tests.
    // An empty closed locus is still empty after any open restrictions.
    if(open.length&&realCurveWitness(equations,[],count)===false)return;
    const result=realCurveWitness(equations,open,count);
    if(result!==undefined)return result===false?undefined:known(result===true?undefined:result);
  }catch{
    // Exceeding root or coordinate budgets cannot prove emptiness.
  }
  if(decide)try{
    return decide(equations,open)?known():undefined;
  }catch{
    // No sign decision on resource exhaustion. Keep the rank implication.
  }
  return {feasibility:'undetermined'};
}

export function integerWitness(equations:P[],open:P[][],count:number,large:boolean):Certificate|undefined{
  const candidates=[Array<number>(count).fill(0),Array<number>(count).fill(1),Array<number>(count).fill(-1)];
  for(let i=0;i<count;i++){
    candidates.push(Array.from({length:count},(_,j)=>Number(j===i)));
    candidates.push(Array.from({length:count},(_,j)=>Number(j!==i)));
  }
  // Also try signed coordinate differences on small systems. They test
  // cancellation between forms, not just support. Only exact substitution
  // of every equality and open group below can certify a witness.
  if(large&&count<=8&&[...equations,...open.flat()].reduce((s,p)=>s+p.size,0)<=2048){
    for(let i=0;i<count;i++)for(let j=0;j<count;j++)if(i!==j)
      candidates.push(Array.from({length:count},(_,k)=>Number(k===i)-Number(k===j)));
  }
  for(const point of candidates){
    const vanishes=(p:P)=>{
      let total=zero;
      for(const {powers,value} of p.values()){
        const sign=powers.reduce((n,k,i)=>n*point[i]**k,1);
        if(sign)total=plus(total,times([BigInt(sign),1n],value));
      }
      return !total[0];
    };
    if(equations.every(vanishes)&&open.every(group=>!group.every(vanishes)))return known(point.map(String));
  }
}
