import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {formEquation,formPolynomial,previewFactors} from './common-surface.ts';
import {equationMemo} from './equation-revision.ts';
import {residueField} from './form-factors-residue.ts';
import {oversizedCoefficient} from './ideal.ts';
import {add,coefficient,multiply,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {centralQuadric,type CentralQuadric} from './quadric-chart.ts';
import {polynomialSquareRoot} from './rational-form.ts';
import {compare,difference,divide,negate,one,zero} from './roots.ts';

const xyz=[0,1,2],half:Q=[1n,2n];
const abs=(x:Q)=>x[0]<0n?negate(x):x;
const max=(a:Q,b:Q)=>compare(a,b)>0n?a:b;
function checked(q:Q){
  if(oversizedCoefficient(q))throw new Error('椭球间距超出位长预算');
  return q;
}
const square=(q:Q)=>checked(times(q,q));
const close='相邻分量的间距未能分离';

// Fast rejection for unrelated quartics during a drag. A monic product
// over Q with integral reduction at a good prime still splits into two
// monic quadratics on every line parallel to the chosen axis. Enumerate
// one such factor. Passing these tiny tests is never a positive result.
function possiblePair(e:Equation,axis:number){
  for(const p of [11,13]){
    const field=residueField(p,{left:4096});
    const coefficients=e.terms.map(t=>field.residue(coefficient(t.coefficient)));
    if(coefficients.some(x=>x===undefined))continue;
    const lead=coefficients[e.terms.findIndex(t=>t.powers[axis]===4)];
    if(!lead)continue;
    const inv=field.inverse(lead);
    for(const v of [[1,1,1,1],[1,2,3,1],[1,3,1,2],[1,1,2,3]]){
      const row=[0,0,0,0,0];
      for(const [k,t] of e.terms.entries()){
        let c=coefficients[k]!*inv;
        for(let j=0;j<4;j++)if(j!==axis)c*=v[j]**t.powers[j];
        row[t.powers[axis]]+=c;
      }
      let split=false;
      for(let u=0;u<p&&!split;u++)for(let w=0;w<p;w++){
        const x=(row[3]-u)%p,y=(row[2]-w-u*x)%p;
        if(!((u*y+w*x-row[1])%p)&&!((w*y-row[0])%p)){split=true;break;}
      }
      if(!split)return false;
    }
    return true;
  }
  return true;
}

// If both factors are even in the same coordinate t, complete the
// square in t². The intermediate difference can have twice as many
// bits as either factor. Keep that doubled bound local to this quartic
// identity, then recheck every coefficient of the unscaled product.
function evenPair(e:Equation,axis:number,lead:Q){
  if(e.terms.some(t=>t.powers[axis]%2))return;
  const raw=formPolynomial(e),middle:P=new Map();
  for(const t of raw.values())if(t.powers[axis]){
    const powers=t.powers.slice();
    powers[axis]-=2;
    const value=t.powers[axis]===4?one:checked(times(half,divide(t.value,lead)));
    middle.set(powers.join(),{powers,value});
  }
  const bound=1n<<8192n;
  function clean(p:P){
    for(const [k,{value:[n,d]}] of p){
      if(!n)p.delete(k);
      else if(n>=bound||n<=-bound||d>=bound)throw new Error('椭球配方超出位长预算');
    }
    return p;
  }
  const scale=(a:P,x:Q):P=>clean(new Map([...a].map(([k,t])=>[k,{...t,value:times(t.value,x)}])));
  const sum=(a:P,b:P)=>clean(add(a,b)),sub=(a:P,b:P)=>sum(a,scale(b,negate(one)));
  const mul=(a:P,b:P)=>clean(multiply(a,b,4));
  const delta=polynomialSquareRoot(sub(mul(middle,middle),scale(raw,divide(one,lead))),{sum,sub,mul});
  if(!delta?.size)return;
  const a=sum(middle,delta),b=sub(middle,delta);
  if([...a.values(),...b.values()].some(t=>oversizedCoefficient(t.value)))return;
  if(!sub(raw,scale(mul(a,b),lead)).size)return [formEquation(a),formEquation(b)];
}

// Every axis of a pair of bounded ellipsoids has a fourth power of
// the same sign. Prefer a variable with a short cubic row when using
// the exact quartic factorizer. It verifies the full original product.
const factors=equationMemo((e:Equation)=>{
  if(e.terms.some(({powers:p})=>p.length!==4||p.some(k=>!Number.isSafeInteger(k)||k<0)||
    p[0]+p[1]+p[2]+p[3]!==4)||new Set(e.terms.map(t=>t.powers.join())).size!==e.terms.length)return;
  const axes=xyz.filter(i=>e.terms.some(t=>t.powers[i]));
  if(axes.length<2)return;
  const pure=axes.map(i=>e.terms.find(t=>t.powers[i]===4));
  if(pure.some(t=>!t))return;
  const sign=coefficient(pure[0]!.coefficient)[0]<0n?-1:1;
  if(pure.some(t=>coefficient(t!.coefficient)[0]*BigInt(sign)<=0n))return;
  const costs=axes.map(i=>e.terms.reduce((s,t)=>s+(t.powers[i]===3?t.coefficient.length:0),0));
  const idx=costs.indexOf(Math.min(...costs)),pivot=pure[idx]!;
  if(!possiblePair(e,axes[idx]))return;
  const pair=evenPair(e,axes[idx],coefficient(pivot.coefficient))??
    previewFactors({degree:4,terms:[pivot,...e.terms.filter(t=>t!==pivot)]});
  if(pair?.length!==2)return;
  // Normalize both factors to positive unit coefficient on the same
  // axis. The original scale sign then comes from that fourth power.
  const forms=pair.map(f=>{
    const lead=coefficient(f.terms.find(t=>t.powers[axes[0]]===2)!.coefficient);
    const index=[...axes,3],m=index.map(()=>index.map(()=>zero));
    for(const t of f.terms){
      const i=index.indexOf(t.powers.findIndex(Boolean)),j=index.indexOf(t.powers.findLastIndex(Boolean));
      const x=checked(divide(coefficient(t.coefficient),lead));
      m[i][j]=m[j][i]=i===j?checked(plus(x,x)):x;
    }
    return {equation:f,m};
  });
  return {axes,forms,sign};
});

function evaluate(m:Q[][],v:Q[]){
  return m.reduce((s,row,i)=>checked(plus(s,times(v[i],row.reduce(
    (t,c,j)=>checked(plus(t,times(c,v[j]))),zero)))),zero);
}

// Exact LDL elimination in affine order. A nonpositive pivot gives a
// direction v with vᵀ M v <= 0 by reversing the preceding shears.
// On success the final pivot is a global lower bound on W=1.
function positive(m:Q[][]){
  // 2|x_i x_j| <= x_i²+x_j². A strictly dominant matrix needs
  // no divisions, even when the layer gap is below binary64 range.
  const diagonal=m.map((row,i)=>row.reduce((s,x,j)=>i===j?s:checked(difference(s,abs(x))),row[i]));
  if(diagonal.every(x=>x[0]>0n))return {margin:diagonal.at(-1)!};
  for(let i=0;i<m.length;i++){
    const p=m[i][i];
    if(p[0]<=0n){
      const v=m.map((_,j)=>i===j?one:zero);
      for(let k=i-1;k>=0;k--){
        let t=zero;
        for(let j=k+1;j<=i;j++)t=checked(plus(t,times(m[k][j],v[j])));
        v[k]=checked(divide(negate(t),m[k][k]));
      }
      return {v};
    }
    if(i===m.length-1)return {margin:p};
    for(let j=i+1;j<m.length;j++){
      const q=checked(divide(m[i][j],p));
      for(let k=j;k<m.length;k++)m[j][k]=checked(difference(m[j][k],times(q,m[i][k])));
    }
  }
}

// Strict positivity of λ A - B (λ > 0) puts the closed ball A<=0
// inside B<0. Positivity of λ A + B separates two exterior balls.
// Test directions on W=0 and the exact centre of A to bracket λ.
// A failed trial excludes one half of the bracket by the sign of
// vᵀ A v. Exhaustion is inconclusive, never a separation certificate.
function certify(a:Q[][],b:Q[][],center:Q[],outside:boolean){
  const signed=(x:Q)=>outside?x:negate(x);
  let lo=zero,hi=checked(divide(signed(evaluate(b,center)),negate(evaluate(a,center))));
  for(let i=0;i<a.length-1;i++)lo=max(lo,checked(divide(negate(signed(b[i][i])),a[i][i])));
  for(let k=0;k<20&&compare(lo,hi)<0n;k++){
    const lambda=checked(times(half,plus(lo,hi)));
    const test=positive(a.map((row,i)=>row.map((x,j)=>checked(plus(times(lambda,x),signed(b[i][j]))))));
    if(!test)return;
    if(test.margin)return test.margin;
    const slope=evaluate(a,test.v)[0];
    if(!slope)return;
    if(slope>0n)lo=lambda;else hi=lambda;
  }
}

// Exact coordinate extrema, including the eliminated coordinate of an
// oblique plane. Keep clipped or zero-dimensional loci on their own path.
function interior(q:CentralQuadric,r:Q){
  let size=zero;
  for(const [i,x] of q.center.entries()){
    const d=difference(r,abs(x));
    if(d[0]<=0n)return;
    const width=q.axes.reduce((s,a)=>checked(plus(s,times(square(a.direction[i]),
      divide(negate(q.constant),a.weight)))),zero);
    if(compare(width,square(d))>=0n)return;
    // Dyadic upper bound on sqrt(width). A distant viewport edge
    // cannot reduce the resolution of these world coordinates.
    const k=Math.floor((width[0].toString(2).length-width[1].toString(2).length)/2)+1;
    const extent:Q=!width[0]?zero:k<0?[1n,1n<<BigInt(-k)]:[1n<<BigInt(k),1n];
    size=max(size,checked(plus(abs(x),extent)));
  }
  return compare(size,r)>0n?r:size;
}

// On A=0, |B| is at least the certified margin. Integrating the
// gradient of B along any segment in the window converts it to a
// coordinate distance. A projection onto two world axes cannot enlarge
// that distance. The floating-point threshold is for display only.
function limited(b:Q[][],margin:Q,r:Q){
  let bound=zero;
  for(const row of b.slice(0,-1))for(const [j,x] of row.entries())
    bound=checked(plus(bound,times(abs(x),j===b.length-1?one:r)));
  return compare(margin,checked(times(times(bound,r),[1n,1n<<44n])))<=0n;
}

// A failed strict test may be an intersection or tangency. Nearly
// identical normalized coefficients can collapse to the same display
// grid. Suppress that grid without making any claim about its topology.
function unresolved(a:Q[][],b:Q[][]){
  const size=[...a.flat(),...b.flat()].map(abs).reduce(max);
  return a.every((row,i)=>row.every((x,j)=>
    compare(abs(difference(x,b[i][j])),times(size,[1n,1n<<44n]))<=0n));
}

export function obliqueShells(e:Equation,radius:number,plane?:Equation){
  if(e.frame||e.degree!==4||e.terms.length>35)return;
  let pair;
  try{pair=factors(e);}catch{return;}
  if(!pair||pair.axes.length!==(plane?2:3))return;
  const {forms,axes,sign}=pair,[a,b]=forms.map(x=>x.m);
  try{
    const r=boxRadius(radius);
    const [p,q]=forms.map(x=>centralQuadric(plane?[plane,x.equation]:[x.equation]));
    if(!p||!q||[p,q].some(c=>c.free.length||!c.constant[0]||c.axes.some(t=>t.weight[0]*c.constant[0]>=0n)))return;
    const first=interior(p,r),second=interior(q,r);
    // Clipping may split a shell into several visible components.
    // Do not report a count, but still guard against coincident grids.
    if(first&&second){
      const center=(c:CentralQuadric)=>[...axes.map(i=>c.center[i]),one];
      for(const [u,v,outside] of [[0,1,false],[1,0,false],[0,1,true]] as const){
        const x=forms[u].m,y=forms[v].m;
        const margin=certify(x,y,center(u?q:p),outside);
        if(margin)return {limited:limited(y,margin,max(first,second)),layers:[p,q].map((chart,k)=>({
          chart,orientation:!outside&&k===u?-sign:sign
        }))};
      }
    }
  }catch{/* A failed bound cannot certify either orientation. */}
  if(unresolved(a,b))throw new Error(close);
}
