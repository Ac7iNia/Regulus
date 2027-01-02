import type {Equation,EquationSplit,HomogeneousInput,PlaneSection} from '@projective3d/contracts';
import {linearFactors} from './linear-factors.ts';
import {modularGcd} from './form-factors-gcd.ts';
import {integerPullback,integerQuotient} from './form-factors-integer.ts';
import {boundedFrame,checkOrderedFrame,conditionedWeights} from './frame-conditioned.ts';
import {squareFreeOnLine} from './form-factors-residue.ts';
import {quadricProducts} from './quadric-products.ts';
import {doublePlane} from './quadric-pencil.ts';
import {inverseFrame} from './coordinate-frame.ts';
import {liftTerms,termCount,weightBasis} from './homogenize.ts';
import {equationMemo,frameRevision,worldConversions} from './equation-revision.ts';
import {CoefficientField,algebraicWorld,expandAlgebraic,extensionSubstitute,hasAlgebraicFrame,isAlgebraicEquation,proportional,selectedField,substitute} from './equations.ts';
import {Ring} from './ideal.ts';
import type {SelectedField} from './selected-field.ts';
import {coefficient,constructionLimits,gcd,multiply,plus,times,PolynomialBudgetError,type Polynomial,type Rational as Q} from './polynomial.ts';
import {add,common,difference,divide,encode,negate,one,zero,type Poly} from './roots.ts';

