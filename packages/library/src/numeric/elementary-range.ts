// Non-hot scalar verification. A binary64 is an exact multiple of 2^-1074.
// Keep a further 206 fractional bits for range reduction (including the
// largest finite angles), square roots, directed divisions and series.
export const extraBits=206n,unit=1n<<(1074n+extraBits);
type I=[bigint,bigint];
const min=(a:bigint,b:bigint)=>a<b?a:b,max=(a:bigint,b:bigint)=>a>b?a:b;
const exact=(x:bigint):I=>[x,x],one=exact(unit);
const abs=(x:bigint)=>x<0n?-x:x;
const mag=([a,b]:I)=>max(-a,b);
const plus=([a,b]:I,[c,d]:I):I=>[a+c,b+d];
const minus=([a,b]:I,[c,d]:I):I=>[a-d,b-c];
const neg=([a,b]:I):I=>[-b,-a];
const pad=([a,b]:I,r:bigint):I=>[a-r,b+r];
const times=([a,b]:I,k:bigint):I=>k>=0n?[a*k,b*k]:[b*k,a*k];
const floor=(a:bigint,b:bigint)=>a<0n?(a-b+1n)/b:a/b; // b > 0
const over=([a,b]:I,n:bigint):I=>[floor(a,n),-floor(-b,n)];
const shift=(x:I,k:bigint)=>k<0n?over(x,1n<<-k):times(x,1n<<k);
function product([a,b]:I,[c,d]:I):I{
  const x=a*c,y=a*d,z=b*c,w=b*d;
  return over([min(min(x,y),min(z,w)),max(max(x,y),max(z,w))],unit);
}
function ratio(x:I,y:I):I{
  if(y[1]<0n)return ratio(neg(x),neg(y));
  if(y[0]<=0n)throw new RangeError('函数分母区间含零或接触极点');
  return [floor(x[0]*unit,x[0]<0n?y[0]:y[1]),-floor(-x[1]*unit,x[1]<0n?y[1]:y[0])];
}
function integerRoots(a:bigint,b:bigint):I{
  if(a<0n)throw new RangeError('平方根区间含负数');
  function isqrt(z:bigint){
    if(!z)return 0n;
    let x=1n<<BigInt(Math.ceil(z.toString(2).length/2));
    for(;;){
      const y=(x+z/x)/2n;
      if(y>=x)return x;
      x=y;
    }
  }
  const u=isqrt(a),v=isqrt(b);
  return [u,v*v===b?v:v+1n];
}
const root=([a,b]:I)=>integerRoots(a*unit,b*unit);

// atan or atanh. On |z|<=1/2 the tail after degree n-2 is bounded
// by 4/3 |z|^n / n. Terminate on the enclosed power, not a float.
function odd(z:I,alternating:boolean,limit:bigint){
  if(mag(z)>unit/2n)throw new RangeError('反函数约化失败');
  const square=product(z,z),step=alternating?neg(square):square;
  let sum=z,p=z;
  for(let n=3n;n<1500n;n+=2n){
    p=product(p,step);
    if(mag(p)<=limit)return pad(sum,2n*mag(p));
    sum=plus(sum,over(p,n));
  }
  throw new RangeError('反函数级数超过预算');
}
let circle:I|undefined,logTwo:I|undefined;
// Machin's identity, evaluated lazily at the full working precision.
function halfPi(){
  return circle??=minus(times(odd(over(one,5n),true,4n),8n),times(odd(over(one,239n),true,4n),2n));
}
function ln2(){return logTwo??=times(odd(over(one,3n),false,4n),2n);}

