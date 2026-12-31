import {patchSampler,patchTerms,rationalPatch} from './parameter-patch.ts';
import {refineSurfaceStrips} from './surface-strips.ts';
import {localParameterMesh} from './parameter-local.ts';
import {curveGrid,curveWork,surfaceCell} from './parameter-refinement.ts';
import {mathLimits,type SurfaceFocus} from '@projective3d/contracts';
/** Bounded exact rational polynomial grammar. Never evaluates source code. */
export type Rational=readonly [bigint,bigint];
export interface PolynomialTerm{powers:readonly [number,number];coefficient:string}
export type Polynomial=Map<string,{powers:number[];value:Rational}>;
export class PolynomialBudgetError extends Error {}
export const gcd=(a:bigint,b:bigint):bigint=>{while(b)[a,b]=[b,a%b];return a<0n?-a:a;};
export function fraction(n:bigint,d=1n):Rational{if(!d)throw new Error('分母不能为 0');if(d===1n)return [n,1n];if(d===-1n)return [-n,1n];const g=gcd(n,d);return d<0n?[-n/g,-d/g]:[n/g,d/g];}
export function literal(s:string):Rational{const parts=s.split('.');return parts.length===1?fraction(BigInt(s)):fraction(BigInt((parts[0]||'0')+parts[1]),10n**BigInt(parts[1].length));}
export const plus=(a:Rational,b:Rational):Rational=>a[1]===1n&&b[1]===1n?[a[0]+b[0],1n]:fraction(a[0]*b[1]+b[0]*a[1],a[1]*b[1]);
export const times=(a:Rational,b:Rational):Rational=>a[1]===1n&&b[1]===1n?[a[0]*b[0],1n]:fraction(a[0]*b[0],a[1]*b[1]);

