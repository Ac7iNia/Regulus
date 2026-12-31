import {mathLimits,type IdealSolution} from '@projective3d/contracts';
import {pairLimit,type PairLift} from './complex-quadratic.ts';
import {radialPairs} from './complex-roots.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {numeric,times,type Rational as Q} from './polynomial.ts';
import type {Row} from './quadratic-values.ts';
import {add,compare,difference,divide,divRem,encode,extensionProduct,isolatedCoordinates,
  midpoint,negate,one,scale,trim,valueAt,zero,type Poly} from './roots.ts';
import type {SelectedField} from './selected-field.ts';

// A nonzero selected coefficient c with c² rational fixes one half of
// the roots of T^(2d)-c². Use only the directions U^d=sign(c) around the
// positive radius. The discarded conjugate fibre must never enter a
// count or the real root list.
export function selectedPower(ring:Ring,field:SelectedField,f:Poly[],axis:number,
  graphs:{axis:number;row:Row}[],original:Row[],mode:PairLift['mode']):IdealSolution|undefined{
  if(f[0].length<=1||f.slice(1,-1).some(x=>!field.zero(x)))return;
  const d=f.length-1,c=f[0].map(negate),j=c.findIndex(([n],i)=>i>0&&!!n);
  if(j<0||2*d*(d-2)>pairLimit({ring,mode}))return;
  ring.spend(1+c.length*c.length);
  const q=field.mul(c,c);
  if(q.length!==1||q[0][0]<=0n||oversizedCoefficient(q[0]))return;
  const positive=field.sign(c)>0n,realCount=d%2?1:positive?2:0,nonReal=d-realCount;
  if(2*d*nonReal>pairLimit({ring,mode}))return;
  const radius=[negate(q[0]),...Array<Q>(2*d-1).fill(zero),one];
  const map:Poly[]=ring.names.map(()=>[]);map[axis]=[zero,one];
  // A proposed coefficient a+b*c is verified in the selected field.
  // Substitution c=T^d then reduces every original equation to a
  // rational polynomial identity modulo the radial equation.
  function evaluate(row:Row){
    let out:Poly=[];
    for(const {powers,value} of row.values()){
      ring.spend(value.length+c.length);
      let term=value;
      if(value.length>1){
        const b=divide(value[j]??zero,c[j]);
        const a=difference(value[0]??zero,times(b,c[0]??zero));
        if(!field.zero(add(value,add([a],scale(c,b)).map(negate))))return;
        term=trim([a,...Array<Q>(d-1).fill(zero),b]);
      }
      for(const [i,k] of powers.entries())for(let n=0;n<k&&term.length;n++){
        ring.spend(1+term.length*map[i].length);
        term=divRem(extensionProduct(term,map[i]),radius).r;
        if(term.some(oversizedCoefficient))return;
      }
      out=add(out,term);
      if(out.some(oversizedCoefficient))return;
    }
    return out;
  }
  for(const g of graphs.slice().reverse()){
    const p=evaluate(g.row);
    if(!p)return;
    map[g.axis]=p;
  }
  if(original.some(row=>evaluate(row)?.length!==0))return;
  const data=radialPairs(d,positive,radius,map,1,{ring,mode});
  if(!data||data.pairs.length!==nonReal)return;
  const roots:IdealSolution['roots']=[],extract=isolatedCoordinates(data.factors,map);
  for(const {interval:[lo,hi]} of data.roots){
    if(d%2?(positive?hi[0]<=0n:lo[0]>=0n):!positive)continue;
    const values=compare(lo,hi)?extract(1,encode(lo),encode(hi)):map.map(p=>encode(valueAt(p,lo)));
    if(!values)return;
    const exact=values.map(s=>s.replace(/^alg\((?!extended;)/,'alg(extended;'));
    if(exact.some(s=>s.length>mathLimits.scalar))return;
    let approximation:number[]|null=null;
    try{approximation=map.map(p=>numeric(encode(valueAt(p,midpoint(lo,hi)))));}
    catch{/* Approximation is optional for an exact root. */}
    roots.push({interval:[encode(lo),encode(hi)],multiplicity:1,exact,approximation});
  }
  if(roots.length!==realCount)return;
  const complexRoots=data.pairs.map(({coordinates,multiplicity})=>({coordinates,multiplicity}));
  if(JSON.stringify([roots,complexRoots]).length>mathLimits.requestBytes)return;
  return {status:'finite',basis:[],degree:d,supportDegree:d,roots,nonReal,complexRoots};
}
