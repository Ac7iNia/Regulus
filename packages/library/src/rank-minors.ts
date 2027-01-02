import {constant} from './ideal.ts';
import {binaryLevels} from './rank-binary.ts';
import {cyclicLevels,type CyclicRegion} from './rank-circulant.ts';
import {cancelRowScales,constantReduction} from './rank-reduction.ts';
import {directSum} from './rank-direct-sum.ts';
import type {Polynomial} from './polynomial.ts';
import {isZero,meanSplit,type Pair,type PolynomialMatrix} from './polynomial-matrix.ts';

function definite(p:Polynomial){
  const terms=[...p.values()];
  return terms.some(t=>t.powers.every(k=>!k))&&terms.every(t=>
    t.powers.every(k=>!(k%2))&&(t.value[0]>0n)===(terms[0].value[0]>0n));
}

// Strip rows and columns with a certified pivot. A constant complex pivot
// allows polynomial row operations everywhere. A singleton pivot whose real
// or imaginary part has a strict sign can be deleted directly. Do this
// independently for A and [A|B], since only the latter can use a RHS pivot.
function strip(rows:Map<number,Pair>[],{sub,mul,zero}:PolynomialMatrix){
  let count=0;
  while(rows.length){
    const sizes=new Map<number,number>();
    for(const row of rows)for(const j of row.keys())sizes.set(j,(sizes.get(j)??0)+1);
    let best=Infinity,r=-1,c=-1;
    for(const [i,row] of rows.entries())for(const [j,z] of row){
      const cost=(row.size-1)*(sizes.get(j)!-1);
      if(cost<best&&(z.every(constant)||(!cost&&z.some(definite)))){
        best=cost;r=i;c=j;
      }
    }
    if(r<0)break;
    count++;
    const pivot=rows.splice(r,1)[0],h=pivot.get(c)!;
    pivot.delete(c);
    for(const row of rows){
      const f=row.get(c);if(!f)continue;
      row.delete(c);
      if(!pivot.size)continue;
      for(const j of new Set([...row.keys(),...pivot.keys()])){
        const a=row.get(j),b=pivot.get(j);
        const z=sub(a?mul(h,a):zero,b?mul(f,b):zero);
        if(isZero(z))row.delete(j);else row.set(j,z);
      }
    }
  }
  return count;
}

// Equal rows or columns can be removed without denominators or parameter
// guards. Use both polynomial components and retain the column indices.
function distinct(rows:Map<number,Pair>[],width:number,{ring}:PolynomialMatrix){
  const seen=new Set<string>(),columns=new Map<number,string[]>(),out:Map<number,Pair>[]=[];
  const ids=new Map<string,number>();
  for(const row of rows){
    const terms:[number,number][]=[];
    for(const [j,[u,v]] of row)if(j<width){
      ring.spend(u.size+v.size);
      const key=ring.print(u)+'|'+ring.print(v);
      if(!ids.has(key))ids.set(key,ids.size);
      terms.push([j,ids.get(key)!]);
    }
    const key=terms.join();
    if(!terms.length||seen.has(key))continue;
    seen.add(key);
    const copy=new Map<number,Pair>();
    for(const [j,id] of terms){
      const column=columns.get(j)??[];
      column.push(out.length+':'+id);columns.set(j,column);
      copy.set(j,row.get(j)!);
    }
    out.push(copy);
  }
  seen.clear();
  for(const [j,column] of columns){
    const key=column.join();
    if(seen.has(key))for(const row of out)row.delete(j);
    else seen.add(key);
  }
  return out;
}

// Components of the row-column incidence graph are independent direct
// summands. Keep the original column numbers (also for the augmented RHS).
function blocks(rows:Map<number,Pair>[]){
  const indices=new Map<number,number[]>();
  for(const [i,row] of rows.entries())for(const j of row.keys()){
    const group=indices.get(j)??[];
    group.push(i);indices.set(j,group);
  }
  const seen=new Set<number>(),result:Map<number,Pair>[][]=[];
  for(const [i,row] of rows.entries())if(row.size&&!seen.has(i)){
    const part=[row];seen.add(i);
    for(const current of part)for(const j of current.keys()){
      for(const k of indices.get(j)??[])if(!seen.has(k)){seen.add(k);part.push(rows[k]);}
      indices.delete(j);
    }
    result.push(part);
  }
  return result;
}

