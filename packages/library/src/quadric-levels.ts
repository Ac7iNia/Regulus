import type {Equation} from '@projective3d/contracts';
import {coefficient,numeric,times,type Polynomial} from './polynomial.ts';
import {compare,difference,encode,negate,one} from './roots.ts';
import {conjugateLevels,realQuarticSection} from './quadric-products.ts';
import {planeSection} from './common-surface.ts';
import {centralQuadric,ellipsoidChart} from './quadric-chart.ts';
import {thinEllipsoid} from './ellipsoid-preview.ts';

const polynomial=(e:Equation):Polynomial=>new Map(e.terms.map(t=>[t.powers.join(),{
  powers:[...t.powers],value:coefficient(t.coefficient),
}]));
function equation(p:Polynomial,degree:number):Equation{
  return {degree,terms:[...p.values()].map(({powers,value})=>({powers,coefficient:encode(value)}))};
}

// Only for the real W=1 locus of one given rational quartic. For
// H²+k(WL)², k>0, the two constraints are regular far more often than
// the quartic itself. Share them with attachment; [] means that this
// restriction has no affine solution. Never replace the complex locus.
export function realQuarticCut(world:Equation):Equation[]|undefined{
  if(world.degree!==4||world.frame)return;
  const pair=realQuarticSection(polynomial(world));
  if(!pair)return;
  const plane=equation(pair.plane,1);
  if(plane.terms.every(t=>t.powers[3]===1))return [];
  const section=planeSection([plane,equation(pair.quadric,2)]);
  if(!section)return;
  // A nonzero multiple of W^d can only vanish at infinity, even
  // when the cutting plane itself has ordinary affine points.
  if(section.support.terms.length&&section.support.terms.every(t=>t.powers[3]===section.support.degree))return [];
  return [plane,section.support];
}

// Restrict the rational middle quadric first. Its center is also the
// center of both conjugate levels, in space or on the carrier plane.
export function quadricLevels(world:Equation[]){
  if(world.length>2||world.some(e=>e.frame))return;
  const quartic=world.find(e=>e.degree===4),plane=world.find(e=>e.degree===1);
  if(!quartic||world.length===2&&!plane)return;
  const pair=conjugateLevels(polynomial(quartic));
  if(!pair)return;
  const q=equation(pair.h,2);
  const equations=plane?[q,plane]:[q];
  const chart=centralQuadric(equations);
  if(!chart||chart.free.length||!chart.axes.length)return;
  const {constant:c,axes}=chart;
  const sign=axes[0].weight[0]>0n?1:-1;
  if(axes.some(a=>a.weight[0]*axes[0].weight[0]<0n))return;
  // Compare the rational level c = 2H(center) with ±2 sqrt(k)
  // by squaring only on the side with like signs. A nonsquare k
  // excludes equality, so neither level can become an isolated point.
  const d=times([4n,1n],pair.k),square=times(c,c),order=compare(square,d);
  if(!order)return;
  const middle=numeric(encode(c)),root=Math.sqrt(numeric(encode(d)));
  if(!root)throw new Error('二次层间距超出显示精度');
  const levels=[];
  let previous=0;
  for(const s of [-1,1]){
    const same=c[0]*BigInt(s)>0n;
    const levelSign=same&&order>0n?s:-s;
    if(levelSign===sign)continue;
    // Rationalize a potentially catastrophic subtraction at a tiny
    // inner level. The sign above is exact, this magnitude is display-only.
    const value=same?numeric(encode(difference(square,d)))/(middle+s*root):middle-s*root;
    if(!(value*levelSign>0))throw new Error('二次层尺度超出显示精度');
    const r=Math.sqrt(Math.abs(value));
    if(previous&&Math.abs(r-previous)<=64*Number.EPSILON*Math.max(r,previous))
      throw new Error('二次层间距超出显示精度');
    previous=r;
    levels.push({value,orientation:s*pair.sign});
  }
  return {chart,equations,levels,unit:sign>0?negate(one):one};
}

export function levelMeshes(world:Equation[],radius:number,n:number){
  const pair=quadricLevels(world);
  if(!pair)return;
  const base=ellipsoidChart({...pair.chart,constant:pair.unit});
  if(!base)return;
  const meshes=[];
  for(const {value,orientation} of pair.levels){
    const r=Math.sqrt(Math.abs(value));
    const bounds=base.bounds.map(({center,extent})=>({center,extent:extent*r}));
    const vectors=base.vectors.map(v=>v.map(x=>x*r));
    const mesh=thinEllipsoid({bounds,vectors,sign:base.sign*orientation},radius,n,true);
    if(!mesh)return;
    meshes.push(mesh);
  }
  return meshes;
}
