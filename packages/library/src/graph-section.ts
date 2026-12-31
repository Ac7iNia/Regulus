import type {Equation} from '@projective3d/contracts';
import {Ring} from './ideal.ts';
import {coefficient,type Polynomial} from './polynomial.ts';
import {add,divide,negate,one,product,scale,trim,zero,type Poly} from './roots.ts';

// Work in the finite chart only. In lexicographic order j > i > t,
// eliminate a graph j=Q(i,t), then reduce Q modulo the resulting monic
// quadratic in i. The two original equations have precisely the lifts
//   i=U(t) +/- sqrt(H(t)), j=V(t) +/- W(t)*sqrt(H(t)).
// No division by a variable coefficient, including at a singular fiber.
function project(world:Equation[],j:number,i:number){
  const t=3-i-j,ring=new Ring(['j','i','t']);
  const [f,g]=world.map(e=>{
    const p:Polynomial=new Map();
    for(const {powers:a,coefficient:c} of e.terms)
      ring.append(p,[a[j],a[i],a[t]],coefficient(c));
    return p;
  });
  const linear='1,0,0';
  let graph:Polynomial|undefined,other:Polynomial|undefined;
  for(const [a,b] of [[f,g],[g,f]]){
    if(a.has(linear)&&ring.leading(a).powers.join()===linear){
      graph=ring.monic(a);other=b;break;
    }
  }
  if(!graph){
    // A change of basis of the two equations may hide the graph. Only
    // cancel a common leading term, then verify the entire remainder.
    if(!f.size||!g.size)return;
    const a=ring.leading(f),b=ring.leading(g);
    if(a.powers.join()!==b.powers.join())return;
    const p=ring.sub(f,ring.scale(g,divide(a.value,b.value)));
    if(!p.has(linear)||ring.leading(p).powers.join()!==linear)return;
    graph=ring.monic(p);other=g;
  }
  const height=ring.sub(ring.variable(0),graph);
  // Limit substitution before expanding powers of a dense graph.
  if(!other||height.size>16||[...other.values()].some(({powers:[k]})=>
    k>0&&(height.size>6&&k>2||k>4&&height.size>1)))return;
  const base=ring.monic(ring.divide(other,[graph]).r);
  if(!base.size||ring.leading(base).powers.join()!=='0,2,0')return;
  const lift=ring.divide(height,[base]).r;
  function row(p:Polynomial,k:number){
    const a:Poly=[];
    for(const {powers:[,u,d],value} of p.values())if(u===k){
      while(a.length<=d)a.push(zero);
      a[d]=value;
    }
    return trim(a);
  }
  if([base,lift].some(p=>[...p.values()].some(({powers:[,,d]})=>d>36)))return;
  const U=scale(row(base,1),[-1n,2n]),H=add(product(U,U),scale(row(base,0),negate(one)));
  const W=row(lift,1),V=add(row(lift,0),product(W,U));
  // Bound both face equations and the discriminant by the existing
  // univariate arithmetic limit. No degree-sized allocation precedes it.
  if(!H.length||H.length>37||V.length>19||2*(W.length-1)+H.length>37)return;
  return {i,j,t,U,V,H,transverse:W,kind:'curve' as const,g:0,d:0,sign:1};
}

export function graphSection(world:Equation[]){
  if(world.length!==2||world.some(e=>e.frame||e.degree<2||e.degree>36||e.terms.length>48))return;
  for(let j=0;j<3;j++){
    if(!world.some(e=>e.terms.some(({powers:p})=>p[j]===1&&p[3]===e.degree-1)))continue;
    for(const i of [(j+2)%3,(j+1)%3]){
      try{
        const chart=project(world,j,i);
        if(chart)return chart;
      }catch{/* Unsupported coefficients or expansion. Try a different projection. */}
    }
  }
}
