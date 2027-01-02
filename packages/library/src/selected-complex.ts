import {mathLimits,type ExactComplexInput} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {coefficient,fraction,numeric,parseBudgetedTerms,plus,times,type Rational as Q} from './polynomial.ts';
import type {Ring} from './ideal.ts';
import {evaluateRows,type Pair,type Row} from './quadratic-values.ts';
import {certificateParts,compare,divide,encode,negate,one,scale,trim,zero,type Poly} from './roots.ts';
import {positiveRoot,rational} from './selected-field.ts';
import {polynomialSquareCandidate} from './selected-restriction.ts';
import {reduceCoordinates} from './selected-quotient.ts';

const atom=/\balg\([^()]*\)/g;
const limit=mathLimits.extendedMixedTowerDegreeLimit;
const bound=1n<<8192n;
// Q = Q[T]/(T). This rank-one base uses exactly the same block strides
// as a selected higher-degree root, including on the WASM wire.
const rationalBase=['0,1','-1','1'] as const;
class TowerHeight extends Error{}
function checked(p:Poly){
  if(p.length>limit||p.some(([a,b])=>a>=bound||a<= -bound||b>=bound||b<=0n))
    throw new TowerHeight('代数扩张系数超出位长预算');
  return p;
}
function literal(s:string){
  if(!rational.test(s)||s.length>5000)throw new Error('无效的扩张坐标');
  return checked([coefficient(s)])[0];
}
const unpack=(s:ExactComplexInput)=>typeof s==='string'?[s,'0'] as const:s;
function key(s:string){
  if(!s.startsWith('alg(extended;'))throw new Error('需要显式 extended 扩展嵌入');
  return 'alg(extended;'+certificateParts(s).slice(0,3).join(';')+';0,1)';
}
// Coordinates here are already reduced rationals. Copy unchanged entries
// when the other block is sparse, including a scalar added to a long map.
function add(a:Poly,b:Poly){
  if(a.length<b.length)[a,b]=[b,a];
  const p=a.slice();
  for(let i=0;i<b.length;i++){
    const [y,d]=b[i];
    if(!y)continue;
    const [x,e]=a[i];
    p[i]=!x?b[i]:d===e?fraction(x+y,d):plus(a[i],b[i]);
  }
  return trim(p);
}
const difference=(a:Poly,b:Poly)=>checked(add(a,b.map(negate)));
function combine(lo:Poly,hi:Poly,width:number){
  if(!hi.length)return lo;
  return [...lo,...Array<Q>(width-lo.length).fill(zero),...hi];
}

