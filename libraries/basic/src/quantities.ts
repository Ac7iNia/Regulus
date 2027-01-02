import type {GeometryValue,KernelPort,ScalarValue as Q} from '@projective3d/contracts';
import {readBinary,type Expr} from './expressions.ts';
import {ball,ballBinary,decimalBall,precisionLimit,scalarReplay} from '@projective3d/library';

export class DomainError extends Error{}
// Only a computed zero is eligible for an independent higher-precision
// replay. A symbolic zero divisor must fail without a numeric fallback.
export class RoundedZero extends DomainError{}
export class FieldLimit extends Error{}
type Real={exact:string;approximation:number|null};
const cache=new WeakMap<KernelPort,Map<string,Real>>();
const rational=/^-?\d+(?:\/\d+)?$/;
export function numberOf(v:Q){
  if(v.approximation===null||!Number.isFinite(v.approximation))throw new Error('数值超出显示范围');
  return v.approximation;
}
function approximate(approximation:number,dimension=0):Q{
  if(!Number.isFinite(approximation))throw new DomainError('表达式在当前实数范围无定义或数值溢出');
  return {approximation,dimension};
}
function scaledPi(real:Real,dimension=0):Q{
  if(real.exact==='0')return {...real,dimension};
  return {...approximate(numberOf({...real,dimension})*Math.PI,dimension),piFactor:real.exact};
}
export function scalarOf(value:GeometryValue):Q{
  if(value.scalar)return value.scalar;
  const m=value.measure;
  if(m&&m.value[1]==='0')return {exact:m.value[0],dimension:m.dimension,approximation:m.approximation};
  throw new Error('需要实标量');
}
function factor(q:Q){return q.piFactor??(q.exact==='0'?'0':undefined);}

// Both digit strings truncate below the true value after 39 decimal
// places. Add their tail bounds with outward rounding.
const truncated=(s:string)=>ballBinary('+',decimalBall(s,'dd'),ball(0,1e-38,'dd'));
const pi=truncated('3.141592653589793238462643383279502884197');
const euler=truncated('2.718281828459045235360287471352662497757');
// Never put binary64 approximations of algebraic roots in a DD register.
// Retain the symbolic pi multiple for the existing exact identity rules.
export function extendedConstant(v:Q,e=false){
  const source=v.piFactor??v.exact;
  if(e)return ball({...euler.mid},euler.radius,'dd');
  if(!source||!rational.test(source))throw new RangeError('此输入缺少可重算的高精度表示');
  const value=decimalBall(source,'dd');
  return v.piFactor?ballBinary('*',value,pi):value;
}

