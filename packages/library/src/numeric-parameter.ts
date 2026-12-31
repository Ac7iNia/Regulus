import type {GeometryValue,KernelPort,ParameterTerm} from '@projective3d/contracts';
import {displayVertices,frameMatrix} from './coordinate-frame.ts';
import {coefficient,numeric,parsePolynomial,sumTerms,times,type Rational as Q} from './polynomial.ts';
import {compare,divide,encode,negate,zero} from './roots.ts';
import {parameterGuard} from './parameter-bounds.ts';
import {numericPaths} from './numeric-path.ts';

export type ParameterPath={
  ranges:number[];
  map:(u:number,v:number)=>number[];
  derivative?:(u:number,v:number)=>number[][];
  continuous?:(a:readonly number[],b:readonly number[])=>boolean;
  components?:readonly Terms[];
};
type Terms=readonly ParameterTerm[];
const one:Terms=[{powers:[0,0],coefficient:'1'}];
const gap=()=>[NaN,NaN,NaN];

// Compile original components, never preview vertices. In a rational
// tetrahedral frame perform like-term cancellations before conversion to
// floating point. With algebraic vertices only the world display is rounded,
// not the denominator, which is still the exact sum of the four weights.
const paths=new WeakMap<GeometryValue,{kernel:KernelPort;source:ReturnType<typeof numericPaths.get>;path:ParameterPath}>();
export function numericParameter(value:GeometryValue,kernel:KernelPort):ParameterPath|undefined{
  if(!value.parameterMap&&!value.surfaceSection&&!numericPaths.has(value))return;
  const source=numericPaths.get(value),hit=paths.get(value);
  if(hit&&hit.kernel===kernel&&hit.source===source)return hit.path;
  const path=compileParameter(value,kernel);
  if(path)paths.set(value,{kernel,source,path});
  return path;
}

function compileParameter(value:GeometryValue,kernel:KernelPort):ParameterPath|undefined{
  const path=numericPaths.get(value);
  if(path?.map&&path.ranges)return {map:path.map,ranges:path.ranges,continuous:path.continuous};
  const m=value.parameterMap,section=value.surfaceSection;
  if(!m&&!section)return;
  const input=m?.polynomials??section!.world;
  const ranges=(m??section!).realPlotRanges.map(s=>numeric(parsePolynomial(s,[])[0]?.coefficient??'0'));
  if(![2,4].includes(ranges.length)||ranges.some((x,i)=>!Number.isFinite(x)||i%2===1&&x<=ranges[i-1]))
    throw new Error('参数显示区间无效');
  let polys:readonly Terms[]=input.length===3?[...input,one]:input;
  let frame:number[][]|undefined;
  if(m?.frame){
    try{
      const matrix=frameMatrix(m.frame);
      polys=matrix.map(row=>sumTerms(row.map((c,i)=>input[i].map(t=>({
        powers:t.powers,coefficient:encode(times(c,coefficient(t.coefficient))),
      })))));
    }catch{
      frame=displayVertices(m.frame,kernel);
      polys=[...input,sumTerms(input)];
    }
  }
  return compile(polys,ranges,frame);
}

function compile(polys:readonly Terms[],ranges:number[],frame?:number[][]):ParameterPath{
  const denominator=polys.at(-1)!;
  if(!denominator.length)return {ranges,map:gap,continuous:()=>false};
  // One common scale preserves affine ratios even if coefficients exceed
  // double range. Never drop a term that underflows after rescaling.
  let scale:Q=zero;
  for(const poly of polys)for(const t of poly){
    const q=coefficient(t.coefficient),abs=q[0]<0n?negate(q):q;
    if(compare(abs,scale)>0n)scale=abs;
  }
  const terms=polys.map(p=>p.map(({powers:[i,j],coefficient:c})=>{
    const q=divide(coefficient(c),scale),v=numeric(encode(q));
    if(q[0]&&!v)throw new Error('参数映射的系数比例超出预览精度');
    return {i,j,v};
  }));
  const weights=terms.pop()!;
  const constant=weights.length===1&&!weights[0].i&&!weights[0].j?weights[0].v:undefined;
  function weight(u:number,v:number,relative:number){
    if(constant!==undefined)return constant;
    let w=0,bound=0;
    for(const t of weights){
      const x=t.v*u**t.i*v**t.j;
      w+=x;bound+=Math.abs(x);
    }
    return !Number.isFinite(w)||Math.abs(w)<=relative*bound?NaN:w;
  }
  const world=(y:number[])=>frame?[0,1,2].map(i=>y.reduce((s,x,j)=>s+x*frame![j][i],0)):y;
  const map=(u:number,v:number)=>{
    const w=weight(u,v,Number.EPSILON*(weights.length+32));
    if(!w)return gap();
    return world(terms.map(p=>p.reduce((s,t)=>s+t.v*u**t.i*v**t.j,0))).map(x=>x/w);
  };
  // Analytic derivatives avoid stepping across a chart pole or outside a
  // very short interval. A badly cancelled denominator is too unstable
  // for a numerical foot even if it gives a finite preview sample.
  const derivative=(u:number,v:number)=>{
    const partial=(p:typeof weights)=>{
      let du=0,dv=0;
      for(const t of p){
        if(t.i)du+=t.v*t.i*u**(t.i-1)*v**t.j;
        if(t.j)dv+=t.v*t.j*u**t.i*v**(t.j-1);
      }
      return [du,dv];
    };
    const derivatives=terms.map(partial);
    const rows=frame?frame[0].map((_,i)=>[0,1].map(k=>
      derivatives.reduce((s,r,j)=>s+r[k]*frame[j][i],0))):derivatives;
    if(constant!==undefined)return rows.map(r=>r.map(x=>x/constant));
    const w=weight(u,v,Math.sqrt(Number.EPSILON)),point=map(u,v),dw=partial(weights);
    return rows.map((r,i)=>r.map((x,k)=>(x-dw[k]*point[i])/w));
  };
  const continuous=denominator.some(t=>t.powers.some(Boolean))?parameterGuard(denominator,ranges):undefined;
  return {ranges,map,derivative,continuous,components:frame?undefined:polys};
}

// Subtract an exact common origin *before* conversion to double. Otherwise
// two matching coordinates near 1e6 can erase a transverse displacement of
// order 1e-11. Only the numerical differences use the translated charts.
// The original W, including every excluded base point, stays unchanged.
export function relativeParameters(paths:ParameterPath[]){
  if(paths.length<2||paths.some(p=>!p.components))return paths;
  const constants=paths.map(({components})=>{
    const [x,y,z,w]=components!;
    const at=(p:Terms)=>coefficient(p.find(t=>!t.powers[0]&&!t.powers[1])?.coefficient??'0');
    const k=at(w);
    return [x,y,z].map(p=>k[0]?divide(at(p),k):zero);
  });
  const origin=constants[0].map((q,i)=>constants.every(row=>{
    const [a,b]=row[i],x=a*q[1],y=q[0]*b;
    return x*y>0n&&x*x<=4n*y*y&&y*y<=4n*x*x;
  })?q:zero);
  if(!origin.some(q=>q[0]))return paths;
  return paths.map(({components,ranges})=>{
    const w=components![3];
    const xyz=origin.map((q,i)=>!q[0]?components![i]:sumTerms([components![i],w.map(t=>({
      powers:t.powers,coefficient:encode(times(negate(q),coefficient(t.coefficient))),
    }))]));
    return compile([...xyz,w],ranges);
  });
}
