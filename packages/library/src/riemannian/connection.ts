import {dd,ddAdd as add,ddMul as mul,ddSub as sub,type DD} from '../numeric/dd.ts';
import {symmetricSlot} from './metric.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import type {chartTransitionAt} from './atlas.ts';

const half=dd(0.5),zero=dd(0);

/** Order of ordinary derivatives follows JetBasis. Retain the first-kind
 * symbols C_lij so R_ijkl can be formed without differentiating g^-1. */
export function leviCivita(n:2|3,jets:readonly (readonly DD[])[],inverse:readonly DD[]){
  const first=(i:number,j:number,k:number)=>jets[symmetricSlot(n,i,j)][1+k];
  const lowered:DD[]=[],christoffel:DD[]=[];
  for(let l=0;l<n;l++)for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    lowered.push(mul(half,sub(add(first(j,l,i),first(i,l,j)),first(i,j,l))));
  }
  for(let k=0;k<n;k++)for(let ij=0;ij<n*n;ij++){
    let x=zero;
    for(let l=0;l<n;l++)x=add(x,mul(inverse[k*n+l],lowered[l*n*n+ij]));
    christoffel.push(x);
  }
  return {lowered,christoffel};
}

/** Compare both g and its first derivatives after pullback. By uniqueness
 * of Levi-Civita this checks the full connection transformation, including
 * both Hessian terms, even when the current velocity lies on an invariant
 * line and energy alone cannot see a transverse error. */
export function transitionResidual(source:JetProgram,target:JetProgram,x:readonly DD[],
  map:ReturnType<typeof chartTransitionAt>){
  const {jacobian:j,hessian:h,point,inverse}=map,n=x.length;
  function metric(p:JetProgram,u:readonly DD[]){
    if(p.dimension!==n||p.results.length!==n*n)throw new RangeError('换图度量维数不一致');
    const y=p.evaluate(p.workspace(),u.map(z=>z.hi),undefined,u.map(z=>z.lo));
    return (a:number,b:number,k=-1)=>{
      const i=(a*n+b)*p.width+1+k;
      return dd(y.hi[i],y.lo[i]);
    };
  }
  const g=metric(source,x),f=metric(target,point);
  let scale=0;
  for(let i=0;i<n;i++)scale=Math.max(scale,Math.abs(g(i,i).hi));
  const tol=source.mode==='dd'&&target.mode==='dd'?1e-26:1e-10;
  let error=map.residual;
  for(let k=-1;k<n;k++)for(let i=0;i<n;i++)for(let l=i;l<n;l++){
    let total=zero,magnitude=scale;
    function accumulate(term:DD){
      total=add(total,term);magnitude+=Math.abs(term.hi);
    }
    for(let a=0;a<n;a++)for(let b=0;b<n;b++){
      const left=j[a*n+i],right=j[b*n+l],entry=f(a,b);
      if(k<0)accumulate(mul(mul(left,right),entry));
      else{
        accumulate(mul(mul(h[(a*n+i)*n+k],right),entry));
        accumulate(mul(mul(left,h[(b*n+l)*n+k]),entry));
        for(let c=0;c<n;c++)accumulate(mul(mul(left,right),mul(f(a,b,c),j[c*n+k])));
      }
    }
    const r=Math.abs(sub(total,g(i,l,k)).hi)/magnitude;
    if(!(r<=tol&&Number.isFinite(magnitude)))throw new RangeError(k<0?'换图前后度量不一致':'换图前后联络不一致');
    error=Math.max(error,r);
  }
  const norm=(a:DD[])=>Math.max(...x.map((_,i)=>x.reduce((s,_,k)=>s+Math.abs(a[i*n+k].hi),0)));
  // Estimate only. Absolute values discard cancellations across switches.
  return error*Math.max(1,norm(j)*norm(inverse));
}
