import type {ConstructionResult,GeometryValue,HomogeneousInput,IntersectionEvaluation,KernelPort} from '@projective3d/contracts';
import {coefficient,equationOf,fraction,numeric,output,plus,times,univariate as q,worldEquation,type Rational as Q} from '@projective3d/library';
import {localSectionLayer} from './surface-section-root.ts';

type Term={powers:readonly number[];value:Q;scale:number};
type Surface={terms:Term[];degrees:number[];secant?:ReturnType<typeof quadricSecant>};
const compiled=new WeakMap<GeometryValue,Surface|null>();
// Six-place mouse parameters, with allowance for the chart slope.
const pickRadius:Q=[1n,250000n];
const pickTolerance=numeric(q.encode(pickRadius));
const absolute=(v:Q)=>v[0]<0n?q.negate(v):v;

// A rational point A on a quadric gives a rational parameterization by
// secants. This includes points at infinity, e.g. (1,0,1,0) on x²+y²-z²=1.
// Small integral anchors keep independently picked points in one field.
function quadricSecant(terms:Term[]){
  const pairs=terms.map(({powers,value})=>{
    const i=powers.findIndex(n=>n>0),j=powers.findLastIndex(n=>n>0);
    return {i,j,value};
  });
  const form=(p:Q[],r:Q[])=>pairs.reduce((s,{i,j,value})=>plus(s,times(value,times(p[i],r[j]))),q.zero);
  const anchors:Q[][]=[];
  const choices=[q.zero,q.one,q.negate(q.one)];
  for(const w of [q.zero,q.one])for(const x of choices)for(const y of choices)for(const z of choices){
    const a=[x,y,z,w];
    if(!w[0]&&a.find(t=>t[0])?.[0]!==1n)continue;
    if(!form(a,a)[0])anchors.push(a);
  }
  if(!anchors.length)return;
  return (seed:Q[])=>{
    const p=[...seed,q.one],f=form(p,p);
    if(!f[0])return seed;
    let distance=pickRadius,best:Q[]|undefined;
    for(const a of anchors){
      // F(p+t A)=F(p)+t B(p,A), with B the polar form. Convert the
      // second intersection back to W=1. Reject tangencies and poles.
      const b=plus(form(p,a),form(a,p));
      if(!b[0])continue;
      const w=q.difference(b,times(f,a[3]));
      if(!w[0]||a[3][0]&&q.compare(absolute(f),absolute(w))>=0n)continue;
      const hit=seed.map((v,i)=>q.divide(q.difference(times(b,v),times(f,a[i])),w));
      const error=hit.reduce((max,v,i)=>{
        const d=absolute(q.difference(v,seed[i]));
        return q.compare(d,max)>0n?d:max;
      },q.zero);
      if(q.compare(error,distance)<0n){distance=error;best=hit;}
    }
    return best;
  };
}

function polynomial(value:GeometryValue){
  const old=compiled.get(value);
  if(old!==undefined)return old;
  // Never expand the display equation. In a tetrahedral frame this converts
  // the *original* homogeneous polynomial to world coordinates over Q.
  compiled.set(value,null);
  let e;
  try{e=worldEquation(equationOf(value));}
  catch{return;}
  if(!e.degree||e.degree>12||!e.terms.length||e.terms.length>256||
    e.terms.some(t=>t.coefficient.length>256||!/^[-+]?\d+(?:\/[1-9]\d*)?$/.test(t.coefficient)))return;
  const terms=e.terms.map(t=>({powers:t.powers,value:coefficient(t.coefficient),scale:numeric(t.coefficient)}));
  const degrees=[0,1,2].map(i=>Math.max(...terms.map(t=>t.powers[i])));
  const surface={terms,degrees,secant:e.degree===2?quadricSecant(terms):undefined};
  compiled.set(value,surface);
  return surface;
}

function rational(s:string){
  if(s.length>48||!/^[-+]?(?:\d+(?:\.\d*|\/[1-9]\d*)?|\.\d+)$/.test(s))throw new Error('需要有理定位参数');
  return s.includes('.')?fraction(BigInt(s.replace('.','')),10n**BigInt(s.split('.')[1].length)):coefficient(s);
}

