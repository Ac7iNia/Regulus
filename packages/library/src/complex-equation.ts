import type {ConstructionResult,Equation,HomogeneousInput} from '@projective3d/contracts';
import {planeProjection,planeSection,worldEquation} from './common-surface.ts';
import {equationSource,expandAlgebraic,isAlgebraicEquation,parseEquation,selectedField} from './equations.ts';
import {complexLiteral} from './extension.ts';
import {divideForm} from './form-factors.ts';
import {Ring,withRingBudget} from './ideal.ts';
import {constructionLimits,type PolynomialLimits} from './polynomial.ts';
import {add,negate} from './roots.ts';
import {RadicalField} from './selected-field.ts';

type Frame=readonly HomogeneousInput[]|undefined;
const total=(t:{powers:readonly number[]})=>t.powers.reduce((n,k)=>n+k,0);

// Both parts belong to ONE equation. Homogeneous inputs retain factors at
// infinity. Mixed inputs first lose all h=1 collisions, including between
// different powers of the omitted barycentric coordinate, before padding.
function parts(input:readonly string[],frame:Frame,limits:PolynomialLimits){
  if(input.some(s=>s.includes('=')))throw new Error('复数的实部和虚部须为表达式');
  const entries=input.map(s=>equationSource(s,frame));
  const sources=entries.map(e=>e.source);
  const field=entries.some(e=>e.algebraic)?selectedField(sources,limits):new RadicalField(new Set());
  const r=new Ring([...'xyzw']);
  let terms=sources.map(s=>field.parse(s,r.names,limits));
  let degree=Math.max(0,...terms.flat().map(total));
  if(degree>constructionLimits.maxDegree)throw new Error('复截线齐次化超过次数预算');
  if(terms.some(row=>row.some(t=>total(t)!==degree))){
    const variables=r.names.map((_,i)=>r.variable(i));
    const xyz=variables.slice(0,3),sum=xyz.reduce((a,b)=>r.sum(a,b));
    const affine=[...xyz,frame?r.sub(r.scalar(),sum):r.scalar()];
    const budget={degree,terms:limits.maxTerms,remaining:limits.maxProducts,
      bound:1n<<BigInt(Math.min(8192,limits.maxCoefficientBits))};
    terms=terms.map(row=>expandAlgebraic(r,field,row,affine,budget));
    degree=Math.max(0,...terms.flat().map(total));
    const lift=[...xyz,frame?r.sum(sum,variables[3]):variables[3]];
    terms=terms.map(row=>expandAlgebraic(r,field,row.map(t=>({
      powers:[...t.powers.slice(0,3),degree-total(t)],value:t.value
    })),lift,budget));
  }
  if(!degree)throw new Error('复截线方程须为非恒定多项式');
  return terms.map((row):Equation=>{
    const terms=row.map(({powers,value})=>({powers,coefficient:field.encode(value)}));
    return frame&&terms.length?worldEquation({degree,frame,terms}):{degree,terms};
  });
}

// Reuse the real restriction and its choice of pivot. A part vanishing
// identically on the plane is legal only after proving divisibility.
function restrict(plane:Equation,e:Equation):Equation{
  if(!e.terms.length)return e;
  if(e.degree>1){
    const cut=planeSection([plane,e]);
    if(cut)return cut.restriction;
    if(divideForm(e,plane))return {degree:e.degree,terms:[]};
    throw new Error('复截线的平面限制未能认证');
  }
  // A pair of linear equations normally goes to the line constructor.
  // Here each linear part must be reduced in the same plane coordinates.
  const axis=isAlgebraicEquation(plane)?Math.min(...plane.terms.map(t=>t.powers.indexOf(1))):
    planeProjection(plane).findIndex((row,i)=>!row[i][0]);
  const c=e.terms.find(t=>t.powers[axis]);
  if(!c)return e;
  const entries=[...plane.terms,...e.terms].map(t=>t.coefficient);
  const field=entries.some(s=>/\b(?:sqrt|alg)\(/.test(s))?selectedField(entries):new RadicalField(new Set());
  const ratio=field.div(field.read(c.coefficient),field.read(plane.terms.find(t=>t.powers[axis])!.coefficient));
  const terms=[0,1,2,3].flatMap(i=>{
    if(i===axis)return [];
    const get=(q:Equation)=>field.read(q.terms.find(t=>t.powers[i])?.coefficient??'0');
    const value=add(get(e),field.mul(ratio,get(plane)).map(negate));
    return field.zero(value)?[]:[{powers:[0,1,2,3].map(j=>Number(i===j)),coefficient:field.encode(value)}];
  });
  return {degree:1,terms};
}

export function complexEquation(args:readonly string[],frame:Frame,limits:PolynomialLimits):ConstructionResult|undefined{
  const pair=args.map(s=>complexLiteral(s.trim()));
  const i=pair.findIndex(s=>typeof s!=='string');
  if(i<0)return;
  const base=pair[1-i],input=pair[i];
  if(typeof base!=='string'||typeof input==='string')throw new Error('复截线需要一个实平面');
  return withRingBudget(()=>{
    const {degree,terms}=worldEquation(parseEquation(base,frame,limits));
    const plane={degree,terms};
    if(plane.degree!==1)throw new Error('复截线需要一个实平面');
    const [real,imaginary]=parts(input,frame,limits).map(e=>restrict(plane,e));
    if(!real.terms.length&&!imaginary.terms.length)throw new Error('复截线方程在整个平面上恒零');
    return {status:'valid',display:null,value:{kind:'curve',points:[],complexSection:{plane,real,imaginary}}};
  });
}
