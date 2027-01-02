import {mathLimits,type ExactComplexInput,type Section} from '@projective3d/contracts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {add,compare,decompose,divRem,encode,isolatedCoordinates,
  negate,one,scale,selectedSign,valueAt,zero,type Poly} from './roots.ts';
import {pairProductProjection,pairProductTraces,pairSumProjection} from './selected-join.ts';
import {residueProduct} from './selected-quotient.ts';
import {enclose,powerBounds} from './selected-field.ts';
import {reducedSupportMap} from './trace-quotient.ts';
import {symmetricProjection,translate} from './complex-symmetry.ts';

export type PairLift={
  mode:'tower'|'extended';ring:Ring;order?:'slots'|'projection';
  // Only the owner of the full source can replace an expensive
  // projection of an individual block by a whole-system lift.
  liftSource?:()=>boolean;
};
export class DeferredPairProjection extends Error {}
const ordinaryTower=48; // crates/math-kernel/src/tower.rs
export const pairLimit=(options:PairLift)=>options.mode==='extended'?mathLimits.extendedMixedTowerDegreeLimit:ordinaryTower;

// A product separates the pairs but does not preserve the numbering by
// increasing real part. Order only disjoint, outward-rounded enclosures.
// On ties or unresolved overlaps retry the former projection.
function orderedPairs(p:Poly,sum:Poly,pairs:ReturnType<typeof decompose>['roots']){
  for(const bits of [96n,192n,384n,768n]){
    const rows=pairs.map(pair=>({pair,range:enclose(sum,powerBounds(p,pair.interval,bits))}));
    rows.sort((a,b)=>a.range[0]<b.range[0]?-1:a.range[0]>b.range[0]?1:0);
    if(rows.every((r,i)=>!i||rows[i-1].range[1]<r.range[0]))return rows.map(r=>r.pair);
  }
}

// For square-free f, a monic quadratic Z²-sZ+v divides f exactly when
// both remainder coefficients vanish. Its unordered pairs number d(d-1)/2.
// A real quadratic corresponds to a nonreal conjugate pair precisely
// when v-(s/2)²>0. This avoids constructing both orderings as independent
// field generators and does not require distinct real parts of the roots.
type Lifted={coordinates:ExactComplexInput[];parameter:ExactComplexInput;weight:number;multiplicity:number;block?:true};
type OrbitLift=()=>Lifted[]|undefined;
// The quotient solver tries s, v, then s+v. After both axes collide,
// (x+1)(y+1)-1 is that very same separator. Undo the translation in
// both the polynomial and the map before isolating or numbering roots.
function alternateProjection(r:Ring,f:Poly){
  const product=pairProductTraces(f);
  if(product!==null)return product;
  const shifted=translate(r,f,negate(one));
  const joint=shifted&&pairProductTraces(shifted);
  if(!joint)return;
  const p=translate(r,joint.f,one),t=translate(r,joint.coords[1],one);
  if(!p||!t)return;
  const sum=add(t,[[-2n,1n]]),v=add([zero,one],sum.map(negate));
  if(!sum.some(oversizedCoefficient)&&!v.some(oversizedCoefficient))return {f:p,coords:[v,sum]};
}
export function quadraticPairs(f:Poly,layer:Section['factors'][number],map:Poly[],options:PairLift,source=f,split?:OrbitLift,radial?:OrbitLift){
  return projectPairs(f,layer,map,options,source,split,radial);
}