const tolerance=(z:I,bits:bigint)=>max(4n,mag(z)>>bits);
function logPoint(x:bigint,bits:bigint){
  if(x<=0n)throw new RangeError('对数区间接触零或负数');
  const k=x>=unit/2n&&x<=2n*unit?0n:BigInt(x.toString(2).length-unit.toString(2).length);
  const y=shift(exact(x),-k),z=ratio(minus(y,one),plus(y,one));
  return plus(times(ln2(),k),times(odd(z,false,tolerance(z,bits)),2n));
}
const log=([a,b]:I,bits:bigint):I=>[logPoint(a,bits)[0],logPoint(b,bits)[1]];
function atan(z:I,bits=192n):I{
  if(z[1]<0n)return neg(atan(neg(z),bits));
  if(z[0]>unit)return minus(halfPi(),atan(ratio(one,z),bits));
  let count=0n;
  while(mag(z)>unit/2n){
    if(++count>4n)throw new RangeError('反正切约化失败');
    z=ratio(z,plus(one,root(plus(one,product(z,z)))));
  }
  return shift(odd(z,true,tolerance(z,bits)),count);
}
function reduce(x:bigint,p:I){
  // The integer only suggests a shift. Its validity follows from the
  // residual bound checked with both endpoints of the period.
  const k=floor(2n*x+p[0],2n*p[0]),z=minus(exact(x),times(p,k));
  if(mag(z)>unit)throw new RangeError('初等函数约化失败');
  return {k,z};
}
function series(z:I,trig:boolean,bits:bigint){
  // |z|<=1. Successive terms after the first are at most half the
  // preceding one. Twice the next term encloses either omitted tail.
  let even=one,odd=exact(0n),term=one;
  const limit=tolerance(z,bits);
  for(let i=1n;i<=128n;i++){
    term=over(product(term,z),i);
    if(mag(term)<=limit)return [pad(even,2n*mag(term)),pad(odd,2n*mag(term))];
    const t=trig&&(i&2n)?neg(term):term;
    if(i%2n)odd=plus(odd,t);else even=plus(even,t);
  }
  throw new RangeError('初等函数级数超过预算');
}
function exp(x:bigint,bits:bigint){
  if(x>711n*unit||x< -746n*unit)throw new RangeError('指数超出有限范围或下溢');
  const {k,z}=reduce(x,ln2()),[a,b]=series(z,false,bits);
  return shift(plus(a,b),k);
}
function trig(op:string,center:bigint,r:bigint,bits:bigint){
  const {k,z}=reduce(center,halfPi()),[c,s]=series(z,true,bits);
  const all=[s,c,neg(s),neg(c)];
  // Both sine and cosine have a global Lipschitz constant of one.
  function component(i:bigint):I{
    const [a,b]=all[Number(i&3n)];
    return [max(-unit,a-r),min(unit,b+r)];
  }
  return op==='sin'?component(k):op==='cos'?component(k+1n):ratio(component(k),component(k+1n));
}

function point(op:string,x:bigint,bits:bigint):I{
  const a=exact(x),sign=x<0n?-1n:1n;
  switch(op){
    case '+':return a;
    case '-':return neg(a);
    case 'abs':return exact(abs(x));
    case 'sqrt':return root(a);
    case 'exp':return exp(x,bits);
    case 'log':case 'ln':return logPoint(x,bits);
    case 'sinh':return over(minus(exp(x,bits),exp(-x,bits)),2n);
    case 'cosh':return over(plus(exp(x,bits),exp(-x,bits)),2n);
    case 'tanh':{
      // e > 2 implies 1 - tanh(x) < 2^-699 for x >= 350.
      if(abs(x)>=350n*unit)return times([unit-(unit>>699n),unit],sign);
      const z=exp(-2n*abs(x),bits);
      return times(ratio(minus(one,z),plus(one,z)),sign);
    }
    case 'atan':return atan(a,bits);
    case 'asin':case 'acos':{
      if(abs(x)===unit)return times(halfPi(),op==='asin'?sign:1n-sign);
      const angle=times(atan(ratio(a,plus(one,root(minus(one,product(a,a))))),bits),2n);
      return op==='asin'?angle:minus(halfPi(),angle);
    }
    case 'asinh':return times(log(plus(exact(abs(x)),root(plus(one,product(a,a)))),bits),sign);
    case 'acosh':
      if(x<unit)throw new RangeError('反双曲余弦区间越界');
      return log(plus(a,root(minus(product(a,a),one))),bits);
    case 'atanh':
      if(abs(x)>=unit)throw new RangeError('反双曲正切区间越界');
      return over(log(ratio(plus(one,a),minus(one,a)),bits),2n);
    default:throw new RangeError('不支持的初等函数');
  }
}

