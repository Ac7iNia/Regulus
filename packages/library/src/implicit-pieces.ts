import type {Equation} from '@projective3d/contracts';
import {equationMemo} from './equation-revision.ts';
import {previewFactors} from './common-surface.ts';
import {factorForm,peekFormFactors} from './form-factors.ts';
import {surfaceProduct} from './surface-product.ts';
import {linearFactors} from './linear-factors.ts';
import {coefficient,times,type Polynomial,type Rational} from './polynomial.ts';
import {compare,difference,divide,encode,zero,type Poly} from './roots.ts';
import {shiftAxis} from './surface-layer-field.ts';

function form(p:Polynomial):Equation{
  const terms=[...p.values()].map(({powers,value})=>({powers,coefficient:encode(value)}));
  return {terms,degree:terms[0].powers.reduce((a,b)=>a+b,0)};
}

// For a sextic or octic supported on even exponents, passing to the
// independent variables X_i=x_i² is injective on the polynomial ring.
// linearFactors checks the complete product there, with multiplicities.
// Lifting that identity gives a verified family of diagonal quadrics.
function evenFactors(e:Equation){
  if((e.degree!==6&&e.degree!==8)||e.terms.length>35||e.terms.some(t=>t.powers.some(i=>i%2)))return;
  const input:Polynomial=new Map(e.terms.map(t=>{
    const powers=t.powers.map(i=>i/2);
    return [powers.join(),{powers,value:coefficient(t.coefficient)}];
  }));
  const {factors,remainder}=linearFactors(input,60000);
  if(!factors.length)return;
  function lift(p:Polynomial){
    const f=form(p);
    return {degree:2*f.degree,terms:f.terms.map(t=>({...t,powers:t.powers.map(i=>2*i)}))};
  }
  const result=factors.map(f=>lift(f.polynomial));
  const residual=lift(remainder);
  if(residual.degree)result.push(residual);
  return result;
}

// Cache the exact split for a revision, never its mesh or clipping box.
const cache=equationMemo(split,x=>x);

// An isolated point of one factor need not be isolated in the union.
// At a regular point of another piece the implicit function theorem
// supplies a real arc. Check incidence and rank over Q before rounding.
function regularAt(piece:Equation[],point:Rational[]){
  const rows:Rational[][]=[];
  for(let e of piece){
    if(e.frame||e.degree>12||e.terms.length>128)return false;
    for(let i=0;i<3;i++)if(point[i][0]){
      e=shiftAxis(e,i,point[i]);
      if(e.terms.length>192||e.terms.some(t=>t.coefficient.length>512))return false;
    }
    const gradient=[zero,zero,zero];
    for(const {powers:p,coefficient:c} of e.terms){
      if(p[3]===e.degree)return false;
      if(p[3]===e.degree-1)gradient[p.indexOf(1)]=coefficient(c);
    }
    rows.push(gradient);
  }
  const [a,b]=rows;
  return b?a.some((x,i)=>a.some((y,j)=>compare(times(x,b[j]),times(y,b[i]))!==0n)):a.some(x=>x[0]);
}
export function isolatedFilter(pieces:Equation[][]){
  const seen=new Set<string>();
  return (center:Rational[])=>{
    const key=center.map(encode).join();
    if(seen.has(key))return false;
    seen.add(key);
    return pieces.length<2||!pieces.some(piece=>regularAt(piece,center));
  };
}
function pieces(e:Equation):Equation[]{
  return cache(e);
}

// Decompose the support only. linearFactors verifies the full product,
// including multiplicities, before returning any rational hyperplanes.
function split(e:Equation):Equation[]{
  const even=evenFactors(e);
  if(even)return even.flatMap(pieces);
  const fast=surfaceProduct(e);
  if(fast)return fast;
  // The factorizer keeps the exact residual even for an incomplete
  // decomposition. Draw it too. Only recurse when degree decreases.
  const known=peekFormFactors(e)??(e.degree>=5&&e.degree<=12&&e.terms.length<=128?factorForm(e):undefined);
  if(known?.factors.length&&known.factors.every(f=>f.equation.degree<e.degree))
    return known.factors.flatMap(({equation})=>pieces(equation));
  if(e.degree<2||e.degree>8||e.terms.length>56)return [e];
  if(e.degree===3||e.degree===4){
    const split=previewFactors(e);
    if(split)return split.flatMap(pieces);
    if(e.degree===3)return [e];
  }
  const input:Polynomial=new Map(e.terms.map(t=>[
    t.powers.join(),{powers:[...t.powers],value:coefficient(t.coefficient)}
  ]));
  const {factors,remainder}=linearFactors(input,60000);
  if(!factors.length)return [e];
  const planes=factors.map(f=>form(f.polynomial));
  const residual=form(remainder);
  return residual.degree?[...planes,...pieces(residual)]:planes;
}

// Distinct pairs of planes may give the same line. Its exterior product
// is projectively invariant under a change of the two carrier equations.
function lineKey(pair:Equation[]){
  const [a,b]=pair.map(e=>{
    const row=[zero,zero,zero,zero];
    for(const t of e.terms)row[t.powers.indexOf(1)]=coefficient(t.coefficient);
    return row;
  });
  const minors:Poly=[];
  for(let i=0;i<4;i++)for(let j=0;j<i;j++)minors.push(difference(times(a[i],b[j]),times(a[j],b[i])));
  const first=minors.find(x=>x[0]);
  return first&&minors.map(x=>encode(divide(x,first))).join(',');
}

export function implicitPieces(world:Equation[]){
  try{
    const [a,b]=world.map(pieces);
    if(a[0]===world[0]&&(!b||b[0]===world[1]))return;
    // Never let a pair of reducible high-degree inputs multiply the
    // grid budget without bound. Preserve the unsplit fallback.
    if(a.length*(b?.length??1)>8)return;
    if(!b)return a.map(e=>[e]);
    const seen=new Set<string>(),result:Equation[][]=[];
    for(const f of a)for(const g of b){
      const pair=[f,g];
      if(f.degree===1&&g.degree===1){
        const key=lineKey(pair);
        if(!key)return;
        if(seen.has(key))continue;
        seen.add(key);
      }
      result.push(pair);
    }
    return result;
  }catch{/* An unresolved decomposition keeps the original interpolant. */}
}
