import type {Equation} from '@projective3d/contracts';
import {Ring} from './ideal.ts';
import {coefficient,numeric,times,type Polynomial} from './polynomial.ts';
import {compare,divide,encode,negate} from './roots.ts';
import {centralQuadric,ellipsoidChart} from './quadric-chart.ts';
import {unitShell} from './ellipsoid-preview.ts';
import {surfaceGradient} from './surface-gradient.ts';

function equation(p:Polynomial):Equation{
  return {degree:2,terms:[...p.values()].map(({powers:[i,j,k],value})=>({
    powers:[i,j,k,2-i-j-k],coefficient:encode(value),
  }))};
}

// For F = H² + R (deg H=2, deg R<=2), choose a constant shift of H
// before converting to doubles. On each ray through the center of H,
// F = C²(t²-1)² + a + bt + ct². If its signs at 0,1,5/4 are +,-,+,
// Descartes gives exactly two positive simple roots: there is no cubic
// coefficient. This does not require a sign seed anywhere in the grid.
export function radialPair(e:Equation,ring:Ring,h:Polynomial,rest:Polynomial,radius:number,n:number){
  const ratios=[];
  for(const key of ['2,0,0','0,2,0','0,0,2']){
    const c=h.get(key)?.value;
    if(!c)return;
    const b=rest.get(key)?.value;
    if(!b)return;
    ratios.push(divide(b,c));
  }
  ratios.sort((a,b)=>Number(compare(a,b)));
  const shift=times(ratios[1],[1n,2n]);
  const H=ring.sum(h,ring.scalar(shift));
  const chart=centralQuadric([equation(H)]);
  if(!chart||chart.axes.length!==3||chart.constant[0]>=0n||chart.axes.some(a=>a.weight[0]<=0n))return;
  const local=ellipsoidChart(chart);
  if(!local)return;
  const {bounds,vectors}=local;
  const hi=1.25;
  if(bounds.some(b=>Math.abs(b.center)+hi*b.extent>=radius))return;
  const R=ring.sub(ring.sub(rest,ring.scale(h,ratios[1])),ring.scalar(times(shift,shift)));
  // Translate R to the same origin over Q, including its constant. The
  // resulting field stays meaningful even when the gap is below ulp(F).
  const axes=chart.center.map((c,i)=>ring.sum(ring.variable(i),ring.scalar(c)));
  let centered:Polynomial=new Map();
  for(const {powers,value} of R.values()){
    let t=ring.scalar(value);
    for(let i=0;i<3;i++)for(let j=0;j<powers[i];j++)t=ring.mul(t,axes[i]);
    centered=ring.sum(centered,t);
  }
  const C=numeric(encode(times(negate(chart.constant),[1n,2n]))),square=C*C;
  const a=numeric(encode(centered.get('0,0,0')?.value??[0n,1n]));
  const linear:number[]=[],quad:number[][]=[];
  let bound=0;
  for(const {powers,value} of centered.values()){
    const ids=powers.flatMap((p,i)=>Array<number>(p).fill(i)),c=numeric(encode(value));
    if(!c||!Number.isFinite(c))return;
    if(!ids.length)continue;
    if(ids.length===1)linear[ids[0]]=c;
    else quad.push([...ids,c]);
    bound+=Math.abs(c)*ids.reduce((p,i)=>p*hi*bounds[i].extent,1);
  }
  // |bt+ct²| <= bound up to hi, then grows at most quadratically
  // whereas (t²-1)²/t² strictly increases. Leave room for rounding.
  if(!(a&&square>8*(Math.abs(a)+bound)&&Number.isFinite(square)))return;
  if(!(Math.abs(a)>bound*1.001)){
    // An anisotropic gap can grow by orders of magnitude away from
    // the centre. Complete R itself over Q, including its nullspace:
    // the extremal value and all nonzero weights must have the same
    // strict sign. At t=1 this separates the roots in every direction.
    // Keep a separate allowance for cancellation when evaluating R.
    let form;
    try{form=centralQuadric([equation(centered)]);}catch{return;}
    if(!form||!form.constant[0]||form.axes.some(axis=>axis.weight[0]*form.constant[0]<0n))return;
    const minimum=.5*numeric(encode(form.constant))*Math.sign(a);
    if(!(minimum>4096*Number.EPSILON*(Math.abs(a)+bound)&&Number.isFinite(minimum)))return;
  }
  if(a>0)return [];
  const Q=surfaceGradient({degree:2,terms:equation(h).terms.filter(t=>!t.powers[3])});
  const gradient=surfaceGradient(equation(centered));
  const sign=coefficient(e.terms.find(t=>t.powers[0]===4)!.coefficient)[0]>0n?1:-1;
  const center=bounds.map(b=>b.center);
  const minGap=64*Number.EPSILON*Math.max(...bounds.map(b=>b.extent+Math.abs(b.center)));
  const meshes=[];
  for(const side of [-1,1]){
    const vertices:number[]=[],normals:number[]=[];
    const {indices}=unitShell(2*n,false,sign*side,u=>{
      const v=[0,1,2].map(i=>vectors[0][i]*u[0]+vectors[1][i]*u[1]+vectors[2][i]*u[2]);
      // The linear coefficient can have holes after the exact shift.
      const b=linear.reduce((s,c,i)=>s+c*v[i],0);
      let c=0;
      for(const [i,j,w] of quad)c+=w*v[i]*v[j];
      let lo=side<0?0:1,upper=side<0?1:hi;
      for(let i=0;i<56;i++){
        const t=(lo+upper)/2;
        if(t===lo||t===upper)break;
        const h=C*(t-1)*(t+1);
        if(side*(h*h+a+t*(b+t*c))<0)lo=t;else upper=t;
      }
      const t=(lo+upper)/2,h=C*(t-1)*(t+1);
      if(!(Math.abs(t-1)*Math.hypot(...v)>minGap))throw new Error('二次层间距超出显示精度');
      const x=t*v[0],y=t*v[1],z=t*v[2],q:number[]=[],r:number[]=[];
      Q.evaluate(x,y,z,q,true);gradient.evaluate(x,y,z,r,true);
      const normal=r.map((g,i)=>sign*(2*h*q[i]+g)),length=Math.hypot(...normal);
      if(!(length>0&&Number.isFinite(length)))throw new Error('双壳法向超出显示精度');
      for(const g of normal)normals.push(g/length);
      vertices.push(center[0]+x,center[1]+y,center[2]+z);
      return vertices.length/3-1;
    });
    meshes.push({vertices,indices,normals});
  }
  return meshes;
}