/** Inputs in binary64 subnormal units, result in finer fixed-point units. */
export function elementaryRange(op:string,center:bigint,radius:bigint):I{
  const x=center<<extraBits,r=radius<<extraBits;
  return apply(op,[x-r,x+r],192n);
}
function apply(op:string,[lo,hi]:I,bits:bigint):I{
  const center=(hi+lo)>>1n;
  if(op==='sin'||op==='cos'||op==='tan')return trig(op,center,hi-center,bits);
  const a=point(op,lo,bits);
  if(lo===hi)return a;
  // Each remaining operation is monotone on its domain or has only
  // one possible interior extremum, at the origin.
  const b=point(op,hi,bits);
  const lower=(op==='abs'||op==='cosh')&&lo<=0n&&hi>=0n?point(op,0n,bits)[0]:min(a[0],b[0]);
  return [lower,max(a[1],b[1])];
}

// Exact operands enter once. A caller may ask for a rounded image at
// any node, but subsequent operations read the original integer endpoints.
export function fixedReplay<T>(convert:(bounds:I)=>T){
  const slots:I[]=[],limit=1n<<4096n;
  const load=(i:number)=>{
    if(!Number.isSafeInteger(i)||!slots[i])throw new RangeError('高精度表达式寄存器无效');
    return slots[i];
  };
  function keep(x:I){
    if(slots.length>=2048||mag(x)>limit)throw new RangeError('高精度表达式超过预算');
    return slots.push(x)-1;
  }
  function power(x:I,n:number){
    if(!Number.isSafeInteger(n)||n<=0&&x[0]<=0n&&x[1]>=0n)throw new RangeError('高精度幂的定义域无效');
    if(n<0)x=ratio(one,x);
    let y=one;
    for(let k=Math.abs(n);k;k=Math.floor(k/2)){
      if(k%2)y=product(y,x);
      if(k>=2)x=product(x,x);
      if(mag(x)>limit||mag(y)>limit)throw new RangeError('高精度幂超过位长预算');
    }
    return keep(y);
  }
  return {
    literal(text:string){
      if(text==='pi')return keep(times(halfPi(),2n));
      if(text==='e')return keep(exp(unit,384n));
      if(text.length>2049||!/^[-+]?\d+(?:\/\d+)?$/.test(text))throw new RangeError('高精度重算需要精确有理输入');
      const [p,q=1n]=text.split('/').map(BigInt);
      if(!q)throw new RangeError('分母为零');
      return keep(over(exact(p*unit),q));
    },
    unary:(op:string,a:number)=>keep(apply(op,load(a),384n)),
    power:(a:number,n:number)=>power(load(a),n),
    binary(op:string,a:number,b:number){
      const x=load(a),y=load(b);
      if(op==='+')return keep(plus(x,y));
      if(op==='-')return keep(minus(x,y));
      if(op==='*')return keep(product(x,y));
      if(op==='/')return keep(ratio(x,y));
      throw new RangeError('不支持的高精度运算');
    },
    value:(a:number)=>convert(load(a)),
  };
}

/** A principal argument is coordinatewise monotone when the other
 * coordinate is fixed and no branch cut or origin lies in the box. */
export function planarRange(angle:boolean,cx:bigint,rx:bigint,cy:bigint,ry:bigint):I{
  if(!angle){
    const sum=(a:bigint,b:bigint)=>(a*a+b*b)<<(2n*extraBits);
    return integerRoots(sum(max(0n,abs(cx)-rx),max(0n,abs(cy)-ry)),sum(abs(cx)+rx,abs(cy)+ry));
  }
  if(abs(cx)<=rx&&abs(cy)<=ry)throw new RangeError('方向区间包含零向量');
  if(cx<rx&&cy<ry&&cy>=-ry)throw new RangeError('方向区间接触负实轴分支切口');
  const range:I[]=[];
  for(const x of [cx-rx,cx+rx])for(const y of [cy-ry,cy+ry]){
    const sign=y<0n?-1n:1n;
    if(!x)range.push(times(halfPi(),sign));
    else{
      const argument=atan(ratio(exact(y),exact(x)));
      range.push(x<0n?plus(argument,times(halfPi(),2n*sign)):argument);
    }
  }
  return [range.map(a=>a[0]).reduce(min),range.map(a=>a[1]).reduce(max)];
}
