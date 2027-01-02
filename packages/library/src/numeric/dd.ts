import type {NumericMode} from '@projective3d/contracts';
import {decimalParts,rationalWords,units} from './binary-source.ts';
import {elementaryRange,extraBits,planarRange,unit} from './elementary-range.ts';

export interface DD { readonly hi:number; readonly lo:number }
export interface ScalarOps<T> {
  add(out:T,a:T,b:T):void;
  sub(out:T,a:T,b:T):void;
  mul(out:T,a:T,b:T):void;
  div(out:T,a:T,b:T):void;
  unary(out:T,op:string,a:T):void;
}

// A low word lost at f64 may cause an apparent pole or inadmissible
// argument. Only arithmetic failures are eligible for a solver retry.
export class ScalarRangeError extends RangeError {}
function finite(x:number):number {
  if (!Number.isFinite(x)) throw new ScalarRangeError('数值超出有限范围');
  return x;
}
function tail(a:number,b:number,sum:number):number {
  const y=sum-a;
  return (a-(sum-y))+(b-y);
}
function split(a:number):number {
  // Scaling prevents overflow of Dekker's splitter for large finite factors.
  const scale=Math.abs(a)>2**995?2**-28:1;
  const t=a*scale,c=134217729*t;
  return (c-(c-t))/scale;
}
function productTail(a:number,b:number,product:number):number {
  const u=split(a),v=split(b),s=a-u,t=b-v;
  return (((u*v-product)+u*t)+v*s)+s*t;
}
export function twoSum(a:number,b:number):DD {
  const hi=finite(a+b);
  return {hi,lo:tail(a,b,hi)};
}
export function twoProd(a:number,b:number):DD {
  const hi=finite(a*b);
  return {hi,lo:finite(productTail(a,b,hi))};
}

// Keep the entire decimal until the rounded binary64 high word is subtracted.
// Used only for constants and input parsing, never by the integration loop.
export function dd(value:number|string,lo=0):DD {
  if (typeof value==='number') return twoSum(value,lo);
  const {p,q}=decimalParts(value),pair=rationalWords(p,q,true);
  if(p&&!pair.hi)throw new RangeError('十进制数下溢');
  return p?pair:{hi:Number(value),lo:0};
}

const HALF_PI=dd('1.570796326794896619231321691639751442');
const LN2=dd('0.693147180559945309417232121458176568');
const piPieces=[1.570796251296997,7.549789415861596e-8,5.390302529957765e-15,
  3.282002658501444e-22,8.843718637643067e-29,1.9284926139075246e-35];
const lnPieces=[0.6931470632553101,1.1730462290415744e-7,1.2346665641369166e-14,
  4.0010843359257156e-22,1.0116888331154276e-28,1.7065982531609588e-35];

const functions:Record<string,(x:number)=>number>={
  sin:Math.sin,cos:Math.cos,tan:Math.tan,exp:Math.exp,log:Math.log,ln:Math.log,sqrt:Math.sqrt,
  asin:Math.asin,acos:Math.acos,atan:Math.atan,sinh:Math.sinh,cosh:Math.cosh,tanh:Math.tanh,
  asinh:Math.asinh,acosh:Math.acosh,atanh:Math.atanh,abs:Math.abs,
};

// Outside the fast reduction/squaring range evaluate the represented
// input, including its low word, against the directed scalar enclosure.
// Check the final DD image to 98 relative bits plus one subnormal unit.
const extreme=(x:number)=>Math.abs(x)>2**450||x!==0&&Math.abs(x)<2**-320;
function extremePair(x:number,y:number){
  if(extreme(x)||extreme(y))return true;
  const a=Math.abs(x),b=Math.abs(y);
  return a!==0&&b!==0&&Math.min(a,b)<Math.max(a,b)*2**-320;
}
const lifted=(x:DD)=>units(x.hi)+units(x.lo);
function reduced([a,b]:[bigint,bigint]):DD{
  const mid=rationalWords(a+b,unit*2n,true);
  if(!mid.hi&&(a>0n||b<0n))throw new ScalarRangeError('高精度函数下溢');
  const center=lifted(mid)<<extraBits,r=((center<0n?-center:center)>>98n)+(1n<<extraBits);
  if(center-a>r||b-center>r)throw new ScalarRangeError('高精度函数区间过宽');
  return mid;
}

