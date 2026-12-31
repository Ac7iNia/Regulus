import type {Equation} from '@projective3d/contracts';
import {boxRadius,displayPosition} from './affine-trace.ts';
import {unitShell} from './ellipsoid-preview.ts';
import {coefficient,fraction,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,zero} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

const abs=(x:Q)=>x[0]<0n?negate(x):x;
const power=([a,b]:Q,j:number):Q=>[a**BigInt(j),b**BigInt(j)];
const number=(x:Q)=>numeric(encode(x));

// A mixed form can have a flat Hessian at a strict extremum. Recover
// a candidate translation from the three pure degree-(m-1) rows of
// H_(m-1) + c.grad(H_m). The proof below uses every translated term.
function centre(e:Equation){
  const m=e.degree;
  const rows=new Map(e.terms.map(t=>[t.powers.join(),t.coefficient]));
  const a=[0,1,2].map(i=>[0,1,2,3].map(j=>{
    const p=[0,0,0,0];p[i]=m-1;p[j]++;
    const x=rows.get(p.join());
    return x?times(coefficient(x),[BigInt(i===j?m:j===3?-1:1),1n]):zero;
  }));
  for(let i=0;i<3;i++){
    if(!a[i][i][0])return;
    a[i]=a[i].map(x=>divide(x,a[i][i]));
    for(let j=0;j<3;j++)if(i!==j&&a[j][i][0])
      a[j]=a[j].map((x,k)=>difference(x,times(a[i][k],a[j][i])));
  }
  return a.map(row=>row[3]);
}

// On every ray x=c+t*diag(h)*u, max|u_i|=1, write the signed equation
// as -D+t^m A(u)+R(t,u). Bound A from below by its smallest pure power
// and |R| by sum E_k t^k. Signs at a,b and a positive interval bound on
// F'(t)/t^(m-1) prove a unique crossing, with no other root inside b.
// For degree m the derivative bound continues to infinity. For higher
// degrees only the local box is covered, even with excellent residuals.
function validate(e:Equation,c:Q[],m:number,r:number,n:number){
  const a:Q=[1n,2n],b:Q=[5n,4n];
  if(c.some(x=>encode(x).length>160))return;
  for(let i=0;i<3;i++){
    if(c[i][0])e=shiftAxis(e,i,c[i]);
    if(e.terms.length>192||e.terms.some(t=>t.coefficient.length>512))return;
  }
  const constant=e.terms.find(t=>t.powers[3]===e.degree);
  if(!constant)return;
  const f=coefficient(constant.coefficient),depth=abs(f),sign=f[0]<0n?1:-1;
  const center=displayPosition(c),radius=boxRadius(r),scales:Q[]=[],pure:Q[]=[];
  for(let i=0;i<3;i++){
    const t=e.terms.find(t=>t.powers[i]===m&&t.powers[3]===e.degree-m);
    if(!t)return;
    const q=coefficient(t.coefficient);
    if(q[0]*f[0]>=0n)return;
    const s=number(divide(depth,abs(q)))**(1/m);
    if(!(s<r/n&&s>1e-10*Math.abs(center[i])&&s>2**-96))return;
    // The scale is a proposal only. All inequalities use this dyadic
    // value exactly, including clipping against the display cube.
    const unit=2**Math.max(0,12-Math.floor(Math.log2(s)));
    const h=fraction(BigInt(Math.round(s*unit)),BigInt(unit));
    if(!h[0]||compare(plus(abs(c[i]),times(h,b)),radius)>=0n)return;
    scales.push(h);
    pure.push(times(abs(q),power(h,m)));
  }
  const min=pure.reduce((s,x)=>compare(s,x)<0n?s:x);
  let inner=times(pure.reduce(plus),power(a,m)),outer=times(min,power(b,m));
  let slope=times(min,[BigInt(m),1n]);
  for(const {powers:p,coefficient:v} of e.terms){
    const k=e.degree-p[3];
    if(!k||k===m&&p.slice(0,3).includes(m))continue;
    const term=scales.reduce((s,h,i)=>times(s,power(h,p[i])),abs(coefficient(v)));
    inner=plus(inner,times(term,power(a,k)));
    outer=difference(outer,times(term,power(b,k)));
    const bound=k<m?divide(term,power(a,m-k)):times(term,power(b,k-m));
    slope=difference(slope,times(bound,[BigInt(k),1n]));
    if(slope[0]<=0n||compare(inner,depth)>=0n||compare(outer,depth)<=0n||
      slope[1]>(1n<<8192n)||inner[1]>(1n<<8192n)||outer[1]>(1n<<8192n))return;
  }
  if(compare(inner,depth)>=0n||compare(outer,depth)<=0n)return;
  const h=scales.map(number),level=number(depth),field=surfaceGradient(e);
  if(!(level>0&&Number.isFinite(level)))return;
  const vertices:number[]=[],normals:number[]=[],g=[0,0,0];
  let valid=true;
  const {indices}=unitShell(n,false,sign,u=>{
    if(!valid)return -1;
    const scale=Math.max(...u.map(Math.abs)),[x,y,z]=h.map((s,i)=>s*u[i]/scale);
    let l=.5,t=1,hi=1.25;
    for(let i=0;i<48;i++){
      const value=sign*field.evaluate(t*x,t*y,t*z,g,true);
      const slope=sign*(x*g[0]+y*g[1]+z*g[2]);
      if(!(slope>0&&Number.isFinite(slope)))break;
      if(Math.abs(value)<level*1e-11){
        const length=Math.hypot(...g);
        if(!Number.isFinite(length))break;
        vertices.push(center[0]+t*x,center[1]+t*y,center[2]+t*z);
        for(const d of g)normals.push(d/length);
        return vertices.length/3-1;
      }
      if(value>0)hi=t;else l=t;
      const next=t-value/slope;
      t=l<next&&next<hi?next:(l+hi)/2;
    }
    valid=false;
    return -1;
  });
  if(valid)return {mesh:{vertices,normals,indices},center,width:h.map(x=>1.25*x)};
}

export function localWell(e:Equation,r:number,n:number,hint?:Q[]){
  const m=e.degree-(hint?2:0);
  if(e.frame||m%2||m<4||m>12||e.terms.length>128||e.terms.some(t=>t.coefficient.length>256)||
    !Number.isInteger(n)||n<8||n>96)return;
  try{
    const c=hint??centre(e);
    if(c)return validate(e,c,m,r,n);
  }catch{/* No enclosure was proved. Continue with the regular preview. */}
}
