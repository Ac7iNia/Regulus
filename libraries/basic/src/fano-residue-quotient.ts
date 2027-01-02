import type {Ring} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';

type Field={p:number;mod:(x:number)=>number;inverse:(x:number)=>number};
export type Projection={monic:number[];map:number[][];weights:number[]};
export type LengthBound={points:number[][];bound:number};

// These roots are proposals for rational multiple lines only. Nonsplit
// roots still contribute to the upper bound on the length of the fibre.
export function residueRoots(work:Ring,h:number[],{p,mod,inverse}:Field){
  if(h.length===2)return [mod(-h[0]*inverse(h[1]))];
  work.spend(Math.ceil(p*h.length/128));
  const roots:number[]=[];
  for(let t=0;t<p;t++){
    let x=0;
    for(let j=h.length-1;j>=0;j--)x=mod(x*t+h[j]);
    if(!x)roots.push(t);
  }
  return roots;
}

// The free columns need only span the quotient. Extra roots of the
// upper-bound polynomial can therefore occur. Restrict every original
// equation, retaining their gcd with H, including nonsplit factors.
export function restrictProjection(work:Ring,{monic,map,weights}:Projection,
    rows:{powers:number[];c:number}[][],{mod,inverse}:Field,gcd:(a:number[],b:number[])=>number[]){
  const n=monic.length-1;
  function reduce(p:number[],q:number[]){
    for(let j=p.length-1;j>=q.length-1;j--){
      const a=mod(p[j]);
      if(a)for(let i=0;i<q.length-1;i++)p[j+1-q.length+i]-=a*q[i];
    }
    return p.slice(0,q.length-1).map(mod);
  }
  function mul(a:number[],b:number[]){
    work.spend(1+Math.ceil(n*n/32));
    const p=Array<number>(2*n-1).fill(0);
    for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)p[i+j]+=a[i]*b[j];
    return reduce(p,monic);
  }
  const powers=map.map(q=>[[1],q]);
  let h=monic.slice();
  for(const row of rows){
    const total=Array<number>(n).fill(0);
    for(const {c,powers:exp} of row){
      let term=[1];
      for(const j of axes)if(exp[j]){
        const table=powers[j];
        while(table.length<=exp[j])table.push(mul(table.at(-1)!,table[1]));
        term=term.length===1?table[exp[j]]:mul(term,table[exp[j]]);
      }
      term.forEach((x,i)=>total[i]=mod(total[i]+x*c));
    }
    while(total.at(-1)===0)total.pop();
    h=gcd(h,total);
    if(h.length===1)break;
  }
  const scale=inverse(h.at(-1)!);
  h=h.map(x=>mod(x*scale));
  return {monic:h,map:map.map(q=>reduce(q.slice(),h)),weights};
}

// Every pivot is a proved polynomial consequence on the Schubert cell.
// Once every monomial of a degree reduces to lower degrees, the remaining
// free columns span the affine quotient. They need not be independent.
// Reducing x_i times each free column gives multiplication modulo those
// consequences, so *every* relation obtained below holds on the cell.
export function residueProjection(work:Ring,pivots:Float64Array[],active:number[],
    shift:number[][],end:number,field:Field):Projection|LengthBound|undefined{
  const {mod,inverse}=field;
  const free:number[]=[];
  for(let i=0;i<end;i++)if(!pivots[i])free.push(i);
  const n=free.length;
  if(n<2||n>12||free[0]!==0)return;
  const blank=()=>Array<number>(n).fill(0);
  const cache:number[][]=[];
  free.forEach((h,j)=>{cache[h]=blank();cache[h][j]=1;});
  function normal(h:number):number[]{
    if(cache[h])return cache[h];
    const row=pivots[h],out=blank();
    work.spend(1+Math.ceil(n*h/32));
    for(let i=0;i<h;i++)if(row[i]){
      const a=normal(i);
      for(let j=0;j<n;j++)out[j]-=row[i]*a[j];
    }
    // At most 1365 summands of absolute value <=65536^2.
    return cache[h]=out.map(mod);
  }
  const matrices=axes.map(j=>{
    const k=active.indexOf(j);
    return free.map(h=>k<0?blank():normal(shift[k][h]));
  });
  const trials=active.map(j=>axes.map(k=>+(k===j)));
  for(const t of [2,-3,5,7,11,13])trials.push(axes.map(j=>active.includes(j)?t**j:0));
  const annihilators:number[][]=[];
  for(const weights of trials){
    work.spend(4*n**3);
    const matrix=free.map((_,i)=>free.map((_,j)=>
      mod(weights.reduce((s,w,k)=>s+w*matrices[k][i][j],0))));
    const powers=[cache[0]];
    for(let k=0;k<n;k++)
      powers.push(free.map((_,j)=>mod(powers[k].reduce((s,c,i)=>s+c*matrix[i][j],0))));
    // Solve one power matrix for -T^n and all four coordinate maps.
    // Invertibility suffices for an upper bound: any solution determines
    // a root of H and every coordinate is a polynomial in that root.
    const rows=free.map((_,j)=>[
      ...powers.slice(0,n).map(q=>q[j]),mod(-powers[n][j]),...matrices.map(m=>m[0][j])
    ]);
    let rank=0;
    for(let j=0;j<n;j++){
      const k=rows.findIndex((a,h)=>h>=j&&a[j]);
      if(k<0)break;
      [rows[k],rows[j]]=[rows[j],rows[k]];
      const pivot=rows[j],scale=inverse(pivot[j]);
      for(let l=j;l<pivot.length;l++)pivot[l]=mod(pivot[l]*scale);
      for(let i=0;i<n;i++)if(i!==j&&rows[i][j]){
        const t=rows[i][j];
        for(let l=j;l<pivot.length;l++)rows[i][l]=mod(rows[i][l]-t*pivot[l]);
      }
      rank++;
    }
    if(rank===n)return {
      monic:[...rows.map(row=>row[n]),1],
      map:axes.map(j=>rows.map(row=>row[n+1+j])),weights
    };
    // The first dependent power T^rank gives a valid relation even
    // when the entire quotient does not admit a single generator.
    if(annihilators.length<active.length)
      annihilators.push([...rows.slice(0,rank).map(row=>mod(-row[rank])),1]);
  }
  if(active.length!==4)return;
  let points:number[][]=[[]];
  for(const h of annihilators){
    const roots=residueRoots(work,h,field);
    if(!roots.length||points.length*roots.length>256)return;
    points=points.flatMap(q=>roots.map(x=>[...q,x]));
  }
  // This product may contain spurious combinations. The caller checks
  // each proposal in the original chart in characteristic zero.
  return {bound:n,points};
}
