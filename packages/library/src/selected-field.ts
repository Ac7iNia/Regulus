import {mathLimits} from '@projective3d/contracts';
import {coefficient,fraction,gcd,numeric,parseBudgetedTerms,parseTerms,plus,times,type PolynomialLimits,type Rational as Q} from './polynomial.ts';
import {add,divide,encode,integerRoot,negate,one,quadraticIntervals,scale,trim,zero,type Interval,type Poly} from './roots.ts';
import {displayFraction} from './coordinate-frame.ts';

export const atom=/\b(?:sqrt|alg)\([^()]*\)/g;
export const rational=/^[+-]?\d+(?:\/[1-9]\d*)?$/;

type Bounds=readonly [bigint,bigint];
const defaultBits=128n;

// All closed enclosures use the same dyadic denominator. Each division
// truncates towards zero, so expand outwards by one unit. Ambiguous signs
// always fall back to the exact sign test for the appropriate field.
export function enclose(p:Poly,bounds:Bounds[],shift=0n):Bounds{
  let lo=0n,hi=0n;
  for(const [i,[x,y]] of p.entries())if(x){
    const [l,h]=bounds[i];
    lo+=((x<0n?x*h:x*l)<<shift)/y-1n;
    hi+=((x<0n?x*l:x*h)<<shift)/y+1n;
  }
  return [lo,hi];
}
// Tiny coefficients can all be scaled by the same positive power of
// two before rounding. This avoids expensive norms in a tiny bracket.
function relativeShift(p:Poly){
  let min=0n;
  for(const [x,y] of p)if(x&&(!min||y<min))min=y;
  return min>1n<<64n?BigInt(min.toString(2).length):0n;
}
export function boundedSign(p:Poly,bounds:Bounds[]){
  let [lo,hi]=enclose(p,bounds);
  if(lo<=0n&&hi>=0n){
    const shift=relativeShift(p);
    if(shift)[lo,hi]=enclose(p,bounds,shift);
  }
  if(lo>0n||hi<0n)return lo;
}

// Refine the already isolated simple root once per field. Bisection
// preserves the chosen embedding, including negative roots. Products
// round outwards even for negative integer endpoints.
export function powerBounds(f:Poly,interval:Interval,bits=defaultBits){
  const unit=1n<<bits;
  const [[a,b],[x,y]]=interval;
  // Outward rounding also works for non-dyadic certificates. Every
  // strictly interior grid point then belongs to the original bracket.
  let lo=a*unit/b-(a*unit%b<0n?1n:0n),hi=x*unit/y+(x*unit%y>0n?1n:0n);
  if(hi-lo>1n){
    const denominator=f.reduce((m,[,d])=>m/gcd(m,d)*d,1n);
    const integer=f.map(([n,d])=>n*(denominator/d));
    const sign=(n:bigint,d=unit)=>{
      let s=0n,t=1n;
      for(let i=f.length-1;i>=0;i--){s=s*n+integer[i]*t;t=d===unit?t<<bits:t*d;}
      return s;
    };
    const left=sign(a,b);
    if(integer.length===3&&bits>=256n){
      const [[u,v],[r,s]]=quadraticIntervals(integer,bits)[left*integer[2]>0n?0:1];
      lo=u*unit/v-(u*unit%v<0n?1n:0n);
      hi=r*unit/s+(r*unit%s>0n?1n:0n);
    }else while(hi-lo>1n){
      const m=(lo+hi)>>1n,s=sign(m);
      if(!s){lo=hi=m;break;}
      if((s<0n)===(left<0n))lo=m;else hi=m;
    }
  }
  const powers:Bounds[]=[[unit,unit]];
  for(let i=1;i<f.length;i++){
    const [a,b]=powers[i-1],p=[a*lo,b*lo,a*hi,b*hi];
    const l=p.reduce((x,y)=>x<y?x:y),h=p.reduce((x,y)=>x>y?x:y);
    powers.push([l>>bits,-((-h)>>bits)]);
  }
  return powers;
}

