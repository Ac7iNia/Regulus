import {Ring,leading} from '../ideal.ts';
import {fraction,literal,plus,times,type Polynomial as P,type Rational as Q} from '../polynomial.ts';
import {compare,divide,negate,zero as qZero} from '../roots.ts';
import {squareRoot} from '../section-elimination.ts';
import type {NumericBall as B} from '../numeric/ball.ts';
import type {DD} from '../numeric/dd.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import type {ChartTransition} from './atlas.ts';
import type {FlowChart} from './flow-types.ts';
import {FlowTape} from './flows-tape.ts';

// A DD word pair denotes its exact dyadic sum, except when the tape
// explicitly records the original decimal/rational expression.
const word=new Float64Array(1),bits=new BigUint64Array(word.buffer);
function dyadic(x:number):Q{
  if(x===0)return fraction(0n);
  if(!Number.isFinite(x))throw new RangeError('坐标图常数无效');
  // log2 can round up just below a power of two. Decode the stored
  // significand, with no implicit leading bit on subnormal inputs.
  word[0]=Math.abs(x);
  const code=bits[0]>>52n,mantissa=bits[0]&((1n<<52n)-1n);
  const exponent=(code||1n)-1075n,n=(x<0?-1n:1n)*(code?(1n<<52n)|mantissa:mantissa);
  return exponent<0n?fraction(n,1n<<-exponent):fraction(n<<exponent);
}
function rational(x:string):Q{
  const [s,e='0']=x.split(/[eE]/);
  if(x.length>1024||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(x)||Math.abs(Number(e))>1024)
    throw new RangeError('图集恒等式需要有理常数');
  const power=10n**BigInt(Math.abs(Number(e)));
  return times(literal(s),Number(e)<0?fraction(1n,power):fraction(power));
}
function source(x:string):Q{
  const [a,b='1',...extra]=x.split('/');
  if(extra.length)throw new RangeError('有理常数无效');
  const [n,d]=rational(b);
  return times(rational(a),fraction(d,n));
}

type F={num:P;den:P};
type Bounds=[Q,Q];
const min=(a:Q,b:Q)=>compare(a,b)<0n?a:b;
const max=(a:Q,b:Q)=>compare(a,b)>0n?a:b;
// Truncated lower bounds, so even a branch decision at the last bit
// can only exclude a valid overlap, never include a critical point.
const piLower=literal('3.14159265358979323846264338327950288419716939937510');
const halfPiLower=times(piLower,fraction(1n,2n));
const inverses=new Set(['asin','acos','atan','asinh','acosh','atanh']);

// Evaluate a sparse polynomial on the exact dyadic endpoints of a box.
// Keeping powers together is essential: [-a,a]^2 starts at zero, not -a².
// The result is only used for a sign proof, never for sampling the curve.
function bounds(p:P,x:readonly B[]):Bounds{
  if(p.size>128)throw new RangeError('换图符号检查超出预算');
  const span=x.map(v=>{
    if(v.estimate||!(v.radius>=0))throw new RangeError('换图符号检查需要严格区间');
    const c=plus(dyadic(v.mid.hi),dyadic(v.mid.lo)),r=dyadic(v.radius);
    return [plus(c,negate(r)),plus(c,r)];
  });
  const checked=(q:Q)=>{
    if(q.some(v=>v.toString(2).length>16384))throw new RangeError('换图有理区间超过位长预算');
    return q;
  };
  const power=([u,v]:Q,k:number)=>checked([u**BigInt(k),v**BigInt(k)]);
  let low=qZero,high=qZero;
  for(const {powers,value} of p.values()){
    let a=value,b=value;
    for(let i=0;i<powers.length;i++){
      const k=powers[i];
      if(!k)continue;
      if(!span[i])throw new RangeError('无法验证复合根号分支');
      const [lo,hi]=span[i],s=power(lo,k),t=power(hi,k);
      const left=k%2===0&&lo[0]<=0n&&hi[0]>=0n?qZero:min(s,t),right=max(s,t);
      const endpoints=[times(a,left),times(b,left),times(a,right),times(b,right)];
      a=checked(endpoints.reduce(min));b=checked(endpoints.reduce(max));
    }
    low=checked(plus(low,a));high=checked(plus(high,b));
  }
  return [low,high];
}

// Recover a perfect polynomial square by leading terms. Each remainder
// determines the next term uniquely. Accept only a zero exact remainder.
function rootPolynomial(ring:Ring,p:P){
  if(!p.size)return;
  const {powers,value}=leading(p),q=squareRoot(value);
  if(!q||powers.some(k=>k%2))return;
  const head=powers.map(k=>k/2);
  let r=ring.term(head,q);
  for(let k=0;k<32;k++){
    const rest=ring.sub(p,ring.mul(r,r));
    if(!rest.size)return r;
    const item=leading(rest),exps=item.powers.map((d,i)=>d-head[i]);
    if(exps.some(d=>d<0))return;
    r=ring.sum(r,ring.term(exps,divide(item.value,plus(q,q))));
  }
}

