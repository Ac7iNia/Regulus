import type {NumericMode} from '@projective3d/contracts';
import {ScalarPool,type DD,type ScalarOps} from './dd.ts';
export type {ScalarOps} from './dd.ts';

export type JetOrder=1|2|3;
export type JetInstruction=
  | {readonly op:'local';readonly axis:number}
  | {readonly op:'constant';readonly value:number|DD;readonly literal?:string}
  | {readonly op:'binary';readonly operator:string;readonly a:number;readonly b:number}
  | {readonly op:'unary';readonly operator:string;readonly a:number}
  | {readonly op:'power';readonly a:number;readonly exponent:number};

/** Graded lexicographic multi-indices. Coefficients are divided by alpha!
 * inside the recurrence, and multiplied back on output. */
export class JetBasis {
  readonly degree:number[]=[];
  readonly factorial:number[]=[];
  readonly products:number[][]=[];
  readonly width:number;
  constructor(dimension:number,order:JetOrder) {
    if (!Number.isInteger(dimension)||dimension<0||dimension>3||![1,2,3].includes(order))
      throw new RangeError('偏导维数或阶数无效');
    const powers:number[][]=[];
    function visit(left:number,prefix:number[]) {
      if (prefix.length===dimension) {
        if (left===0) powers.push(prefix);
        return;
      }
      for (let i=left;i>=0;--i) visit(left-i,[...prefix,i]);
    }
    for (let d=0;d<=order;++d) visit(d,[]);
    this.width=powers.length;
    for (const a of powers) {
      this.degree.push(a.reduce((s,v)=>s+v,0));
      this.factorial.push(a.reduce((s,v)=>s*[1,1,2,6][v],1));
      const terms:number[]=[];
      for (let i=0;i<powers.length;++i) {
        const j=powers.findIndex(b=>b.every((v,k)=>v+powers[i][k]===a[k]));
        if (j>=0) terms.push(i,j);
      }
      this.products.push(terms);
    }
  }
}

export interface Register {
  readonly op:string;
  readonly a:number;
  readonly b:number;
  readonly sign:number;
  readonly high:number;
  readonly low:number;
  readonly literal?:string;
}

/** Compile once. For y=f(x), store a register for g=f'(x). Because x' has
 * positive total degree under the Euler operator, g may refer to y itself,
 * and sine/cosine can be evaluated as a coupled pair with no recursion. */
export function lowerJet(code:readonly JetInstruction[],outputs:readonly number[]) {
  const registers:Register[]=[],indices:number[]=[];
  function emit(op:string,a=-1,b=-1,sign=1,high=0,low=0,literal?:string) {
    return registers.push({op,a,b,sign,high,low,literal})-1;
  }
  function argument(i:number) {
    if (indices[i]===undefined) throw new RangeError('求导输入引用无效');
    return indices[i];
  }
  const one=emit('constant',-1,-1,1,1);
  function unary(op:string,a:number):number {
    switch (op) {
      case '+':return a;
      case '-':case 'abs':return emit(op==='-'?'neg':op,a);
      case 'sin':case 'cos':case 'sinh':case 'cosh':case 'tan':case 'tanh': {
        const hyper=op.endsWith('h'),s=registers.length;
        emit(hyper?'sinh':'sin',a,s+1);emit(hyper?'cosh':'cos',a,s,hyper?1:-1);
        return op[0]==='t'?emit('/',s,s+1):op[0]==='c'?s+1:s;
      }
      case 'exp':return emit(op,a,registers.length);
      case 'sqrt': {
        const r=emit(op,a,registers.length+1,0.5);
        emit('/',one,r);
        return r;
      }
      case 'ln':case 'log':return emit('log',a,emit('/',one,a));
      case 'asin':case 'acos':case 'atan':case 'asinh':case 'acosh':case 'atanh': {
        const square=emit('*',a,a);
        let den=op==='acosh'?emit('-',square,one):emit(op==='atan'||op==='asinh'?'+':'-',one,square);
        if (op!=='atan'&&op!=='atanh') den=unary('sqrt',den);
        return emit(op,a,emit('/',one,den),op==='acos'?-1:1);
      }
      default:throw new RangeError('此函数暂不支持求导');
    }
  }
  for (const node of code) {
    let output:number;
    switch (node.op) {
      case 'local':
        if (node.axis<0||!Number.isSafeInteger(node.axis)) throw new RangeError('自变量编号无效');
        output=emit('local',node.axis);break;
      case 'constant':
        output=typeof node.value==='number'?emit('constant',-1,-1,1,node.value,0,node.literal):
          emit('constant',-1,-1,1,node.value.hi,node.value.lo,node.literal);break;
      case 'unary':output=unary(node.operator,argument(node.a));break;
      case 'binary':
        if (!['+','-','*','/'].includes(node.operator)) throw new RangeError('此运算暂不支持求导');
        output=emit(node.operator,argument(node.a),argument(node.b));break;
      case 'power': {
        let a=argument(node.a),n=Math.abs(node.exponent);
        if (!Number.isSafeInteger(n)) throw new RangeError('幂指数须为整数');
        output=n?one:emit('/',a,a);
        while (n) {
          if (n%2) output=output===one?a:emit('*',output,a);
          n=Math.floor(n/2);
          if (n) a=emit('*',a,a);
        }
        if (node.exponent<0) output=emit('/',one,output);
      }
    }
    indices.push(output);
  }
  return {registers,results:outputs.map(argument)};
}

