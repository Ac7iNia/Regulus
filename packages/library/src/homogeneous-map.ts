import {patchSampler,rationalPatch} from './parameter-patch.ts';
import {patchTolerance,verify,refineSurfaceStrips} from './surface-strips.ts';
import {localParameterMesh} from './parameter-local.ts';
import {curveGrid,surfaceCell} from './parameter-refinement.ts';
import {curveImage} from './curve-image.ts';
import {surfaceResolution} from './sampling.ts';
import type { SurfaceFocus, GeometryValue, LibraryImport, ToolSpecification } from '@projective3d/contracts';
import type { ExtensionTool } from './extension.ts';
import {affineWeight,checkedFrame,displayVertices,type Chart} from './coordinate-frame.ts';
import {guarded} from './geometry.ts';
import {common,encode,quotient,trim,zero,type Poly} from './roots.ts';
import {coefficient,numeric,parsePolynomial,sampleAffineTerms,sumTerms,type PolynomialTerm} from './polynomial.ts';
import {parameterGrid,parameterGuard} from './parameter-bounds.ts';
import {parameterAtlas,productSeam,projectiveSeam} from './parameter-atlas.ts';
import {bivariateExactQuotient,commonBaseFactor} from './bivariate-gcd.ts';

type Polynomials=readonly (readonly PolynomialTerm[])[];
export function mapTool(library:LibraryImport,frame:boolean,surface:boolean):ExtensionTool{
  const id=(frame?'Bary':'Homogeneous')+(surface?'Surface':'Curve');
  const fields=[...(frame?['λ1','λ2','λ3','λ4']:['x','y','z','w']),...(surface?['u min','u max','v min','v max']:['t min','t max'])];
  const defaults=surface?['u','v','u^2-v^2','1','-1','1','-1','1']:['t','t^2','t^3','1','-1','1'];
  if(frame)defaults[3]=surface?'1-u-v-u^2+v^2':'1-t-t^2-t^3';
  return {id,command:id,library,group:'command',kind:surface?'surface':'curve',
    label:(frame?'重心坐标':'齐次')+(surface?'参数曲面':'参数曲线'),
    inputs:frame?['tetrahedron']:[],fields,defaults,scalars:fields.length,
    description:(frame?'选择四面体, 按顶点顺序':'按 x,y,z,w 顺序')+'输入四个关于 '+(surface?'u,v':'t')+' 的有理系数多项式和实显示区间.',mapChart:frame?'tetrahedron':'world'};
}