export function add(a:Polynomial,b:Polynomial):Polynomial{const result=new Map(a);for(const[k,t]of b){const old=result.get(k);result.set(k,{...t,value:old?plus(old.value,t.value):t.value});}return result;}
// Comparing BigInts by magnitude avoids formatting every small intermediate.
// Longer input coefficients are accepted by parsing and homogenization only.
// Elimination, factorization and other expansion routines keep their own cap.
const regularBound=1n<<8192n,wideBound=1n<<BigInt(4*mathLimits.scalar);
const lowBound=-(regularBound>>1n),wideLow=-wideBound;
function checkSize(v:Rational,wide:boolean){
  if(wide?v[0]>=wideBound||v[0]<=wideLow||v[1]>=wideBound:
      v[0]>=regularBound||v[0]<=lowBound||v[1]>=regularBound)
    throw new PolynomialBudgetError('多项式系数超出计算预算');
}
export function inputCoefficient(v:Rational){
  checkSize(v,true);
  const text=v[1]===1n?v[0].toString():v.join('/');
  if(text.length>mathLimits.scalar)throw new Error('多项式系数超出长度限制');
  return text;
}
// Callers opt into metered expansion. Elimination has a separate budget.
export interface PolynomialLimits{
  // The internal algebraic parser appends coefficient generators after
  // these axes. They have their own expansion and field-work limits.
  geometricVariables?:number;
  maxExponent:number;
  maxDegree:number;
  maxAxisDegree:number;
  maxProducts:number;
  maxTerms:number;
  maxCoefficientBits:number;
}
// Public implicit constructions share the same sparse budget on both charts.
// Elimination, parameter maps and the legacy parser retain independent limits.
const degree=1024;
export const constructionLimits:Readonly<PolynomialLimits>=Object.freeze({
  maxExponent:degree,maxDegree:degree,maxAxisDegree:degree,maxTerms:8192,
  maxProducts:2_000_000,maxCoefficientBits:4*mathLimits.scalar
});
// Explicit work budgets can represent every exactly indexable JS exponent.
// Powers and their nonnegative sums are checked before they become keys.
export const sparseConstructionLimits:Readonly<PolynomialLimits>=Object.freeze({
  ...constructionLimits,maxExponent:Number.MAX_SAFE_INTEGER,maxDegree:Number.MAX_SAFE_INTEGER,
  maxAxisDegree:Number.MAX_SAFE_INTEGER,maxTerms:65536,maxProducts:8_000_000
});
type ParseMeter={products:number;peakTerms:number;inputExponent:number;coefficientBits:number};
type ParseBudget=PolynomialLimits&{bound:bigint;meter?:ParseMeter;checkpoint?:()=>void};
function peak(b:ParseBudget,terms:number){
  if(b.meter)b.meter.peakTerms=Math.max(b.meter.peakTerms,terms);
}
function checkCoefficient(v:Rational,budget:ParseBudget){
  if(budget.meter)budget.meter.coefficientBits=Math.max(budget.meter.coefficientBits,
    (v[0]<0n?-v[0]:v[0]).toString(2).length,v[1].toString(2).length);
  if(v[0]>=budget.bound||v[0]<=-budget.bound||v[1]>=budget.bound)
    throw new PolynomialBudgetError('多项式系数位数超出预算');
}
export function multiply(a:Polynomial,b:Polynomial,limit=12,wide=false):Polynomial{
  return expand(a,b,limit,wide);
}
function expand(a:Polynomial,b:Polynomial,limit:number,wide:boolean,budget?:ParseBudget):Polynomial{
  const result:Polynomial=new Map();
  if(a.size*b.size>(budget&&budget.maxTerms>50000?budget.maxProducts:50000))throw new PolynomialBudgetError('多项式展开超过计算上限');
  let work=0;
  for(const t of a.values())for(const s of b.values()){
    if(budget?.checkpoint&&!(work++%256))budget.checkpoint();
    if(!t.value[0]||!s.value[0])continue;
    const powers=t.powers.map((n,i)=>n+s.powers[i]);
    const axes=budget?.geometricVariables;
    const geometric=axes===undefined?powers:powers.slice(0,axes);
    if(geometric.reduce((x,y)=>x+y,0)>limit)throw new PolynomialBudgetError('当前多项式总次数上限为 '+limit);
    if(budget&&geometric.some(k=>k>budget.maxAxisDegree))throw new PolynomialBudgetError('多项式单轴次数超出预算');
    if(axes!==undefined&&powers.slice(axes).reduce((x,y)=>x+y,0)>256)
      throw new PolynomialBudgetError('代数生成元幂次超出预算');
    const key=powers.join(),old=result.get(key);
    if(budget&&!old){
      peak(budget,result.size+1);
      if(result.size>=budget.maxTerms)throw new PolynomialBudgetError('多项式项数超出预算');
    }
    const v=times(t.value,s.value);
    if(budget)checkCoefficient(v,budget);else checkSize(v,wide);
    const value=old?plus(old.value,v):v;
    if(budget&&old)checkCoefficient(value,budget);
    result.set(key,{powers,value});
  }
  return result;
}
export function parsePolynomial(source:string,variables:readonly string[]):readonly PolynomialTerm[]{
  if(variables.length>2)throw new Error('参数映射最多有两个自变量');
  return parseTerms(source,variables) as unknown as readonly PolynomialTerm[];
}
export function parseTerms(source:string,variables:readonly string[]){
  return readTerms(source,variables);
}
export function parseBudgetedTerms(source:string,variables:readonly string[],limits:Partial<PolynomialLimits>={},meter?:ParseMeter,checkpoint?:()=>void){
  const settings:PolynomialLimits={maxExponent:12,maxDegree:12,maxAxisDegree:12,
    maxTerms:8192,maxProducts:2_000_000,maxCoefficientBits:8192,...limits};
  for(const [key,value] of Object.entries(settings)){
    if(!Number.isSafeInteger(value)||value<(key==='maxProducts'||key==='maxExponent'?0:1))
      throw new PolynomialBudgetError('多项式预算不是有效整数');
  }
  // Validate before computing the BigInt bound. A raised degree does not
  // raise the existing per-product, cumulative or scalar work ceilings.
  if(settings.maxProducts>sparseConstructionLimits.maxProducts||settings.maxTerms>sparseConstructionLimits.maxTerms||settings.maxCoefficientBits>4*mathLimits.scalar||
    (settings.geometricVariables??0)>variables.length)
    throw new PolynomialBudgetError('多项式预算超出计算上限');
  return readTerms(source,variables,{...settings,bound:1n<<BigInt(settings.maxCoefficientBits),meter,checkpoint});
}
function readTerms(source:string,variables:readonly string[],limits?:ParseBudget){
  const zero=()=>Array<number>(Math.max(2,variables.length)).fill(0);
  function constant(r:Rational):Polynomial{
    if(limits){peak(limits,1);checkCoefficient(r,limits);}
    const powers=zero();
    return new Map([[powers.join(),{powers,value:r}]]);
  }
  if(source.length>mathLimits.expanded)throw new Error('多项式展开后的输入过长');
  const tokens=source.match(/(?:\d+(?:\.\d+)?|\.\d+)|[A-Za-z_]+|[()+\-*/^]|\S/g)??[];let position=0;
  let depth=0,remaining=limits?.maxProducts??2_000_000;
  const mul=(a:Polynomial,b:Polynomial)=>{
    if(limits?.meter)limits.meter.products+=a.size*b.size;
    remaining-=a.size*b.size;
    if(remaining<0)throw new PolynomialBudgetError('多项式展开超过计算上限');
    return expand(a,b,limits?.maxDegree??12,true,limits);
  };
  const take=()=>tokens[position++];const peek=()=>tokens[position];
  function primary():Polynomial{
    const token=take();
    if(token==='('){
      if(++depth>mathLimits.nesting)throw new Error('多项式嵌套过深');
      const p=expression();depth--;
      if(take()!==')')throw new Error('括号不匹配');
      return p;
    }
    const index=variables.indexOf(token);
    if(index>=0){
      if(limits){peak(limits,1);checkCoefficient([1n,1n],limits);}
      const powers=zero();powers[index]=1;
      return new Map([[powers.join(),{powers,value:[1n,1n]}]]);
    }
    if(/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token??''))return constant(literal(token));
    throw new Error('仅支持指定参数的有理系数多项式: '+(token??''));
  }
  function power():Polynomial{
    const base=primary();
    if(peek()!=='^')return base;
    take();
    const token=take(),exponent=Number(token);
    const max=limits?.maxExponent??12;
    const valid=/^\d+$/.test(token??'')&&Number.isSafeInteger(exponent);
    if(valid&&limits?.meter)limits.meter.inputExponent=Math.max(limits.meter.inputExponent,exponent);
    if(!valid||exponent>max)
      throw new Error('幂次必须是 0 到 '+max+' 的整数');
    if(!exponent)return constant([1n,1n]);
    // A signed binomial has a one-dimensional exponent lattice. Walk it
    // once, computing consecutive binomial coefficients by exact division.
    if(limits&&limits.maxTerms>50000&&base.size===2&&exponent>=16&&!limits.geometricVariables){
      const [a,b]=base.values();
      if([a,b].every(t=>t.value[1]===1n&&(t.value[0]===1n||t.value[0]===-1n))){
        if(exponent>=limits.maxTerms)throw new PolynomialBudgetError('多项式项数超出预算');
        if(exponent*(exponent+1)>128*1024*1024||(remaining-=exponent+1)<0)
          throw new PolynomialBudgetError('多项式展开超过计算上限');
        if([a,b].some(t=>t.powers.reduce((s,x)=>s+x,0)*exponent>limits.maxDegree||
          t.powers.some(x=>x*exponent>limits.maxAxisDegree)))throw new PolynomialBudgetError('多项式次数超出预算');
        if(limits.meter)limits.meter.products+=exponent+1;
        peak(limits,exponent+1);
        const out:Polynomial=new Map();
        let c=exponent%2?a.value[0]:1n;
        for(let j=0;j<=exponent;j++){
          if(!(j%256))limits.checkpoint?.();
          const powers=a.powers.map((x,i)=>x*(exponent-j)+b.powers[i]*j),value:Rational=[c,1n];
          checkCoefficient(value,limits);
          out.set(powers.join(),{powers,value});
          c=c*BigInt(exponent-j)*a.value[0]*b.value[0]/BigInt(j+1);
        }
        return out;
      }
    }
    // Squaring is cheap for sparse monomials, but squaring two large maps
    // can cost more than repeated multiplication by a small dense base.
    // Bound the sequential case even when the base cancels to an empty map.
    if(limits&&(base.size===1||exponent>64)){
      let p:Polynomial|undefined,factor=base;
      for(let k=exponent;k>0;k=Math.floor(k/2)){
        if(k%2)p=p?mul(p,factor):factor;
        if(k>=2)factor=mul(factor,factor);
      }
      return p!;
    }
    let p=base;
    for(let n=1;n<exponent;n++)p=mul(p,base);
    return p;
  }
  function unary():Polynomial{
    let negative=false;
    while(peek()==='-'||peek()==='+')if(take()==='-')negative=!negative;
    const p=power();
    return negative?mul(constant([-1n,1n]),p):p;
  }
  function product():Polynomial{
    let p=unary();
    while(peek()==='*'||peek()==='/'){
      const op=take(),q=unary();
      if(op==='*'){p=mul(p,q);continue;}
      const terms=[...q.values()].filter(t=>t.value[0]);
      if(terms.length!==1||terms[0].powers.some(Boolean))throw new Error('分母目前必须是非零常数');
      const r=terms[0].value;
      p=mul(p,constant(fraction(r[1],r[0])));
    }
    return p;
  }
  function expression():Polynomial{
    // product() always returns a fresh map. Accumulate in that private map,
    // instead of cloning every previous term for each subsequent summand.
    const p=product();
    while(peek()==='+'||peek()==='-'){
      const subtract=take()==='-';
      for(const [key,t] of product()){
        const old=p.get(key),q:Rational=subtract?[-t.value[0],t.value[1]]:t.value;
        const value=old?plus(old.value,q):q;
        if(limits){
          if(!(p.size%256))limits.checkpoint?.();
          if(!old)peak(limits,p.size+1);
          if(!old&&p.size>=limits.maxTerms)throw new PolynomialBudgetError('多项式项数超出预算');
          checkCoefficient(value,limits);
        }else checkSize(value,true);
        p.set(key,{powers:t.powers,value});
      }
    }
    return p;
  }
  const result=expression();if(position!==tokens.length)throw new Error('表达式含有不支持的内容');
  return[...result.values()].filter(t=>t.value[0]).map(t=>({powers:t.powers,coefficient:inputCoefficient(t.value)}));
}
export function numeric(s:string){
  const [n,d='1']=s.split('/');
  let result=Number(n)/Number(d);
  if(!Number.isFinite(Number(n))||!Number.isFinite(Number(d))){
    const digits=n.replace(/^-/,''),sign=n.startsWith('-')?-1:1;
    const a=digits.slice(0,16),b=d.slice(0,16);
    result=sign*Number(a)/Number(b)*10**((digits.length-a.length)-(d.length-b.length));
  }
  if(!Number.isFinite(result))throw new Error('参数超出显示数值范围');
  return result;
}
export function samplePolynomialMap(expressions:readonly string[],ranges:readonly string[],surface:boolean,resolution=surface?40:256){
  const polynomials=expressions.map(e=>parsePolynomial(e,surface?['u','v']:['t']));
  return {polynomials,...sampleAffineTerms(polynomials,ranges,surface,resolution)};
}
export function sampleAffineTerms(polynomials:readonly (readonly PolynomialTerm[])[],ranges:readonly string[],surface:boolean,resolution:number,unitsPerPixel?:number,focus?:SurfaceFocus,checkpoint?:()=>void){
  const interval=ranges.map(s=>{const p=parsePolynomial(s,[]);if(p.some(t=>t.powers.some(Boolean)))throw new Error('显示区间必须是常数');return p.length?numeric(p[0].coefficient):0;});
  if(interval.length!==(surface?4:2)||interval[0]>=interval[1]||surface&&interval[2]>=interval[3])throw new Error('参数区间下限必须小于上限');
  if(!surface){
    curveWork(polynomials,resolution);
    const axis=Array.from({length:resolution+1},(_,i)=>interval[0]+(interval[1]-interval[0])*i/resolution);
    return curveGrid(polynomials,axis,numeric,undefined,undefined,undefined,unitsPerPixel,undefined,undefined,checkpoint);
  }
  // Use the same shifted polynomial and cancellation fallback as a
  // homogeneous patch with W=1. Derivatives must use the shift too.
  const terms=polynomials.map(poly=>patchTerms(poly,numeric));
  const values=polynomials.map(poly=>patchSampler(poly,numeric));
  const p=[0,0,0],du=[0,0,0],dv=[0,0,0];
  let visits=0;
  function evaluate(u:number,v:number,normal:boolean){
    if(checkpoint&&!(visits++%128))checkpoint();
    for(let k=0;k<3;k++){
      p[k]=values[k](u,v);
      if(!normal)continue;
      const row=terms[k],x=u-row.u,y=v-row.v;
      let a=0,b=0;
      for(const {i,j,k:c} of row.terms){
        if(i)a+=c*i*x**(i-1)*y**j;
        if(j)b+=c*j*x**i*y**(j-1);
      }
      du[k]=a;dv[k]=b;
    }
  }
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  if(!Number.isSafeInteger(resolution)||resolution<1||resolution>256)throw new Error('参数曲面细分超出显示预算');
  const axis=(k:number)=>Array.from({length:resolution+1},(_,i)=>interval[k]+(interval[k+1]-interval[k])*i/resolution);
  const seed={u:axis(0),v:axis(2),accepted:new Uint8Array(resolution**2).fill(1),limited:false};
  const position=(s:number,t:number)=>{evaluate(s,t,false);return p.slice();};
  const bounds=focus?rationalPatch(polynomials,numeric):undefined;
  if(bounds&&focus&&polynomials.some(row=>row.some(t=>t.powers[0]&&t.powers[1]))){
    const local=localParameterMesh(seed.u,seed.v,position,bounds,focus,65536,undefined,false,checkpoint);
    if(local)return local;
  }
  const {u,v,accepted,limited}=refineSurfaceStrips(seed,position,65536,focus,bounds);
  for(let i=0;i<u.length;i++)for(let j=0;j<v.length;j++){
    evaluate(u[i],v[j],true);
    if(p.some(x=>!Number.isFinite(x)||Math.abs(x)>1e8))throw new Error('参数映射超出显示范围');
    vertices.push(...p);
    const x=du[1]*dv[2]-du[2]*dv[1],y=du[2]*dv[0]-du[0]*dv[2],z=du[0]*dv[1]-du[1]*dv[0];
    const length=Math.hypot(x,y,z);
    if(length&&Number.isFinite(length))normals.push(x/length,y/length,z/length);
    else normals.push(0,0,0);
    if(i&&j&&accepted[(i-1)*(v.length-1)+j-1]){
      evaluate((u[i-1]+u[i])/2,(v[j-1]+v[j])/2,false);
      const b=i*v.length+j-1;
      surfaceCell(indices,vertices,b-v.length,b,p[0],p[1],p[2]);
    }
  }
  return {vertices,normals,indices,...limited&&{limited}};
}