// This ordering chooses a well-conditioned chart. Only exact arithmetic
// below decides whether a root exists, is real or lies on the carrier.
function orderedAxes({terms,degrees}:Surface,start:number[]){
  const axes=degrees.map((degree,i)=>{
    let g=0;
    for(const {scale,powers:p} of terms)if(p[i]){
      let term=scale*p[i];
      for(let j=0;j<3;j++)term*=start[j]**(p[j]-(i===j?1:0));
      g+=term;
    }
    return {i,degree,slope:Math.abs(g)};
  }).filter(a=>a.degree&&Number.isFinite(a.slope));
  const max=Math.max(...axes.map(a=>a.slope));
  // Even a steep high-degree graph can have a useful linear chart if its
  // independent input landed exactly on a mouse parameter.
  const preferred=axes.filter(a=>a.slope*4>=max||a.degree===1&&a.slope>0)
    .sort((a,b)=>a.degree-b.degree||b.slope-a.slope);
  return [...preferred,...axes.filter(a=>a.slope*4<max&&a.slope>0&&a.degree===2)];
}

function restrict({terms,degrees}:Surface,seed:Q[],axis:number){
  const powers=seed.map((t,i)=>{
    const row=[q.one];
    if(i!==axis)for(let j=0;j<degrees[i];j++)row.push(times(row[j],t));
    return row;
  });
  const poly:q.Poly=Array(degrees[axis]+1).fill(q.zero);
  for(const {value,powers:p} of terms){
    let c=value;
    for(let i=0;i<3;i++)if(i!==axis&&p[i])c=times(c,powers[i][p[i]]);
    poly[p[axis]]=plus(poly[p[axis]],c);
  }
  return q.trim(poly);
}

// At a regular pick the three input components were rounded independently
// to six places. Two are free chart parameters. The third only identifies
// a local sheet. Never substitute the fitted display position for a root.
function localRoot(poly:q.Poly,t:Q):string|undefined{
  if(poly.length<2)return;
  if(poly.length>5){
    const lo=q.difference(t,pickRadius),hi=plus(t,pickRadius);
    const layer=localSectionLayer(poly,t,[lo,hi]);
    if(!layer||layer.some(c=>q.encode(c).length>96))return;
    // A linear or quadratic layer can use the simpler exact forms below.
    // For larger layers the kernel certifies square-freeness and exactly
    // one real root, even when several roots of odd count lie nearby.
    if(layer.length>3)return 'alg('+layer.map(q.encode).join(',')+';'+q.encode(lo)+';'+q.encode(hi)+';0,1)';
    poly=layer;
  }
  if(q.valueAt(poly,t)[0]===0n)return q.encode(t);
  const [c,b,a]=poly;
  if(poly.length===2)return q.encode(q.divide(q.negate(c),b));
  if(poly.length===3){
    // Completing the square also gives an exact test for an ambiguous pick.
    const center=q.divide(q.negate(b),plus(a,a));
    const spread=q.difference(times(center,center),q.divide(c,a));
    if(spread[0]<0n)return;
    if(!spread[0])return q.encode(center);
    const side=q.compare(t,center);
    if(!side)return;
    return q.encode(center)+(side>0n?'+':'-')+'sqrt('+q.encode(spread)+')';
  }
  if(poly.some(c=>q.encode(c).length>96))return;
  const lo=q.difference(t,pickRadius),hi=plus(t,pickRadius);
  const {roots,factors}=q.decompose(poly);
  const hits=roots.filter(({interval:[l,h]})=>q.compare(h,lo)>=0n&&q.compare(l,hi)<=0n);
  if(hits.length!==1)return;
  const {multiplicity,interval:[l,h]}=hits[0];
  if(!q.compare(l,h))return q.encode(l);
  return q.isolatedCoordinates(factors,[[q.zero,q.one]])(multiplicity,q.encode(l),q.encode(h))?.[0];
}

