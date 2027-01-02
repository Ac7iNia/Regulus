import {mathLimits,type Equation,type IdealSolution} from '@projective3d/contracts';
import {verifyPointIsolation} from './complex-isolation.ts';
import type {Ring} from './ideal.ts';
import {PolynomialBudgetError} from './polynomial.ts';
import type {SelectedField} from './selected-field.ts';
import {coupledShapes,selectedTuples} from './selected-norm-isolation.ts';

// A multivariate system need not be a graph over one coordinate. Work
// in Q[X,Y,Z,C]/(rows,h) instead. Account for real-only layers too:
// they contribute to both the support size and the total length.
function coupledNorm(r:Ring,equations:readonly Equation[],field:SelectedField){
  const system=coupledShapes(r,field,equations);
  if(!system)return;
  const roots:IdealSolution['roots']=[],layers:NonNullable<IdealSolution['nonRealIsolation']>=[];
  let nonReal=0;
  for(const {n,m,c,p,map,model} of system.parts){
    const part=selectedTuples(r,c,p,n,map,model,true);
    if(!part)return;
    roots.push(...part.roots.map(q=>({...q,multiplicity:m})));
    for(const layer of part.nonRealIsolation??[]){
      layers.push({...layer,multiplicity:m});
      nonReal+=m*layer.disks.length;
    }
  }
  if(!nonReal)return;
  const value:IdealSolution={status:'finite',basis:[],degree:system.total,supportDegree:system.support,
    roots,nonReal,nonRealIsolation:layers,nonRealReason:'选定域非实点仅有隔离证书, 超出当前构造预算'};
  if(JSON.stringify(value).length<=mathLimits.requestBytes&&verifyPointIsolation(r,equations,value))
    return {value,auxiliaryLength:system.auxiliaryLength};
}

// The legacy reader has stable real slots which may use a different
// parameter. Retain their exact encodings and order if it can solve
// this chart, even when it cannot distinguish the complex embeddings.
export function selectedChart(r:Ring,equations:readonly Equation[],field:SelectedField,legacy:()=>IdealSolution){
  let result:ReturnType<typeof coupledNorm>;
  try{
    result=r.optional(100000,()=>coupledNorm(r,equations,field));
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
  }
  if(!result)return legacy();
  const {value:candidate,auxiliaryLength}=result;
  // The ordinary solver can only emit one separator of degree <=18
  // (with multiplicities). The auxiliary ideal has one copy per
  // conjugate of C, so a longer quotient has no legacy slots to keep.
  if(!candidate.roots.length||auxiliaryLength>18)return candidate;
  let prior:IdealSolution;
  try{prior=r.optional(32768,legacy);}
  catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
    return candidate;
  }
  if(prior.status!=='finite')return candidate;
  const lengths=(v:IdealSolution)=>v.roots.map(p=>p.multiplicity).sort((a,b)=>a-b).join();
  if(!prior.nonRealReason||lengths(prior)!==lengths(candidate))return prior;
  return {...candidate,basis:prior.basis,roots:prior.roots};
}