type Term={powers:number[];value:Q};
type Budget={left:number;maxTerms?:number};
const budget=():Budget=>({left:400000});
function spend(work:Budget,n:number){
  work.left-=n;
  if(work.left<0)throw new Error('公共因子计算超出预算');
}
function bounded(q:Q){
  if(q.some(x=>x.toString(2).length>4096))throw new Error('公共因子系数超出预算');
  return q;
}
function accumulate(p:Polynomial,powers:number[],value:Q){
  if(!value[0])return;
  const key=powers.join(),old=p.get(key);
  const v=bounded(old?plus(old.value,value):value);
  if(v[0])p.set(key,{powers,value:v});else p.delete(key);
}
function constant(value:Q){
  const p:Polynomial=new Map();
  accumulate(p,[0,0,0,0],value);
  return p;
}
function linear(row:readonly Q[]){
  const p:Polynomial=new Map();
  row.forEach((q,i)=>accumulate(p,[0,1,2,3].map(j=>Number(i===j)),q));
  return p;
}
function product(a:Polynomial,b:Polynomial,work:Budget,maxDegree=constructionLimits.maxDegree){
  spend(work,1+a.size*b.size);
  const p=multiply(a,b,maxDegree);
  for(const [key,t] of p)if(!t.value[0])p.delete(key);else bounded(t.value);
  return p;
}
function order(a:Pick<Term,'powers'>,b:Pick<Term,'powers'>){
  for(let i=0;i<4;i++)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
  return 0;
}
function equation(p:Polynomial,monic=false):Equation{
  const sorted=[...p.values()].sort(order);
  if(!sorted.length)throw new Error('零多项式没有确定的次数');
  const degree=sorted[0].powers.reduce((a,b)=>a+b,0);
  const terms=sorted.map(({powers,value})=>({powers,coefficient:encode(monic?bounded(divide(value,sorted[0].value)):value)}));
  return {degree,terms};
}
function polynomial(e:Equation){
  const p:Polynomial=new Map();
  for(const t of e.terms)accumulate(p,[...t.powers],coefficient(t.coefficient));
  return p;
}
// The m nonzero entries in a linear row multiply distinct variables.
// The multinomial theorem gives exactly C(n+m-1,m-1) nonzero terms.
// Generate the requested row without retaining every preceding degree.
function sparseLinearPower(p:Polynomial,n:number,work:Budget){
  const out:Polynomial=new Map();
  if(!p.size)return out;
  let count=1;
  for(let j=1;j<p.size;j++)count=count*(n+j)/j;
  if(count>(work.maxTerms??50000))throw new PolynomialBudgetError('换基超出项数预算');
  spend(work,count);
  for(const t of p.values())for(const q of t.value){
    if(((q<0n?-q:q).toString(2).length-1)*n>=4096)throw new Error('换基系数超出预算');
  }
  if(p.size===1){
    const [{powers,value:[a,b]}]=p.values(),k=BigInt(n);
    accumulate(out,powers.map(v=>v*n),[a**k,b**k]);
    return out;
  }
  const rows=[...p.values()].map(t=>{
    const values=[one];
    for(let i=1;i<=n;i++)values.push(bounded(times(values[i-1],t.value)));
    return {axis:t.powers.indexOf(1),values};
  });
  const powers=[0,0,0,0];
  function distribute(i:number,remaining:number,weight:Q){
    const {axis,values}=rows[i];
    if(i===rows.length-1){
      powers[axis]=remaining;
      accumulate(out,powers.slice(),times(weight,values[remaining]));
      return;
    }
    let binomial=1n;
    for(let k=0;k<=remaining;k++){
      powers[axis]=k;
      distribute(i+1,remaining-k,times(weight,times(values[k],[binomial,1n])));
      if(k<remaining)binomial=binomial*BigInt(remaining-k)/BigInt(k+1);
    }
  }
  distribute(0,n,one);
  return out;
}
function powers(p:Polynomial,work:Budget){
  const list=[constant(one)];
  const cache=new Map<number,Polynomial>();
  let retained=0;
  return (n:number)=>{
    // A coordinate projection or a single monomial never allocates a
    // dense degree-indexed row. The coefficient bit budget still applies.
    if(!Number.isSafeInteger(n)||n<0||p.size>1&&n>constructionLimits.maxExponent)
      throw new PolynomialBudgetError('换基指数超出预算');
    if(n>12){
      const known=cache.get(n);
      if(known)return known;
      const row=sparseLinearPower(p,n,work);
      if(retained+row.size<=constructionLimits.maxTerms){retained+=row.size;cache.set(n,row);}
      return row;
    }
    while(list.length<=n)list.push(product(list.at(-1)!,p,work));
    return list[n];
  };
}
// A change of coefficients acts linearly on a fixed homogeneous layer.
// Retain one bounded, immutable snapshot of the last dense affine lift.
// Neither caller-owned power arrays nor the mutable result cross revisions.
let recentLift:{key:string;coefficients:string[];world:string;cost:number}|undefined;
function changingLift(e:Equation,matrix:Q[][],work:Budget){
  if(e.terms.length<32||e.terms.length>1024||isAlgebraicEquation(e))return pullback(e,matrix,work);
  const coefficients=e.terms.map(t=>t.coefficient);
  const key=JSON.stringify([e.degree,matrix.map(row=>row.map(encode)),e.terms.map(t=>t.powers)]);
  const size=coefficients.reduce((n,c)=>n+c.length,key.length);
  if(size>65536)return pullback(e,matrix,work);
  const before=work.left,old=recentLift;
  let result:Equation|undefined;
  if(old?.key===key&&old.cost<=before){
    const changed=e.terms.flatMap((t,i)=>t.coefficient!==old.coefficients[i]?[i]:[]);
    if(changed.length<=Math.min(16,e.terms.length/8))try{
      const terms=changed.map(i=>({
        powers:e.terms[i].powers,
        coefficient:encode(bounded(difference(bounded(coefficient(coefficients[i])),coefficient(old.coefficients[i]))))
      }));
      const p=polynomial(JSON.parse(old.world));
      const delta=pullbackPolynomial({degree:e.degree,terms},matrix,{left:before});
      for(const {powers,value} of delta.values())accumulate(p,powers,value);
      result=equation(p);
      // The ordinary charge depends on support and ordered matrix rows.
      // Do not grant more elimination work because the chart was warm.
      spend(work,old.cost);
    }catch{/* A large difference can still have a bounded full transform. */}
  }
  if(!result)result=pullback(e,matrix,work);
  if(result.terms.length<=1024){
    const world=JSON.stringify(result);
    if(world.length+size<=262144)recentLift={key,coefficients,world,cost:before-work.left};
  }
  return result;
}
// Put both equations in the same basis before deciding divisibility.
// In particular the fourth tetrahedral weight is not the world W.
function world(e:Equation,work:Budget){
  if(hasAlgebraicFrame(e))return algebraicWorld(e);
  if(!e.frame)return isAlgebraicEquation(e)?e:equation(polynomial(e));
  // A full binomial row can collapse under a shear long before it
  // reaches the dense-layer threshold. Use the same exact substitution
  // for mixed layers on either side of degree 64. Keep lazy lifts lazy.
  const mixed=e.degree>8&&e.degree<=1024&&!liftTerms(e)&&e.terms.length<=2*e.degree&&
    e.terms.some(t=>!t.powers.includes(e.degree))&&!isAlgebraicEquation(e);
  if(mixed&&work.left>=8192&&work.maxTerms===undefined){
    const packed=boundedFrame(e);
    if(packed){spend(work,packed.cost);return packed.world;}
  }
  const rows=inverseFrame(e.frame);
  if(mixed){
    const limit=Math.min(8192,work.left);
    const local={left:limit,maxTerms:Math.min(8192,work.maxTerms??8192)};
    try{
      const chart=conditionedWeights(e,local,rows);
      if(chart){
        const expansion={left:local.left,maxTerms:work.maxTerms};
        const result=integerPullback(chart.equation,chart.rows,expansion);
        spend(work,limit-expansion.left);
        return result;
      }
    }catch{/* Retain the ordinary bounded chart for other changes. */}
  }
  if(e.degree>=6&&e.degree<=1024&&(termCount(e)>2*e.degree||e.degree>64&&liftTerms(e))){
    // The sum of the four normalized barycentric rows is world W. Try
    // that basis first when a dense lift would otherwise cancel in f64.
    const trial={left:work.left};
    try{
      const p=weightBasis(e,n=>spend(trial,n));
      if(p.terms.length<termCount(e)){
        const value=changingLift(p,[...rows.slice(0,3),[zero,zero,zero,one]],trial);
        work.left=trial.left;
        return value;
      }
    }catch{/* Keep the original bounded substitution as a fallback. */}
  }
  // Small dense lifts also benefit from integer shears. Adjacent
  // barycentric rows can cancel before a large scale is raised to d.
  // From degree six the weight-basis reduction above gets first choice.
  const small=e.degree>=3&&e.degree<=5&&termCount(e)>=16;
  if((small||e.degree>8&&e.degree<=64&&termCount(e)>=96)&&!isAlgebraicEquation(e)){
    const trial={...work};
    try{
      const result=integerPullback(e,rows,trial);
      work.left=trial.left;
      return result;
    }catch{/* Large pivot denominators may cancel in direct substitution. */}
  }
  return pullback(e,rows,work);
}
const expanded=worldConversions();
export function worldEquation(e:Equation){
  checkOrderedFrame(e);
  return e.frame?expanded(e,liftTerms(e),()=>world(e,budget())):e;
}
export function pullback(e:Equation,matrix:Q[][],work:Budget=budget()){
  if(isAlgebraicEquation(e)){
    const field=selectedField(e.terms.map(t=>t.coefficient));
    const input=e.terms.map(t=>({powers:t.powers,value:field.read(t.coefficient)}));
    const terms=expandAlgebraic(new Ring([...'xyzw']),field,input,matrix.map(linear));
    if(!terms.length)throw new Error('代数限制恒为零');
    return {degree:e.degree,terms:terms.map(({powers,value})=>({powers,coefficient:field.encode(value)}))};
  }
  if(e.degree>=6&&e.degree<=1024&&matrix.length===4&&matrix.every(row=>row.length===4)&&
    (e.degree>64&&e.terms.length>=16||matrix.some(row=>row.some(q=>q.some(c=>c.toString(2).length*e.degree>=4096))))){
    // Packed shears pay for occupied powers only. A singular substitution
    // (e.g. restriction to a plane) still has a direct sparse fallback.
    const trial={...work};
    try{
      const result=integerPullback(e,matrix,trial);
      work.left=trial.left;
      return result;
    }catch{/* Clearing unrelated denominators can cost more than the direct expansion. */}
  }
  return equation(pullbackPolynomial(e,matrix,work));
}
function pullbackPolynomial(e:Equation,matrix:Q[][],work:Budget){
  const rows=matrix.map(row=>powers(linear(row),work));
  const p:Polynomial=new Map();
  for(const t of e.terms){
    let term=constant(coefficient(t.coefficient));
    for(let i=0;i<4;i++)if(t.powers[i])term=product(term,rows[i](t.powers[i]),work,e.degree);
    for(const {powers,value} of term.values())accumulate(p,powers,value);
    if(work.maxTerms&&p.size>work.maxTerms)throw new PolynomialBudgetError('换基超出项数预算');
  }
  return p;
}