export function fractions(n:number,box?:readonly B[],divisors?:Set<P>){
  const ring=new Ring(Array.from({length:box?16:n},(_,i)=>'x'+i),'matrix'),one=ring.scalar(),zero={num:new Map(),den:one};
  const variables=ring.names.slice(0,n).map((_,i)=>({num:ring.variable(i),den:one}));
  const scalar=(q:Q):F=>({num:ring.scalar(q),den:one});
  const product=(a:P,b:P)=>a===one?b:b===one?a:ring.mul(a,b);
  function add(a:F,b:F):F{
    if(!a.num.size)return b;
    if(!b.num.size)return a;
    if(a.den===b.den||!ring.sub(a.den,b.den).size)return {num:ring.sum(a.num,b.num),den:a.den};
    return {num:ring.sum(product(a.num,b.den),product(b.num,a.den)),den:product(a.den,b.den)};
  }
  const neg=(a:F)=>({num:ring.scale(a.num,[-1n,1n]),den:a.den});
  const mul=(a:F,b:F):F=>!a.num.size||!b.num.size?zero:{num:product(a.num,b.num),den:product(a.den,b.den)};
  // Each new atom can satisfy a square relation in earlier atoms. Reduce
  // backwards so no rewrite reintroduces a variable already eliminated.
  // A zero remainder suffices. A nonzero remainder proves nothing.
  const squares:{axis:number;value:F}[]=[];
  function vanishes(p:P){
    for(let i=squares.length-1;p.size&&i>=0;i--){
      const {axis,value}=squares[i];
      let degree=0;
      for(const {powers} of p.values())degree=Math.max(degree,Math.floor(powers[axis]/2));
      if(!degree)continue;
      const numerator=[one],denominator=[one];
      for(let j=1;j<=degree;j++){
        numerator.push(product(numerator[j-1],value.num));
        denominator.push(product(denominator[j-1],value.den));
      }
      let rest:P=new Map();
      for(const term of p.values()){
        const powers=term.powers.slice(),k=Math.floor(powers[axis]/2);
        powers[axis]%=2;
        // Clear the same nonzero denominator from every term. The
        // original expression tape is still interval-checked for poles.
        rest=ring.sum(rest,product(ring.term(powers,term.value),product(numerator[k],denominator[degree-k])));
      }
      p=rest;
    }
    return !p.size;
  }
  const same=(a:F,b:F)=>vanishes(add(a,neg(b)).num);
  // Treat equal analytic subexpressions as the same formal variable.
  // We need no transcendence assumption: a polynomial identity valid for
  // all values of the atoms remains valid after substituting the functions.
  const atoms:{op:string;argument:F;result:F}[]=[];
  const unit={num:one,den:one};
  // A principal inverse may be simplified only on the entire switch
  // box, with strict inequalities at both ends. Unknown atom bounds
  // leave a formal expression for the ordinary identity check.
  function principal(op:string,x:F){
    if(op==='asinh'||op==='atanh')return true;
    if(!box?.length)return false;
    try{
      const [a,b]=bounds(x.num,box),[c,d]=bounds(x.den,box);
      if(c[0]<=0n&&d[0]>=0n)return false;
      const endpoints=[divide(a,c),divide(a,d),divide(b,c),divide(b,d)];
      const lo=endpoints.reduce(min),hi=endpoints.reduce(max);
      if(op==='acosh')return lo[0]>0n;
      if(op==='acos')return lo[0]>0n&&compare(hi,piLower)<0n;
      return compare(lo,negate(halfPiLower))>0n&&compare(hi,halfPiLower)<0n;
    }catch(error){
      if(!(error instanceof RangeError))throw error;
      return false;
    }
  }
  function composed(op:string,arg:F):F|undefined{
    const quotient=op==='atan'||op==='atanh';
    const outer=op==='atan'?'sin':op==='atanh'?'sinh':op.slice(1);
    for(const atom of atoms){
      const x=atom.argument,y=atom.result;
      if(inverses.has(op)&&atom.op===outer){
        if(quotient){
          const cos=atoms.find(c=>c.op===(op==='atan'?'cos':'cosh')&&same(c.argument,x));
          if(!cos||!same(mul(arg,cos.result),y))continue;
        }else if(!same(arg,y))continue;
        if(principal(op,x))return x;
        if(op==='acosh'&&principal(op,neg(x)))return neg(x);
      }
      if(!inverses.has(atom.op)||!same(arg,y))continue;
      const square=mul(x,x);
      if(atom.op==='asin'&&op==='sin'||atom.op==='acos'&&op==='cos'||
        atom.op==='asinh'&&op==='sinh'||atom.op==='acosh'&&op==='cosh')return x;
      if(atom.op==='asin'&&op==='cos'||atom.op==='acos'&&op==='sin')return elementary('sqrt',add(unit,neg(square)));
      if(atom.op==='asinh'&&op==='cosh')return elementary('sqrt',add(unit,square));
      if(atom.op==='acosh'&&op==='sinh')return elementary('sqrt',add(square,neg(unit)));
      if(atom.op==='atan'&&(op==='sin'||op==='cos')||atom.op==='atanh'&&(op==='sinh'||op==='cosh')){
        const root=elementary('sqrt',add(unit,atom.op==='atan'?square:neg(square)));
        return mul(op.startsWith('s')?x:unit,{num:root.den,den:root.num});
      }
    }
  }
  function elementary(op:string,argument:F):F{
    if(!box||!inverses.has(op)&&!['sqrt','exp','log','sin','cos','sinh','cosh','pi','e'].includes(op))
      throw new RangeError('无法验证换图函数恒等式');
    for(const atom of atoms){
      if(op===atom.op&&same(argument,atom.argument))return atom.result;
      if(op===atom.op&&['sin','cos','sinh','cosh'].includes(op)&&same(argument,neg(atom.argument)))
        return op.startsWith('s')?neg(atom.result):atom.result;
      if(op==='exp'&&atom.op==='exp'&&same(argument,neg(atom.argument)))
        return {num:atom.result.den,den:atom.result.num};
      if((op==='exp'&&atom.op==='log'||op==='log'&&atom.op==='exp')&&same(argument,atom.result))
        return atom.argument;
    }
    if(inverses.has(op)||['sin','cos','sinh','cosh'].includes(op)){
      const value=composed(op,argument);
      if(value)return value;
    }
    if(op==='sqrt'){
      // The lowered inverse tape also contains the derivative root, e.g.
      // sqrt(1-sin(u)^2). A square relation alone cannot determine its sign.
      for(const a of atoms)if(['sin','cos','sinh','cosh'].includes(a.op)&&same(argument,mul(a.result,a.result))){
        if(a.op==='cosh'||principal(a.op==='sin'?'acos':a.op==='sinh'?'acosh':'asin',a.argument))return a.result;
        if(a.op==='sinh'&&principal('acosh',neg(a.argument)))return neg(a.result);
      }
      // sqrt(p/q) = |sqrt(p*q)/q|. Determine the sign from a strict
      // enclosure at this switch, not from the approximate midpoint.
      const root=rootPolynomial(ring,product(argument.num,argument.den));
      if(root){
        const [a,b]=bounds(root,box),[c,d]=bounds(argument.den,box);
        if(a[0]>0n&&c[0]>0n||b[0]<0n&&d[0]<0n)return {num:root,den:argument.den};
        if(a[0]>0n&&d[0]<0n||b[0]<0n&&c[0]>0n)return neg({num:root,den:argument.den});
        throw new RangeError('换图根号分支无法验证');
      }
    }
    if(n+atoms.length>=ring.names.length)throw new RangeError('换图恒等式中初等函数过多');
    const axis=n+atoms.length,result={num:ring.variable(axis),den:one};
    if(op==='sqrt')squares.push({axis,value:argument});
    if(op==='cos'||op==='cosh'){
      // lowerJet emits the paired sine before the cosine, including
      // registers used only by an AD derivative.
      const sine=atoms.find(a=>a.op===(op==='cos'?'sin':'sinh')&&same(a.argument,argument));
      if(sine){
        const square=mul(sine.result,sine.result);
        squares.push({axis,value:add({num:one,den:one},op==='cos'?neg(square):square)});
      }
    }
    atoms.push({op,argument,result});
    return result;
  }
  function evaluate(program:JetProgram,coords:F[]){
    const out:F[]=[];
    for(const {op,a,b,high,low,literal} of program.registers){
      switch(op){
        case 'local':
          if(!coords[a])throw new RangeError('图集坐标维数无效');
          out.push(coords[a]);break;
        case 'constant':out.push(literal==='pi'||literal==='e'?elementary(literal,zero):
          scalar(literal===undefined?plus(dyadic(high),dyadic(low)):source(literal)));break;
        case '+':out.push(add(out[a],out[b]));break;
        case '-':out.push(add(out[a],neg(out[b])));break;
        case 'neg':out.push(neg(out[a]));break;
        case '*':out.push(mul(out[a],out[b]));break;
        case '/':
          if(vanishes(out[b].num))throw new RangeError('图集分母恒为零');
          // A later product by zero or a cancellation may erase this
          // divisor from the final denominator, never from the domain.
          divisors?.add(out[b].num);
          out.push(mul(out[a],{num:out[b].den,den:out[b].num}));break;
        default:out.push(elementary(op,out[a]));
      }
    }
    return program.results.map(i=>out[i]);
  }
  const value=(x:DD)=>scalar(plus(dyadic(x.hi),dyadic(x.lo)));
  return {variables,zero,evaluate,same,mul,add,value,ring,atoms};
}