// ScalarOps<number> uses indices, not boxed DD values. All arithmetic allows
// output aliases. Scratch slots at the end are private to a single workspace.
export class ScalarPool implements ScalarOps<number> {
  readonly hi:Float64Array;
  readonly lo:Float64Array;
  readonly extended:boolean;
  private readonly temp:number;
  constructor(size:number,mode:NumericMode='dd') {
    this.extended=mode==='dd';
    this.temp=size;
    this.hi=new Float64Array(size+24);
    this.lo=new Float64Array(size+24);
  }
  set(i:number,x:number,l=0) {
    this.hi[i]=finite(x);
    this.lo[i]=this.extended?finite(l):0;
  }
  copy(i:number,j:number) { this.set(i,this.hi[j],this.lo[j]); }
  load(i:number,x:DD) { this.set(i,x.hi,x.lo); }
  read(i:number):DD { return {hi:this.hi[i],lo:this.lo[i]}; }
  neg(i:number,j:number) { this.set(i,-this.hi[j],-this.lo[j]); }
  private normalize(i:number,x:number,y:number) {
    const s=x+y;
    this.set(i,s,tail(x,y,s));
  }
  private sum(i:number,j:number,x:number,y:number) {
    const a=this.hi[j],b=this.lo[j],s=a+x;
    if (!this.extended) { this.set(i,s);return; }
    const u=b+y,v=tail(a,x,s)+u,h=s+v;
    this.normalize(i,h,tail(s,v,h)+tail(b,y,u));
  }
  add(i:number,j:number,k:number) { this.sum(i,j,this.hi[k],this.lo[k]); }
  sub(i:number,j:number,k:number) { this.sum(i,j,-this.hi[k],-this.lo[k]); }
  scale(i:number,j:number,x:number,y=0) {
    const a=this.hi[j],b=this.lo[j],p=a*x;
    if (!this.extended) { this.set(i,p);return; }
    if (!p&&a&&x) throw new RangeError('乘积下溢');
    this.normalize(i,p,(productTail(a,x,p)+(a*y+b*x))+b*y);
  }
  mul(i:number,j:number,k:number) { this.scale(i,j,this.hi[k],this.lo[k]); }
  div(i:number,j:number,k:number) {
    const d=this.hi[k];
    if (!d) throw new ScalarRangeError('分母为零, 无法求值');
    const q=finite(this.hi[j]/d);
    if (!this.extended) { this.set(i,q);return; }
    const s=this.temp+22;
    this.scale(s,k,q);
    this.sub(s,j,s);
    const r=this.hi[s]/d;
    this.scale(s+1,k,r);
    this.sub(s,s,s+1);
    this.normalize(i,q,r+this.hi[s]/d);
  }
  private sqrt(i:number,a:number) {
    const x=this.hi[a],t=this.temp+19;
    if (x<0) throw new RangeError('根式的被开方数不能为负');
    if (!x) { this.set(i,0);return; }
    const y=Math.sqrt(x);
    this.set(t,y);
    this.mul(t,t,t);
    this.sub(t,a,t);
    this.normalize(i,y,this.hi[t]/(2*y));
  }
  private reduce(i:number,a:number,n:number,chunks:readonly number[]) {
    this.copy(i,a);
    // Each n * chunk is exact (23-bit chunks and |n| <= 2^29).
    for (let j=0;j<chunks.length;++j) this.sum(i,i,-n*chunks[j],0);
  }
  // Scratch t+10..18. Return both sine and cosine, or sinh and cosh.
  private pair(s:number,c:number,a:number,hyperbolic=false) {
    const x=this.hi[a],t=this.temp+10;
    if (hyperbolic&&Math.abs(x)>0.75) {
      this.exp(t,a);
      this.set(t+1,1);
      this.div(t+1,t+1,t);
      this.sub(s,t,t+1);this.scale(s,s,0.5);
      this.add(c,t,t+1);this.scale(c,c,0.5);
      return;
    }
    const n=hyperbolic?0:Math.round(x/HALF_PI.hi);
    if (Math.abs(n)>2**29) throw new RangeError('角度超出高精度约化范围');
    this.reduce(t,a,n,piPieces);
    this.mul(t+1,t,t);
    if (!hyperbolic) this.neg(t+1,t+1);
    this.copy(t+2,t);this.set(t+3,1);
    this.copy(t+4,t);this.set(t+5,1);
    for (let k=2;k<=32;k+=2) {
      this.mul(t+4,t+4,t+1);this.mul(t+5,t+5,t+1);
      this.set(t+6,k*(k+1));this.div(t+4,t+4,t+6);
      this.set(t+6,k*(k-1));this.div(t+5,t+5,t+6);
      this.add(t+2,t+2,t+4);this.add(t+3,t+3,t+5);
      if (Math.abs(this.hi[t+5])<1e-34) break;
    }
    this.scale(s,t+2+(n&1),n&2?-1:1);
    this.scale(c,t+3-(n&1),(n+1)&2?-1:1);
  }
  private exp(i:number,a:number) {
    const x=this.hi[a],t=this.temp+14;
    if (x>710||x<-708) throw new RangeError('指数超出高精度范围');
    const n=Math.round(x/LN2.hi);
    this.reduce(t,a,n,lnPieces);
    this.set(t+1,1);this.set(t+2,1);
    for (let k=1;k<=32;++k) {
      this.mul(t+2,t+2,t);
      this.set(t+3,k);this.div(t+2,t+2,t+3);
      this.add(t+1,t+1,t+2);
      if (Math.abs(this.hi[t+2])<1e-34) break;
    }
    if (n===1024) this.scale(t+1,t+1,2);
    this.scale(i,t+1,2**Math.min(n,1023));
  }
  private atanhSmall(i:number,a:number) {
    const t=this.temp+12;
    this.mul(t,a,a);this.copy(t+1,a);this.copy(i,a);
    for (let k=3;k<=83;k+=2) {
      this.mul(t+1,t+1,t);this.set(t+2,k);this.div(t+3,t+1,t+2);
      this.add(i,i,t+3);
      if (Math.abs(this.hi[t+3])<1e-34*Math.abs(this.hi[i])||!this.hi[t+3]) break;
    }
  }
  private log(i:number,a:number) {
    const x=this.hi[a],t=this.temp+8;
    if (!(x>0)) throw new RangeError('对数的真数须为正');
    const k=Math.round(Math.log2(x));
    if (k<-1023) throw new RangeError('对数真数过小, 无法保证高精度');
    this.scale(t,a,2**(-k));
    this.sum(t+1,t,1,0);this.sum(t,t,-1,0);this.div(t,t,t+1);
    this.atanhSmall(t+2,t);
    this.load(t+1,LN2);this.scale(t+1,t+1,k);
    this.scale(t+2,t+2,2);this.add(i,t+1,t+2);
  }
  atan2(i:number,y:number,x:number) {
    const t=this.temp+5;
    if (!this.hi[y]&&!this.hi[x]) throw new RangeError('零向量无方向角');
    if (!this.extended) { this.set(i,Math.atan2(this.hi[y],this.hi[x]));return; }
    if(extremePair(this.hi[y],this.hi[x])){
      const arg=reduced(planarRange(true,lifted(this.read(x)),0n,lifted(this.read(y)),0n));
      if(Object.is(this.hi[y],-0)&&!this.lo[y]&&this.hi[x]<0)this.set(i,-arg.hi,-arg.lo);
      else this.load(i,arg);
      return;
    }
    this.set(t,Math.atan2(this.hi[y],this.hi[x]));
    // Two Newton rotations, using the cross/dot ratio to avoid normalizing.
    for (let j=0;j<2;++j) {
      this.pair(t+1,t+2,t);
      this.mul(t+3,y,t+2);this.mul(t+4,x,t+1);this.sub(t+3,t+3,t+4);
      this.mul(t+1,y,t+1);this.mul(t+2,x,t+2);this.add(t+2,t+1,t+2);
      this.div(t+3,t+3,t+2);this.add(t,t,t+3);
    }
    this.copy(i,t);
  }
  unary(i:number,op:string,a:number) {
    const x=this.hi[a],t=this.temp;
    if (op==='-') return this.neg(i,a);
    if (op==='+') return this.copy(i,a);
    if (!Object.hasOwn(functions,op)) throw new RangeError('不支持的初等函数');
    if (!this.extended) { this.set(i,functions[op](x));return; }
    if(extreme(x)||Math.abs(x)===1&&extreme(this.lo[a])||
      Math.abs(x)>2**28&&(op==='sin'||op==='cos'||op==='tan')||
      Math.abs(x)>708&&(op==='exp'||op==='sinh'||op==='cosh'))
      return this.load(i,reduced(elementaryRange(op,lifted(this.read(a)),0n)));
    switch (op) {
      case 'abs':return this.scale(i,a,x<0?-1:1);
      case 'sqrt':return this.sqrt(i,a);
      case 'log':case 'ln':return this.log(i,a);
      case 'exp':return this.exp(i,a);
      case 'sin':case 'cos':case 'tan':
      case 'sinh':case 'cosh':case 'tanh':
        if (op==='tanh'&&Math.abs(x)>40) return this.set(i,Math.sign(x));
        this.pair(t,t+1,a,op.length===4);
        if (op[0]==='t') return this.div(i,t,t+1);
        return this.copy(i,op[0]==='s'?t:t+1);
      case 'atan':
        this.set(t,1);return this.atan2(i,a,t);
      case 'asin':case 'acos':
        this.mul(t,a,a);this.neg(t,t);this.sum(t,t,1,0);this.sqrt(t,t);
        return op==='asin'?this.atan2(i,a,t):this.atan2(i,t,a);
      case 'atanh':
        if (Math.abs(x)<0.25) return this.atanhSmall(i,a);
        this.neg(t,a);this.sum(t,t,1,0);this.sum(t+1,a,1,0);
        this.div(t,t+1,t);this.log(i,t);return this.scale(i,i,0.5);
      case 'asinh':case 'acosh': {
        if (op==='acosh'&&(x<1||(x===1&&this.lo[a]<0))) throw new RangeError('acosh 的自变量须大于等于 1');
        this.mul(t,a,a);this.sum(t,t,op==='asinh'?1:-1,0);this.sqrt(t,t);
        if (Math.abs(x)<0.25) { this.div(t,a,t);return this.atanhSmall(i,t); }
        if (x<0) this.sub(t,t,a);
        else this.add(t,t,a);
        this.log(i,t);
        if (x<0) this.neg(i,i);
      }
    }
  }
}