// Exact lexicographic long division. A nondivisible leading term suffices
// to reject the candidate. Success proves the entire product identity.
function quotient(f:Equation,h:Equation,work:Budget):Equation|undefined{
  if(f.degree<=256&&f.terms.length>=64&&f.terms[0].powers.length===4&&h.terms[0]?.powers.length===4)
    return integerQuotient(f,h,work);
  const r=polynomial(f),q:Polynomial=new Map();
  const terms=[...polynomial(h).values()].sort(order),lead=terms[0];
  while(r.size){
    spend(work,r.size+terms.length);
    let first:Term|undefined;
    for(const t of r.values())if(!first||order(t,first)<0)first=t;
    const powers=first!.powers.map((n,i)=>n-lead.powers[i]);
    if(powers.some(x=>x<0))return;
    const value=bounded(divide(first!.value,lead.value));
    accumulate(q,powers,value);
    for(const term of terms)accumulate(r,term.powers.map((n,i)=>n+powers[i]),negate(times(value,term.value)));
  }
  return equation(q);
}

const integer=(n:number):Q=>[BigInt(n),1n];
function direction(e:Equation,v:Q[]){
  return substitute(e,v.map(x=>[x])).length>0;
}
const directions=[[1,2,3],[2,-1,1],[-3,5,2],[4,3,-2],[5,-4,7],[-2,-5,3],[7,2,-5],[1,3,6]]
  .map(row=>[...row.map(integer),one]);
function* slices(degree:number){
  yield* directions;
  // A nonzero affine polynomial of degree d cannot vanish on the
  // entire integer simplex i+j+k<=d (multivariate Newton interpolation).
  for(let n=0;n<=degree;n++)for(let x=0;x<=n;x++)for(let y=0;y<=n-x;y++)
    yield [integer(x),integer(y),integer(n-x-y),one];
}

// For L(t)=(s,u,1,0)+t*v with F(v)G(v) nonzero, every common
// homogeneous factor keeps its degree. The univariate gcd therefore
// bounds the true degree from above. An accidental extra root can only
// increase this bound, never certify a spurious factor.
function probe(f:Equation,g:Equation,v:Q[],s:number,u:number,work:Budget){
  const path:Poly[]=[[integer(s),v[0]],[integer(u),v[1]],[one,v[2]],[zero,one]];
  spend(work,(f.terms.length+g.terms.length)*(f.degree+g.degree));
  const a=substitute(f,path),b=substitute(g,path);
  if(a.length!==f.degree+1||b.length!==g.degree+1)throw new Error('直线限制降次');
  a.forEach(bounded);b.forEach(bounded);
  return common(a,b);
}

// Recover the monic gcd from its coefficients in t on a triangular
// Newton grid. Homogenize each difference with Z'=Z-v_z W.
function interpolate(grid:Poly[][],v:Q[],s:number,u:number,work:Budget){
  const d=grid[0][0].length-1;
  const z=linear([zero,zero,one,negate(v[2])]);
  const zPower=powers(z,work);
  function basis(axis:number,offset:number){
    const list=[constant(one)];
    for(let i=0;i<d;i++){
      const row=[zero,zero,zero,negate(v[axis])];
      row[axis]=one;
      const term=linear(row);
      for(const t of z.values())accumulate(term,t.powers,times(integer(-offset-i),t.value));
      for(const t of term.values())t.value=divide(t.value,integer(i+1));
      list.push(product(list[i],term,work));
    }
    return list;
  }
  const x=basis(0,s),y=basis(1,u);
  const p:Polynomial=new Map();
  // Apply forward differences in the two axes in place, highest index first.
  for(const row of grid)for(let n=1;n<row.length;n++)for(let j=row.length-1;j>=n;j--)
    row[j]=row[j].map((c,k)=>difference(c,row[j-1][k]));
  for(let n=1;n<=d;n++)for(let i=d;i>=n;i--)for(let j=0;j<=d-i;j++)
    grid[i][j]=grid[i][j].map((c,k)=>difference(c,grid[i-1][j][k]));
  for(let i=0;i<=d;i++)for(let j=0;j<=d-i;j++){
    const xy=product(x[i],y[j],work);
    for(let k=0;k<=d-i-j;k++){
      const c=grid[i][j][k];
      if(!c[0])continue;
      for(const t of product(xy,zPower(d-i-j-k),work).values()){
        const powers=[...t.powers];powers[3]+=k;
        accumulate(p,powers,times(c,t.value));
      }
    }
  }
  return p;
}

type Factor={common:Equation;quotients:[Equation,Equation]};

// On the coordinate torus, raising all coordinates to the k-th power is
// finite and unramified in characteristic zero. It preserves gcds and the
// multiplicity of each component (although components can split). Strip
// the coordinate hyperplanes first: those are precisely the branch locus.
function coordinatePowers(forms:Equation[],work:Budget){
  if(forms.every(f=>f.degree<=12))return;
  const minima=forms.map(f=>{
    spend(work,f.terms.length);
    return [0,1,2,3].map(i=>f.terms.reduce((n,t)=>Math.min(n,t.powers[i]),f.degree));
  });
  let k=0n;
  for(const [j,f] of forms.entries())for(const t of f.terms)for(let i=0;i<4;i++){
    if(k!==1n)k=gcd(k,BigInt(t.powers[i]-minima[j][i]));
  }
  const scale=Number(k)||1;
  if(scale===1&&minima.every(row=>row.every(x=>!x)))return;
  const bases=forms.map((f,j)=>({
    degree:(f.degree-minima[j].reduce((a,b)=>a+b))/scale,
    terms:f.terms.map(t=>({...t,powers:t.powers.map((n,i)=>(n-minima[j][i])/scale)})),
  }));
  function lift(base:Equation,powers:number[]):Equation{
    return {degree:base.degree*scale+powers.reduce((a,b)=>a+b),
      terms:base.terms.map(t=>({...t,powers:t.powers.map((n,i)=>n*scale+powers[i])}))};
  }
  return {minima,bases,lift};
}

