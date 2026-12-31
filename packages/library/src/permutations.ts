// Shared by algebraic orbits and construction chains. Each image array
// is one-based. Compose g after h, acting on columns.
function permutations(letters:number[]):number[][]{
  if(!letters.length)return [[]];
  return letters.flatMap(x=>permutations(letters.filter(y=>y!==x)).map(rest=>[x,...rest]));
}
export const even=(p:number[])=>p.reduce((s,x,i)=>s+p.slice(i+1).filter(y=>y<x).length,0)%2===0;
export const symmetric=permutations([1,2,3,4]);
export const alternating=symmetric.filter(even);
export const compose=(g:number[],h:number[])=>h.map(i=>g[i-1]);
export function permute<T>(g:number[],v:readonly T[]){
  const image:T[]=[];
  g.forEach((target,i)=>image[target-1]=v[i]);
  return image;
}