export function sampler(poly:readonly PolynomialTerm[]){
  const terms=poly.map(t=>({...t,k:numeric(t.coefficient)}));
  return (u:number,v:number)=>terms.reduce((s,t)=>s+t.k*u**t.powers[0]*v**t.powers[1],0);
}
// Common zero factors can erase all useful digits of the world controls
// around a high-multiplicity base point. Divide a private copy exactly.
// The original denominator still owns both the seed and subinterval guards.
function curveBasis(polys:Polynomials,denominator:readonly PolynomialTerm[]){
  const raw={polys,denominator};
  if(!denominator.some(t=>t.powers[0])||polys.some(p=>p.some(t=>t.powers[0]>36)))return raw;
  try{
    function dense(terms:readonly PolynomialTerm[]){
      const degree=Math.max(0,...terms.map(t=>t.powers[0]));
      const row:Poly=Array(degree+1).fill(zero);
      for(const t of terms)row[t.powers[0]]=coefficient(t.coefficient);
      return trim(row);
    }
    const rows=polys.map(dense),w=dense(denominator);
    let factor=w;
    for(const row of rows){
      factor=common(factor,row);
      if(factor.length<2)return raw;
    }
    function divide(row:Poly){
      const result:PolynomialTerm[]=[];
      quotient(row,factor).forEach((value,k)=>{
        if(value[0])result.push({powers:[k,0],coefficient:encode(value)});
      });
      return result;
    }
    return {polys:rows.map(divide),denominator:divide(w)};
  }catch{return raw;}
}
// Only reduce the private evaluation basis. The original homogeneous
// weight remains the authority on excluded parameter rectangles.
function surfaceBasis(polys:Polynomials,w:readonly PolynomialTerm[]){
  try{
    const rows=[...polys,w].map(row=>new Map(row.map(t=>[t.powers.join(),{powers:[...t.powers],value:coefficient(t.coefficient)}])));
    const factor=commonBaseFactor(rows);
    if(!factor)return;
    const reduced=rows.map(row=>[...bivariateExactQuotient(row,factor)!.values()].map(({powers,value})=>
      ({powers:[powers[0],powers[1]] as const,coefficient:encode(value)})));
    return {polys:reduced.slice(0,4),w:reduced[4]};
  }catch{/* Keep the original rows when exact cancellation is unavailable. */}
}
export function sample(polys:Polynomials,ranges:readonly string[],surface:boolean,frame?:number[][],n=surface?40:256,unitsPerPixel?:number,atlas=false,focus?:SurfaceFocus,checkpoint?:(omitted?:boolean)=>void){
  if(surface&&n>256)throw new Error('参数曲面细分超出显示预算');
  const denominator=affineWeight(frame?'tetrahedron':'world',polys,sumTerms);
  if(!denominator.length)throw new Error('映射没有有限像点');
  const grid=parameterGrid(denominator,ranges,n);
  if(!surface){
    let clear:ReturnType<typeof parameterGuard>|undefined;
    const basis=curveBasis(polys,denominator);
    return curveGrid(basis.polys,grid.u,numeric,basis.denominator,frame,grid.finite,unitsPerPixel,(a,b)=>{
      clear??=parameterGuard(denominator);
      return clear([a],[b]);
    },focus,checkpoint);
  }
  const indices:number[]=[],vertices:number[]=[],usable:boolean[]=[];
  const row=(p:readonly PolynomialTerm[])=>{
    if(!focus)return sampler(p);
    return patchSampler(p,numeric);
  };
  const p=[0,0,0];
  let visits=0;
  function position(u:number,v:number){
    if(checkpoint&&!(visits++%128))checkpoint();
    const scale=w(u,v);
    if(frame){
      p.fill(0);
      for(let i=0;i<4;i++){
        const value=fs[i](u,v);
        for(let j=0;j<3;j++)p[j]+=value*frame[i][j];
      }
      for(let j=0;j<3;j++)p[j]/=scale;
    }else{
      for(let j=0;j<3;j++)p[j]=fs[j](u,v)/scale;
    }
    return Math.max(Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]))<=1e8;
  }
  // Atlas seams are keyed by the original lattice. Other rational charts
  // can refine inside the original exact denominator guard, including
  // cells bordering even poles or base points.
  const constant=denominator.every(t=>!t.powers.some(Boolean));
  const initial={
    u:grid.u,v:grid.v,limited:false,
    accepted:constant?new Uint8Array(n*n).fill(1):
      Uint8Array.from({length:n*n},(_,i)=>{
        const ok=grid.finite(Math.floor(i/n),i%n);
        if(checkpoint&&(!ok||!(i%32)))checkpoint(!ok);
        return Number(ok);
      })
  };
  const cut=!!focus?.viewport&&!atlas&&initial.accepted.includes(0);
  const reduced=cut?surfaceBasis(polys,denominator):undefined;
  const weights=reduced?.w??denominator,rows=reduced?.polys??polys;
  const w=row(weights),fs=rows.map(row);
  const bounds=focus?.viewport?rationalPatch(rows,numeric,weights,frame):undefined;
  if(!atlas&&bounds&&focus&&(cut||polys.some(row=>row.some(t=>t.powers[0]&&t.powers[1])))){
    const guard=constant?undefined:parameterGuard(denominator,[grid.u[0],grid.u[n],grid.v[0],grid.v[n]]);
    const domainAxis=guard?[0,1].find(k=>denominator.every(t=>!t.powers[1-k])):undefined;
    const local=localParameterMesh(grid.u,grid.v,(x,y)=>{position(x,y);return p.slice();},bounds,focus,65536,
      guard?((a,b,c,d)=>guard([a,c],[b,d])):undefined,cut,checkpoint,domainAxis);
    if(local)return local;
  }
  const strips=atlas?(bounds&&focus?verify(initial,bounds,n*n,focus):initial):
    constant||focus?refineSurfaceStrips(initial,(s,t)=>{position(s,t);return p.slice();},65536,focus,bounds):initial;
  const x=strips.u,y=strips.v,stride=y.length;
  for(const u of x)for(const v of y){
    const ok=position(u,v);
    usable.push(ok);
    // Unreferenced positions must remain finite for GPU buffers and bounds.
    if(ok)vertices.push(...p);else vertices.push(0,0,0);
  }
  for(let i=0;i<x.length-1;i++)for(let j=0;j<y.length-1;j++){
    const a=i*stride+j,b=a+stride;
    if(!usable[a]||!usable[b]||!usable[a+1]||!usable[b+1])continue;
    if(!strips.accepted[i*(stride-1)+j])continue;
    if(position((x[i]+x[i+1])/2,(y[j]+y[j+1])/2))
      surfaceCell(indices,vertices,a,b,p[0],p[1],p[2]);
  }
  if(!indices.length)throw new Error('显示区间内没有可安全连接的有限采样片');
  return {vertices,indices,normals:[],...strips.limited&&{limited:true},
    ...'unresolved' in strips&&strips.unresolved&&{unresolved:strips.unresolved}};
}