/** Outer time degree k, inner spatial multi-index alpha, then register.
 * A Taylor series can keep spatial sensitivities or use a scalar basis. */
export class JetWorkspace {
  readonly hi:Float64Array;
  readonly lo:Float64Array;
  readonly basis:JetBasis;
  readonly pool:ScalarPool;
  readonly stride:number;
  readonly scratch:number;
  readonly capacity:number;
  readonly registers:readonly Register[];
  constructor(registers:readonly Register[],basis:JetBasis,outputs:number,mode:NumericMode,capacity=1) {
    this.registers=registers;
    this.capacity=capacity;
    this.basis=basis;
    this.stride=registers.length*basis.width;
    this.scratch=this.stride*capacity;
    this.pool=new ScalarPool(this.scratch+3,mode);
    this.hi=new Float64Array(outputs*basis.width*capacity);
    this.lo=new Float64Array(this.hi.length);
  }
}

// Sum over time splittings j+(k-j) and spatial splittings beta+gamma=alpha.
// Product: a*b. Quotient: y*b=a excluding y[k,alpha]*b[0,0].
// Chain: (k+|alpha|)*y = Euler(x)*f'(x), in any dimension.
function convolution(work:JetWorkspace,k:number,alpha:number,r:Register,out:number) {
  const {scratch:t,pool:p,basis,registers,stride}=work;
  const ops:ScalarOps<number>=p,terms=basis.products[alpha],degree=k+basis.degree[alpha];
  const quotient=r.op==='/',chain=!quotient&&r.op!=='*',n=registers.length;
  const base=out-out%n;
  if (quotient) p.copy(out,base+r.a);
  else p.set(out,0);
  for (let j=0;j<=k;++j) for (let m=0;m<terms.length;m+=2) {
    const u=j*stride+terms[m]*n,v=(k-j)*stride+terms[m+1]*n;
    if ((chain&&!u)||(quotient&&!v)) continue;
    ops.mul(t,u+(quotient?out%n:r.a),v+r.b);
    if (chain) p.scale(t,t,j+basis.degree[terms[m]]);
    if (quotient) ops.sub(out,out,t);
    else ops.add(out,out,t);
  }
  if (quotient) ops.div(out,out,r.b);
  if (chain) {
    p.scale(out,out,r.sign);
    p.set(t,degree);ops.div(out,out,t);
  }
}

export function evaluateDegree(work:JetWorkspace,results:readonly number[],k:number,
  values:ArrayLike<number>,direction?:ArrayLike<number>,low?:ArrayLike<number>,
  directionLow?:ArrayLike<number>,offset=0) {
  const {pool:p,registers,basis,stride,scratch}=work;
  const n=registers.length;
  for (let alpha=0;alpha<basis.width;++alpha) {
    const base=k*stride+alpha*n;
    for (let j=0;j<n;++j) {
      const r=registers[j],out=base+j,a=base+r.a,b=base+r.b;
      switch (r.op) {
        case 'constant':p.set(out,base?0:r.high,base?0:r.low);break;
        case 'local':
          if (!alpha) p.set(out,values[offset+r.a],low?.[offset+r.a]??0);
          else if (k||basis.degree[alpha]!==1) p.set(out,0);
          else if (direction) p.set(out,direction[r.a],directionLow?.[r.a]??0);
          else p.set(out,alpha===r.a+1?1:0);
          break;
        case '+':p.add(out,a,b);break;
        case '-':p.sub(out,a,b);break;
        case 'neg':p.neg(out,a);break;
        case 'abs':
          if (!p.hi[r.a]) throw new RangeError('绝对值在零点处无法保证可微');
          p.scale(out,a,Math.sign(p.hi[r.a]));break;
        default:
          if (base) convolution(work,k,alpha,r,out);
          else if (r.op==='*') p.mul(out,a,b);
          else if (r.op==='/') p.div(out,a,b);
          else p.unary(out,r.op,a);
      }
    }
    for (let i=0;i<results.length;++i) {
      const target=(k*results.length+i)*basis.width+alpha;
      p.scale(scratch,base+results[i],basis.factorial[alpha]);
      work.hi[target]=p.hi[scratch];work.lo[target]=p.lo[scratch];
    }
  }
}