// Resolve a comparison only if the entire box selects the same branch.
// Zero belongs to the >= side. Cross multiplication is legitimate only
// after proving a fixed nonzero denominator sign on the whole box.
export function qualityComparison(program:JetProgram,x:readonly B[],threshold:1|4){
  const divisors=new Set<P>();
  const {ring,evaluate,variables}=fractions(x.length,undefined,divisors);
  const [{num,den}]=evaluate(program,variables);
  for(const p of divisors)if(p!==den){
    const [a,b]=bounds(p,x);
    if(a[0]<=0n&&b[0]>=0n)return;
  }
  const [left,right]=bounds(den,x);
  if(left[0]<=0n&&right[0]>=0n)return;
  const sign=left[0]>0n?1n:-1n;
  const p=ring.scale(num,[sign,1n]),q=ring.scale(den,[sign,1n]);
  if(bounds(p,x)[0][0]<0n||bounds(ring.sub(q,p),x)[0][0]<0n)return;
  const gap=ring.sub(ring.scale(p,[5n,1n]),ring.scale(q,[BigInt(threshold),1n]));
  const [lo,hi]=bounds(gap,x);
  if(lo[0]>=0n)return false;
  if(hi[0]<0n)return true;
  // A translated square can straddle zero under monomial interval
  // evaluation. Remove only a positive leading coefficient.
  if(gap.size&&leading(gap).value[0]>0n&&rootPolynomial(ring,ring.monic(gap)))return false;
}