function projectPairs(f:Poly,layer:Section['factors'][number],map:Poly[],options:PairLift,source?:Poly,split?:OrbitLift,radial?:OrbitLift):Lifted[]{
  const d=f.length-1,count=d*(d-1)/2;
  const r=options.ring.fork(['v','s'],'grevlex');
  const large=count*2>pairLimit(options);
  // Persisted indices follow the original rational orbit order whenever
  // that lift was available. A vertical projection orders by height and
  // a circular one by real part, neither preserves those indices.
  if(large&&options.order==='slots'&&split){
    const saved=split();
    if(saved)return saved;
    split=undefined;
  }
  const symmetric=large&&options.mode==='extended'?symmetricProjection(r,f,layer.nonReal,source):undefined;
  function project(){
    if(large){
      if(symmetric)return symmetric;
      const parts=split?.()??radial?.();
      if(parts)return {parts};
      throw new Error('共轭根的二次扩张超过混合域预算');
    }
    if(options.mode==='extended'){
      r.spend(6*count*count+d*count);
      let collision=false;
      try{
        const product=source&&(pairProductProjection(f)??(source!==f?pairProductProjection(f,source):undefined));
        const projection=product??pairSumProjection(f);
        if(projection)return projection;
        collision=projection===null;
      }catch(error){
        if(!(error instanceof Error)||error.constructor!==Error)throw error;
      }
      // If the pair sums collide, small rational orbits avoid the
      // two-variable separation. Each orbit proves its own cardinality.
      // Keep all older product, sum and factor slots ahead of a radial
      // lift. After those projections collide the bivariate quotient
      // grows to at least 45 unordered pairs for the even 12th powers
      // (possibly with the two rational real directions stripped).
      const parts=split?.()??(count>=45?radial?.():undefined);
      if(parts)return {parts};
      if(count>=45&&options.liftSource?.())throw new DeferredPairProjection('分块投影需与原式纤维统一核验');
      if(collision)try{
        const projection=alternateProjection(r,f);
        if(projection)return projection;
      }catch(error){
        if(!(error instanceof Error)||error.constructor!==Error)throw error;
      }
    }
    const v=r.variable(0),s=r.variable(1);
    let a:P=new Map(),b:P=new Map();
    for(let k=d;k>=0;k--)
      [a,b]=[r.sum(r.mul(s,a),b),r.sub(r.scalar(f[k]),r.mul(v,a))];
    return reducedSupportMap(r,[a,b],count);
  }
  const projection=project();
  if('parts' in projection)return projection.parts;
  const {f:p,coords:[constant,sum]}=projection;
  function mul(x:Poly,y:Poly){
    r.spend(x.length*y.length);
    // A sum projection uses the indeterminate itself. Multiplication
    // by it is one shift and at most one monic reduction.
    const residue=y.length===2&&!y[0][0]&&!compare(y[1],one)&&x.length?
      divRem([zero,...x],p).r:residueProduct(p,x,y);
    if(residue.some(oversizedCoefficient))throw new Error('二次因子坐标位长超出预算');
    return residue;
  }
  const center=scale(sum,[1n,2n]),q=add(constant,mul(center,center).map(negate));
  // Reduce in the basis (1,Z), using Z²=sum*Z-constant. This
  // keeps integral relations integral and needs two products per step.
  // Convert to the real and imaginary parts only at the end.
  function atRoot(row:Poly){
    let u:Poly=[],w:Poly=[];
    for(let k=row.length-1;k>=0;k--)
      [u,w]=[add([row[k]],mul(w,constant).map(negate)),add(u,mul(w,sum))];
    return [add(u,mul(w,center)),w];
  }
  if(atRoot(f).some(x=>x.length))throw new Error('二次因子回代失败');
  const {pairs,factors}=symmetric?.certified??(()=>{
    const {roots,factors}=decompose(p);
    const pairs=roots.filter(({interval:i})=>(compare(...i)?selectedSign(p,i,q):valueAt(q,i[0])[0])>0n);
    return {pairs,factors};
  })();
  if(factors.length!==1||factors[0].multiplicity!==1)throw new Error('共轭对分离元有重根');
  if(2*pairs.length!==layer.nonReal)throw new Error('共轭对数目与非实支撑数不符');
  const ordered='byProduct' in projection?orderedPairs(p,sum,pairs):pairs;
  if(!ordered)return projectPairs(f,layer,map,options,undefined,split);
  // A generic separating polynomial need not order by real part.
  const byReal='byProduct' in projection||sum.length===2&&sum[1][0]>0n;
  const byHeight=symmetric?.axis;
  // The parameter is often an actual output coordinate. Keep that
  // exact value once. The full chart stores only the coordinates, while
  // a path query returns the parameter of just its selected point.
  const identity=map.findIndex(x=>x.length===2&&!x[0][0]&&!compare(x[1],one));
  const rows=[q,center,[one],...map.flatMap((x,i)=>i===identity?[center,[one]]:atRoot(divRem(x,f).r))];
  const extract=isolatedCoordinates(factors,rows);
  let bytes=0;
  return ordered.flatMap(({interval:[lo,hi]})=>{
    const parts=compare(lo,hi)?extract(1,encode(lo),encode(hi)):rows.map(x=>encode(valueAt(x,lo)));
    if(!parts)throw new Error('共轭对坐标无法精确编码');
    // Later graph or Cartesian factors may adjoin further independent
    // roots. Mark the new certificates before any such composition.
    const values=parts.map(x=>x.replace(/^alg\((?!extended;)/,'alg(extended;'));
    return ['-',''].map(sign=>{
      // Allow for the row keys, multiplicity and JSON punctuation.
      bytes+=64+9*map.length;
      function pair(i:number):ExactComplexInput{
        const re=values[2*i+1],b=values[2*i+2];
        const im=b==='0'?'0':sign+(b==='1'?'':'('+b+')*')+'sqrt('+values[0]+')';
        bytes+=re.length+im.length;
        if(bytes>mathLimits.requestBytes||re.length>mathLimits.scalar||im.length>mathLimits.scalar)
          throw new Error('共轭对坐标编码超出预算');
        return im==='0'?re:[re,im];
      }
      const coordinates=map.map((_,i)=>pair(i+1));
      const parameter=identity<0?pair(0):coordinates[identity];
      return {coordinates,parameter,weight:byHeight?1:0,
        multiplicity:layer.multiplicity,...(!byReal&&!byHeight&&{block:true as const})};
    });
  });
}