// Reciprocal and antipodal transitions exchange or reverse the axes.
// Choose one common subdivision before assigning integer seam keys.
// The second pass verifies the final cells, including denominator cuts.
function atlasResolution(charts:{local:Polynomials}[],n:number,frame:number[][]|undefined,focus:SurfaceFocus){
  if(!Number.isInteger(n)||n<1||n>256)throw new Error('参数图册细分超出显示预算');
  const tolerance=patchTolerance(focus);
  const cap=Math.max(n,Math.floor(Math.sqrt(65536/charts.length)));
  let demand=1;
  for(const {local} of charts){
    const w=affineWeight(frame?'tetrahedron':'world',local,sumTerms);
    const bound=rationalPatch(local,numeric,w,frame);
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const q=bound(2*i/n-1,2*(i+1)/n-1,2*j/n-1,2*(j+1)/n-1);
      if(!q)continue;
      const ratio=(q.uu+2*q.uv+q.vv)/(2*n*n*tolerance(q.box));
      if(ratio>demand)demand=ratio;
      if(n*Math.sqrt(demand)>=cap)return cap;
    }
  }
  return Math.min(cap,n*Math.ceil(Math.sqrt(demand)));
}

function appendChart(atlas:ReturnType<typeof parameterAtlas>,local:Polynomials,surface:boolean,frame:number[][]|undefined,
  n:number,seam:ReturnType<typeof projectiveSeam>,reverse:boolean,unitsPerPixel?:number,focus?:SurfaceFocus){
  try{
    const patch=sample(local,surface?['-1','1','-1','1']:['-1','1'],surface,frame,n,unitsPerPixel,true,focus);
    atlas.append(patch,seam,surface?3:2,reverse);
  }catch(error){
    if(!(error instanceof Error&&error.message.includes('没有可安全连接')))throw error;
  }
}

// Homogenize all components to one degree. On the real projective
// parameter domain each representative has a maximal component. Scale
// that component to 1. Stitch only matching parameter representatives.
export function* projectiveCharts(polys:Polynomials,surface:boolean){
  const degree=Math.max(0,...polys.flatMap(p=>p.map(({powers:[a,b]})=>a+b)));
  const charts=surface?[2,0,1]:[1,0];
  for(const pivot of charts){
    const local=polys.map(p=>p.map(({powers:[a,b],coefficient}):PolynomialTerm=>{
      const exponents=surface?[a,b,degree-a-b]:[a,degree-a];
      const [u,v=0]=exponents.filter((_,j)=>j!==pivot);
      return {powers:[u,v],coefficient};
    }));
    yield {pivot,local};
  }
}

export function projectiveSample(polys:Polynomials,surface:boolean,frame?:number[][],n=surface?40:256,unitsPerPixel?:number){
  return chartSample(polys,surface,frame,n,unitsPerPixel);
}
function chartSample(polys:Polynomials,surface:boolean,frame:number[][]|undefined,n:number,unitsPerPixel?:number,focus?:SurfaceFocus){
  const atlas=parameterAtlas(),charts=[...projectiveCharts(polys,surface)];
  if(surface&&focus?.viewport)n=atlasResolution(charts,n,frame,focus);
  for(const {pivot,local} of charts)
    appendChart(atlas,local,surface,frame,n,projectiveSeam(pivot,surface,n),surface?pivot===1:pivot===0,unitsPerPixel,focus);
  return atlas.finish();
}