export function quantities(kernel:KernelPort,inputs:readonly GeometryValue[],allowDistanceRetry=false){
  let pool=cache.get(kernel);
  if(!pool){pool=new Map();cache.set(kernel,pool);}
  // Request the selected real embedding, not its display approximation.
  // A replay requests the full precision supported by the kernel. Exact
  // pi and cosine identities are still decided by the quantity operators.
  function sourceSlot(v:Q,wide:ReturnType<typeof scalarReplay>,bits=1024){
    const source=v.piFactor??v.exact??v.angleCosine?.exact;
    if(!source)throw new RangeError('高精度重算缺少精确来源');
    const slot=source.length<=2049&&rational.test(source)?wide.literal(source):
      wide.embedding(kernel.evaluate({protocolVersion:1,op:'real-interval',source,bits}),bits);
    if(v.piFactor)return wide.binary('*',slot,wide.literal('pi'));
    return v.exact===undefined?wide.unary('acos',slot):slot;
  }
  function enclosedConstant(v:Q){
    const source=v.piFactor??v.exact;
    if(source&&source.length<=1024&&rational.test(source))return extendedConstant(v);
    const replay=scalarReplay();
    return replay.value(sourceSlot(v,replay,192));
  }
  function real(source:string):Real{
    const known=pool!.get(source);
    if(known)return known;
    const result=kernel.evaluate({protocolVersion:1,op:'real',source});
    if(result.status!=='exact'){
      const reason='reason'in result?result.reason:'';
      if(/division by zero|zero denominator/.test(reason))throw new DomainError('除数不能为零');
      if(/negative/.test(reason))throw new DomainError('实数平方根要求非负输入');
      if(precisionLimit(result))throw new FieldLimit('超出精确实数运算范围');
      throw new Error('超出精确实数运算范围');
    }
    const v=result.value as Real;
    if(source.length+v.exact.length>8192)return v;
    if(pool!.size>1024)pool!.clear();
    pool!.set(source,v);
    return v;
  }
  const exact=(source:string,dimension=0):Q=>{
    // These canonical small integers and their operations are exactly
    // representable by binary64. Keep the exact decimal, never round a
    // radical or an approximate input into the integer path.
    if(source.length<=15&&/^(?:0|-?[1-9]\d*)$/.test(source))return {exact:source,approximation:Number(source),dimension};
    return {...real(source),dimension};
  };
  const points=new Map<number,Q[]>();
  function coordinates(index:number):Q[]{
    const known=points.get(index);
    if(known)return known;
    const p=inputs[index];
    if(p.vector){
      const {components,dimension}=p.vector;
      const result=components.map(z=>{
        if(typeof z==='string')return exact(z,dimension);
        if(z[1]!=='0')throw new DomainError('实数公式需要实向量');
        return exact(z[0],dimension);
      });
      points.set(index,result);return result;
    }
    if(p.previewVector||p.previewPoint){
      const xyz=(p.previewVector??p.previewPoint!).map(x=>approximate(x,p.previewVectorDimension??1));
      points.set(index,xyz);
      return xyz;
    }
    if(!p.coordinates)throw new Error('需要有限实点');
    const result=kernel.evaluate({protocolVersion:1,op:'affine-real',point:p.coordinates});
    if(result.status!=='exact')throw new Error('坐标和距离需要有限实点');
    const xyz=(result.value as string[]).map(x=>exact(x,1));
    points.set(index,xyz);return xyz;
  }
  function binary(op:string,a:Q,b:Q):Q{
    if(!['+','-','*','/'].includes(op))throw new DomainError('此运算要求实数表达式');
    const sum=op==='+'||op==='-';
    if(sum&&a.dimension!==b.dimension&&a.exact!=='0'&&b.exact!=='0')throw new DomainError('加减两项的量纲须一致');
    const dim=sum?(a.exact==='0'?b.dimension:a.dimension):a.dimension+(op==='*'?b.dimension:-b.dimension);
    if(Math.abs(dim)>1024)throw new Error('量纲指数过大');
    if(op==='/'&&b.exact==='0')throw new DomainError('除数不能为零');
    const combine=(x:string,y:string)=>'('+x+')'+op+'('+y+')';
    if(a.exact!==undefined&&b.exact!==undefined){
      if(a.exact.length<=16&&b.exact.length<=16&&/^-?\d+$/.test(a.exact)&&/^-?\d+$/.test(b.exact)){
        const x=Number(a.exact),y=Number(b.exact);
        if(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&(op!=='/'||x%y===0)){
          const n=op==='+'?x+y:op==='-'?x-y:op==='*'?x*y:x/y;
          if(Number.isSafeInteger(n))return {exact:String(n),dimension:dim,approximation:n||0};
        }
      }
      return exact(combine(a.exact,b.exact),dim);
    }
    const x=factor(a),y=factor(b);
    if(sum&&x&&y)return scaledPi(real(combine(x,y)),dim);
    if(op==='*'&&a.exact&&b.piFactor)return scaledPi(real(combine(a.exact,b.piFactor)),dim);
    if(!sum&&a.piFactor&&b.exact)return scaledPi(real(combine(a.piFactor,b.exact)),dim);
    if(op==='/'&&x&&b.piFactor)return exact(combine(x,b.piFactor),dim);
    const l=numberOf(a),r=numberOf(b);
    if(op==='/'&&!r)throw new RoundedZero('当前除数为零或精度不足');
    return approximate(op==='+'?l+r:op==='-'?l-r:op==='*'?l*r:l/r,dim);
  }
  function power(a:Q,n:number):Q{
    const dim=a.dimension*n;
    if(Math.abs(dim)>1024)throw new Error('量纲指数过大');
    if(n===1)return a;
    if(n<=0&&(a.exact==='0'||!a.exact&&a.approximation===0))throw new DomainError('零的非正次幂未定义');
    if(!a.exact)return approximate(numberOf(a)**n,dim);
    return exact((n<0?'1/':'')+'(('+a.exact+')^'+Math.abs(n)+')',dim);
  }
  function unary(op:string,v:Q):Q{
    if(op==='+')return v;
    if(op==='-')return binary('*',exact('-1'),v);
    if(op==='abs')return v.exact?exact('sqrt(('+v.exact+')^2)',v.dimension):approximate(Math.abs(numberOf(v)),v.dimension);
    if(op==='sqrt'){
      if(v.dimension%2)throw new DomainError('平方根要求偶数量纲');
      return v.exact?exact('sqrt('+v.exact+')',v.dimension/2):approximate(Math.sqrt(numberOf(v)),v.dimension/2);
    }
    if(v.dimension)throw new DomainError('函数参数须无量纲');
    if(/^(?:sinh|cosh|tanh|asin|acos|atan|asinh|acosh|atanh)$/.test(op)){
      const y=Math[op as 'sinh'](numberOf(v));
      if(!Number.isFinite(y))throw new DomainError('函数超出实数定义域或数值范围');
      return approximate(y);
    }
    const cosine=v.angleCosine;
    if(cosine&&['cos','sin','tan'].includes(op)){
      if(op==='cos')return cosine;
      if(op==='tan'&&cosine.exact==='0')throw new DomainError('正切在此角度无定义');
      const sine=unary('sqrt',binary('-',exact('1'),power(cosine,2)));
      return op==='sin'?sine:binary('/',sine,cosine);
    }
    // Recognize quarter turns from rational multiples of pi, never by a
    // tolerance test on a rounded angle. In particular tan(pi/2) is undefined.
    const multiple=factor(v);
    if(multiple&&rational.test(multiple)&&['sin','cos','tan'].includes(op)){
      const [p,q=1n]=multiple.split('/').map(BigInt);
      if(2n*p%q===0n){
        const k=Number((2n*p/q%4n+4n)%4n);
        if(op==='tan'&&k%2)throw new DomainError('正切在此角度无定义');
        return exact(String(op==='tan'?0:[0,1,0,-1][(k+(op==='cos'?1:0))%4]));
      }
    }
    const x=numberOf(v);
    if((op==='log'||op==='ln')&&x<=0)throw new DomainError('实对数要求正数');
    if(op==='exp'&&v.exact==='0')return exact('1');
    if((op==='log'||op==='ln')&&v.exact==='1')return exact('0');
    return approximate(op==='sin'?Math.sin(x):op==='cos'?Math.cos(x):op==='tan'?Math.tan(x):op==='exp'?Math.exp(x):Math.log(x));
  }
  const segments=new Map<number,Q>();
  function segmentLength(index:number):Q{
    const known=segments.get(index);
    if(known)return known;
    const seg=inputs[index];
    if(seg.kind!=='segment')throw new DomainError('线段缺少有效端点');
    if(seg.approximate&&seg.previewBasis?.length===2){
      const [a,b]=seg.previewBasis;
      const value=approximate(Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]),1);
      segments.set(index,value);return value;
    }
    if(seg.points.length!==2)throw new DomainError('线段缺少有效端点');
    const coords=(point:GeometryValue['points'][number])=>{
      const result=kernel.evaluate({protocolVersion:1,op:'affine-real',point});
      if(result.status!=='exact')throw new Error('坐标和距离需要有限实点');
      return (result.value as string[]).map(x=>exact(x,1));
    };
    const p=coords(seg.points[0]),q=coords(seg.points[1]);
    const value=unary('sqrt',p.map((x,i)=>power(binary('-',x,q[i]),2)).reduce((l,r)=>binary('+',l,r)));
    segments.set(index,value);return value;
  }
  function distance(a:number,b:number){
    const p=coordinates(a),q=coordinates(b);
    try{return unary('sqrt',p.map((x,i)=>power(binary('-',x,q[i]),2)).reduce((l,r)=>binary('+',l,r)));}
    catch(error){
      if(!(error instanceof FieldLimit)||inputs[a].kind!=='point'||inputs[b].kind!=='point')throw error;
      if(!allowDistanceRetry&&!inputs[a].previewCarrierId&&!inputs[b].previewCarrierId)throw error;
      return approximate(Math.hypot(...p.map((x,i)=>numberOf(x)-numberOf(q[i]))),1);
    }
  }
  function evalNode(e:Expr):Q{
    switch(e.op){
      case 'local':throw new Error('缺少局部参数');
      case 'literal':return e.text==='e'?approximate(Math.E):e.text==='pi'?scaledPi(real('1')):exact(e.text);
      case 'input':return inputs[e.index].kind==='segment'?segmentLength(e.index):scalarOf(inputs[e.index]);
      case 'coordinate':return coordinates(e.index)[e.axis];
      case 'distance':return distance(e.a,e.b);
      case 'power':return power(evalNode(e.a),e.exponent);
      case 'unary':return unary(e.operator,evalNode(e.a));
      case 'binary':return readBinary(e,evalNode,binary);
    }
  }
  function slider([a,b,step]:Q[],tick:number){
    const width=binary('-',b,a);
    const increment=step??binary('/',width,exact('360'));
    const values=[a,b,increment],pi=values.some(v=>v.piFactor);
    const units=values.map(v=>pi?factor(v):v.exact);
    if(!units.every(u=>u&&rational.test(u)))throw new DomainError('滑动条须统一使用有理数或 pi 的有理倍数');
    if(units[2]==='0'||units[2]!.startsWith('-'))throw new DomainError('步长须大于零');
    const ratio=binary('/',width,increment).exact;
    if(!ratio||!rational.test(ratio)||ratio.startsWith('-')||ratio==='0')throw new DomainError('上限须大于下限');
    const [n,d=1n]=ratio.split('/').map(BigInt);
    const ticks=Number(n/d);
    if(ticks<1||ticks>100000)throw new DomainError('滑动条需要 1 到 100000 个步进');
    if(!Number.isSafeInteger(tick)||tick<0||tick>ticks)throw new DomainError('滑动条位置超出范围');
    const scalar=binary('+',a,binary('*',increment,exact(String(tick))));
    return {scalar,slider:{ticks,lower:units[0]!,upper:units[1]!}};
  }
  return {evalNode,distance,segmentLength,slider,binary,unary,power,enclosedConstant,sourceSlot};
}
