import {isAlgebraicEquation,algebraicSurfaceSection} from './equations.ts';
import type {ConstructionResult,Equation,GeometryValue,ParameterTerm,SurfaceSection} from '@projective3d/contracts';
import {saturateBaseFactor} from './bivariate-gcd.ts';
import {frameMatrix,inverseFrame} from './coordinate-frame.ts';
import {add,coefficient,multiply,numeric,parsePolynomial,plus,PolynomialBudgetError,times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,one,zero} from './roots.ts';
import {sectionPreview} from './surface-preview.ts';

type MapValue=NonNullable<GeometryValue['parameterMap']>;
const constant=(value:Q):Polynomial=>value[0]?new Map([['0,0',{powers:[0,0],value}]]):new Map();
const high=1n<<8192n,low=-(high>>1n);
const exceedsBudget=([n,d]:Q)=>n>=high||n<=low||d>=high;
function hasWideCoefficient(p:Polynomial){
  for(const term of p.values())if(exceedsBudget(term.value))return true;
  return false;
}
function compact(p:Polynomial){
  for(const [k,t] of p){
    if(!t.value[0])p.delete(k);
    else if(exceedsBudget(t.value))throw new PolynomialBudgetError('参数域方程系数超出计算预算');
  }
  return p;
}
function terms(p:Polynomial):ParameterTerm[]{
  return Array.from(p.values(),({powers:[a,b],value}):ParameterTerm=>({powers:[a,b],coefficient:encode(value)}))
    .sort(({powers:[a,b]},{powers:[c,d]})=>(c+d)-(a+b)||c-a);
}
function changeBasis(matrix:Q[][],p:Polynomial[]){
  return matrix.map(row=>compact(row.reduce<Polynomial>((sum,x,i)=>add(sum,multiply(constant(x),p[i])),new Map())));
}

// Retain all four components, including common factors. Cancelling them
// would silently extend the domain across the base locus.
function pullback(map:MapValue,e:Equation){
  if(map.variables.length!==2)throw new Error('求交需要双参数曲面');
  const p=map.polynomials.map(poly=>new Map(poly.map(t=>[t.powers.join(),{powers:[...t.powers],value:coefficient(t.coefficient)}])));
  for(const component of p)for(const [key,term] of component)if(!term.value[0])component.delete(key);
  if(!map.homogeneous)p.push(constant(one));
  const world=map.frame?changeBasis(frameMatrix(map.frame),p):p;
  const local=e.frame?changeBasis(inverseFrame(e.frame),world):world;
  // A coordinate hyperplane already has its exact pullback. Do not expand
  // it by multiplying by 1, which can reject a valid wide input coefficient.
  const single=e.terms.length===1?e.terms[0]:undefined;
  if(single?.coefficient==='1'&&e.degree===1){
    const axis=single.powers.indexOf(1);
    if(axis>=0&&single.powers.every((k,i)=>i===axis||k===0))return {world,f:local[axis]};
  }
  let budget=300000;
  const product=(a:Polynomial,b:Polynomial)=>{
    budget-=a.size*b.size;
    if(budget<0)throw new PolynomialBudgetError('参数域方程展开超过计算预算');
    return compact(multiply(a,b,36));
  };
  const powers=local.map(component=>{
    const cache=[constant(one)];
    return (k:number)=>{
      while(cache.length<=k)cache.push(product(cache.at(-1)!,component));
      return cache[k];
    };
  });
  let f:Polynomial=new Map();
  for(const t of e.terms){
    let term=constant(coefficient(t.coefficient));
    for(let i=0;i<4&&term.size;i++)if(t.powers[i])term=product(term,powers[i](t.powers[i]));
    f=compact(add(f,term));
  }
  return {world,f};
}
function evaluate(p:Polynomial,u:Q,v:Q):Q{
  const power=([n,d]:Q,k:number):Q=>[n**BigInt(k),d**BigInt(k)];
  let sum=zero;
  for(const {powers:[i,j],value} of p.values())sum=plus(sum,times(value,times(power(u,i),power(v,j))));
  return sum;
}

