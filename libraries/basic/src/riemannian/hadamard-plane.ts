import type {MetricValue} from '@projective3d/contracts';
import {fraction,times,univariate as U,type Rational} from '@projective3d/library';
import {chartProgram} from './program.ts';

type Poly=Rational[];
type Function1={n:Poly,d:Poly};
const negative=fraction(-1n);
const derivative=(p:Poly)=>p.slice(1).map((x,i)=>times(x,fraction(BigInt(i+1))));
const difference=(x:Poly,y:Poly)=>U.add(x,U.scale(y,negative));

// Strict Cauchy bound. In particular neither endpoint is a root, including
// the case in which a repeated real root would not change the sign.
function noRealZeros(p:Poly){
  if(p.length<2)return p.length===1;
  const lead=p.at(-1)!;
  let bound=2n;
  for(const x of p){
    const [n,d]=U.divide(x,lead),b=(n<0n?-n:n)/d+2n;
    if(b>bound)bound=b;
  }
  return !U.rootTest(p)([fraction(-bound),fraction(bound)]);
}

// With the correct sign at infinity, negativity is possible iff a real
// root has odd multiplicity. Separate the multiplicity layers exactly.
function nonnegative({n,d}:Function1){
  if(!n.length)return true;
  if(n.length%2===0||n.at(-1)![0]*d[0][0]<0n)return false;
  let repeated=U.common(n,derivative(n)),distinct=U.quotient(n,repeated);
  for(let k=1;distinct.length>1;k++){
    if(k>=n.length)throw new RangeError('曲率重根分解失败');
    const rest=U.common(distinct,repeated);
    if(k%2===1&&!noRealZeros(U.quotient(distinct,rest)))return false;
    distinct=rest;
    repeated=U.quotient(repeated,rest);
  }
  return true;
}

function reduced(n:Poly,d:Poly=[U.one]):Function1{
  if(!d.length)throw new RangeError('度量分母恒为零');
  if(!n.length)return {n:[],d:[U.one]};
  if(d.length>1){
    const gcd=U.common(n,d);
    if(gcd.length>1){n=U.quotient(n,gcd);d=U.quotient(d,gcd);}
  }
  const factor=U.divide(U.one,d.at(-1)!);
  n=U.scale(n,factor);d=U.scale(d,factor);
  if([...n,...d].some(q=>q.some(v=>v.toString(2).length>1024)))
    throw new RangeError('实轴有理函数系数过大');
  return {n,d};
}
const neg=(x:Function1)=>({n:U.scale(x.n,negative),d:x.d});
const sum=(x:Function1,y:Function1)=>reduced(U.add(U.product(x.n,y.d),U.product(y.n,x.d)),U.product(x.d,y.d));
const product=(x:Function1,y:Function1)=>reduced(U.product(x.n,y.n),U.product(x.d,y.d));
const diff=({n,d}:Function1)=>reduced(difference(U.product(derivative(n),d),U.product(n,derivative(d))),U.product(d,d));
const positive=({n,d}:Function1)=>n.length>0&&n[0][0]*d[0][0]>0n&&noRealZeros(n);
const growth=({n,d}:Function1)=>n.length-d.length;

// Read every original register, including operands that later disappear
// from the reduced quotient. A pole anywhere on R prevents certification.
function metricFunctions(g:MetricValue){
  if(!g.expressions||g.lattice||g.exactLattice)return;
  const {registers,results}=chartProgram(g.expressions,2,2,g.mode);
  if(registers.length>128||results.length!==3)return;
  let axis:number|undefined;
  const tape:Function1[]=[];
  for(const {op,a,b,literal,high,low} of registers){
    const x=tape[a],y=tape[b];
    let p:Function1;
    switch(op){
      case 'local':
        if((a!==0&&a!==1)||(axis!==undefined&&axis!==a))return;
        axis=a;p=reduced([U.zero,U.one]);break;
      case 'constant':{
        if(literal===undefined){
          if(high!==1||low!==0)return;
          p=reduced([U.one]);break;
        }
        if(literal.length>256||!/^\d*\.?\d+$/.test(literal))return;
        const [whole,decimal='']=literal.split('.');
        p=reduced(U.trim([fraction(BigInt(whole+decimal),10n**BigInt(decimal.length))]));break;
      }
      case 'neg':p=neg(x);break;
      case '+':p=sum(x,y);break;
      case '-':p=sum(x,neg(y));break;
      case '*':p=product(x,y);break;
      case '/':
        if(!noRealZeros(y.n))return;
        p=reduced(U.product(x.n,y.d),U.product(x.d,y.n));break;
      default:return;
    }
    tape.push(p);
  }
  const [e,f,h]=results.map(i=>tape[i]);
  return axis===1?{axis,e:h,f,h:e}:{axis:0,e,f,h};
}

export const wholeChart=(g:MetricValue)=>g.dimension===2&&g.signature==='riemannian'&&g.source==='custom'&&
  g.bounds===undefined&&g.carrier===undefined&&g.carrierId===undefined&&g.baseId===undefined&&
  g.transitions===undefined&&g.exactSphereRadius===undefined&&g.charts?.length===1&&g.charts[0]===g.chartId;

// D=EH-F². The global triangular change X'=sqrt(D/H), Y=y+integral(F/H)
// gives dX²+H(x(X))dY². Growth >= -2 makes the X integral diverge at
// both ends. A finite-length escape would then have bounded X, where H
// is bounded below by a positive constant, so Y cannot escape either.
// K = -(2 H'' D - H' D')/(4 D²). On the complete simply connected plane
// K<=0 implies a unique minimizing geodesic by Cartan-Hadamard.
export function completePlane(g:MetricValue){
  if(!wholeChart(g))return;
  try{
    const data=metricFunctions(g);
    if(!data)return;
    const {axis,e,f,h}=data;
    if(!positive(h))return;
    const d=sum(product(e,h),neg(product(f,f)));
    if(!positive(d)||growth(d)-growth(h)<-2)return;
    const first=diff(h),second=diff(first);
    if(!nonnegative(sum(product(sum(second,second),d),neg(product(first,diff(d))))))return;
    const polynomial=e.d.length===1&&f.d.length===1&&h.d.length===1?{e:e.n,f:f.n,h:h.n}:undefined;
    return {axis,polynomial};
  }catch{/* Outside the bounded exact rational arithmetic budget. */}
}