// Exact denominator in the chosen affine chart. In a tetrahedral frame this
// is the sum of all four weights, including cancellations of like terms.
export function coefficient(s:string):Rational {
  const [a,b='1']=s.split('/');
  return [BigInt(a),BigInt(b)];
}
export function sumTerms(polys:readonly (readonly PolynomialTerm[])[]):PolynomialTerm[]{
  const values:Polynomial=new Map();
  for(const terms of polys)for(const term of terms){
    const k=term.powers.join(),old=values.get(k)?.value??[0n,1n];
    values.set(k,{powers:[...term.powers],value:plus(old,coefficient(term.coefficient))});
  }
  return [...values.values()].filter(t=>t.value[0]).map(t=>({powers:[t.powers[0],t.powers[1]],coefficient:t.value[1]===1n?t.value[0].toString():t.value.join('/')}));
}

function grid(a:Rational,b:Rational,n:number){
  const lo=a[0]*b[1],hi=b[0]*a[1],scale=a[1]*b[1]*BigInt(n);
  if(lo>=hi)throw new Error('参数区间下限必须小于上限');
  const grid=Array.from({length:n+1},(_,i)=>lo*BigInt(n-i)+hi*BigInt(i));
  return {grid,scale};
}
type Interval=readonly [bigint,bigint];
function bounds(a:bigint,b:bigint,k:number):Interval{
  const l=a**BigInt(k),r=b**BigInt(k);
  const min=k>0&&k%2===0&&a<=0n&&b>=0n?0n:l<r?l:r;
  return [min,l>r?l:r];
}
function multiplyIntervals([a,b]:Interval,[c,d]:Interval):Interval{
  const v=[a*c,a*d,b*c,b*d];
  return [v.reduce((m,x)=>m<x?m:x),v.reduce((m,x)=>m>x?m:x)];
}