function factor(f:Equation,g:Equation,work:Budget):Factor|null{
  function verify(h:Equation):Factor|undefined{
    const left=quotient(f,h,work),right=left&&quotient(g,h,work);
    if(left&&right)return {common:h,quotients:[left,right]};
  }
  function proven(h:Equation){
    const result=verify(h);
    if(!result)throw new Error('公共因子整除校验失败');
    return result;
  }
  if(proportional(f,g))return proven(equation(polynomial(f),true));
  if(f.degree===1||g.degree===1)return verify(equation(polynomial(f.degree===1?f:g),true))??null;
  if(f.terms.length===1||g.terms.length===1){
    const terms=[...f.terms,...g.terms];
    const powers=[0,1,2,3].map(i=>terms.reduce((n,t)=>Math.min(n,t.powers[i]),f.degree));
    if(!powers.some(Boolean))return null;
    return proven({degree:powers.reduce((a,b)=>a+b),terms:[{coefficient:'1',powers}]});
  }
  const compressed=coordinatePowers([f,g],work);
  if(compressed){
    const {bases,minima,lift}=compressed;
    const powers=minima[0].map((n,i)=>Math.min(n,minima[1][i]));
    const common=factor(bases[0],bases[1],work)?.common;
    if(!common&&!powers.some(Boolean))return null;
    return proven(lift(common??equation(constant(one)),powers));
  }
  const peak=Math.max(f.degree,g.degree);
  if(peak<=256&&(peak>8||f.terms.length+g.terms.length>96)){
    const result=modularGcd(f,g,work);
    if(result!==undefined)return result;
    if(peak>36||f.terms.length+g.terms.length>1200)throw new Error('模素数公共因子恢复超出预算');
  }
  let n=-1;
  attempts:for(const v of slices(f.degree+g.degree)){
    n++;
    spend(work,f.terms.length+g.terms.length);
    if(!direction(f,v)||!direction(g,v))continue;
    const s=2+n,u=3-n*2;
    const first=probe(f,g,v,s,u,work),d=first.length-1;
    if(!d)return null;
    const grid:Poly[][]=[];
    for(let i=0;i<=d;i++){
      const row:Poly[]=[];grid.push(row);
      for(let j=0;j<=d-i;j++){
        const sample=i||j?probe(f,g,v,s+i,u+j,work):first;
        if(sample.length===1)return null;
        if(sample.length!==d+1)continue attempts;
        row.push(sample);
      }
    }
    const confirmed=verify(equation(interpolate(grid,v,s,u,work),true));
    if(confirmed)return confirmed;
  }
  throw new Error('未能认证公共因子');
}

function planeFactors(e:Equation){
  const {factors,remainder,warning}=linearFactors(polynomial(e));
  const planes=factors.map(({polynomial,multiplicity})=>({equation:equation(polynomial),multiplicity}));
  return {planes,remainder:equation(remainder),warning};
}

// Sampling the product can hide an entire component inside the unresolved
// cells of a much larger one. Only separate verified factors. This limited
// split never changes the construction, multiplicities or intersection data.
export function previewFactors(e:Equation):Equation[]|undefined{
  if(e.frame||e.degree<2||e.degree>4)return;
  try{
    if(e.degree===4){
      const pair=quadricProducts(polynomial(e));
      if(pair)return pair.map(p=>equation(p));
    }
    if(e.degree===3){
      const {planes,remainder}=planeFactors(e);
      if(planes.length)return [...planes.map(p=>p.equation),...(remainder.degree?[remainder]:[])];
    }
  }catch{/* Fall back to the original implicit interpolant. */}
}

// The gcd is computed in homogeneous coordinates, before taking charts.
// A factor introduced only by cutting with w=0 is not a common surface.
export function splitSystem(equations:readonly Equation[]){
  const work=budget();
  const common=commonDivisor(equations,work);
  if(!common)return;
  return splitBy(equations,common,work);
}
function splitBy(equations:readonly Equation[],common:Equation,work:Budget){
  const residual=equations.map(f=>{
    const q=quotient(f,common,work);
    if(!q)throw new Error('公共因子整除校验失败');
    return q;
  });
  return {common,residual,planeFactors:planeFactors(common)};
}
function commonDivisor(equations:readonly Equation[],work:Budget){
  const ordered=[...equations].sort((a,b)=>a.degree-b.degree);
  let common=ordered[0];
  for(const next of ordered.slice(1)){
    const pair=factor(common,next,work);
    if(!pair)return;
    common=pair.common;
  }
  return common;
}

// Internal operations on nonzero four-variable forms in a common basis.
// Higher-level callers validate the frame and share one computation budget.
export {commonDivisor as formGcd,quotient as formQuotient,equation as formEquation,polynomial as formPolynomial,
  interpolate as interpolateForm};