// In a bipartite forest a nonzero minor has exactly one matching term:
// two different perfect matchings would contain an alternating cycle.
// Rank therefore equals the maximum matching size of the active edges.
// Enumerate only small sets of *polynomial* nonzero tests, never samples.
function treeLevels(rows:Map<number,Pair>[],width:number,{ring,unit,large,add,sub,mul}:PolynomialMatrix,spend:(n:number)=>void){
  if(rows.length<2)return;
  const columns=new Set(rows.flatMap(r=>[...r.keys()]));
  const count=rows.reduce((s,r)=>s+r.size,0);
  const cycle=large&&columns.size===rows.length&&rows.every(row=>row.size===2);
  if(!cycle&&count!==rows.length+columns.size-1)return; // blocks() gave a connected graph.
  type Edge={u:number;v:number;mask:number;value:Pair};
  const neighbors=Array.from({length:width+rows.length},():Edge[]=>[]);
  const atoms:Polynomial[]=[],ids=new Map<string,number>();
  for(const [i,row] of rows.entries())for(const [j,z] of row){
    let mask=0;
    if(!z.some(definite))for(const p of z)if(p.size){
      const h=ring.monic(p),key=ring.print(h);
      if(!ids.has(key)){
        // This mask indexes at most ten conditions, not matrix axes.
        if(atoms.length>=10)return;
        ids.set(key,1<<atoms.length);atoms.push(h);
      }
      mask|=ids.get(key)!;
    }
    const edge={u:width+i,v:j,mask,value:z};
    neighbors[edge.u].push(edge);neighbors[j].push(edge);
  }
  if(cycle&&[...columns].some(j=>neighbors[j].length!==2))return;
  const order:Edge[]=[],visited=new Set([width]);
  for(const vertex of visited)for(const edge of neighbors[vertex]){
    const child=edge.u===vertex?edge.v:edge.u;
    if(!visited.has(child)){visited.add(child);order.push(edge);}
  }
  // Removing a leaf and its active neighbor is safe: some maximum
  // matching pairs them. Reverse tree order visits leaves first.
  order.reverse();
  const chord=cycle?neighbors.flat().find(e=>!order.includes(e)):undefined;
  const ranks:number[]=[],levels:Polynomial[][]=[],used=new Uint8Array(neighbors.length);
  for(let state=0;state<1<<atoms.length;state++){
    spend(count);
    function matching(force?:Edge){
      let n=0;
      used.fill(0);
      if(force){used[force.u]=used[force.v]=1;n++;}
      for(const {u,v,mask} of order)if(!used[u]&&!used[v]&&(!mask||(mask&state))){
        used[u]=used[v]=1;n++;
      }
      return n;
    }
    let rank=matching(),previous=0;
    if(chord){
      if(!chord.mask||(chord.mask&state))rank=Math.max(rank,matching(chord));
      rank=Math.min(rank,rows.length-1);
    }
    ranks.push(rank);
    for(let x=state;x;x&=x-1)previous=Math.max(previous,ranks[state^(x&-x)]);
    if(rank===previous)continue;
    // Only inclusion-minimal active sets are needed at each rank.
    let product=unit[0];
    for(const [i,p] of atoms.entries())if(state&(1<<i))product=ring.mul(product,p);
    for(let i=previous;i<rank;i++)(levels[i]??=[]).push(product);
  }
  // Every proper minor of a simple cycle is a forest. Only the top
  // determinant can cancel: it has two terms differing by an n-cycle.
  if(cycle){
    let vertex=width,last:Edge|undefined;
    const products=[unit,unit];
    for(let i=0;i<count;i++){
      const edge:Edge=neighbors[vertex].find(e=>e!==last)!;
      products[i%2]=mul(products[i%2],edge.value);
      vertex=vertex===edge.u?edge.v:edge.u;last=edge;
    }
    const det=(rows.length%2?add:sub)(products[0],products[1]);
    if(!isZero(det))levels.push(det.filter(p=>p.size).map(p=>ring.monic(p)));
  }
  return levels;
}