// Pull the denominator back to an integer grid and clear *positive* common
// denominators. A cell is drawn only if the interval excludes zero throughout.
// This includes even-multiplicity poles and base points between samples.
export function chartGrid(denominator:readonly PolynomialTerm[],ranges:readonly string[],n:number){
  if(ranges.length===2)curveWork([denominator],n);
  else if(!Number.isSafeInteger(n)||n<1||n>16384)throw new Error('参数网格超出显示预算');
  const endpoints=ranges.map(s=>coefficient(parsePolynomial(s,[])[0]?.coefficient??'0'));
  const u=grid(endpoints[0],endpoints[1],n),v=grid(endpoints[2]??[0n,1n],endpoints[3]??[1n,1n],n);
  // Bound both axes before BigInt exponentiation. The sparse parser can
  // admit powers that would not fit even one dense interval table.
  const bits=(a:typeof u)=>Math.max(...[a.grid[0],a.grid[n],a.scale].map(x=>x.toString(2).length));
  const bx=bits(u),by=bits(v);
  let storage=0;
  for(const {powers:[x,y]} of denominator){
    storage+=2*n*(128+x*bx+y*by);
    if(!Number.isSafeInteger(x)||x<0||!Number.isSafeInteger(y)||y<0||storage>268435456)
      throw new Error('参数区间表超出显示预算');
  }
  const coeffs=denominator.map(t=>coefficient(t.coefficient));
  const multiple=coeffs.reduce((m,[,b])=>m/gcd(m,b)*b,1n);
  const axis=(g:typeof u,k:number)=>g.grid.slice(1).map((right,i)=>bounds(g.grid[i],right,k));
  const m=Math.max(0,...denominator.map(t=>t.powers[0])),d=Math.max(0,...denominator.map(t=>t.powers[1]));
  const terms=denominator.map(({powers:[a,b]},i)=>{
    const [num,den]=coeffs[i];
    const factor=num*(multiple/den)*u.scale**BigInt(m-a)*v.scale**BigInt(d-b);
    return {factor,x:axis(u,a),y:axis(v,b)};
  });
  const finite=(i:number,j:number)=>{
    let lo=0n,hi=0n;
    for(const {factor,x,y} of terms){
      const [l,r]=multiplyIntervals(x[i],y[j]);
      lo+=factor*(factor>0n?l:r);hi+=factor*(factor>0n?r:l);
    }
    return lo>0n||hi<0n;
  };
  const display=(g:typeof u)=>g.grid.map(k=>numeric(k+'/'+g.scale));
  // Exact signs at grid vertices avoid turning roundoff into a cut near
  // repeated roots. These signs do not certify topology inside a cell.
  function signs(poly:readonly PolynomialTerm[]){
    const degree=Math.max(...poly.map(({powers:[i,j]})=>i+j));
    const coeffs=poly.map(t=>coefficient(t.coefficient));
    const scale=coeffs.reduce((m,[,d])=>m/gcd(m,d)*d,1n);
    const powers=(s:typeof u)=>Array.from({length:degree+1},(_,k)=>{
      const factor=s.scale**BigInt(degree-k);
      return s.grid.map(x=>factor*x**BigInt(k));
    });
    if((u.scale*v.scale).toString(2).length*degree+scale.toString(2).length>16384||poly.length*(n+1)**2>1000000)
      throw new Error('交线采样超出计算预算');
    const x=powers(u),y=powers(v),values=new Int8Array((n+1)**2);
    const terms=poly.map(({powers:[i,j]},k)=>({x:x[i],y:y[j],c:coeffs[k][0]*(scale/coeffs[k][1])}));
    for(let i=0;i<=n;i++){
      const row=terms.map(t=>({x:t.c*t.x[i],y:t.y}));
      for(let j=0;j<=n;j++){
        let value=0n;
        for(const t of row)value+=t.x*t.y[j];
        values[i*(n+1)+j]=value<0n?-1:value>0n?1:0;
      }
    }
    return values;
  }
  return {u:display(u),v:display(v),finite,signs};
}