function lineBasis(planes:readonly Equation[]){
  const rows=planes.map(eq=>{
    const row=[zero,zero,zero,zero];
    for(const t of eq.terms)row[t.powers.indexOf(1)]=coefficient(t.coefficient);
    return row;
  });
  const pivots:number[]=[];
  for(let i=0;i<4&&pivots.length<2;i++){
    const r=pivots.length;
    if(r===0&&!rows[0][i][0])[rows[0],rows[1]]=[rows[1],rows[0]];
    if(!rows[r][i][0])continue;
    rows[r]=rows[r].map(x=>divide(x,rows[r][i]));
    const other=rows[1-r];
    rows[1-r]=other.map((x,j)=>difference(x,times(other[i],rows[r][j])));
    pivots.push(i);
  }
  if(pivots.length!==2)throw new Error('余式直线秩不足');
  return {rows,pivots};
}
function residualLine({common,quotients}:Factor){
  if(quotients.some(t=>t.degree!==1))return;
  const {rows,pivots}=lineBasis(quotients);
  const [a,b]=[0,1,2,3].filter(i=>!pivots.includes(i)).map(i=>{
    const point=[zero,zero,zero,zero];point[i]=one;
    pivots.forEach((k,j)=>point[k]=negate(rows[j][i]));
    return point;
  });
  const point=(p:Q[])=>p.map(encode) as unknown as HomogeneousInput;
  const points=[point(a),point(b)] as const;
  const contained=!substitute(common,a.map((x,i)=>[x,b[i]])).length;
  return {points,ideal:!a[3][0]&&!b[3][0],contained};
}

export function splitEquations(a:Equation,b:Equation):EquationSplit{
  try{
    const work=budget();
    if(isAlgebraicEquation(a)||isAlgebraicEquation(b)){
      a=worldEquation(a);b=worldEquation(b);
      if(isAlgebraicEquation(a)||isAlgebraicEquation(b))return splitAlgebraic(a,b,work);
    }
    // Coprimality is invariant under an invertible change of basis. A
    // plane test in the shared input frame avoids expanding large sparse
    // powers into dense world forms. Shared factors still export in world.
    if(a.frame&&b.frame&&Math.max(a.degree,b.degree)>12&&(a.degree===1||b.degree===1)&&
      frameRevision(a.frame)===frameRevision(b.frame)){
      inverseFrame(a.frame);
      if(!factor(equation(polynomial(a)),equation(polynomial(b)),work))return {status:'coprime'};
    }
    const pair=factor(world(a,work),world(b,work),work);
    return pair?{status:'shared',...pair,planeFactors:planeFactors(pair.common),line:residualLine(pair)}:{status:'coprime'};
  }catch(error){
    return {status:'unknown',reason:error instanceof Error?error.message:'未能认证公共因子'};
  }
}

type AlgebraicForm=Map<string,{powers:number[];value:Poly}>;
function algebraicForms(field:SelectedField,work:Budget){
  const accumulate=(p:AlgebraicForm,powers:number[],value:Poly)=>{
    spend(work,1);
    const key=powers.join();
    const sum=add(p.get(key)?.value??[],value);
    sum.forEach(bounded);
    if(field.zero(sum))p.delete(key);
    else p.set(key,{powers,value:sum});
  };
  const from=(e:Equation)=>{
    const p:AlgebraicForm=new Map();
    for(const t of e.terms)accumulate(p,[...t.powers],field.read(t.coefficient));
    return p;
  };
  const to=(p:AlgebraicForm):Equation=>{
    if(!p.size)throw new Error('零多项式没有确定的次数');
    const terms=[...p.values()].map(({powers,value})=>({powers,coefficient:field.encode(value)}));
    return {degree:terms[0].powers.reduce((a,b)=>a+b,0),terms};
  };
  const divide=(p:AlgebraicForm,d:AlgebraicForm)=>{
    const r=new Map(p),q:AlgebraicForm=new Map();
    const sorted=[...d.values()].sort(order),head=sorted[0];
    if(!head)throw new Error('多项式除零');
    while(r.size){
      spend(work,r.size+d.size);
      const a=[...r.values()].sort(order)[0];
      const shift=a.powers.map((k,i)=>k-head.powers[i]);
      if(shift.some(n=>n<0))break;
      const c=field.div(a.value,head.value);
      accumulate(q,shift,c);
      for(const t of sorted)accumulate(r,t.powers.map((k,i)=>k+shift[i]),field.mul(c,t.value).map(negate));
    }
    return r.size?undefined:q;
  };
  return {accumulate,from,to,divide};
}
// Line gcds and square-free layers use the same selected embedding. Make
// each divisor monic once, and meter every coefficient operation so that
// the budget also covers growth inside the Euclidean algorithm.
export function layerPolynomials(field:SelectedField,work:Budget){
  function check(x:Poly){x.forEach(bounded);return x;}
  function mul(x:Poly,y:Poly){
    spend(work,1+x.length*y.length);
    return check(field.mul(x,y));
  }
  function monic(p:Poly[]){
    if(!p.length)return p;
    const lead=p.at(-1)!;
    if(lead.length===1&&lead[0][0]===lead[0][1])return p;
    spend(work,field.dimension**2);
    const inverse=check(field.div([one],lead));
    return [...p.slice(0,-1).map(x=>mul(x,inverse)),[one]];
  }
  function div(a:Poly[],b:Poly[]){
    if(!b.length)throw new Error('代数分层多项式除零');
    const q=Array.from({length:Math.max(0,a.length-b.length+1)},():Poly=>[]);
    const r=a.slice();
    while(r.length>=b.length){
      const k=r.length-b.length,c=q[k]=r.pop()!;
      for(let j=0;j<b.length-1;j++)r[j+k]=check(add(r[j+k],mul(c,b[j]).map(negate)));
      while(r.length&&field.zero(r.at(-1)!))r.pop();
    }
    return {q,r};
  }
  function gcd(a:Poly[],b:Poly[]){
    while(b.length){
      b=monic(b);
      [a,b]=[b,div(a,b).r];
    }
    return monic(a);
  }
  function quotient(a:Poly[],b:Poly[]){
    const lead=b.at(-1);
    if(!lead||lead.length!==1||lead[0][0]!==lead[0][1])throw new Error('代数分层要求首一除式');
    const {q,r}=div(a,b);
    if(r.length)throw new Error('代数分层整除回验失败');
    return q;
  }
  return {monic,gcd,quotient};
}

