import {changeVariables,divide,times,univariate,zero,type Polynomial as P,type Ring} from '@projective3d/library';

export const degree=(powers:number[])=>powers.reduce((a,b)=>a+b,0);
export const order=(f:P)=>Math.min(...[...f.values()].map(t=>degree(t.powers)));
export function axisCoefficient(r:Ring,f:P,i:number,n=1){
  return f.get(r.names.map((_,j)=>j===i?n:0).join())?.value??zero;
}

// F=sum X_i^m_i U_i(X) with every U_i(0) nonzero. A mixed term can
// be assigned to any power dividing it. Taking roots of the units
// (after extracting real signs) gives an invertible analytic chart.
function unitPowers(r:Ring,f:P){
  const terms=[...f.values()];
  const powers=r.names.map((_,i)=>Math.min(...terms.map(t=>t.powers[i]===degree(t.powers)?t.powers[i]:Infinity)));
  if(powers.some(k=>!Number.isFinite(k)||k<2)||terms.some(t=>powers.every((k,i)=>t.powers[i]<k)))return;
  const mu=powers.reduce((n,k)=>n*(k-1),1);
  if(!Number.isSafeInteger(mu))return;
  const signs=powers.map((k,i)=>k%2?0n:axisCoefficient(r,f,i,k)[0]);
  return {mu,positive:signs.every(s=>s>0n),negative:signs.every(s=>s<0n)};
}

// For a unit A, 4AF=(2Av+B)^2 + 4AC-B². The sparse residual keeps
// the entire contact order, even when it exceeds the jet budget.
export function quadraticResidual(r:Ring,f:P,i:number){
  if(!axisCoefficient(r,f,i,2)[0]||[...f.values()].some(t=>t.powers[i]>2))return;
  const ring=r.fork(r.names.filter((_,j)=>i!==j));
  const layers:P[]=[new Map(),new Map(),new Map()];
  for(const t of f.values()){
    const powers=t.powers.filter((_,j)=>i!==j);
    layers[t.powers[i]].set(powers.join(),{powers,value:t.value});
  }
  const [c,b,a]=layers;
  if(a.size*c.size+b.size*b.size>512)return;
  const residual:P=new Map();
  for(const [x,y,scale] of [[a,c,4n],[b,b,-1n]] as const)
    for(const s of x.values())for(const t of y.values())
      ring.append(residual,s.powers.map((p,j)=>p+t.powers[j]),times(times(s.value,t.value),[scale,1n]));
  return {ring,residual};
}

export function unitModel(r:Ring,f:P){
  const direct=unitPowers(r,f);
  if(direct)return {mu:direct.mu,definite:direct.positive||direct.negative};
  for(let i=0;i<r.names.length;i++){
    const h0=quadraticResidual(r,f,i);
    if(!h0)continue;
    const h=unitPowers(h0.ring,h0.residual);
    if(h)return {mu:h.mu,definite:h.positive};
  }
}

// Horner substitution in Q[x]/m^(N+1). Reducing BEFORE forming an oversized
// product keeps the intermediate degree bounded even for a dense 64-jet.
function jet(r:Ring,f:P,pivot:number,limit:number){
  const layers:P[]=[];
  for(const {powers,value} of f.values()){
    if(degree(powers)>limit)continue;
    const n=powers[pivot];
    r.append(layers[n]??=new Map(),powers.filter((_,i)=>i!==pivot),value);
  }
  return (h:P)=>{
    let sum:P=new Map();
    for(let k=layers.length-1;k>=0;k--){
      const next=layers[k]?new Map(layers[k]):new Map() as P;
      if(h.size&&sum.size){
        r.spend(sum.size*h.size);
        for(const a of sum.values())for(const b of h.values()){
          if(degree(a.powers)+degree(b.powers)>limit)continue;
          r.append(next,a.powers.map((n,i)=>n+b.powers[i]),times(a.value,b.value));
        }
      }
      sum=next;
    }
    return sum;
  };
}

// If dA/dx_i(0)=c != 0, X -> X-A/c improves the m-adic order by at least
// one at each iteration. The first nonzero homogeneous part survives
// any later lift. A zero jet is inconclusive and never proves vanishing.
export function restrictGerm(r:Ring,f:P,a:P,i:number,limit:number){
  const c=axisCoefficient(r,a,i);
  if(!c[0]||order(a)!==1)throw new Error('局部载面不是光滑的');
  const ring=r.fork(r.names.filter((_,j)=>j!==i));
  const fixed=r.sub(r.variable(i),r.scale(a,divide(univariate.one,c)));
  if([...a.values()].every(t=>degree(t.powers)===1)){
    const h=jet(ring,fixed,i,1)(new Map());
    const variables=r.names.map((_,j)=>j===i?h:ring.variable(j<i?j:j-1));
    return {ring,form:changeVariables(r,[f],ring,variables)[0],exact:true};
  }
  const step=jet(ring,fixed,i,limit);
  let h:P=new Map();
  for(let k=0;k<limit;k++){
    const next=step(h);
    if(!ring.sub(next,h).size)break;
    h=next;
  }
  return {ring,form:jet(ring,f,i,limit)(h),exact:false};
}
