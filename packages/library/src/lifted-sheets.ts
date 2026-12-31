import type {Equation} from '@projective3d/contracts';
import {angularBounds,cylinderChart,traceLift,type AngularTerm,type CylinderChart} from './lifted-curve.ts';
import {add,coefficient,multiply,numeric,times,type Polynomial} from './polynomial.ts';
import {encode} from './roots.ts';

// For a*s²+b*s+c=0 compute (2a,-b,b²-4ac) over Q before scaling the
// transverse axes. In particular, do not lose the gap between two close
// sheets by subtracting two nearly equal floating point squares.
function coefficients({e}:CylinderChart){
  if(e.terms.length>64||e.terms.some(t=>t.coefficient.length>256))return;
  const rows:Polynomial[]=[new Map(),new Map(),new Map()];
  for(const {powers:[i,j,k],coefficient:s} of e.terms){
    if(k>2)return;
    const value=times(coefficient(s),[[-2n,-1n,2n][k],1n]);
    rows[k].set(i+','+j,{powers:[i,j],value});
  }
  const [c,b,a]=rows;
  if(!a.size||b.size*b.size+a.size*c.size>1024)return;
  const degree=2*e.degree;
  const d=add(multiply(b,b,degree),multiply(a,c,degree));
  return {a,b,d,degree};
}

// A fold probe follows a declined whole-loop probe. Reuse the rational
// discriminant, including the result of a failed degree check.
const cache=new WeakMap<CylinderChart,ReturnType<typeof coefficients>>();
export function sheetCoefficients(chart:CylinderChart){
  if(!cache.has(chart))cache.set(chart,coefficients(chart));
  return cache.get(chart);
}

function quadratic(chart:CylinderChart){
  const raw=sheetCoefficients(chart);
  if(!raw)return;
  const {a,b,d,degree}=raw,{scale}=chart;
  function angular(poly:Polynomial){
    const result:AngularTerm[]=[];
    for(const {powers:[i,j],value} of poly.values())if(value[0]){
      const c=numeric(encode(value))*scale[0]**i*scale[1]**j;
      if(!Number.isFinite(c)||!c)throw new Error('超出双层截线的显示范围');
      result.push({i,j,c});
    }
    return result;
  }

  // D = (x^i y^j)^2 R(x,y) on the unit circle. Only this explicit
  // factor may vanish. Its signed continuation crosses a node at odd
  // order and touches at even order. Its zeros are exact quadrant ends.
  const radicand=angular(d);
  if(!radicand.length)return;
  const u=Math.min(...radicand.map(t=>t.i)),v=Math.min(...radicand.map(t=>t.j));
  if(u%2||v%2)return;
  const factor={i:u/2,j:v/2,c:1};
  for(const t of radicand){t.i-=u;t.j-=v;}

  // Apply the product rule to x^i y^j sqrt(R). A nonpositive lower
  // estimate forces subdivision. No two branches may be connected
  // through an unresolved fold or a repeated root of R.
  function bound(X:number[],Y:number[],endpointMin:number,dt:number,guard:number){
    const r=angularBounds(radicand,X,Y);
    const min=endpointMin-r.first*dt/2-guard*r.size;
    if(!(min>0))return;
    const h=angularBounds([factor],X,Y);
    const root=Math.sqrt(min),size=Math.sqrt(r.size);
    const first=r.first/(2*root);
    const second=(r.second+2*first*first)/(2*root);
    return {size:h.size*size,first:h.first*size+h.size*first,
      second:h.second*size+2*h.first*first+h.size*second,
      rounding:guard*h.size*r.size/root};
  }
  return {profile:{A:angular(a),B:angular(b),degree},pair:{factor,radicand,bound}};
}

export function liftedSheets(world:Equation[],radius:number,n:number){
  if(world.length!==2||world.some(e=>e.frame||e.degree<2))return;
  if(!Number.isFinite(radius)||radius<=0||!Number.isFinite(n)||n<=0||8*Math.ceil(n/4)>16384)return;
  for(const i of [0,1]){
    try{
      const chart=cylinderChart(world[i],world[1-i]),roots=chart&&quadratic(chart);
      if(chart&&roots){
        const result=traceLift(chart,roots.profile,radius,n,roots.pair);
        if(result)return result;
      }
    }catch{/* Unavailable exact pullback or exhausted discriminant budget. */}
  }
}