function splitAlgebraic(a:Equation,b:Equation,work:Budget):EquationSplit{
  const field=selectedField([...a.terms,...b.terms].map(t=>t.coefficient));
  const {accumulate,from,to,divide}=algebraicForms(field,work);
  const [f,g]=[a,b].map(from);
  const verify=(h:AlgebraicForm):EquationSplit|undefined=>{
    const left=divide(f,h),right=left&&divide(g,h);
    if(!left||!right)return;
    const common=to(h);
    const unit:Equation={degree:0,terms:[{powers:[0,0,0,0],coefficient:'1'}]};
    const factors=common.degree===1?{planes:[{equation:common,multiplicity:1}],remainder:unit}:
      {planes:[],remainder:common,warning:'代数公共曲面尚未分解一次因子'};
    return {status:'shared',common,quotients:[to(left),to(right)],planeFactors:factors};
  };
  if(a.degree===1||b.degree===1)return verify(a.degree===1?f:g)??{status:'coprime'};
  const {gcd}=layerPolynomials(field,work);
  let n=-1;
  attempts:for(const v of slices(a.degree+b.degree)){
    n++;
    const s=2+n,u=3-2*n;
    function sample(i:number,j:number){
      spend(work,(a.terms.length+b.terms.length)*(a.degree+b.degree)*(field.dimension+1));
      const path=[[integer(s+i),v[0]],[integer(u+j),v[1]],[one,v[2]],[zero,one]];
      const x=extensionSubstitute(field,a,path),y=extensionSubstitute(field,b,path);
      if(x.length!==a.degree+1||y.length!==b.degree+1)return;
      return gcd(x,y);
    }
    const first=sample(0,0);
    if(!first)continue;
    const d=first.length-1;
    if(!d)return {status:'coprime'};
    const grid:Poly[][][]=[];
    for(let i=0;i<=d;i++){
      grid.push([]);
      for(let j=0;j<=d-i;j++){
        const row=i||j?sample(i,j):first;
        if(!row||row.length!==first.length)continue attempts;
        grid[i].push(row);
      }
    }
    // Interpolation is Q-linear in either a power or a multiquadratic
    // basis. Reconstruct each coordinate, then verify both divisions.
    const h:AlgebraicForm=new Map();
    for(let k=0;k<field.dimension;k++){
      const rational=grid.map(row=>row.map(poly=>poly.map(p=>p[k]??zero)));
      for(const t of interpolate(rational,v,s,u,work).values())accumulate(h,t.powers,[...Array<Q>(k).fill(zero),t.value]);
    }
    const result=verify(h);
    if(result)return result;
  }
  throw new Error('代数公共因子未能认证');
}

// A direction v with F(v) != 0 differentiates every nonconstant
// homogeneous factor nontrivially. In characteristic zero F/gcd(F,DvF)
// has exactly the same support. Certification must propagate budget failures,
// whereas sampling may always fall back to the original equation.
const supports=equationMemo(reduceSupport,x=>[x]);
export function cachedPreviewSupport(e:Equation){return supports.peek(e,liftTerms(e));}
export function previewSupport(e:Equation):Equation{
  return supports(e,liftTerms(e));
}
function reduceSupport(e:Equation):Equation{
  // The optional directional gcd builds all lower powers. Sparse sections
  // above this scale remain exact without expanding a dense univariate.
  if(e.degree>1024)return e;
  try{return squareFreeForm(e,budget());}
  catch{return e;}
}
// With A nonzero, F = A t^4 + B t^3 + C t^2 + ... determines
// Q = 8 A^2 t^2 + 4 A B t + 4 A C - B^2 as the only possible
// square root up to scale. Verify Q^2 = 64 A^3 F in the selected
// field. A nonzero 8 A C - 3 B^2 rules out a repeated plane in Q.
function doubleQuadric(field:SelectedField,source:AlgebraicForm,i:number,work:Budget){
  // Reserve tight budgets for the ordinary directional proof. This
  // attempt costs <=10+6+18+35+100 accumulations, even on a miss.
  if(work.left<16384||source.size>35)return;
  const terms=[...source.values()];
  if(terms.some(({powers:p})=>p.length!==4||p.some(n=>!Number.isSafeInteger(n)||n<0)||
    p[0]+p[1]+p[2]+p[3]!==4))return;
  const a=terms.find(t=>t.powers[i]===4)!.value;
  const {accumulate,to}=algebraicForms(field,work);
  const q:AlgebraicForm=new Map(),rank:AlgebraicForm=new Map();
  const cubic=terms.filter(t=>t.powers[i]===3);
  const scale=(value:Poly,n:bigint)=>value.map(x=>times(x,[n,1n]));
  for(const t of terms){
    const n=t.powers[i];
    if(n<2)continue;
    const p=t.powers.slice();p[i]-=2;
    const value=field.mul(a,t.value);
    accumulate(q,p,scale(value,n===4?8n:4n));
    if(n===2)accumulate(rank,p,scale(value,8n));
  }
  for(const u of cubic)for(const v of cubic){
    const p=u.powers.map((x,j)=>j===i?0:x+v.powers[j]),value=field.mul(u.value,v.value);
    accumulate(q,p,scale(value,-1n));
    accumulate(rank,p,scale(value,-3n));
  }
  if(!rank.size)return;
  const residual:AlgebraicForm=new Map(),factor=scale(field.mul(a,field.mul(a,a)),-64n);
  for(const t of terms)accumulate(residual,t.powers,field.mul(t.value,factor));
  for(const u of q.values())for(const v of q.values())
    accumulate(residual,u.powers.map((x,j)=>x+v.powers[j]),field.mul(u.value,v.value));
  if(!residual.size)return to(q);
}