// Each level is an OR of nonzero tests. A direct sum has rank >= k iff
// the two ranks are >= i and >= k-i for some i. Encode conjunctions by
// sets of factors: h != 0 AND h != 0 needs h only once. Supersets add
// nothing to an OR, so repeated pivots never need their high powers.
function combine(parts:Polynomial[][][],{ring,unit,large}:PolynomialMatrix,spend:()=>void){
  if(parts.length<2)return parts[0]??[];
  // An OR of nonvanishing conditions only depends on the Q-span of its
  // polynomials. Canonicalize small affine systems before forming products.
  // Equivalent local bases then contribute one repeated rank function.
  function canonical(group:Polynomial[]){
    if(group.length<2||group.length>32||group.some(p=>[...p.values()].some(t=>
        t.powers.reduce((a,b)=>a+b,0)>1)))return group;
    const basis=new Map<string,Polynomial>();
    const cancel=(p:Polynomial,key:string,h:Polynomial)=>{
      const c=p.get(key);
      return c?ring.sub(p,ring.scale(h,c.value)):p;
    };
    for(let p of group){
      for(const [key,h] of basis)p=cancel(p,key,h);
      if(!p.size)continue;
      if(constant(p))return [unit[0]];
      const key=ring.leading(p).powers.join(),h=ring.monic(p);
      for(const [j,q] of basis)basis.set(j,cancel(q,key,h));
      basis.set(key,h);
    }
    return [...basis.keys()].sort().map(k=>basis.get(k)!);
  }
  if(large)parts=parts.map(part=>part.map(canonical));
  // Equal rank functions scale by the number of identical blocks.
  const signature=(part:Polynomial[][])=>part.map(row=>row.map(p=>ring.print(p)).join(',')).join(';');
  const repeated=new Map<string,{part:Polynomial[][];copies:number}>();
  for(const part of parts){
    const key=signature(part),same=repeated.get(key);
    if(same)same.copies++;else repeated.set(key,{part,copies:1});
  }
  if(repeated.size===1)return parts[0].flatMap(group=>Array<Polynomial[]>(parts.length).fill(group));
  const ids=new Map<string,bigint>(),products=new Map<bigint,Polynomial>([[0n,unit[0]]]);
  function atom(p:Polynomial){
    if(constant(p))return 0n;
    const key=ring.print(p);
    let id=ids.get(key);
    if(!id){
      if(ids.size>=2048)throw new Error('秩分层的分块条件过多');
      id=1n<<BigInt(ids.size);
      ids.set(key,id);products.set(id,p);
    }
    return id;
  }
  function product(mask:bigint):Polynomial{
    const old=products.get(mask);
    if(old)return old;
    const rest=mask&(mask-1n),p=ring.mul(product(rest),products.get(mask^rest)!);
    products.set(mask,p);
    return p;
  }
  let comparisons=250000;
  function minimal(masks:Set<bigint>){
    const result:bigint[]=[];
    // A strict subset is a smaller unsigned integer.
    for(const mask of [...masks].sort((a,b)=>a<b?-1:a>b?1:0)){
      if(!result.some(other=>{
        if(--comparisons<0)throw new Error('秩分层的分块条件过多');
        return (mask&other)===other;
      }))result.push(mask);
    }
    return result;
  }
  let levels=[[0n]];
  for(const {part,copies} of repeated.values()){
    const extra=[[0n],...part.map(row=>row.map(atom))];
    const next=Array.from({length:levels.length+copies*part.length},()=>new Set<bigint>());
    for(let k=0;k<next.length;k++){
      // j ranks in a repeated block contribute copies*j. Once that
      // already covers k, stronger conditions cannot add a new witness.
      const lo=Math.max(0,Math.ceil((k-levels.length+1)/copies)),hi=Math.min(part.length,Math.ceil(k/copies));
      for(let j=lo;j<=hi;j++){
        const i=Math.max(0,k-copies*j);
        for(const x of levels[i])for(const y of extra[j]){spend();next[k].add(x|y);}
      }
    }
    levels=next.map(minimal);
  }
  const known=new Map<string,Polynomial[]>();
  return levels.slice(1).map(masks=>{
    const key=masks.join(),level=known.get(key)??masks.map(product);
    known.set(key,level);
    return level;
  });
}