// Coordinates in either a selected Q[α] or a multiquadratic basis.
// A caller doing rational elimination must explicitly require Q[α].
export abstract class SelectedField{
  abstract readonly dimension:number;
  protected atoms=new Map<string,Poly>();
  private values=new Map<string,Poly>();
  abstract mul(a:Poly,b:Poly):Poly;
  abstract div(a:Poly,b:Poly):Poly;
  abstract sign(p:Poly):bigint;
  abstract zero(p:Poly):boolean;
  abstract encode(p:Poly):string;
  protected abstract enclosures(p:Poly,bits:bigint):Bounds[];
  display(p:Poly):string{
    if(this.zero(p))return '0';
    const shift=relativeShift(p);
    // Allow the 8192-bit coefficient height in addition to the ordinary
    // relative display budget. Stop as soon as the enclosure suffices.
    for(let bits=defaultBits;;bits=bits<8192n?2n*bits:10240n){
      const [lo,hi]=enclose(p,this.enclosures(p,bits),shift);
      // Require 56 relative bits, also when the large terms cancel.
      if(((hi-lo)<<56n)>(lo>0n?lo:-hi)){
        if(bits===10240n)break;
        continue;
      }
      const value=numeric(encode(fraction(lo+hi,1n<<(bits+shift+1n))));
      if(!value)throw new Error('非零代数系数小于显示范围');
      return displayFraction(value);
    }
    throw new Error('代数系数显示超出相对精度预算');
  }
  read(s:string){
    if(rational.test(s))return trim([coefficient(s)]);
    const cached=this.values.get(s);if(cached)return cached;
    const value=this.parse(s,[])[0]?.value??[];
    this.values.set(s,value);
    return value;
  }
  parse(s:string,names:string[],limits?:Partial<PolynomialLimits>){
    if(/[A-Z]/.test(s))throw new Error('代数系数包含不支持的变量');
    const keys=[...this.atoms.keys()],symbols=keys.map((_,i)=>String.fromCharCode(65+i));
    const source=s.replace(atom,k=>symbols[keys.indexOf(k)]??'?');
    const variables=[...names,...symbols];
    const terms=limits?parseBudgetedTerms(source,variables,{...limits,geometricVariables:names.length}):parseTerms(source,variables);
    const result=new Map<string,{powers:number[];value:Poly}>();
    let work=limits?.maxProducts??2_000_000;
    const bound=1n<<BigInt(Math.min(limits?.maxCoefficientBits??8192,8192));
    const bounded=(p:Poly)=>{
      if(p.some(([x,y])=>x>=bound||x<=-bound||y>=bound))throw new Error('代数系数运算位长超过预算');
      return p;
    };
    for(const term of terms){
      const powers=term.powers.slice(0,names.length);
      let p:Poly=[coefficient(term.coefficient)];
      keys.forEach((key,i)=>{
        for(let k=0;k<term.powers[names.length+i];k++){
          const v=this.atoms.get(key)!;
          work-=p.length*v.length;
          if(work<0)throw new Error('代数系数运算超过乘积预算');
          p=bounded(this.mul(p,v));
        }
      });
      const key=powers.join();
      const previous=result.get(key);
      result.set(key,{powers,value:bounded(previous?add(previous.value,p):p)});
    }
    return [...result.values()].filter(t=>!this.zero(t.value));
  }
}

// Refuse excessive inputs before forming square-class products or norms.
const bound=1n<<8192n;
function checked(q:Q){
  if(q[0]>=bound||q[0]<=-bound||q[1]>=bound)throw new Error('多二次域系数位长超出预算');
  return q;
}
export function positiveRoot(q:Q){
  const a=integerRoot(q[0]),b=integerRoot(q[1]);
  if(a*a===q[0]&&b*b===q[1])return fraction(a,b);
}

