import type {SymbolicTerm as Term} from '@projective3d/contracts';
import {divide,polynomialMatrix,univariate as q,type Polynomial as P} from '@projective3d/library';
import {affineChart,type SolutionChart} from './solutionVectors.ts';

type Row=Map<number,P>;
type Minor={row:number;column:number;p:P};
const constant=(p:P)=>p.size===1&&p.values().next().value!.powers.every(x=>!x);
const budget=()=>new Error('通解分支超出预算');

// On a stratum of certified rank r with the same augmented rank, selecting
// any r independent equations suffices. The last pivot is a signed minor.
// Earlier pivots may vanish elsewhere: the final identities are polynomial,
// so this chart extends to the entire open set of its *last* minor.
export function pivotCharts(a:Term[][],b:Term[][],rank:number,ids:string[],allocate:()=>string){
  const {ring,n,rhs,rows,unit:[one],zero:[zero]}=polynomialMatrix(ids,a,b,false,'large');
  const initial=rows.map(row=>new Map([...row].map(([j,[p]])=>[j,p])));
  const charts:SolutionChart[]=[],seen=new Set<string>(),finished=new Set<string>();
  const monic=(p:P)=>ring.print(ring.monic(p));
  const print=(p:P)=>ring.print(p).replace(/s(\d+)/g,(_,i)=>ids[+i]);
  const key=(p:P)=>constant(p)?'1':monic(p);
  function exact(p:P,d:P){
    if(!p.size||d===one)return p;
    if(constant(d))return ring.scale(p,divide(q.one,ring.leading(d).value));
    const {q:[v],r}=ring.divide(p,[d]);
    if(r.size)throw new Error('通解子式整除校验失败');
    return v;
  }
  // Fraction-free Gauss-Jordan with implicit pivot columns. On entry every
  // solved equation has the same diagonal coefficient d, initially one.
  function step(rows:Row[],{row:i,column:j,p}:Minor,d:P){
    const pivot=rows[i],same=ring.print(p)===ring.print(d);
    return rows.map((row,k)=>{
      const f=row.get(j);
      if(k!==i&&same&&!f)return row;
      const out=new Map(row);
      out.delete(j);
      if(k===i)return out;
      const columns=new Set(out.keys());
      if(f)for(const c of pivot.keys())if(c!==j)columns.add(c);
      for(const c of columns){
        const a=out.get(c),b=f&&pivot.get(c);
        if(same&&!b)continue;
        let z=a?ring.mul(a,p):zero;
        if(b)z=ring.sub(z,ring.mul(f!,b));
        if(z.size)out.set(c,exact(z,d));
        else out.delete(c);
      }
      return out;
    });
  }
  // A nonzero constant, or a pivot proportional to the previous minor,
  // suffices throughout the current open set. Otherwise each distinct
  // projective class of entries can be nonzero on a different sublocus.
  function choices(rows:Row[],used:Set<number>,d:P){
    const options=new Map<string,Minor>(),previous=key(d);
    for(const [i,row] of rows.entries())if(!used.has(i)){
      for(const [column,p] of row)if(column<n){
        ring.spend(1);
        const candidate={row:i,column,p},id=key(p);
        if(id==='1'||id===previous)return [candidate];
        if(!options.has(id))options.set(id,candidate);
      }
    }
    if(options.size<2)return [...options.values()];
    // Repeated blocks often change the last minor d to d*h with h | d.
    // Then the candidate divides d^2, so it cannot vanish on this open
    // set. For monomials, test divisibility by any power via support.
    if(previous!=='1'&&d.size<=32)for(const candidate of options.values()){
      const p=candidate.p;
      if(p.size===1&&d.size===1){
        const powers=ring.leading(d).powers;
        if(ring.leading(p).powers.every((k,i)=>!k||powers[i]))return [candidate];
      }else if(p.size<=32){
        const {q:[h],r}=ring.divide(p,[d]);
        if(!r.size&&!ring.divide(d,[h]).r.size)return [candidate];
      }
    }
    // Retain original minors generating the same ideal. A zero remainder
    // proves containment without a Gröbner basis. Each saved remainder
    // belongs to the ideal of selected minors and can reduce later ones.
    // Start with lower degrees to remove multiples before branching.
    const degree=(p:P)=>Math.max(...[...p.values()].map(t=>t.powers.reduce((a,b)=>a+b,0)));
    const ordered=[...options.values()].map(c=>({c,degree:degree(c.p)})).sort((a,b)=>a.degree-b.degree);
    const basis:P[]=[],selected:Minor[]=[];
    for(const {c} of ordered){
      const h=basis.length?ring.divide(c.p,basis).r:c.p;
      if(!h.size)continue;
      selected.push(c);
      if(constant(h))break;
      basis.push(ring.monic(h));
    }
    return selected;
  }
  let storage=2*1024*1024,expanded=storage,nodes=2048;
  const check=(s:string)=>{
    if((storage-=s.length+2)<0)throw budget();
    return s;
  };
  function finish(rows:Row[],selected:Map<number,number>,d:P){
    const id=key(d);
    if(finished.has(id))return;
    finished.add(id);
    const condition=id==='1'?'':check(print(ring.monic(d))+'≠0');
    const free=Array.from({length:n},(_,j)=>j).filter(j=>!selected.has(j));
    // Count the rectangular array itself, including explicit zeros.
    storage-=n*rhs*2;
    if(rhs*free.length>storage/4||charts.length>=128)throw budget();
    const names=Array.from({length:rhs*free.length},()=>check(allocate()));
    const cache=new Map<P,string>();
    function ratio(p:P|undefined,negative=false){
      if(!p)return '0';
      let text=cache.get(p);
      if(text===undefined){
        if(constant(d))text=print(exact(p,d));
        else{
          const {q:[v],r}=ring.divide(p,[d]);
          text=r.size?'('+print(p)+')/('+print(d)+')':print(v);
        }
        cache.set(p,text);
      }
      if(negative)text=text.includes('+')||text.lastIndexOf('-')>0?'-('+text+')':
        text.startsWith('-')?text.slice(1):'-'+text;
      return check(text);
    }
    const pivots=Array.from({length:n},(_,j)=>selected.get(j));
    const particular=pivots.map(i=>Array.from({length:rhs},(_,k)=>i===undefined?'0':ratio(rows[i].get(n+k))));
    const directions=pivots.map((i,j)=>i===undefined?[{j:free.indexOf(j),s:'1'}]:
      free.flatMap((column,k)=>rows[i].has(column)?[{j:k,s:ratio(rows[i].get(column),true)}]:[]));
    const chart=affineChart(condition,particular,directions,names,expanded);
    if(chart.vector)for(const s of chart.vector)expanded-=s.length+2;
    charts.push(chart);
  }
  // For two parameters, try opposite pivot orders before enumerating
  // charts. Homogeneous final minors with no common projective zero cover
  // every positive-rank point if the matrix vanishes at the origin.
  function binaryCover(){
    if(ids.length!==2||rank<4||initial.some(row=>[...row].some(([j,p])=>j<n&&p.has('0,0'))))return false;
    let gcd:q.Poly=[],atInfinity=false;
    for(const reverse of [false,true]){
      const selected=new Map<number,number>(),used=new Set<number>();
      let rows=initial,d=one;
      while(selected.size<rank){
        const options=choices(rows,used,d);
        const candidate=options.at(reverse?-1:0);
        if(!candidate)return false;
        rows=step(rows,candidate,d);
        d=candidate.p;
        selected.set(candidate.column,candidate.row);
        used.add(candidate.row);
      }
      const degree=ring.leading(d).powers.reduce((a,b)=>a+b,0);
      if(degree>256)return false;
      const poly:q.Poly=Array(degree+1).fill(q.zero);
      for(const {powers:[x,y],value} of d.values()){
        if(x+y!==degree)return false;
        poly[x]=value;
      }
      if(poly[degree][0])atInfinity=true;
      const p=q.trim(poly);
      gcd=gcd.length?q.common(gcd,p):p;
      finish(rows,selected,d);
      if(gcd.length===1&&atInfinity)return true;
    }
    return false;
  }
  function walk(rows:Row[],selected:Map<number,number>,d:P){
    if(--nodes<0)throw budget();
    if(selected.size===rank){finish(rows,selected,d);return;}
    const used=new Set(selected.values());
    for(const candidate of choices(rows,used,d)){
      const {row,column,p}=candidate;
      const key=[...used,row].sort((a,b)=>a-b).join()+':'+[...selected.keys(),column].sort((a,b)=>a-b).join();
      if(seen.has(key))continue;
      seen.add(key);
      walk(step(rows,candidate,d),new Map(selected).set(column,row),p);
      if(finished.has('1'))return;
    }
  }
  if(!binaryCover())walk(initial,new Map(),one);
  const global=charts.find(c=>!c.condition);
  if(global)return [global];
  if(charts.length===1)charts[0].condition='';
  return charts;
}
