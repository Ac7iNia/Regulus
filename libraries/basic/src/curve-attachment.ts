import type {ConstructionResult,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,output,parsePolynomial,univariate as q} from '@projective3d/library';

function scalar(source:string){
  if(source.length>256||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:\/[1-9]\d*)?$/.test(source))return;
  return coefficient(parsePolynomial(source,[])[0]?.coefficient??'0');
}

// Only an affine graph with an explicit identity component determines t
// uniquely from a single coordinate. Never clear a homogeneous denominator
// or substitute a displayed real branch for the original parameter map.
// null denotes a certified domain violation. undefined means this exact
// shortcut does not apply, so a numerical locator may still be available.
export function curveSeed(v:GeometryValue,seed:readonly string[]):string[]|undefined|null{
  const m=v.parameterMap;
  if(v.kind!=='curve'||v.approximate||!m||m.frame||m.homogeneous||m.variables.length!==1||
    m.polynomials.length!==3||m.realPlotRanges.length!==2||seed.length!==3)return;
  const axis=m.polynomials.findIndex(p=>p.length===1&&p[0].coefficient==='1'&&
    p[0].powers[0]===1&&p[0].powers[1]===0);
  if(axis<0)return;
  try{
    const t=scalar(seed[axis]),[lo,hi]=m.realPlotRanges.map(s=>coefficient(parsePolynomial(s,[])[0]?.coefficient??'0'));
    if(!t)return;
    if(q.compare(lo,hi)>=0n||q.compare(t,lo)<0n||q.compare(t,hi)>0n)return null;
    const result:string[]=[];
    for(const row of m.polynomials){
      if(row.length>13)return;
      const poly:q.Poly=Array(13).fill(q.zero);
      for(const {powers:[i,j],coefficient:c} of row){
        if(j!==0||!Number.isInteger(i)||i<0||i>12||c.length>256||poly[i][0])return;
        poly[i]=coefficient(c);
      }
      const value=q.encode(q.valueAt(poly,t));
      if(value.length>256)return;
      result.push(value);
    }
    return result;
  }catch{return;}
}

export function exactCurveAttachment(v:GeometryValue,seed:readonly string[],kernel:KernelPort):ConstructionResult|undefined{
  const xyz=curveSeed(v,seed);
  if(!xyz)return;
  // An arbitrary near-curve mouse pick must retain closest-point semantics.
  // Promote a seed only when all three inputs equal the evaluated map exactly.
  try{
    if(!seed.every((s,i)=>{
      const n=scalar(s);
      return n&&q.compare(n,coefficient(xyz[i]))===0n;
    }))return;
  }catch{return;}
  const r=kernel.evaluate({protocolVersion:1,op:'point',point:[xyz[0],xyz[1],xyz[2],'1']});
  if(r.status!=='exact')return;
  const {coordinates}=r.value as {coordinates:HomogeneousInput};
  return output(kernel,{kind:'point',coordinates,points:[coordinates]});
}
