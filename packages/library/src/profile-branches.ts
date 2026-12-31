import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';

// The two directed edge runs on an interval are stored in the order
// -sqrt(H), +sqrt(H). Their endpoints use the same event indices.
export type ProfileRun={start:number;split:number;end:number;left:number;right:number};

// For H=(t-a)^(2m) Q with Q(a)>0, the two analytic germs are
// +/- (t-a)^m sqrt(Q). Across a, exchange the sqrt(H) labels iff m is
// odd. At an odd-order end t=a+/-s^2 joins the two signs in reverse
// parameter order. The projection includes t and u=U(t)+/-sqrt(H),
// so no other identifications are possible. This concerns only these
// clipped display edges, never a persistent construction identity.
export function profileCycles(runs:ProfileRun[],indices:number[],vertices:number[],axis:number){
  const ordered:number[]=[],back:number[]=[];
  let positive=true,anchor=0;
  for(const {start,split,end,left,right} of runs){
    if(!left||!right||start>=split||split>=end||indices[start]!==indices[split]||
      indices[split-1]!==indices[end-1])return;
    if(back.length){
      if(left%2||indices[start]!==ordered.at(-1))return;
    }else{
      if(!(left%2))return;
      anchor=indices[start];
    }
    for(let i=start;i<end;i+=2){
      const a=indices[i],b=indices[i+1];
      if(!(vertices[3*a+axis]<vertices[3*b+axis])||i!==start&&i!==split&&a!==indices[i-1])return;
      const row=(i>=split)===positive?ordered:back;
      row.push(a,b);
    }
    if(right%2){
      if(back.at(-1)!==ordered.at(-1))return;
      while(back.length)ordered.push(back.pop()!);
      if(ordered.at(-1)!==anchor)return;
      positive=true;
    }else if(right%4===2)positive=!positive;
  }
  if(!back.length&&ordered.length===indices.length)return ordered;
}

// Re-evaluate both input equations independently of the graph lift,
// including at algebraic event stations represented by interval midpoints.
export function checkProfile(world:Equation[],vertices:number[],isolated:DisplayVector3[]){
  if((vertices.length/3+isolated.length)*world.reduce((s,e)=>s+e.terms.length,0)>1000000)return;
  for(const e of world){
    const terms=e.terms.map(({powers:[i,j,k],coefficient:c})=>({i,j,k,c:numeric(c)}));
    if(terms.some(t=>!t.c))return false;
    const scale=Math.max(...terms.map(t=>Math.abs(t.c)));
    function valid(x:number,y:number,z:number){
      let value=0,bound=0;
      for(const {i,j,k,c} of terms){
        const u=c*x**i*y**j*z**k;
        value+=u;bound+=Math.abs(u);
      }
      return Number.isFinite(bound)&&Math.abs(value)<=1e-10*Math.max(scale,bound);
    }
    for(let m=0;m<vertices.length;m+=3)if(!valid(vertices[m],vertices[m+1],vertices[m+2]))return false;
    if(isolated.some(([x,y,z])=>!valid(x,y,z)))return false;
  }
  return true;
}