// Same coefficient order as Rust: powers of the selected base root
// within a block, and positive square-root masks between blocks.
class Tower {
  readonly base:CoefficientField;
  private roots:Poly[]=[];
  private values=new Map<string,Poly>();
  private sealed=false;
  private work=2_000_000;
  get dimension(){return this.base.dimension<<this.roots.length;}
  constructor(expressions:string[]){
    const keys=new Set<string>();
    let size=0;
    for(const s of expressions){
      size+=s.length;
      if(s.length>mathLimits.scalar||size>mathLimits.requestBytes)throw new Error('代数扩张输入过长');
      for(const [source] of s.matchAll(atom))keys.add(key(source));
    }
    if(!expressions.length||keys.size>5)throw new Error('扩展实基数量超出预算');
    this.base=new CoefficientField(keys.size?[...keys]:['alg(extended;'+rationalBase.join(';')+';0,1)']);
    for(const source of expressions)this.read(source);
    this.sealed=true;
  }
  private charge(n:number){
    this.work-=n;
    if(this.work<0)throw new Error('代数扩张运算超出预算');
  }
  private split(p:Poly,width:number):Pair{
    return [trim(p.slice(0,width)),p.slice(width)];
  }
  mul(a:Poly,b:Poly,level=this.roots.length):Poly{
    if(!a.length||!b.length)return [];
    if(a.length===1||b.length===1){
      this.charge(a.length+b.length);
      const [p,[n,d]]=a.length===1?[b,a[0]]:[a,b[0]];
      if(n===d)return p.slice();
      if(n===-d)return p.map(negate);
      return checked(scale(p,[n,d]));
    }
    if(!level){
      this.charge(a.length*b.length);
      return checked(this.base.mul(a,b));
    }
    const width=this.base.dimension<<(level-1),d=this.roots[level-1];
    const [u,v]=this.split(a,width),[x,y]=this.split(b,width);
    const mul=(p:Poly,q:Poly)=>this.mul(p,q,level-1);
    const lo=checked(add(mul(u,x),mul(d,mul(v,y))));
    const hi=checked(add(mul(u,y),mul(v,x)));
    return combine(lo,hi,width);
  }
  private norm(u:Poly,v:Poly,level:number){
    return difference(this.mul(u,u,level),this.mul(this.roots[level],this.mul(v,v,level),level));
  }
  sign(p:Poly,level=this.roots.length):bigint{
    if(p.length<2)return p[0]?.[0]??0n;
    if(!level)return this.base.sign(p);
    const [u,v]=this.split(p,this.base.dimension<<(level-1));
    const a=this.sign(u,level-1),b=this.sign(v,level-1);
    if(!a||!b||a*b>0n)return a||b;
    const n=this.sign(this.norm(u,v,level-1),level-1);
    return n>0n?a:n<0n?b:0n;
  }
  // Only for already certified real points. Suppress a display coordinate
  // when cancellation or overflow makes a double evaluation unreliable.
  display(p:Poly,level=this.roots.length):number{
    if(!p.length)return 0;
    if(!level)return numeric(this.base.display(p));
    const [u,v]=this.split(p,this.base.dimension<<(level-1));
    const a=this.display(u,level-1);
    if(!v.length)return a;
    const b=this.display(v,level-1)*Math.sqrt(this.display(this.roots[level-1],level-1));
    const result=a+b;
    if(!Number.isFinite(result)||Math.abs(result)<=Math.sqrt(Number.EPSILON)*(Math.abs(a)+Math.abs(b)))
      throw new Error('显示坐标超出可用精度');
    return result;
  }
  inverse(p:Poly,level=this.roots.length):Poly{
    if(!this.sign(p,level))throw new Error('所选代数根处分母为零');
    if(!level)return checked(this.base.div([one],p));
    const width=this.base.dimension<<(level-1),[u,v]=this.split(p,width);
    if(!v.length)return this.inverse(u,level-1);
    const norm=this.norm(u,v,level-1);
    // A redundant layer can have zero norm although the chosen element
    // is nonzero. Its conjugate then vanishes, so the element equals 2u.
    if(!this.sign(norm,level-1))return this.inverse(checked(add(u,u)),level-1);
    const inv=this.inverse(norm,level-1);
    return combine(this.mul(u,inv,level-1),this.mul(v.map(negate),inv,level-1),width);
  }
  // A reduced radicand may be a literal square, or the residue of
  // p(T)^2=f(T)+d(T). Only the latter search needs the small-field
  // bound used by Generator::represented_sqrt. Verify every residue
  // coefficient before choosing the positive real embedding.
  private baseRoot(d:Poly){
    const n=this.base.dimension;
    if(d.length>n)return;
    const trySquare=(q:Poly)=>{
      if(q.length<3||!(q.length%2)||q.at(-1)![0]<=0n||q[0][0]<0n||!positiveRoot(q[0]))return;
      const m=(q.length-1)/2;
      this.charge(m*(m+1)/2);
      const p=polynomialSquareCandidate(q);
      if(!p)return;
      const square=this.mul(p,p,0);
      if(square.length!==d.length||square.some((c,i)=>compare(c,d[i])))return;
      const sign=this.base.sign(p);
      if(sign)return sign<0n?p.map(negate):p;
    };
    try{
      return trySquare(d)??(n<=12&&n%2===0?trySquare(checked(add(this.base.f,d))):undefined);
    }catch(error){
      // A tall candidate must leave existing tower products available.
      if(!(error instanceof TowerHeight))throw error;
    }
  }
  // For a+b√D = (u+v√D)² and rational v != 0, one coordinate of
  // D*s²-a*s+b²/4=0 gives candidates for s=v². Check the entire square.
  private shiftedRoot(x:Poly){
    let level=this.roots.length-1;
    while(level>=0&&x.length<=(this.base.dimension<<level))level--;
    if(level<0)return;
    const width=this.base.dimension<<level,d=this.roots[level];
    const [a,b]=this.split(x,width),i=d.findIndex(([n])=>!!n);
    const c=a[i]??zero,t=this.mul(b,b,level)[i]??zero;
    const [delta]=checked([plus(times(c,c),negate(times(d[i],t)))]);
    const r=delta[0]>=0n?positiveRoot(delta):undefined;
    if(!r)return;
    for(const offset of [r,negate(r)]){
      const [s]=checked([divide(plus(c,offset),plus(d[i],d[i]))]);
      const v=s[0]>0n?positiveRoot(s):undefined;
      if(!v)continue;
      const root=combine(checked(scale(b,divide(one,plus(v,v)))),[v],width);
      if(!this.sign(difference(this.mul(root,root),x)))
        return this.sign(root)<0n?root.map(negate):root;
    }
  }
  // For disjoint masks, sqrt(N*D) is a single positive basis vector.
  // Test d*D = q²*N before inverting D. This also covers a basis in
  // which sqrt(A*B) came first and sqrt(B) must be read as a quotient.
  private productRoot(d:Poly){
    if(!this.roots.length||d.length>this.dimension/2)return;
    const products:Poly[]=[[one]];
    for(const root of this.roots){
      const width=products.length;
      for(let i=0;i<width;i++)products.push(this.mul(products[i],root));
    }
    for(const [den,divisor] of products.entries()){
      const target=this.mul(d,divisor);
      for(const [num,p] of products.entries()){
        const mask=den|num;
        if((den&num)||(!den&&!(mask&(mask-1)))||target.length!==p.length)continue;
        this.charge(p.length);
        const ratio=divide(target.at(-1)!,p.at(-1)!);
        if(ratio[0]<=0n||ratio[0]>=bound||ratio[1]>=bound)continue;
        const q=positiveRoot(ratio);
        if(!q||scale(p,ratio).some((v,i)=>compare(v,target[i])))continue;
        let root=combine([],[q],mask*this.base.dimension);
        if(den)root=this.mul(root,this.inverse(divisor));
        if(!this.sign(difference(this.mul(root,root),d)))return root;
      }
    }
  }
  private positive(d:Poly,strict=false):Poly{
    // Only strictly positive representatives are installed in roots.
    const known=this.roots.findIndex(r=>r.length===d.length&&r.every(([x,y],i)=>x===d[i][0]&&y===d[i][1]));
    if(known>=0)return combine([],[one],this.base.dimension<<known);
    const sign=this.sign(d);
    if(sign<0n||strict&&!sign)throw new Error('扩张塔被开方数须为正, 不能选负实根');
    if(!sign)return [];
    if(d.length===1){
      const q=positiveRoot(d[0]);
      if(q)return [q];
    }
    let width=this.base.dimension;
    for(const root of this.roots){
      const i=root.findIndex(([n])=>!!n);
      const ratio=divide(d[i]??zero,root[i]);
      const q=ratio[0]>0n?positiveRoot(ratio):undefined;
      if(q&&!this.sign(difference(d,checked(scale(root,ratio)))))return combine([],[q],width);
      if(!this.sign(difference(d,root)))return combine([],[one],width);
      width*=2;
    }
    const base=this.baseRoot(d);
    if(base)return base;
    try{
      const root=this.shiftedRoot(d)??this.productRoot(d);
      if(root)return root;
    }catch(error){
      // Optional products may exceed the height of each admissible layer.
      // Never reset the operation budget or accept an unchecked candidate.
      if(!(error instanceof TowerHeight))throw error;
    }
    if(this.sealed)throw new Error('不能向已选定的数域添加新的扩张');
    if(width*2>limit)throw new Error('混合域扩张超出次数预算');
    this.roots.push(d);
    return combine([],[one],width);
  }
  // Lift every block through its original generator. Never pad a block
  // into another generator's basis, even if their degrees agree.
  private certificate(s:string):Poly{
    const cached=this.values.get(s);
    if(cached)return cached;
    const [f,,, ...blocks]=certificateParts(s);
    const alpha=this.base.read(key(s));
    // Only the actual identity image T allows direct coordinates. Joins
    // can send even an equal-degree source to a different polynomial.
    const identity=alpha.length===2&&!alpha[0][0]&&!compare(alpha[1],one);
    const n=trim(f.split(',').map(literal)).length-1;
    const images:Poly[]=[];
    const lift=(p:Poly,level:number):Poly=>{
      if(!p.length)return [];
      if(!level){
        const reduced=reduceCoordinates(p);
        if(identity&&p.length<=this.base.dimension){
          this.charge(p.length);
          return reduced;
        }
        return reduced.reduceRight<Poly>((v,q)=>checked(add(this.mul(v,alpha),[q])),[]);
      }
      const [u,v]=this.split(p,n<<(level-1));
      return checked(add(lift(u,level-1),this.mul(images[level-1],lift(v,level-1))));
    };
    for(const [i,block] of blocks.entries()){
      const values=block.split(',');
      // A single polynomial map is reduced modulo f. With radicals the
      // wire format instead fixes each stride before factoring f.
      const width=blocks.length===1?mathLimits.extendedIsolatedDegreeLimit+1:n<<i;
      if(n<1||i>8||(n<<i)>limit||values.length>width)
        throw new Error('扩张坐标长度超出预算');
      const p=lift(trim(values.map(literal)),i);
      if(i===blocks.length-1){
        if(this.values.size<64)this.values.set(s,p);
        return p;
      }
      images.push(this.positive(p,true));
    }
    throw new Error('缺少扩张坐标');
  }
  read(source:string):Poly{
    if(source.length>mathLimits.scalar||/[A-Z]/.test(source))throw new Error('无效的代数扩张表达式');
    if(rational.test(source))return trim([fraction(...literal(source))]);
    const cached=this.values.get(source);
    if(cached)return cached;
    const names:string[]=[],values:Poly[]=[];
    const symbol=(p:Poly)=>{
      if(names.length===20)throw new Error('代数扩张原子数量超出预算');
      values.push(p);
      const name=String.fromCharCode(65+names.length);
      names.push(name);return name;
    };
    const evaluate=(s:string)=>{
      let out:Poly=[];
      for(const {powers,coefficient:c} of parseBudgetedTerms(s,names)){
        let p:Poly=[fraction(...literal(c))];
        for(let i=0;i<names.length;i++)for(let k=0;k<powers[i];k++)p=this.mul(p,values[i]);
        out=checked(add(out,p));
      }
      return out;
    };
    let s=source.replace(atom,t=>symbol(this.certificate(t)));
    for(let i=s.lastIndexOf('sqrt(');i>=0;i=s.lastIndexOf('sqrt(')){
      let j=i+5,depth=1;
      while(depth&&j<s.length){if(s[j]==='(')depth++;if(s[j]===')')depth--;j++;}
      if(depth)throw new Error('根式括号不匹配');
      s=s.slice(0,i)+symbol(this.positive(evaluate(s.slice(i+5,j-1))))+s.slice(j);
    }
    const value=evaluate(s);
    if(this.values.size<64)this.values.set(source,value);
    return value;
  }
  encode(p:Poly){
    if(!this.sign(p))return '0';
    if(p.length<=this.base.dimension)return this.base.encode(p);
    // Isolation may have collapsed a linear root to an exact point.
    // Its one-entry coefficients are rational, independent of the root.
    const linear=this.base.dimension===1;
    if(!linear&&!compare(...this.base.interval))throw new Error('扩展实基需要非退化隔离区间');
    const blocks:string[]=linear?[...rationalBase]:[this.base.f.map(encode).join(),...this.base.interval.map(encode)];
    for(let i=0;p.length>this.base.dimension<<i;i++)blocks.push(this.roots[i].map(encode).join());
    const s='alg(extended;'+[...blocks,checked(p).map(encode).join()].join(';')+')';
    if(s.length>mathLimits.scalar)throw new Error('混合域表达式过长');
    return s;
  }
}

