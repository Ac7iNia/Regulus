import {fraction,gcd,plus,times} from './polynomial.ts';
import {add,divRem,negate,one,rootTest,scale,zero,type Interval,type Poly} from './roots.ts';
import {rationalOrbits,selectedFactor} from './selected-factor.ts';
import {interpolationQuotient} from './selected-quotient.ts';
import {residueField} from './form-factors-residue.ts';

type Root={f:Poly;interval:Interval};
type Joint=Root&{maps:Poly[]};
type Verify=(field:Root,image:Poly,source:Root)=>boolean;
const small=(p:Poly,bits:bigint)=>{
  const bound=1n<<bits;
  return p.every(([x,d])=>x>-bound&&x<bound&&d<bound);
};

function smallerFactor(a:Root,b:Root,{f,interval}:Root){
  const n=f.length-1,r=a.f.length-1,s=b.f.length-1;
  // On irreducible inputs the joint degree is a multiple of both
  // degrees. Skip the optional compression when already at that bound.
  if(n<=r*s/Number(gcd(BigInt(r),BigInt(s))))return;
  const h=selectedFactor(f,interval),d=h.length-1;
  if(d>=n||!small(h,BigInt(Math.min(768,Math.floor(32768/n)))))return;
  // Failure to split is not an irreducibility certificate.
  const factors=rationalOrbits(h,()=>{},16_000_000);
  if(factors?.length===1&&!divRem(f,h).r.length&&rootTest(h)(interval))return h;
}
function checked(a:Root,b:Root,field:Root,left:Poly,right:Poly,verify:Verify){
  if(small(left,2048n)&&small(right,2048n)&&verify(field,left,a)&&verify(field,right,b))
    return {...field,maps:[left,right]};
}
// Automatic ratio charts already contain checked coordinates. Restrict
// both together, keeping the full chart on any inconclusive reduction.
export function selectedRatioComponent(a:Root,b:Root,chart:Joint,verify:Verify){
  // Large automatic projections need the full support to reconstruct
  // a missing child after serialization.
  if(chart.f.length-1>128)return chart;
  try{
    const f=smallerFactor(a,b,chart);
    if(f){
      const [x,y]=chart.maps.map(p=>divRem(p,f).r);
      return checked(a,b,{f,interval:chart.interval},x,y,verify)??chart;
    }
  }catch{/* The original chart is verified independently. */}
  return chart;
}
// F is already square-free and the bracket isolates the selected
// T = X + kY. For m_i = sum X*T^i over all pairs, the polynomial part
// P of F(Z)*sum m_i/Z^(i+1) satisfies P(T)=X*F'(T). This identity holds
// after reducing modulo any factor H. Invert F', not H', on that factor.
function images(f:Poly,h:Poly,m:Poly,k:number){
  const n=f.length-1;
  if(!small(m,8192n))return;
  const p=Array(n).fill(zero) as Poly;
  for(let i=0;i<n;i++)if(m[i][0])for(let j=i+1;j<=n;j++)if(f[j][0])
    p[j-1-i]=plus(p[j-1-i],times(f[j],m[i]));
  const df=f.slice(1).map((x,i)=>times(x,fraction(BigInt(i+1))));
  const numerator=divRem(p,h).r,slope=divRem(df,h).r;
  if(!small(numerator,8192n)||!small(slope,8192n))return;
  const left=interpolationQuotient(h,numerator,slope);
  const right=scale(add(divRem([zero,one],h).r,left.map(negate)),fraction(1n,BigInt(k)));
  return [left,right] as const;
}
export function selectedComponent(a:Root,b:Root,chart:Root,m:Poly,k:number,verify:Verify){
  try{
    const h=smallerFactor(a,b,chart);
    if(!h)return;
    const maps=images(chart.f,h,m,k);
    if(maps)return checked(a,b,{f:h,interval:chart.interval},...maps,verify);
  }catch{/* Inconclusive component search leaves the full chart available. */}
}

// A saved chart of two conjugates no longer contains the other factors
// of F. Recompute the off-diagonal resolvent from one child. A modular
// divisibility test only rejects, and both possible projections still
// have to match the requested polynomial and its particular bracket.
export function componentProjection(main:Root,child:Root,verify:Verify,
  sums:(f:Poly,n:number)=>Poly,fromSums:(s:Poly)=>Poly){
  const h=main.f,g=child.f,d=h.length-1,m=g.length-1,n=m*(m-1);
  if(d<=m||d%m||d>=n||n>128||!small(g,BigInt(Math.floor(8192/n)-6))||
     !small(h,256n)||[...g,...h].some(q=>q[1]!==1n))return;
  const s=sums(g,n).map(q=>q[0]),mod=residueField(65537,{left:1_000_000});
  const reduce=(p:Poly)=>p.map(([v])=>(Number(v%65537n)+65537)%65537);
  for(let k=2;k<=6;k++){
    const trace=(j:number,shift:number)=>{
      const w=BigInt(k);
      let v=-s[j+shift]*(1n+w)**BigInt(j),c=1n;
      for(let i=0;i<=j;i++){
        v+=c*s[i]*s[j-i+shift];
        c=c*w*BigInt(j-i)/BigInt(i+1);
      }
      return fraction(v);
    };
    const f=fromSums(Array.from({length:n+1},(_,i)=>trace(i,0)));
    if(!small(f,768n)||mod.div(reduce(f),reduce(h)).r.length||divRem(f,h).r.length)continue;
    try{
      const maps=images(f,h,Array.from({length:n},(_,i)=>trace(i,1)),k);
      if(maps)for(const image of maps)if(small(image,2048n)&&verify(main,image,child))return image;
    }catch{/* A collision at this weight need not persist at the next. */}
  }
}
