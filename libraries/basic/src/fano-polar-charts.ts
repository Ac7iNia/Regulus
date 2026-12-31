import type {Equation} from '@projective3d/contracts';
import {axes} from './singular-polynomial.ts';

export type Basis=bigint[][];
const identity=():Basis=>axes.map(i=>axes.map(j=>i===j?1n:0n));

// The monic chart needs a basis vector off the surface. Try the
// coordinate axes first. On w=1 a nonzero cubic cannot vanish on a
// Cartesian grid of four distinct values per variable.
function initial(e:Equation,coefficients:bigint[]){
  const m=identity();
  for(const j of [3,2,1,0])if(e.terms.some(t=>t.powers[j]===3)){
    [m[3],m[j]]=[m[j],m[3]];
    return m;
  }
  const grid=[0n,1n,-1n,2n];
  for(const a of grid)for(const b of grid)for(const c of grid){
    const vector=[a,b,c,1n];
    const at=e.terms.reduce((s,{powers},i)=>s+powers.reduce((t,n,h)=>t*vector[h]**BigInt(n),coefficients[i]),0n);
    if(at){
      for(const i of axes)m[i][3]=vector[i];
      return m;
    }
  }
}

function substitute(e:Equation,coefficients:bigint[],m:Basis):Equation{
  const rows=new Map<string,{powers:number[];value:bigint}>();
  e.terms.forEach(({powers},h)=>{
    const [a,b,c]=powers.flatMap((n,i)=>Array(n).fill(i));
    for(const i of axes)if(m[a][i])for(const j of axes)if(m[b][j])for(const k of axes)if(m[c][k]){
      const p=[0,0,0,0];
      p[i]++;p[j]++;p[k]++;
      const key=p.join(),row=rows.get(key)??{powers:p,value:0n};
      row.value+=coefficients[h]*m[a][i]*m[b][j]*m[c][k];
      rows.set(key,row);
    }
  });
  return {degree:3,terms:[...rows.values()].flatMap(({powers,value})=>value?[{powers,coefficient:String(value)}]:[])};
}

// Changing the cutting plane separates coincident sections. Shearing
// the projection within that plane also separates different points with
// the same projected value. Each trial is an invertible integer matrix.
export function* polarCharts(e:Equation,coefficients:bigint[]){
  const m=initial(e,coefficients);
  if(!m)return;
  for(const [a,b,c] of [[0n,0n,0n],[1n,0n,0n],[-1n,1n,0n],[1n,1n,1n],[-1n,0n,-1n]]){
    const matrix=m.map(([x,y,z,w])=>[x+a*y,y,z+b*y,w+c*z]);
    const equation=substitute(e,coefficients,matrix);
    if(equation.terms.some(t=>t.powers[3]===3))yield {matrix,equation};
  }
  // Sparse shears still preserve a coordinate point. Change all four
  // directions if that point lies on a line or several flex tangents.
  // These two integral bases have determinant -1 and +1 respectively.
  for(const matrix of [
    [[1n,1n,-1n,1n],[0n,1n,1n,-1n],[1n,0n,1n,0n],[0n,1n,-1n,0n]],
    [[-1n,1n,0n,0n],[1n,0n,1n,-1n],[-1n,-1n,-1n,1n],[0n,1n,-1n,0n]]
  ]){
    const equation=substitute(e,coefficients,matrix);
    if(equation.terms.some(t=>t.powers[3]===3))yield {matrix,equation};
  }
}