export function selectedGraph(r:Ring,maps:Row[],values:readonly ExactComplexInput[]){
  const tower=new Tower(values.flatMap(unpack));
  const point=values.map((z):Pair=>{
    const [a,b]=unpack(z);
    return [tower.read(a),tower.read(b)];
  });
  const evaluate=evaluateRows(r,tower,[negate(one)],point);
  return maps.map((row):[string,string]=>{
    const [a,b]=evaluate(row);
    return [tower.encode(a),tower.encode(b)];
  });
}

// i is an independent imaginary unit. The public API accepts only
// immutable coordinates produced in this particular ordered basis.
export class SelectedComplexField {
  readonly #real:Tower;
  readonly #own=new WeakSet<Pair>();
  constructor(sources:readonly ExactComplexInput[]){
    this.#real=new Tower(sources.flatMap(unpack));
  }
  #value(a:Poly,b:Poly):Pair{
    const copy=(p:Poly)=>{
      const v=p.map(([n,d]):Q=>Object.freeze([n,d] as const));
      Object.freeze(v);
      return v;
    };
    const pair:Pair=[copy(a),copy(b)];
    Object.freeze(pair);
    this.#own.add(pair);
    return pair;
  }
  #check(...values:Pair[]){
    if(values.some(v=>!this.#own.has(v)))throw new Error('不能混用不同数域的嵌入坐标');
  }
  get dimension(){return this.#real.dimension;}
  read(source:ExactComplexInput):Pair{
    const [a,b]=unpack(source);
    return this.#value(this.#real.read(a),this.#real.read(b));
  }
  add(p:Pair,q:Pair):Pair{
    this.#check(p,q);
    return this.#value(checked(add(p[0],q[0])),checked(add(p[1],q[1])));
  }
  sub(p:Pair,q:Pair):Pair{
    this.#check(p,q);
    return this.#value(difference(p[0],q[0]),difference(p[1],q[1]));
  }
  conjugate(p:Pair):Pair{
    this.#check(p);
    return this.#value(p[0],p[1].map(negate));
  }
  mul(p:Pair,q:Pair):Pair{
    this.#check(p,q);
    const f=this.#real,[a,b]=p,[x,y]=q;
    return this.#value(difference(f.mul(a,x),f.mul(b,y)),checked(add(f.mul(a,y),f.mul(b,x))));
  }
  div(a:Pair,b:Pair):Pair{
    this.#check(a,b);
    const c=this.conjugate(b),inv=this.#real.inverse(this.mul(b,c)[0]);
    return this.mul(this.mul(a,c),this.#value(inv,[]));
  }
  zero(p:Pair){
    this.#check(p);
    return !this.#real.sign(p[0])&&!this.#real.sign(p[1]);
  }
  realSign(p:Pair){
    this.#check(p);
    if(this.#real.sign(p[1]))throw new Error('复数没有实数符号');
    return this.#real.sign(p[0]);
  }
  realDisplay(p:Pair){
    const sign=this.realSign(p);
    if(!sign)return 0;
    const result=this.#real.display(p[0]);
    if(!result||(result>0)!==(sign>0n))throw new Error('显示坐标超出可用精度');
    return result;
  }
  encode(p:Pair):[string,string]{
    this.#check(p);
    return [this.#real.encode(p[0]),this.#real.encode(p[1])];
  }
}
