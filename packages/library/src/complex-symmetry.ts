import {mathLimits} from '@projective3d/contracts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Rational as Q} from './polynomial.ts';
import {add,certifiedSimpleIntervals,compare,decompose,divide,encode,negate,one,scale,selectedSign,trim,valueAt,zero,
  type Interval,type Poly} from './roots.ts';
import {integerRoot} from './trace-quotient.ts';

const square=(x:Q)=>times(x,x);
const twice=(x:Q)=>plus(x,x);
const small=([a,b]:Q)=>a>-(1n<<512n)&&a<1n<<512n&&b<1n<<512n;
type RealRoots=ReturnType<typeof decompose>;
type Symmetry={
  f:Poly;coords:[Poly,Poly];axis:boolean;
  certified:{pairs:RealRoots['roots'];factors:RealRoots['factors']};
};

// The map t -> v+t is invertible. Check the translated polynomial in
// exact arithmetic and later check the quadratic relation on the original.
export function translate(r:Ring,f:Poly,v:Q){
  if(!v[0])return f;
  r.spend(f.length*f.length);
  let h:Poly=[];
  for(let i=f.length-1;i>=0;i--){
    h=add([f[i],...h],scale(h,v));
    if(h.some(oversizedCoefficient))return;
  }
  return h;
}

function select(r:Ring,p:Poly,count:number,inside:(i:Interval)=>boolean,hints?:number[]){
  r.spend(p.length*p.length);
  const boxes=hints&&certifiedSimpleIntervals(p,hints);
  const {roots,factors}=boxes?{
    roots:boxes.map(interval=>({interval,multiplicity:1})),
    factors:[{coefficients:p.map(encode),multiplicity:1,nonReal:0}]
  }:decompose(p);
  if(factors.length!==1||factors[0].multiplicity!==1||roots.length*2<count)return;
  const pairs=roots.filter(x=>inside(x.interval));
  if(2*pairs.length===count)return {pairs,factors};
}

// For g(T)=H(T²) each negative real root U of H gives precisely
// v +/- i sqrt(-U). Ascending U orders v-|Im|, not the tied real parts.
function vertical(r:Ring,g:Poly,v:Q,count:number):Symmetry|undefined{
  if(g.some(([a],i)=>i%2&&a))return;
  const p=g.filter((_,i)=>!(i%2));
  let changes=0,previous=0n;
  for(const [i,[a]] of p.entries())if(a){
    const sign=i%2?-a:a;
    if(sign*previous<0n)changes++;
    previous=sign;
  }
  if(2*changes<count)return;
  const certified=select(r,p,count,([lo,hi])=>hi[0]<0n||!hi[0]&&lo[0]<0n);
  if(certified)return {f:p,coords:[[square(v),negate(one)],trim([twice(v)])],axis:true,certified};
}

// A power with its rational real directions removed has consecutive
// coefficients in a geometric progression of stride one or two.
// The proposed nodes must still pass all exact endpoint sign checks.
function angularHints(g:Poly,q:Q){
  const m=(g.length-1)/2,x=2*Math.sqrt(Number(q[0])/Number(q[1]));
  if(g.slice(1,-1).every(([a])=>!a))
    return Array.from({length:m},(_,i)=>-x*Math.cos(Math.PI*(i+0.5)/m));
  const step=g[2*m-1];
  if(step[0]&&!compare(square(step),q)&&g.every((a,i)=>i===2*m||!compare(a,times(step,g[i+1]))))
    return Array.from({length:m},(_,i)=>(step[0]>0n?x:-x)*
      Math.cos(2*Math.PI*(step[0]>0n?m-i:i+1)/(2*m+1)));
  if(!step[0]&&g.every((a,i)=>i>=2*m-1||!compare(a,times(q,g[i+2]))))
    return Array.from({length:m},(_,i)=>-x*Math.cos(Math.PI*(i+1)/(m+1)));
}

// For a rational squared radius q, reflection T -> q/T has invariant
// S=T+q/T. Verify g(T)=T^m H(S) coefficient by coefficient. Real S
// yields a nonreal pair exactly for 4q-S²>0. Keeping S rather than S/2
// as the generator avoids 2^m denominators in the isolating polynomial.
function circular(r:Ring,g:Poly,v:Q,count:number):Symmetry|undefined{
  const m=(g.length-1)/2;
  if(g[0][0]<=0n)return;
  const a=integerRoot(r,g[0][0],m),b=integerRoot(r,g[0][1],m);
  if(!a||!b)return;
  const q:Q=[a,b];
  let power=one;
  for(let i=1;i<=m;i++){
    power=times(power,q);
    if(compare(g[m-i],times(power,g[m+i])))return;
  }
  r.spend(2*m*m);
  let h=[g[m]],s0=[twice(one)],s1=[zero,one];
  for(let i=1;i<=m;i++){
    if(g[m+i][0])h=add(h,scale(s1,g[m+i]));
    if(i<m)[s0,s1]=[s1,add([zero,...s1],scale(s0,negate(q)))];
  }
  if(h.length!==m+1||h.some(oversizedCoefficient))return;
  const border=twice(twice(q)),test=[border,zero,negate(one)];
  const hints=angularHints(g,q);
  const side=([x,y]:Q)=>x*x*border[1]-border[0]*y*y;
  const certified=select(r,h,count,i=>{
    const [lo,hi]=i;
    if(!compare(lo,hi))return valueAt(test,lo)[0]>0n;
    const left=side(lo),right=side(hi);
    if(left<=0n&&right<=0n)return true;
    if(lo[0]>=0n&&left>=0n||hi[0]<=0n&&right>=0n)return false;
    return selectedSign(h,i,test)>0n;
  },hints);
  if(certified)return {f:h,coords:[trim([plus(square(v),q),v]),[twice(v),one]],axis:false,certified};
}

export function symmetricProjection(r:Ring,f:Poly,count:number,source?:Poly){
  const d=f.length-1;
  if(!count||d%2||d>mathLimits.extendedMixedTowerDegreeLimit||compare(f[d],one)||!f.every(small))return;
  // Removing a rational real direction can displace the centroid of
  // an odd power. Try the original layer as well, but prove symmetry
  // and all quadratic remainders on the actual residual polynomial.
  const candidates=[zero];
  for(const p of [source,f]){
    if(!p||p.length<2||p.length>mathLimits.extendedMixedTowerDegreeLimit+1||
      !small(p.at(-2)!)||!small(p.at(-1)!))continue;
    const v=divide(negate(p.at(-2)!),times([BigInt(p.length-1),1n],p.at(-1)!));
    if(small(v)&&!candidates.some(x=>!compare(x,v)))candidates.push(v);
  }
  for(const v of candidates){
    const g=translate(r,f,v);
    if(!g)continue;
    const projection=vertical(r,g,v,count)??circular(r,g,v,count);
    if(projection)return projection;
  }
}