function localPoint(coordinates:HomogeneousInput,start:number[],kernel:KernelPort){
  const result=output(kernel,{kind:'point',coordinates,points:[coordinates]});
  const p=result.status==='valid'&&result.display?.[0];
  // A distant root may occur after an upstream edit, at a fold or near
  // a singularity. Keep the original numerical locator for those cases.
  if(p&&p.every((x,j)=>Number.isFinite(x)&&Math.abs(x)<=1e8&&Math.abs(x-start[j])<=pickTolerance))return result;
}

function point(xyz:string[],start:number[],kernel:KernelPort){
  if(xyz.some(x=>x.includes('alg('))){
    // Keep the selected root in one entry. Normalizing by that entry
    // would expand its inverse into all three remaining coordinates.
    const r=kernel.evaluate({protocolVersion:1,op:'affine-real',point:[xyz[0],xyz[1],xyz[2],'1']});
    if(r.status!=='exact')return;
    const [x,y,z]=r.value as string[];
    return localPoint([[x,'0'],[y,'0'],[z,'0'],['1','0']],start,kernel);
  }
  const r=kernel.evaluate({protocolVersion:1,op:'point',point:[xyz[0],xyz[1],xyz[2],'1']});
  if(r.status==='exact')return localPoint((r.value as {coordinates:HomogeneousInput}).coordinates,start,kernel);
}

// The rational polynomial routines cannot expand radical coefficients.
// Ask the exact kernel to intersect the *original* form with a coordinate
// line instead. The displayed normal merely orders the candidate axes.
function algebraicQuadric(value:GeometryValue,seed:Q[],start:number[],kernel:KernelPort){
  if(value.kind!=='quadric'||!value.coefficients)return;
  const display=output(kernel,value);
  if(display.status!=='valid'||!display.surface)return;
  const c=display.surface.coefficients,[x,y,z]=start;
  const slopes=[2*c[0]*x+c[4]*y+c[5]*z+c[6],2*c[1]*y+c[4]*x+c[7]*z+c[8],2*c[2]*z+c[5]*x+c[7]*y+c[9]];
  const max=Math.max(...slopes.map(Math.abs));
  if(!(max>0))return;
  for(const i of [0,1,2].sort((i,j)=>Math.abs(slopes[j])-Math.abs(slopes[i]))){
    if(Math.abs(slopes[i])*4<max)break;
    const base:[string,string,string,string]=[q.encode(seed[0]),q.encode(seed[1]),q.encode(seed[2]),'1'];
    const axis:[string,string,string,string]=['0','0','0','0'];
    base[i]='0';axis[i]='1';
    const r=kernel.evaluate({protocolVersion:1,op:'construct',tool:'IntersectLineQuadric',lines:[[base,axis]],
      coefficients:value.coefficients,scalars:['1'],includeSolutions:true});
    if(r.status!=='exact')continue;
    const entries=(r.value as IntersectionEvaluation).solutionSet.entries;
    const matches=entries.filter(t=>t.admissible&&t.reality==='real'&&t.location==='finite')
      .map(t=>localPoint(t.coordinates,start,kernel)).filter(Boolean);
    if(matches.length===1)return matches[0];
  }
}

export function surfaceChart(value:GeometryValue,parameters:readonly string[],start:number[],kernel:KernelPort):ConstructionResult|undefined{
  if(value.approximate||value.kind!=='quadric'&&value.kind!=='surface')return;
  try{
    const seed=parameters.map(rational);
    const surface=polynomial(value);
    if(!surface)return algebraicQuadric(value,seed,start,kernel);
    const axes=orderedAxes(surface,start);
    const hit=axes[0]?.degree!==1&&surface.secant?.(seed);
    if(hit)return point(hit.map(q.encode),start,kernel);
    for(const {i} of axes){
      const root=localRoot(restrict(surface,seed,i),seed[i]);
      if(!root)continue;
      const xyz=seed.map(q.encode);
      xyz[i]=root;
      const candidate=point(xyz,start,kernel);
      if(candidate)return candidate;
    }
  }catch{/* Non-rational frames, coefficients or exhausted exact budgets. */}
}