// The basis vector at mask m is the positive square root of products[m].
// A new radical is independent iff its ratio to every existing product
// is a nonsquare in Q. This also handles rational squares and sqrt(6)
// in a basis containing sqrt(2), sqrt(3), without factoring integers.
export class RadicalField extends SelectedField{
  private products:Q[]=[one];
  private bounds:Bounds[]=[];
  private work=2_000_000;
  get dimension(){return this.products.length;}
  constructor(sources:Set<string>){
    super();
    for(const source of sources){
      const s=source.slice(5,-1);
      if(!rational.test(s)||source.length>mathLimits.scalar)throw new Error('根式系数需要有理数');
      const q=checked(fraction(...coefficient(s)));
      if(q[0]<0n)throw new Error('根式系数不是实数');
      if(!q[0]){this.atoms.set(source,[]);continue;}
      let mask=0,c:Q|undefined;
      for(;mask<this.products.length;mask++){
        c=positiveRoot(checked(divide(q,this.products[mask])));
        if(c)break;
      }
      if(!c){
        if(this.products.length>=32)throw new Error('多二次系数扩张超过 32 维预算');
        this.products.push(...this.products.map(r=>checked(times(q,r))));
      }
      this.atoms.set(source,[...Array<Q>(mask).fill(zero),c??one]);
    }
  }
  mul(a:Poly,b:Poly){
    if(!a.length||!b.length)return [];
    if(a.length===1)return scale(b,a[0]).map(checked);
    if(b.length===1)return scale(a,b[0]).map(checked);
    const p=Array<Q>(this.products.length).fill(zero);
    for(let i=0;i<a.length;i++)if(a[i][0])for(let j=0;j<b.length;j++)if(b[j][0]){
      if(--this.work<0)throw new Error('多二次域乘积超出计算预算');
      const q=checked(times(times(a[i],b[j]),this.products[i&j]));
      p[i^j]=checked(plus(p[i^j],q));
    }
    return trim(p);
  }
  private split(p:Poly){
    const half=1<<(31-Math.clz32(p.length-1));
    const a=trim(p.slice(0,half)),b=p.slice(half);
    const norm=()=>add(this.mul(a,a),scale(this.mul(b,b),negate(this.products[half]))).map(checked);
    return {a,b,half,norm};
  }
  div(a:Poly,b:Poly):Poly{
    if(!b.length)throw new Error('所选代数根处分母为零');
    if(b.length===1)return scale(a,divide(one,b[0])).map(checked);
    const {half,norm}=this.split(b);
    const conjugate=b.map((q,i)=>i<half?q:negate(q));
    return this.div(this.mul(a,conjugate),norm());
  }
  zero(p:Poly){return p.every(q=>!q[0]);}
  protected enclosures(p:Poly,bits:bigint){
    const bounds=bits===defaultBits?this.bounds:[];
    for(let i=0;i<p.length;i++)if(p[i][0]&&!bounds[i]){
      const [n,d]=this.products[i];
      const lower=integerRoot((n<<(2n*bits))/d);
      bounds[i]=[lower,lower+1n];
    }
    return bounds;
  }
  sign(p:Poly):bigint{
    if(p.length<2)return p[0]?.[0]??0n;
    const sign=boundedSign(p,this.enclosures(p,defaultBits));
    if(sign)return sign;
    const {a,b,norm}=this.split(p);
    const left=this.sign(a),right=this.sign(b);
    if(!left||left*right>=0n)return right||left;
    const n=this.sign(norm());
    return n<0n?right:n>0n?left:0n;
  }
  encode(p:Poly){
    // Keep the independent radicals visible across a save or a reparse.
    const terms:string[]=[];
    for(const [mask,q] of p.entries())if(q[0]){
      const factors:string[]=[];
      if(!mask||q[0]!==q[1])factors.push(encode(checked(q)));
      for(let bit=1;bit<=mask;bit*=2)if(mask&bit)factors.push('sqrt('+encode(this.products[bit])+')');
      terms.push(factors.join('*'));
    }
    const s=terms.join('+')||'0';
    if(s.length>mathLimits.scalar)throw new Error('代数系数编码过长');
    return s;
  }
}