// Rounding a repeated algebraic line before taking the support can turn it
// into a cluster of unrelated roots. Use the same directional identity as
// over Q, with both divisions verified in the selected real embedding.
function algebraicSupport(e:Equation,work:Budget){
  if(e.frame||e.degree>12||e.terms.length>128)throw new Error('代数支撑超出分解预算');
  const field=new CoefficientField(e.terms.map(t=>t.coefficient));
  if(field.dimension>8)throw new Error('代数支撑的系数域超出预算');
  const {from,to,accumulate}=algebraicForms(field,work);
  // A nonzero pure quartic coefficient supplies the square proof and
  // keeps its fallback derivative in the same small coefficient field.
  // At other degrees retain the mixed direction: it can annihilate
  // entire powers and make the difference between fitting and exceeding
  // the original interpolation budget.
  const source=from(e),axes=[0,1,2,3];
  const pivot=e.degree===4?axes.find(i=>source.has(axes.map(j=>i===j?4:0).join())):undefined;
  if(pivot!==undefined)try{
    const quadric=doubleQuadric(field,source,pivot,work);
    if(quadric)return quadric;
  }catch{/* The unscaled directional identity may still fit. */}
  const v=pivot===undefined?directions.find(row=>extensionSubstitute(field,e,row.map(x=>[x])).length):
    axes.map(j=>j===pivot?one:zero);
  if(!v)throw new Error('未能认证平方自由方向');
  const derivative:AlgebraicForm=new Map();
  for(const t of source.values())t.powers.forEach((n,i)=>{
    if(!n||!v[i][0])return;
    const powers=t.powers.slice();powers[i]--;
    accumulate(derivative,powers,field.mul(t.value,[times(integer(n),v[i])]));
  });
  const split=splitAlgebraic(e,to(derivative),work);
  if(split.status==='unknown')throw new Error(split.reason);
  return split.status==='shared'?split.quotients[0]:e;
}
export function squareFreeForm(e:Equation,work:Budget):Equation{
  if(e.degree<2)return e;
  if(!e.frame&&isAlgebraicEquation(e))return algebraicSupport(e,work);
  const p=polynomial(e),f=equation(p);
  const compressed=coordinatePowers([f],work);
  if(compressed){
    const {bases,minima,lift}=compressed;
    const support=lift(squareFreeForm(bases[0],work),minima[0].map(n=>Math.min(1,n)));
    if(support.degree===e.degree)return e;
    if(!quotient(f,support,work))throw new Error('原坐标支撑整除校验失败');
    return {...support,frame:e.frame};
  }
  if(squareFreeOnLine(f,work))return e;
  // A nonzero pure power already proves F(v) != 0 at that coordinate
  // vector. Prefer the partial derivative with the fewest active terms
  // before trying a mixed direction, which can quadruple the support.
  const axes=[0,1,2,3].map(i=>({i,size:f.terms.reduce((n,t)=>n+Number(t.powers[i]>0),0)}));
  const pivot=axes.sort((a,b)=>a.size-b.size).find(({i})=>f.terms.some(t=>t.powers[i]===f.degree));
  let v=pivot&&[0,1,2,3].map(i=>i===pivot.i?one:zero);
  // An entire repeated component can pass through all preferred
  // directions. Continue on the integer simplex, charging the extra
  // trials to the same budget as the two polynomial divisions.
  let trials=0;
  if(!v)for(const candidate of slices(f.degree)){
    if(++trials>directions.length)spend(work,f.terms.length*(f.degree+1));
    if(direction(f,candidate)){v=candidate;break;}
  }
  if(!v)throw new Error('未能认证平方自由分解');
  const derivative:Polynomial=new Map(),axis=v;
  for(const t of p.values())t.powers.forEach((n,i)=>{
    if(!n||!axis[i][0])return;
    const powers=[...t.powers];powers[i]--;
    accumulate(derivative,powers,times(t.value,times(integer(n),axis[i])));
  });
  const repeated=factor(f,equation(derivative),work);
  return repeated?{...repeated.quotients[0],frame:e.frame}:e;
}

export function planeProjection(plane:Equation){
  const normal=[zero,zero,zero,zero];
  for(const t of plane.terms)normal[t.powers.indexOf(1)]=coefficient(t.coefficient);
  // Eliminate the largest spatial coefficient to avoid magnifying
  // interpolation errors on nearly axis-aligned affine planes.
  let i=3;
  for(let j=0;j<3;j++){
    const [a,b]=normal[j],[c,d]=normal[i];
    if(a&&(i===3||a*a*d*d>c*c*b*b))i=j;
  }
  // For the ideal plane this sets W=0, without normalizing a point.
  const rows=normal.map((_,j)=>normal.map((_,k)=>j===k?one:zero));
  rows[i]=normal.map((x,j)=>i===j?zero:negate(divide(x,normal[i])));
  return rows;
}

// A plane equation turns all other constraints into ternary forms. Their
// homogeneous gcd cuts out the entire planar curve, including at W=0.
// Drop factors already contained in the known common surface before
// reporting the curve. Saturation later removes curve points from the roots.
function planarDivisor(plane:Equation,others:readonly Equation[],surface:Equation|undefined,work:Budget){
  const rows=planeProjection(plane);
  function restrict(f:Equation){
    const p=pullbackPolynomial(f,rows,work);
    return p.size?equation(p):undefined;
  }
  const forms=others.map(restrict).filter((p):p is Equation=>!!p);
  if(!forms.length)return;
  let divisor=commonDivisor(forms,work);
  if(surface&&divisor){
    const h=restrict(surface);
    if(!h)return;
    while(divisor.degree){
      const overlap=factor(divisor,h,work);
      if(!overlap)break;
      divisor=overlap.quotients[0];
    }
  }
  if(divisor?.degree)return [plane,divisor] as const;
}
export function separateCurve(equations:readonly Equation[],surface?:Equation){
  if(equations.length<3||equations.some(e=>!e.degree))return;
  const work=budget();
  const onPlane=(plane:Equation,others:readonly Equation[])=>planarDivisor(plane,others,surface,work);
  const k=equations.findIndex(e=>e.degree===1);
  if(k>=0){
    const curve=onPlane(equations[k],equations.filter((_,j)=>j!==k));
    if(curve)return {curve,guard:curve[1]};
    return;
  }
  // If every equation except F contains D, all solutions on D are
  // exactly V(F,D). There is no surface here: the global gcd was removed.
  for(const [i,f] of equations.entries()){
    const d=commonDivisor(equations.filter((_,j)=>j!==i),work);
    if(!d)continue;
    const curve=d.degree===1?onPlane(d,[f]):!surface?[f,d] as const:undefined;
    if(curve)return {curve,guard:d};
  }
}

