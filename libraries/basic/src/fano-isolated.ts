import {mathLimits,type Equation,type KernelPort} from '@projective3d/contracts';
import {coefficient,refineNonRealDisk,Ring,univariate as poly,withRingBudget} from '@projective3d/library';
import {doubleSix} from './fano-configuration.ts';
import {meetingCandidate,type Box,type ComplexBox} from './fano-interval.ts';
import {isolatedCubicLines} from './fano-polar.ts';
import {selectedRoot} from './fano-resolvent.ts';

const abs=(x:bigint)=>x<0n?-x:x;
const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
const nonzero=(z:ComplexBox)=>z.some(([a,b])=>a>0n||b<0n);

// Either of two rows of the skew Plücker matrix is a point of
// the line. Their wedge is P_ij P so a certified nonzero minor is
// sufficient, with no division in a potentially reducible algebra.
function basis(map:readonly (readonly string[])[],pivot:number){
  const opposite=map.map(row=>row.map(s=>s==='0'?s:s.startsWith('-')?s.slice(1):'-'+s));
  return pairs[pivot].map(i=>[0,1,2,3].map(j=>{
    if(i===j)return [];
    const h=pairs.findIndex(([a,b])=>a===Math.min(i,j)&&b===Math.max(i,j));
    return (i<j?map:opposite)[h];
  }));
}

// Evaluate the six maps on the entire complex disk. Track a bound on
// the 1-norm of the two errors in fixed point units. Truncation in the
// two products and one coefficient costs at most three further units.
export function images(r:Ring,rows:poly.Poly[],disk:readonly string[],precision:number){
  const [x,y,radius,d]=disk.map(BigInt),size=abs(x)+abs(y)+2n*radius;
  const bits=BigInt(precision+64),unit=1n<<bits;
  return rows.map((p):ComplexBox=>{
    r.spend(p.length*4*Math.ceil(precision/512));
    let a=0n,b=0n,error=0n;
    for(let k=p.length-1;k>=0;k--){
      const [u,v]=p[k];
      error=(size*error+2n*radius*(abs(a)+abs(b)))/d+4n;
      [a,b]=[(a*x-b*y)/d+unit*u/v,(b*x+a*y)/d];
      if(abs(a)+abs(b)+error>=1n<<16384n)throw new Error('直线包围区间超出预算');
    }
    const bounds=(x:bigint):Box=>[(x-error)>>(bits-64n),-((-x-error)>>(bits-64n))];
    return [bounds(a),bounds(b)];
  });
}

// All 27 distinct roots have already passed restriction to the original
// smooth cubic. Each line meets exactly ten others, by the five reduced
// singular conics of its residual pencil. A box can only *exclude* a
// meeting. Exactly ten remaining candidates per row certifies the graph.
function incidence(r:Ring,boxes:ComplexBox[][],conjugate:number[]){
  const graph=boxes.map(():number[]=>[]);
  r.spend(6*27*26);
  for(let i=0;i<27;i++)for(let j=0;j<i;j++)if(meetingCandidate(boxes[i],boxes[j])){
    graph[i].push(j);graph[j].push(i);
  }
  if(graph.some((row,i)=>row.length!==10||row.some(j=>!graph[conjugate[i]].includes(conjugate[j]))))return;
  // Through two meeting lines the residual section is the unique
  // common neighbour. This also covers concurrent Eckardt triples.
  const triangles:number[][]=[];
  for(let i=0;i<27;i++)for(let j=0;j<i;j++){
    const common=graph[i].filter(k=>graph[j].includes(k)),meet=graph[i].includes(j);
    if(common.length!==(meet?1:5))return;
    if(meet&&common[0]<j)triangles.push([common[0],j,i]);
  }
  if(triangles.length!==45)return;
  return {graph,triangles,six:doubleSix(graph)};
}

type Proof=NonNullable<ReturnType<typeof incidence>>;
// Only retain the last verified graph. Its key is the exact ordered
// support after checking the equation and frame, never the caller's
// object identity or mutable metadata.
const recent=new WeakMap<KernelPort,{key:string;pivots:number[];proof:Proof}>();

/** A compact representation of the 27 distinct lines of a smooth
 * rational cubic. All indices are zero based. For line i, select the
 * root of polynomial specified by lines[i].parameter, then evaluate
 * the two world points in bases[lines[i].basis].points there. Every
 * polynomial has ascending rational coefficients. Each triangle
 * identifies a plane spanned by any two of its three lines. Boxes
 * only select pivots and exclude incidences. */
export function isolatedCubicConfiguration(kernel:KernelPort,e:Equation){
  return withRingBudget(()=>{
    const slots=isolatedCubicLines(kernel,e);
    if(slots?.length!==27)return;
    const r=new Ring(['t']),{polynomial,pluckerMap}=slots[0];
    const real=slots.filter(s=>'interval' in s.parameter).length;
    const conjugate=slots.map((_,i)=>i<real?i:real+((i-real)^1));
    const key=JSON.stringify([polynomial,pluckerMap,slots.map(s=>s.parameter)]);
    r.spend(Math.ceil(key.length/64));
    const result=(proof:Proof,pivots:number[])=>{
      const used=[...new Set(pivots)];
      const bases=used.map(h=>({pivot:pairs[h].slice(),points:basis(pluckerMap,h)}));
      const lines=slots.map(({parameter,multiplicity},i)=>({parameter,multiplicity,basis:used.indexOf(pivots[i])}));
      return {polynomial,pluckerMap,bases,lines,conjugate,...structuredClone(proof)};
    };
    const prior=recent.get(kernel);
    if(prior?.key===key)return result(prior.proof,prior.pivots);
    const f=polynomial.map(coefficient),rows=pluckerMap.map(p=>p.map(coefficient));
    const boxes:ComplexBox[][]=[];
    for(const {parameter} of slots){
      if('interval' in parameter){
        const [a,b]=parameter.interval;
        const selected=selectedRoot(f,[coefficient(a),coefficient(b)]);
        r.spend(rows.reduce((s,p)=>s+p.length,0)*4);
        boxes.push(rows.map(p=>{
          const t=selected(p,true);
          return [[t-2n,t+2n],[0n,0n]];
        }));
      }
    }
    for(const precision of [128,256,640,1536]){
      if(real===27&&precision>128)return;
      boxes.length=real;
      for(let i=real;i<27;i+=2){
        const {parameter}=slots[i];
        if(!('disk' in parameter))return;
        const disk=precision===128?parameter.disk:refineNonRealDisk(f,parameter.disk,precision,r);
        if(!disk)return;
        const row=images(r,rows,disk,precision);
        boxes.push(row,row.map(([x,[a,b]])=>[x,[-b,-a]]));
      }
      const proof=incidence(r,boxes,conjugate);
      if(!proof)continue;
      const pivots=boxes.map(row=>row.findIndex(nonzero));
      if(pivots.some(h=>h<0))continue;
      if(key.length<=mathLimits.requestBytes)recent.set(kernel,{key,pivots,proof});
      return result(proof,pivots);
    }
  });
}