// Evaluate F and each directional derivative exactly at the initial point.
// This avoids interpreting a tiny Newton correction as proof of incidence.
export function checkInitialConstraint(f:JetProgram,initial:readonly DD[]){
  const {value,evaluate,variables,add,mul}=fractions(1),state=initial.map(value);
  // Dual numbers via substitution x + s*v and the coefficient at s=0.
  for(let k=3;k<state.length;k+=3){
    const coords=state.slice(0,3).map((x,i)=>add(x,mul(variables[0],state[k+i])));
    const [{num,den}]=evaluate(f,coords);
    if(!den.has('0')||num.has('0'))throw new RangeError('无法精确验证初值在隐式曲面上');
    if(num.has('1'))throw new RangeError('无法精确验证初值在曲面切平面内');
  }
}

// G(F(x)) = x on an open overlap proves that D F is invertible. Compare
// both the embedded points and the full metric pullback, not just lengths
// in the direction of travel. Denominator domains are checked separately
// by interval evaluation at the switch.
export function checkTransitionIdentity(a:FlowChart,b:FlowChart,edge:ChartTransition,box:readonly B[]){
  const {variables:x,zero,evaluate,same,add,mul}=fractions(a.n,box);
  const y=evaluate(edge.forward,x),back=evaluate(edge.inverse,y);
  if(x.some((v,i)=>!same(v,back[i])))throw new RangeError('换图正逆映射恒等式不成立');
  const src=evaluate(a.world,x),dst=evaluate(b.world,y);
  if(src.length!==dst.length||src.some((v,i)=>!same(v,dst[i])))throw new RangeError('换图嵌入恒等式不成立');
  const g=evaluate(a.metric,x),h=evaluate(b.metric,y);
  // Differentiate the actual map before replacing elementary expressions
  // by atoms. Differentiating the resulting polynomials would drop D sin, etc.
  const tape=new FlowTape(),map=tape.inline(edge.forward,tape.locals(a.n));
  const jac=tape.program(map.flatMap(v=>x.map((_,i)=>tape.partial(v,i))),a.n,1,'dd');
  const J=evaluate(jac,x);
  for(let i=0;i<a.n;i++)for(let j=i;j<a.n;j++){
    let entry=zero;
    for(let k=0;k<a.n;k++)for(let l=0;l<a.n;l++)
      entry=add(entry,mul(mul(J[k*a.n+i],J[l*a.n+j]),h[k*a.n+l]));
    if(!same(entry,g[i*a.n+j]))throw new RangeError('换图度量恒等式不成立');
  }
}