// Saturate any exact common base factor of world[0..3] out of f before
// classification, keeping f and world unreduced in SurfaceSection.
// For a definite quadratic residual the unique extremum decides whether the
// real parameter locus is empty, excluded-base, a singleton or a regular ellipse.
function classify(f:Polynomial,world:Polynomial[]):Pick<SurfaceSection,'realParameters'|'isolated'>{
  if(!f.size)return {realParameters:'unknown'};
  if(f.size===1&&f.has('0,0'))return {realParameters:'empty'};
  const unknown={realParameters:'unknown'} as const;
  let reduced:Polynomial;
  try{
    reduced=saturateBaseFactor(f,world);
  }catch{
    return unknown;
  }
  if(!reduced.size)return unknown;
  if(reduced.size===1&&reduced.has('0,0'))return {realParameters:'empty'};
  if([...reduced.values()].some(({powers:[a,b]})=>a+b>2))return unknown;
  const [a,b,c,d,e]=['2,0','1,1','0,2','1,0','0,1'].map(k=>reduced.get(k)?.value??zero);
  const twiceA=plus(a,a),twiceC=plus(c,c);
  const det=difference(times(twiceA,twiceC),times(b,b));
  if(det[0]<=0n)return unknown;
  const u=divide(difference(times(b,e),times(twiceC,d)),det);
  const v=divide(difference(times(b,d),times(twiceA,e)),det);
  const value=evaluate(reduced,u,v);
  if(value[0])return value[0]*a[0]>0n?{realParameters:'empty'}:unknown;
  // Substitute back into the original unreduced world map to certify not a base point.
  const image=world.map(poly=>evaluate(poly,u,v));
  if(image.every(x=>!x[0]))return {realParameters:'excluded-base'};
  return {realParameters:'isolated',isolated:{uv:[encode(u),encode(v)],coordinates:image.map(encode)}};
}
function isolatedDisplay(point:NonNullable<SurfaceSection['isolated']>,ranges:readonly string[]):[number,number,number]{
  const [u,v]=point.uv.map(coefficient),[a,b,c,d]=ranges.map(s=>coefficient(parsePolynomial(s,[])[0]?.coefficient??'0'));
  if(compare(a,b)>=0n||compare(c,d)>=0n)throw new Error('参数区间下限必须小于上限');
  if(compare(u,a)<0n||compare(u,b)>0n||compare(v,c)<0n||compare(v,d)>0n)throw new Error('孤立实参数在显示区间外');
  const [x,y,z,w]=point.coordinates.map(coefficient);
  if(!w[0])throw new Error('孤立实参数对应无穷远点');
  const cartesian=(a:Q)=>{
    const x=numeric(encode(divide(a,w)));
    if(Math.abs(x)>1e8)throw new Error('孤立点超出显示范围');
    return x;
  };
  return [cartesian(x),cartesian(y),cartesian(z)];
}
export function surfaceSection(map:MapValue,e:Equation):ConstructionResult{
  if(isAlgebraicEquation(e))return algebraicSurfaceSection(map,e);
  let restriction:ReturnType<typeof pullback>;
  try{
    restriction=pullback(map,e);
  }catch(error){
    // Without an exact polynomial there is no SurfaceSection to classify.
    // In particular [] would incorrectly certify containment.
    if(error instanceof PolynomialBudgetError)return {status:'unsupported',reason:error.message};
    throw error;
  }
  const {world,f}=restriction;
  const wide=world.some(hasWideCoefficient);
  const classification=wide?{realParameters:'unknown' as const}:classify(f,world);
  const section:SurfaceSection={world:world.map(terms),polynomial:terms(f),contained:!f.size,realPlotRanges:map.realPlotRanges,...classification};
  const value:GeometryValue={kind:'curve',points:[],surfaceSection:section};
  const hidden=(displayReason:string):ConstructionResult=>({status:'valid',value,display:null,displayReason});
  if(section.contained)return hidden('整个有定义的参数像都满足方程');
  if(wide)return hidden('参数域方程系数超出计算预算');
  if(section.realParameters==='empty')return hidden(f.has('0,0')&&f.size===1?'参数域方程为非零常数, 无解':'无实参数解');
  if(section.realParameters==='excluded-base')return hidden('唯一实参数解为基点, 无对应像点');
  if(!world[3].size)return hidden('映射没有有限像点');
  try{
    if(section.isolated)return {status:'valid',value,display:[isolatedDisplay(section.isolated,map.realPlotRanges)]};
    return {status:'valid',value,display:[],sampledMap:sectionPreview(section)};
  }catch(error){return hidden(error instanceof Error?error.message:String(error));}
}
