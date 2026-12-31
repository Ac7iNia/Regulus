import type {ParameterTerm} from '@projective3d/contracts';
import {linearFactors} from './linear-factors.ts';
import {coefficient,type Polynomial} from './polynomial.ts';
import {encode} from './roots.ts';
import {centralQuadric,ellipsoidChart} from './quadric-chart.ts';
import {previewFactors,previewSupport} from './common-surface.ts';
import type {parameterGrid} from './parameter-bounds.ts';

type Terms=readonly ParameterTerm[];
const degree=(p:Terms)=>Math.max(...p.map(({powers:[i,j]})=>i+j));
const terms=(p:Polynomial)=>[...p.values()].map(({powers:[i,j],value}):ParameterTerm=>({
  powers:[i,j],coefficient:encode(value),
}));

function lines(input:Terms):Terms[]{
  const d=degree(input);
  if(d<2||d>8||input.length>45)return [input];
  const poly:Polynomial=new Map(input.map(t=>[t.powers.join(),
    {powers:[...t.powers],value:coefficient(t.coefficient)}]));
  const {factors,remainder}=linearFactors(poly,60000);
  if(!factors.length)return [input];
  const residual=terms(remainder);
  const parts=factors.map(f=>terms(f.polynomial));
  if(degree(residual)>0)parts.push(residual);
  return parts.length<=5?parts:[input];
}

// Homogenize only the two-parameter restriction, using a dummy third
// coordinate. The same exact gcd and verified quartic decompositions used
// for implicit surfaces then apply. Keep the original map and all its
// excluded parameters, even if their factors also divide this restriction.
function decompose(input:Terms):Terms[]{
  const d=degree(input);
  if(d<4||d>8||input.length>45)return lines(input);
  const lifted={degree:d,terms:input.map(({powers:[i,j],coefficient})=>({
    powers:[i,j,0,d-i-j],coefficient,
  }))};
  const support=previewSupport(lifted);
  const pieces=previewFactors(support)??[support];
  if(pieces.some(e=>e.terms.some(t=>t.powers[2])))return lines(input);
  const result=pieces.flatMap(e=>lines(e.terms.map(({powers:[i,j],coefficient}):ParameterTerm=>({
    powers:[i,j],coefficient,
  }))));
  return result.length<=5?result:[input];
}

// The worker may perform many picks on one immutable section value.
const cache=new WeakMap<Terms,Terms[]>();
export function sectionPieces(input:Terms):Terms[]{
  let result=cache.get(input);
  if(!result){
    try{result=decompose(input);}catch{result=[input];}
    cache.set(input,result);
  }
  return result;
}

// A positive definite quadratic pullback can have a complete oval in a
// single cell. Reuse the same exact congruence as a world plane section.
// Require a certified pole-free cover of the entire local rectangle.
export function parameterOval(poly:Terms,grid:ReturnType<typeof parameterGrid>){
  if(degree(poly)!==2)return;
  try{
    const chart=centralQuadric([
      {degree:1,terms:[{powers:[0,0,1,0],coefficient:'1'}]},
      {degree:2,terms:poly.map(({powers:[i,j],coefficient})=>({powers:[i,j,0,2-i-j],coefficient}))},
    ]);
    const ellipse=chart&&ellipsoidChart(chart);
    if(!ellipse)return;
    const {vectors:[a,b],bounds:[u,v]}=ellipse;
    const n=grid.u.length-1,du=(grid.u[n]-grid.u[0])/n,dv=(grid.v[n]-grid.v[0])/n;
    if(!(du>0&&dv>0)||Math.abs(u.center)/du>2**40||Math.abs(v.center)/dv>2**40)return;
    const length=Math.max(Math.hypot(a[0]/du,a[1]/dv),Math.hypot(b[0]/du,b[1]/dv));
    const thickness=Math.abs(a[0]*b[1]-a[1]*b[0])/(du*dv*length);
    if(!(thickness>0&&thickness<4))return;
    if(u.center-u.extent<=grid.u[0]||u.center+u.extent>=grid.u[n]||
       v.center-v.extent<=grid.v[0]||v.center+v.extent>=grid.v[n])return;
    const low=(c:number,r:number,x:number,h:number)=>Math.max(0,Math.floor((c-r-x)/h)-1);
    const high=(c:number,r:number,x:number,h:number)=>Math.min(n,Math.ceil((c+r-x)/h)+1);
    const x0=low(u.center,u.extent,grid.u[0],du),x1=high(u.center,u.extent,grid.u[0],du);
    const y0=low(v.center,v.extent,grid.v[0],dv),y1=high(v.center,v.extent,grid.v[0],dv);
    for(let i=x0;i<x1;i++)for(let j=y0;j<y1;j++)if(!grid.finite(i,j))return;
    return (angle:number):[number,number]=>{
      const x=Math.cos(angle),y=Math.sin(angle);
      return [u.center+x*a[0]+y*b[0],v.center+x*a[1]+y*b[1]];
    };
  }catch{/* Keep the sign grid if no reliable elliptic chart is available. */}
}