// Explicit RP¹ × RP¹ preview, never inferred from the existing RP² switch.
// Bihomogenize to the componentwise maximum bidegree, preserving every
// common factor. In a reciprocal chart, u^i v^j has exponent m-i or n-j
// on the inverted axis. Inverting one parameter reverses the orientation.
export function* productCharts(polys:Polynomials,rulingDegrees?:readonly [number,number]){
  if(polys.length!==4||polys.every(p=>!p.length))throw new Error('需要非恒零的四分量参数映射');
  const degree=[0,0];
  for(const poly of polys)for(const {powers} of poly)for(const i of [0,1]){
    const k=powers[i];
    if(!Number.isInteger(k)||k<0||k>12)throw new Error('参数的单轴次数必须在 0 到 12 之间');
    degree[i]=Math.max(degree[i],k);
  }
  for(const u of [false,true])for(const v of [false,true]){
    const local=polys.map(p=>p.map(({powers:[i,j],coefficient}):PolynomialTerm=>({
      powers:[u?(rulingDegrees?.[j]??degree[0])-i:i,v?degree[1]-j:j],coefficient
    })));
    yield {u,v,local};
  }
}

export function biprojectiveSample(polys:Polynomials,frame?:number[][],n=40,focus?:SurfaceFocus,rulingDegrees?:readonly [number,number]){
  // A ruling A(u) + v B(u) lies on a projective bundle over RP¹. At
  // infinity scale A and B separately. Odd degree difference reverses
  // the fibre on the negative seam, including its normal orientation.
  const twist=!!(rulingDegrees&&(rulingDegrees[0]-rulingDegrees[1])%2);
  const atlas=parameterAtlas(),charts=[...productCharts(polys,rulingDegrees)];
  if(focus?.viewport)n=atlasResolution(charts,n,frame,focus);
  for(const {u,v,local} of charts)
    appendChart(atlas,local,true,frame,n,productSeam(u,v,n,twist),u!==v,focus?.unitsPerPixel,focus);
  return atlas.finish();
}

export function mapEvaluator(chart:Chart,surface:boolean):ToolSpecification['evaluate']{
  return guarded((definition,inputs,kernel)=>{
    const params=definition.parameters.scalars??[],variables=surface?['u','v']:['t'];
    if(params.length!==(surface?8:6))return{status:'invalid',reason:'需要四个齐次分量和各参数的显示区间'};
    const frame=chart==='tetrahedron'?checkedFrame(inputs,kernel):undefined;
    let polynomials:Polynomials;
    try{polynomials=params.slice(0,4).map(x=>parsePolynomial(x,variables));}
    catch(error){return{status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
    if(polynomials.every(p=>p.length===0))return{status:'invalid',reason:'四个分量不能同时恒为零'};
    const realPlotRanges=params.slice(4);
    const value:GeometryValue={kind:definition.kind,points:[],...(!surface&&curveImage(polynomials)),parameterMap:{field:'C',homogeneous:chart,frame,variables,polynomials,realPlotRanges}};
    return parameterPreview(definition,value,kernel);
  });
}

// Only redraw from the stored map. In particular never re-evaluate a
// slider expression or classify an image degree during camera motion.
export const parameterPreview:NonNullable<ToolSpecification['resample']>=(definition,value,kernel)=>{
  const {polynomials,realPlotRanges,frame,homogeneous}=value.parameterMap!;
  const surface=definition.kind==='surface',n=surfaceResolution(definition,surface?40:256);
  try{
    const vertices=frame&&displayVertices(frame,kernel),focus=kernel?.surfaceFocus;
    const scale=focus?.unitsPerPixel;
    const map=homogeneous?polynomials:[...polynomials,[{powers:[0,0] as const,coefficient:'1'}]];
    const columns=value.ruled?.columns;
    const sampledMap=surface&&definition.appearance?.biprojectiveDomain?biprojectiveSample(map,vertices,n,focus,
      columns?[columns[0].length-1,columns[1].length-1]:undefined)
      :definition.appearance?.projectiveDomain?chartSample(map,surface,vertices,n,scale,focus)
      :homogeneous||!surface&&focus?.viewport?sample(map,realPlotRanges,surface,vertices,n,scale,false,focus)
      :sampleAffineTerms(polynomials,realPlotRanges,surface,n,scale,focus);
    const warning='limited' in sampledMap&&sampledMap.limited?{displayReason:'参数曲面细分超出显示预算'}:{};
    return {status:'valid',value,display:[],sampledMap,...warning};
  }catch(error){return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};}
};
