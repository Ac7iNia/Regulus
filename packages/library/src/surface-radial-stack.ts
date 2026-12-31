import type {Equation} from '@projective3d/contracts';
import {unitShell} from './ellipsoid-preview.ts';
import {coefficient,numeric,plus,times,type Polynomial,type Rational} from './polynomial.ts';
import {centralQuadric,ellipsoidChart} from './quadric-chart.ts';
import {add,compare,decompose,difference,divide,encode,midpoint,one,product,rootTest,
  valueAt,zero,type Poly} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

const number=(q:Rational)=>numeric(encode(q));
type Stack={h:Equation;p:Poly;rest:Polynomial};

// After exact centering, F = P(Q) + R with Q positive definite,
// deg P=m and deg R<2m. At m+1 nested ellipsoids prove a uniform
// alternating sign. Each direction then has at least m positive roots.
// The opposite ray gives m more: the entire line has degree 2m, so
// there are no other roots, not even a hidden tangency. R may be odd.
export function radialStack({h,p,rest}:Stack,sign:number,r:number,n:number){
  const m=p.length-1;
  if(!Number.isInteger(n)||n<8||n>96||m*(72*n*n+12)>3_000_000||
    rest.size>48||!(r>0&&Number.isFinite(r)))return;
  const chart=centralQuadric([h]);
  if(!chart||chart.axes.length!==3||chart.axes.some(a=>a.weight[0]<=0n))return;
  const unit=ellipsoidChart({...chart,constant:[-2n,1n]});
  if(!unit)return;
  const {bounds,vectors}=unit;
  const shift=times(chart.constant,[1n,2n]);
  p=p.reduceRight<Poly>((s,c)=>add(product(s,[shift,one]),[c]),[]);
  let residual:Equation={degree:2*m,terms:[...rest.values()].map(({powers:[i,j,k],value})=>({
    coefficient:encode(value),powers:[i,j,k,2*m-i-j-k],
  }))};
  for(let k=0;k<3;k++)if(chart.center[k][0]){
    residual=shiftAxis(residual,k,chart.center[k]);
    if(residual.terms.length>96||residual.terms.some(t=>t.coefficient.length>256))return;
  }
  const constant=residual.terms.find(t=>t.powers[3]===2*m);
  if(constant){
    p[0]=plus(p[0],coefficient(constant.coefficient));
    residual={...residual,terms:residual.terms.filter(t=>t!==constant)};
  }
  if(!p[0][0]||residual.terms.some(t=>!numeric(t.coefficient)||!Number.isFinite(numeric(t.coefficient))))return;
  const {roots}=decompose(p);
  if(roots.length!==m)return;
  const contains=rootTest(p),levels:Rational[]=[];
  for(const root of roots){
    let [a,b]=root.interval;
    if(b[0]<=0n)return;
    for(let i=0;a[0]<=0n||compare(difference(b,a),times(a,[1n,1n<<60n]))>0n;i++){
      if(i>=192)return;
      const t=midpoint(a,b);
      if(contains([a,t]))b=t;else a=t;
    }
    levels.push(midpoint(a,b));
  }
  // On Q=s the squared coordinate bounds are s*(Q^-1)_jj.
  // Compare squares over Q, leaving a factor of two for the sampler.
  const widths=bounds.map((_,j)=>chart.axes.reduce((sum,{direction:d,weight:w})=>
    plus(sum,divide(times([2n,1n],times(d[j],d[j])),w)),zero));
  const cuts=[zero,...levels.slice(1).map((x,j)=>midpoint(levels[j],x)),times(levels[m-1],[3n,2n])];
  const factor:Rational=[BigInt(2*residual.terms.length),1n];
  for(const [i,s] of cuts.entries()){
    const value=valueAt(p,s);
    if(value[0]*BigInt((-1)**(m-i))<=0n)return;
    const extents=widths.map(w=>times(w,s));
    for(const {powers,coefficient:c} of residual.terms){
      const a=times(factor,coefficient(c));
      let bound=times(a,a);
      for(let j=0;j<3;j++)for(let k=0;k<powers[j];k++)bound=times(bound,extents[j]);
      if(compare(bound,times(value,value))>=0n)return;
    }
  }
  const radii=cuts.map(x=>Math.sqrt(number(x))),values=levels.map(number);
  const outer=radii[m],span=Math.max(...bounds.map(b=>Math.abs(b.center)+outer*b.extent));
  if(!(span<r*(1-1e-10))||values.some((v,i)=>!(v>0&&v-(values[i-1]??0)>1e-12*v)))return;
  const Q=surfaceGradient({degree:2,terms:h.terms.filter(t=>!t.powers[3])});
  const R=surfaceGradient(residual);
  const q:number[]=[],g:number[]=[],meshes=[];
  for(let i=0;i<m;i++){
    const orientation=(-1)**(m-i-1);
    const vertices:number[]=[],normals:number[]=[];
    let valid=true;
    const {indices}=unitShell(2*n,false,orientation*sign,u=>{
      if(!valid)return -1;
      const [x,y,z]=bounds.map((_,k)=>u[0]*vectors[0][k]+u[1]*vectors[1][k]+u[2]*vectors[2][k]);
      if(!(Math.abs(Q.evaluate(x,y,z,q,true)-1)<1e-11)){valid=false;return -1;}
      let a=radii[i],b=radii[i+1];
      // Evaluate P as a product of the refined isolated roots. Expanded
      // Horner evaluation can lose the entire gap between two levels.
      for(let j=0;j<64;j++){
        const t=(a+b)/2;
        if(t===a||t===b)break;
        let f=1;
        for(const v of values)f*=t*t-v;
        if(orientation*(f+R.evaluate(t*x,t*y,t*z))>0)b=t;else a=t;
      }
      const t=(a+b)/2;
      let f=1,d=0;
      for(const v of values){d=d*(t*t-v)+f;f*=t*t-v;}
      f+=R.evaluate(t*x,t*y,t*z,g,true);
      for(let k=0;k<3;k++)g[k]+=d*t*q[k];
      const slope=x*g[0]+y*g[1]+z*g[2],length=Math.hypot(...g);
      const guard=128*Number.EPSILON*span;
      if(!(orientation*slope>0&&Math.abs(f)<1e-11*t*Math.abs(slope)&&Number.isFinite(length)&&
        Math.min(t-radii[i],radii[i+1]-t)*Math.hypot(x,y,z)>guard)){valid=false;return -1;}
      vertices.push(bounds[0].center+t*x,bounds[1].center+t*y,bounds[2].center+t*z);
      for(const v of g)normals.push(sign*v/length);
      return vertices.length/3-1;
    });
    if(!valid)return;
    meshes.push({vertices,normals,indices});
  }
  return meshes;
}