// Each level contains equations for rank < k. Complex minors contribute
// their real AND imaginary parts. Only nonzero minors can contribute to
// the next order, making block and diagonal systems particularly cheap.
export function rankMinors(matrix:PolynomialMatrix){
  const {n,rhs,ring,unit,zero,add,sub,mul}=matrix;
  const {rows:cleared}=cancelRowScales(matrix);
  const rows=meanSplit({...matrix,rows:cleared})?.transformed??cleared;
  let cyclicRegions:CyclicRegion[]|undefined;
  function levels(width:number){
    const input=distinct(rows,width,matrix);
    const binary=binaryLevels(input,width,matrix);
    if(binary)return binary;
    const sparse=directSum(input,matrix)??constantReduction(input,matrix)??input;
    const cyclic=cyclicLevels(sparse,width,matrix);
    if(cyclic){
      cyclicRegions=cyclic.regions;
      return cyclic.levels;
    }
    const base=strip(sparse,matrix);
    let budget=65000;
    function spend(n=1){
      budget-=n;
      if(budget<0)throw new Error('秩分层所需的子式过多');
    }
    const certain=[unit[0]];
    const parts=blocks(sparse).map(part=>treeLevels(part,width,matrix,spend)??minors(part,width,spend));
    return [...Array<Polynomial[]>(base).fill(certain),...combine(parts,matrix,spend)];
  }
  function minors(sparse:Map<number,Pair>[],width:number,spend:()=>void){
    const result:Polynomial[][]=[];
    sparse.sort((a,b)=>a.size-b.size);
    let previous=new Map<bigint,Pair>([[0n,unit]]);
    const shift=BigInt(width),mask=(1n<<shift)-1n;
    const bits=Array.from({length:width+sparse.length},(_,i)=>1n<<BigInt(i));
    for(let k=1;k<=Math.min(sparse.length,width);k++){
      const next=new Map<bigint,Pair>();
      // Expand along the last selected row. The disjoint fields can use
      // 128 augmented column bits followed by 64 row bits.
      for(const [key,minor] of previous){
        const cols=key&mask,start=key?(key>>shift).toString(2).length:0;
        for(let i=start;i<sparse.length;i++)for(const [j,entry] of sparse[i]){
          if(cols&bits[j])continue;
          spend();
          const slot=key|bits[width+i]|bits[j],before=next.get(slot)??zero;
          let odd=false;
          for(let rest=cols>>BigInt(j+1);rest;rest&=rest-1n)odd=!odd;
          const value=(odd?sub:add)(before,k===1?entry:mul(minor,entry));
          if(isZero(value))next.delete(slot);else next.set(slot,value);
        }
      }
      if(!next.size)break;
      const group=new Map<string,Polynomial>();
      all:for(const z of next.values())for(const p of z)if(p.size){
        if(definite(p)){group.clear();group.set('1',unit[0]);break all;}
        const h=ring.monic(p);
        group.set(ring.print(h),h);
      }
      result.push([...group.values()]);
      previous=next;
    }
    return result;
  }
  const coeff=levels(n);
  const aug=rhs?rows.some(row=>[...row.keys()].some(j=>j>=n))?levels(n+rhs):coeff:undefined;
  return {coeff,aug,cyclicRegions};
}
