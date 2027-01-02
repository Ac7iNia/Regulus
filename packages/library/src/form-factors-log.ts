import {constant,oversizedCoefficient,type Ring} from './ideal.ts';
import {simpleSection} from './form-factors-orbits.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {divide,negate,one,zero} from './roots.ts';

type Column=Map<number,Q>;
function append(column:Column,k:number,v:Q){
  const q=plus(column.get(k)??zero,v);
  if(oversizedCoefficient(q))throw new Error('对数微分消元系数超出预算');
  if(q[0])column.set(k,q);else column.delete(k);
}

// Every distinct absolute factor h yields an independent closed form
// dh/h = sum_i G_i dx_i / F. The Newton polytope of x_i G_i lies in
// that of F by additivity under products. Axis, total and pair bounds
// below are necessary conditions only, so the nullity is an upper bound
// even if some closed forms are not logarithmic derivatives.
function* support(r:Ring,f:P){
  const exps=[...f.values()].map(t=>t.powers),n=r.names.length;
  const bounds=(fn:(h:number[])=>number)=>{
    const values=exps.map(fn);
    return [Math.min(...values),Math.max(...values)];
  };
  r.spend(1+n*n*f.size);
  const axes=r.names.map((_,i)=>bounds(h=>h[i]));
  const [lo,hi]=bounds(h=>h.reduce((s,k)=>s+k,0));
  const sums=axes.map((_,i)=>axes.slice(0,i).map((_,j)=>bounds(h=>h[i]+h[j])));
  const diffs=axes.map((_,i)=>axes.slice(0,i).map((_,j)=>bounds(h=>h[i]-h[j])));
  const powers=Array<number>(n).fill(0);
  // Conserved signed degrees detect, for example, an affine polynomial
  // in pair products without forcing a particular coordinate grouping.
  const conserved:{signs:number[];value:number}[]=[];
  if(n<=6)for(let mask=0;mask<2**(n-1);mask++){
    r.spend(n*f.size);
    const signs=axes.map((_,i)=>mask&(1<<i)?-1:1);
    const [a,b]=bounds(h=>h.reduce((s,k,i)=>s+k*signs[i],0));
    if(a===b)conserved.push({signs,value:a});
  }
  function* visit(i:number,d:number):Generator<number[]>{
    if(i===n){
      r.spend(n*conserved.length);
      if(d>=lo&&conserved.every(({signs,value})=>powers.reduce((s,k,j)=>s+k*signs[j],0)===value))
        yield powers.slice();
      return;
    }
    outer:for(let k=axes[i][0];k<=axes[i][1]&&d+k<=hi;k++){
      r.spend(i+1);
      for(let j=0;j<i;j++){
        const a=k+powers[j],b=k-powers[j];
        if(a<sums[i][j][0]||a>sums[i][j][1]||b<diffs[i][j][0]||b>diffs[i][j][1])continue outer;
      }
      powers[i]=k;
      yield* visit(i+1,d+k);
    }
  }
  yield* visit(0,0);
}

// Incremental column reduction of F(d_j G_i-d_i G_j)-G_i F_j+G_j F_i.
// Track the same operations on the unit columns to recover every kernel
// vector. A missing pivot is never interpreted as a numerical tolerance.
//
// For square-free F the bound above is exact. Take a generic linear
// coordinate t giving F full degree d and work over the algebraic closure
// of C(the other variables). In the partial fraction expansion of G_t/F
// all poles are simple. Closedness says its derivative in any other
// variable is a t-derivative, hence has zero residues. Thus each residue
// is constant in characteristic zero. Conjugacy over C(the other variables)
// makes it constant across the roots of each absolute factor H. Subtract
// those constants times dH/H. The t-component vanishes and closedness
// makes the other components independent of t. They too vanish since
// their numerators have degree < d. The defining matrix has rational
// entries, so scalar extension does not change its rank.
export function closedForms(r:Ring,f:P,partition?:P[]):P[][]{
  // An optional rational partition permits independent replay on
  // smaller matrices. Trust neither its product nor its coprimality.
  // For square-free F the proof above identifies the global kernel
  // with the direct sum of the block kernels. Multiplying the i-th
  // block's numerators by F/F_i restores the original denominator.
  if(partition&&partition.length>1){
    const d=Math.max(...[...f.values()].map(t=>t.powers.reduce((s,k)=>s+k,0)));
    if(partition.length>d||partition.some(constant))throw new Error('闭形式核分块次数不符');
    const product=partition.reduce((q,p)=>r.mul(q,p),r.scalar());
    const scalar=divide(r.leading(f).value,r.leading(product).value);
    if(r.sub(f,r.scale(product,scalar)).size)throw new Error('闭形式核分块乘回不一致');
    if(!simpleSection(r,f,d))throw new Error('闭形式核分块未通过无重截线校验');
    return partition.flatMap((p,i)=>{
      const rest=partition.reduce((q,h,j)=>i===j?q:r.mul(q,h),r.scalar(scalar));
      return closedForms(r,p).map(row=>row.map(g=>r.mul(rest,g)));
    });
  }
  const labels=new Map<string,number>(),order:string[]=[],variables:{i:number;powers:number[]}[]=[];
  const pivots=new Map<number,{column:Column;combo:Column}>(),forms:P[][]=[];
  const active=r.names.map((_,i)=>i).filter(i=>[...f.values()].some(t=>t.powers[i]));
  for(const h of support(r,f))for(const i of active)if(h[i]){
    const powers=h.slice();powers[i]--;
    const column:Column=new Map(),combo:Column=new Map([[variables.length,one]]);
    variables.push({i,powers});
    r.spend(f.size*active.length);
    for(const j of active)if(i!==j)for(const {powers:b,value} of f.values()){
      const factor=(i<j?1:-1)*(powers[j]-b[j]);
      if(!factor)continue;
      // For a fixed pair add e_i+e_j back to the derivative exponent.
      // The resulting h+b order aligns all columns on the same leading
      // terms of F, greatly reducing fill during sparse elimination.
      const label=String.fromCharCode(...h.map((k,l)=>k+b[l]),Math.min(i,j),Math.max(i,j));
      if(!labels.has(label)){labels.set(label,labels.size);order.push(label);}
      append(column,labels.get(label)!,times(value,[BigInt(factor),1n]));
    }
    while(column.size){
      r.spend(column.size);
      let key=-1;
      for(const k of column.keys())if(key<0||order[k]>order[key])key=k;
      const pivot=pivots.get(key);
      if(!pivot){pivots.set(key,{column,combo});break;}
      const q=negate(divide(column.get(key)!,pivot.column.get(key)!));
      r.spend(pivot.column.size+pivot.combo.size);
      for(const [k,v] of pivot.column)append(column,k,times(q,v));
      for(const [k,v] of pivot.combo)append(combo,k,times(q,v));
    }
    if(!column.size){
      const row:P[]=r.names.map(()=>new Map());
      for(const [k,q] of combo){
        const {i,powers}=variables[k];
        r.append(row[i],powers,q);
      }
      forms.push(row);
    }
  }
  if(!forms.length)throw new Error('对数微分缺少梯度');
  return forms;
}