export type CurvePair=readonly [Equation,Equation];

function canonicalLine(planes:readonly Equation[]):CurvePair{
  const [a,b]=lineBasis(planes).rows.map(row=>equation(linear(row)));
  return [a,b];
}

// The complementary factor of a verified ideal product is generated
// by these independent linear forms. The other factor is a nonplanar
// integral curve, so it cannot contribute another common divisor.
export function linearComponent(equations:readonly Equation[],planes:readonly Equation[]){
  if(planes.length===1)return splitBy(equations,equation(polynomial(planes[0]),true),budget());
  const commonCurve=canonicalLine(planes);
  return {commonCurve,commonCurves:[commonCurve]};
}

// Search for rational carrier planes in the input and in homogeneous ideal
// consequences. Only the gcd of ALL original restrictions can certify a
// curve. A plane factor of one equation alone is never sufficient.
export function planarComponents(equations:readonly Equation[],surface:Equation|undefined,
  primary:CurvePair|undefined,consequences:readonly Polynomial[]=[]){
  if(equations.some(e=>!e.degree))return [];
  const work=budget();
  const carriers=new Map<string,Equation>(),curves=new Map<string,CurvePair>();
  function addPlane(plane:Equation){
    const p=equation(polynomial(plane),true);
    carriers.set(JSON.stringify(p),p);
    if(carriers.size>32)throw new Error('公共曲线的候选平面过多');
  }
  function addFactors(e:Equation){
    if(e.degree===1){addPlane(e);return true;}
    const {planes,remainder,warning}=planeFactors(e);
    if(warning)throw new Error(warning);
    for(const p of planes)addPlane(p.equation);
    return !remainder.degree;
  }
  // A general complete intersection may already include these plane
  // sections. Keep it intact unless one defining form splits completely.
  if(primary&&!addFactors(primary[0])&&!addFactors(primary[1]))return [primary];
  for(const e of equations)addFactors(e);
  for(const p of consequences)if(p.size)addFactors(equation(p));
  for(const plane of carriers.values()){
    const section=planarDivisor(plane,equations,surface,work);
    if(!section)continue;
    const {planes,remainder,warning}=planeFactors(section[1]);
    if(warning)throw new Error(warning);
    for(const entry of planes){
      // The row space, not a particular pair of carriers, identifies a line.
      const line=canonicalLine([plane,entry.equation]);
      curves.set(JSON.stringify(line),line);
    }
    // Any remaining nonlinear part has no rational line factor, so it
    // cannot share a component with a different rational carrier plane.
    if(remainder.degree){
      const pair=[plane,equation(polynomial(remainder),true)] as const;
      curves.set(JSON.stringify(pair),pair);
    }
    if(curves.size>32)throw new Error('公共曲线分量超过 32 个');
  }
  return [...curves].sort(([a,u],[b,v])=>u[1].degree-v[1].degree||(a<b?-1:a>b?1:0)).map(([,pair])=>pair);
}

// On a plane, eliminate a spatial variable while preserving the homogeneous
// W coordinate. Repeated factors may appear only after this restriction.
export function planeSection(pair:readonly Equation[]):PlaneSection|undefined{
  if(pair.length!==2)return;
  const direct=pair.some(e=>e.degree===1)&&pair.some(e=>e.degree>1);
  if(!direct&&!pair.every(e=>e.degree===2))return;
  try{
    const work=budget();
    const a=world(pair[0],work),b=world(pair[1],work);
    const source=direct?{plane:a.degree===1?a:b,surface:a.degree===1?b:a,weights:undefined}:doublePlane(a,b);
    if(!source)return;
    const {plane,surface,weights}=source;
    if(isAlgebraicEquation(plane)){
      const field=new CoefficientField([...plane.terms,...surface.terms].map(t=>t.coefficient));
      const {from,accumulate,to}=algebraicForms(field,work);
      const form=from(plane),p=from(surface),rest:AlgebraicForm=new Map();
      const lead=[...form.values()].sort(order)[0],axis=lead.powers.indexOf(1);
      form.delete(lead.powers.join());
      if(form.size<=1){
        // A monomial projection preserves sparsity. Bound coefficient size
        // at every squaring, including powers whose final exponent is huge.
        const [part]=form.values(),powers=part?[field.div(part.value,lead.value).map(negate)]:[];
        const mul=(a:Poly,b:Poly)=>{
          spend(work,field.dimension**2);
          return field.mul(a,b).map(bounded);
        };
        for(const t of p.values()){
          const n=t.powers[axis];
          if(!n){accumulate(rest,t.powers,t.value);continue;}
          if(!part)continue;
          if(!Number.isSafeInteger(n)||n<0)return;
          let c=t.value;
          for(let k=n,i=0;k;k=Math.floor(k/2),i++){
            if(!powers[i])powers.push(mul(powers[i-1],powers[i-1]));
            if(k%2)c=mul(c,powers[i]);
          }
          accumulate(rest,t.powers.map((v,i)=>i===axis?0:v+n*part.powers[i]),c);
        }
      }else{
        const top=[...p.values()].reduce((n,t)=>Math.max(n,t.powers[axis]),0);
        if(top>constructionLimits.maxExponent)return;
        // Replace one factor of the pivot coordinate per pass.
        for(let k=top;k>=0;k--){
          spend(work,p.size);
          for(const [key,t] of p){
            if(t.powers[axis]!==k)continue;
            p.delete(key);
            if(!k){rest.set(key,t);continue;}
            const c=field.div(t.value,lead.value).map(negate);
            for(const part of form.values())accumulate(p,t.powers.map((v,i)=>v+part.powers[i]-Number(i===axis)),field.mul(c,part.value));
          }
        }
      }
      const restriction=to(rest);
      return {plane,restriction,support:previewSupport(restriction),weights};
    }
    const rows=planeProjection(plane);
    const restriction=pullback(surface,rows,work);
    const support=previewSupport(restriction);
    return {plane,restriction,support,weights};
  }catch{ /* The original pair remains available for ordinary contouring. */ }
}