// Value API for non-hot callers. Workspaces use ScalarPool directly.
const scalar=new ScalarPool(4);
function binary(op:'add'|'sub'|'mul'|'div'|'atan2',a:DD,b:DD):DD {
  scalar.load(0,a);scalar.load(1,b);scalar[op](2,0,1);return scalar.read(2);
}
export const ddAdd=(a:DD,b:DD)=>binary('add',a,b);
export const ddSub=(a:DD,b:DD)=>binary('sub',a,b);
export const ddMul=(a:DD,b:DD)=>binary('mul',a,b);
export const ddDiv=(a:DD,b:DD)=>binary('div',a,b);
export const ddAtan2=(y:DD,x:DD)=>binary('atan2',y,x);
export function ddUnary(op:string,a:DD):DD {
  scalar.load(0,a);scalar.unary(1,op,0);return scalar.read(1);
}
export const ddAbs=(x:DD)=>ddUnary('abs',x);
export const ddSqrt=(x:DD)=>ddUnary('sqrt',x);
export const ddExp=(x:DD)=>ddUnary('exp',x);
export const ddLog=(x:DD)=>ddUnary('log',x);
export const ddSin=(x:DD)=>ddUnary('sin',x);
export const ddCos=(x:DD)=>ddUnary('cos',x);
export const ddTan=(x:DD)=>ddUnary('tan',x);
export function ddHypot(a:DD,b:DD):DD {
  if(extremePair(a.hi,b.hi))return reduced(planarRange(false,lifted(a),0n,lifted(b),0n));
  const m=dd(Math.max(Math.abs(a.hi),Math.abs(b.hi)));
  if (!m.hi) return m;
  const x=ddDiv(a,m),y=ddDiv(b,m);
  return ddMul(m,ddSqrt(ddAdd(ddMul(x,x),ddMul(y,y))));
}
