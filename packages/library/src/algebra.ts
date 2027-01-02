import {quadricPairPreview} from './quadric-pair-preview.ts';
import {planeMesh} from './affine-trace.ts';
import {complexSectionPoint} from './complex-roots.ts';
import {complexEquation} from './complex-equation.ts';
import {displayRayLimits,mathLimits} from '@projective3d/contracts';
import {numericalIntersection} from './continuation.ts';
import {intersectSystem,intersectDeep} from './solutions.ts';
import {lowerDimensionalPreview} from './lower-dimensional-preview.ts';
import {isolatedReal} from './isolated.ts';
import {canSampleSupport} from './surface-support.ts';
import {triangularPreview} from './surface-triangular.ts';
import {windowPreview} from './certified-window.ts';
import {worldEquation} from './common-surface.ts';
import {numericPaths} from './numeric-path.ts';
import {powerPreview} from './power-preview.ts';
import {liftedPowerPreview,localPowerPreview} from './local-power-chart.ts';
import {liftedPerturbationPreview} from './power-perturbation.ts';
import {highLayerPreview,lowLayerPreview} from './high-layer-preview.ts';
import {powerPlanePreview} from './sparse-support.ts';
import {checkPowerFallback} from './local-power-form.ts';
import {algebraicPreview,compactChart,exceedsPreviewBudget,previewBudget,sparsePreview,translatedGrid} from './sparse-preview.ts';
import {packWeightLift} from './homogenize.ts';
import {surfaceResolution} from './sampling.ts';
import type {KernelPort,ConstructionResult,DisplayVector3,Equation,EquationSplit,GeometryValue,HomogeneousInput,LibraryImport,ObjectKind,PlaneSection,SampledMap,SurfaceFocus,ToolSpecification} from '@projective3d/contracts';
import {checkedFrame,displayEquation} from './coordinate-frame.ts';
import {equationOf,parseEquation,restrict,isAlgebraicEquation,previewEquation} from './equations.ts';
import {previewSupport,planeProjection,planeSection,splitEquations} from './common-surface.ts';
import {coefficient,numeric,constructionLimits,sparseConstructionLimits} from './polynomial.ts';
import {divide,encode} from './roots.ts';
import {surfaceSection} from './surface-section.ts';
import {previewField} from './preview-pullback.ts';
import {contour,interactiveMesh,interactivePieces} from './contour.ts';
import {displayCone} from './cone-preview.ts';
import {compute,guarded,output} from './geometry.ts';
import {conicResult} from './conic-preview.ts';
import {componentLines,conicLine,quadricCoefficients,tangentPreview} from './conic-components.ts';
import {inferredEquationNames,planeCoefficients,roundForm} from './equation-type.ts';
import {implicitCubic} from './implicit-cubic.ts';
import {planeComponentTools} from './plane-components.ts';
import type {ExtensionTool} from './extension.ts';

export function implicitTools(library:LibraryImport,frame:boolean):ExtensionTool[]{
  return [true,false].map(curve=>{
    const id=(frame?'Bary':'')+(curve?'ImplicitCurve':'ImplicitSurface');
    const fields=curve?['F = 0','G = 0']:['F = 0'];
    const examples=frame?['x*y+z*w','x+y-z-w']:['x^4+y^4+z^4-1','x+y-z'];
    return{library,group:frame?'command':'equation',id,command:id,label:(frame?'重心坐标':'')+(curve?'隐式曲线':'隐式曲面'),
      kind:curve?'curve':'surface',inputs:frame?['tetrahedron']:[],scalars:fields.length,fields,defaults:examples.slice(0,fields.length),
      algebra:'implicit',description:(frame?'选择四面体, 用 x,y,z,w 表示顶点权重. 混次式按 x+y+z+w 自动齐次化.':'用 x,y,z,w 输入多项式. 混次式按 w 自动齐次化.')+(curve?' 两个方程同时成立.':'')};
  });
}

const extendedDimension=String(mathLimits.extendedMixedTowerDegreeLimit);
const invalidDimension={status:'invalid',reason:'扩展数域维数须为 '+extendedDimension} as const;

export function sectionTools(library:LibraryImport):ExtensionTool[]{
  const descriptors:ExtensionTool[]=[];
  for(const frame of [false,true])for(const t of implicitTools(library,frame)){
    descriptors.push({...t,id:t.id+'Budget',group:'command',label:t.label+' (指定次数)',
      description:'指定展开后允许的最高次数, 可用于动态系数.',
      fields:[...t.fields!,'最高次数'],defaults:[...t.defaults!,'32'],scalars:t.scalars!+1});
  }
  const section=(a:ObjectKind,b:ObjectKind,kind:'pointSet'|'curve',command='Intersect')=>{
    const id='Intersect'+a+'_'+b;
    const label=kind==='curve'?'曲面求交':'交点集';
    descriptors.push({library,id,command,kind,inputs:[a,b],group:'intersection',label,
      algebra:kind==='curve'?'pair':'section',description:'按两个对象的精确方程求交.'});
  };
  section('line','surface','pointSet');
  // An unindexed line section still denotes the entire set after a bare
  // equation has been recognized as a sphere or quadric.
  section('line','sphere','pointSet','IntersectEquation');
  section('line','quadric','pointSet','IntersectEquation');
  const system=(inputs:ObjectKind[])=>descriptors.push({library,id:'IntersectSystem_'+inputs.join('_'),command:'Intersect',
    kind:'pointSet',inputs,group:'intersection',algebra:'system',
    label:'隐式方程组求交',description:'选择两条隐式曲线, 或输入三个曲面, 在各射影坐标片上求解.'});
  system(['curve','curve']);
  descriptors.push({library,id:'DeepIntersect',command:'DeepIntersect',kind:'pointSet',
    inputs:['surface','surface','surface'],group:'command',label:'分块求交',description:'求三个曲面的交点, 分离有限解与公共分量.',
    evaluate:guarded((_,inputs)=>intersectDeep(inputs))});
  descriptors.push({library,id:'DeepIntersectBudget',command:'DeepIntersect',kind:'pointSet',
    inputs:['surface','surface','surface'],group:'command',label:'扩展分块求交',
    fields:['扩展数域维数'],scalars:1,defaults:[extendedDimension],
    description:'三个曲面求交, 指定 '+extendedDimension+' 维扩展数域提取高次非实点.',
    evaluate:(d,inputs)=>d.parameters.scalars?.length===1&&d.parameters.scalars[0].trim()===extendedDimension
      ?intersectDeep(inputs,'extended'):invalidDimension});
  system(['curve','line']);
  system(['circle','circle']);
  for(const k of ['curve','surface','quadric','sphere'] as const)system(['circle',k]);
  const carriers:ObjectKind[]=['surface','quadric','sphere','plane'];
  carriers.forEach((a,i)=>carriers.slice(i).forEach((b,j)=>carriers.slice(i+j).forEach(c=>{
    if(a!=='plane')system([a,b,c]);
  })));
  for(const b of ['plane','sphere','quadric','surface'] as const){
    section('curve',b,'pointSet');
    section('surface',b,'curve');
    if(b!=='surface')section('quadric',b,'curve');
  }
  descriptors.push({library,id:'ConicLine',command:'ConicLine',kind:'line',inputs:['curve'],group:'command',
    label:'提取截线分支',fields:['直线分支'],defaults:['1'],scalars:1,acceptsPreview:true,evaluate:conicLine,
    description:'从退化二次截线提取指定实直线, 重线只取第一支.'});
  descriptors.push({library,id:'ComplexSectionPoint',command:'ComplexSectionPoint',kind:'point',inputs:['pointSet'],group:'command',
    algebra:'extract',label:'提取非实参数交点',fields:['非实根序号'],defaults:['1'],scalars:1,
    description:'按交点集的非实根序号提取精确点. 重根独占一个序号, 线段与射线限实参数.'});
  descriptors.push({library,id:'ComplexSectionPointBudget',command:'ComplexSectionPoint',kind:'point',inputs:['pointSet'],group:'command',
    algebra:'extract',label:'提取高次非实参数交点',fields:['非实根序号','扩展数域维数'],defaults:['1',extendedDimension],scalars:2,
    description:'指定 '+extendedDimension+' 维扩展数域, 从路径截面提取高次非实根对应的点.'});
  descriptors.push({library,id:'SectionPoint',command:'SectionPoint',kind:'point',inputs:['pointSet'],group:'point',label:'提取交点',
    algebra:'extract',fields:['实根序号'],defaults:['1'],scalars:1,description:'选择交点集, 按卡片中的实根序号提取精确交点.'});
  descriptors.push({library,command:'CommonCurve',id:'CommonCurve',kind:'curve',inputs:['pointSet'],
    group:'command',algebra:'common',label:'提取公共曲线',description:'从射影交集中提取已分离的公共曲线.'});
  for(const command of ['CommonCurve','CommonLine'] as const){
    const line=command==='CommonLine';
    descriptors.push({library,command,id:command+'Component',kind:line?'line':'curve',inputs:['pointSet'],
      group:'command',algebra:'common',fields:['曲线序号'],defaults:['1'],scalars:1,
      label:line?'提取公共直线':'按序号提取公共曲线',
      description:line?'按公共曲线序号将一次分量提取为直线.':'按交集卡片中列出的曲线序号提取隐式曲线.'});
  }
  for(const kind of ['plane','surface'] as const){
    const command=kind==='plane'?'CommonPlane':'CommonSurface';
    for(const input of ['pointSet','curve'] as const)descriptors.push({library,command,id:command+(input==='curve'?'Pair':''),
      kind,inputs:[input],group:'command',algebra:'common',label:kind==='plane'?'提取公共平面':'提取公共曲面',
      description:'从求交结果提取已验证的公共因子.'});
  }
  for(const input of ['pointSet','curve'] as const){
    const suffix=input==='curve'?'Pair':'';
    const indexed={library,inputs:[input],group:'command',algebra:'common',fields:['平面序号'],defaults:['1'],scalars:1} as const;
    descriptors.push(
      {...indexed,command:'CommonPlane',id:'CommonPlaneFactor'+suffix,kind:'plane',label:'按序号提取公共平面',
        description:'按交集卡片中的世界坐标分解序号提取平面.'},
      {...indexed,command:'PlaneMultiplicity',id:'PlaneMultiplicity'+suffix,kind:'scalar',label:'公共平面重数',
        description:'读取该平面在公共因子中的指数.'},
      {library,inputs:[input],group:'command',algebra:'common',command:'CommonRemainder',id:'CommonRemainder'+suffix,
        kind:'surface',label:'公共曲面余因子',description:'除去已验证的一次因子后剩下的公共曲面.'});
  }
  descriptors.push(...planeComponentTools(library,(d,pair,kernel)=>
    recognizedForm(pair,'curve',kernel,surfaceResolution(d,192),d.appearance?.bounds)??
    locus('curve',pair,surfaceResolution(d,36),d.appearance?.bounds,kernel)));
  return descriptors;
}
type Shared=Extract<EquationSplit,{status:'shared'}>;
function lineDisplay(line:NonNullable<Shared['line']>):readonly [DisplayVector3,DisplayVector3]{
  // RREF with W last gives a direction and a finite point if W is free.
  const [direction,origin]=line.points;
  const vector=direction.slice(0,3).map(x=>coefficient(String(x)));
  const pivot=vector.reduce((a,b)=>a[0]**2n*b[1]**2n>=b[0]**2n*a[1]**2n?a:b);
  const a=origin.slice(0,3).map(x=>numeric(String(x))) as [number,number,number];
  if(a.some(n=>Math.abs(n)>1e8))throw new Error('余式直线超出显示范围');
  const b=vector.map((x,i)=>a[i]+numeric(encode(divide(x,pivot)))) as [number,number,number];
  return [a,b];
}
// A slider revisits exactly the same sections while scrubbing or playing.
// Reuse only their immutable display buffers. The full ordered polynomials,
// including any frame, and sampling window must agree, even across drawings.
// The active surface can have several independently visible extents. They
// already own the exposed arrays, so use weak references for that set even
// when the packed copy no longer fits. Reserve space for one exact signature
// and the bounded directory inside the same 24 MiB account.
const directoryBudget=32*1024,meshBudget=24*1024*1024-directoryBudget;
const recentMeshes=new Map<string,{mesh:SampledMap;bytes:number;exposed?:WeakRef<SampledMap>;window?:symbol}>();
const activeWindows=new Map<number,{ref:WeakRef<SampledMap>;token:symbol}>();
let activeSurface:string|undefined;
function windowLookup(signature:string|undefined,radius:number){
  if(signature!==undefined&&2*signature.length+1024>directoryBudget)signature=undefined;
  if(signature!==activeSurface){
    activeWindows.clear();
    activeSurface=signature;
  }
  return activeWindows.get(radius)?.ref.deref();
}
function trackWindow(radius:number,mesh:SampledMap){
  if(!activeSurface||!mesh.normals.length||mesh.parts)return;
  const token=activeWindows.get(radius)?.token??Symbol();
  activeWindows.delete(radius);
  if(activeWindows.size===3)activeWindows.delete(activeWindows.keys().next().value!);
  activeWindows.set(radius,{ref:new WeakRef(mesh),token});
  return token;
}
let meshBytes=0;
function previewLocus(equations:readonly Equation[],section:PlaneSection|undefined,resolution:number,radius=4,focus?:SurfaceFocus):SampledMap{
  if(equations.some(exceedsPreviewBudget)||section&&exceedsPreviewBudget(section.restriction))throw new Error(previewBudget);
  if(section?.plane.terms.every(t=>t.powers[3]===1))throw new Error('交集只在无穷远处');
  if(section&&section.restriction.degree>12&&!isAlgebraicEquation(section.plane)){
    const line=powerPlanePreview(section.restriction,radius,resolution,section.plane);
    if(line)return line;
    const rows=planeProjection(section.plane),axis=rows.findIndex((r,i)=>!r[i][0]);
    if(axis>=0&&axis<3){
      const projection={axis,row:rows[axis]},form=previewEquation(section.restriction);
      const rounded=form!==section.restriction;
      const local=localPowerPreview(form,radius,resolution,projection,rounded);
      if(local)return local;
      const layers=highLayerPreview(section.restriction,radius,resolution,{projection,plane:section.plane});
      if(layers)return layers;
      const ring=powerPreview(form,radius,resolution,projection,rounded);
      if(ring?.indices.length)return {...ring,coverage:{status:'verified',unresolved:0}};
      if(form.degree>constructionLimits.maxDegree)throw new Error(previewBudget);
      return checkPowerFallback(form,displayContour([section.plane,section.support],radius,resolution,focus),radius,projection);
    }
  }
  if(equations.some(e=>e.degree>constructionLimits.maxDegree))throw new Error(previewBudget);
  const support=section?[section.plane,section.support]:equations.map(e=>{
    if(isAlgebraicEquation(e))return previewEquation(e);
    // A square-free reduction can reverse the gradient on a simple
    // neighbouring level. Keep the original multiplicities for this chart.
    if(equations.length===1&&e.degree>=3){
      try{if(canSampleSupport(worldEquation(e)))return e;}
      catch{/* Keep the previous reduction when frame expansion exceeds its budget. */}
    }
    return previewSupport(e);
  });
  if(support.length===1&&support[0].degree===1){
    try{
      const patch=planeMesh(worldEquation(support[0]),radius,resolution);
      if(patch)return patch;
    }catch{/* Retain the general preview for unsupported coordinates. */}
  }
  return displayContour(support,radius,resolution,focus);
}
function displayContour(equations:readonly Equation[],radius:number,n:number,focus?:SurfaceFocus){
  const mesh=contour(equations,radius,n,undefined,undefined,focus);
  if(equations.some(e=>e.degree>2))return withCoverage(mesh);
  return equations.length===1&&equations[0].degree===2?displayCone(mesh,n):mesh;
}
function withCoverage(mesh:SampledMap):SampledMap{
  return mesh.coverage?mesh:{...mesh,coverage:{status:'unverified',unresolved:0}};
}
function sampledResult(value:GeometryValue,sampledMap:SampledMap):ConstructionResult{
  const onlyPoints=value.kind==='curve'&&!sampledMap.indices.length&&sampledMap.isolated?.length;
  if(sampledMap.coverage?.status==='verified'&&(value.approximate||value.equations?.some(algebraicPreview)))
    sampledMap={...sampledMap,coverage:{status:'unverified',unresolved:0}};
  return {status:'valid',value,display:onlyPoints?null:[],sampledMap};
}
function rememberMesh(key:string,mesh:SampledMap,triangles=false,window?:symbol){
  const pack=triangles&&Array.isArray(mesh.indices);
  const indexBytes=mesh.indices instanceof Uint32Array?mesh.indices.byteLength:(pack?4:8)*mesh.indices.length;
  const bytes=2*key.length+8*(mesh.vertices.length+mesh.normals.length)+indexBytes+64*(mesh.parts?.length??0)
    +32*(mesh.isolated?.length??0)
    +(mesh.curveParameters?.t.byteLength??0)+(mesh.curveParameters?.power.byteLength??0);
  if(bytes<=meshBudget&&key.length<=65536){
    // A cycle through large extents otherwise rebuilds *every* mesh after
    // GC. Keep the largest incompatible member while it is still being
    // revisited. Switching equation, precision or focus ends this preference.
    if(window&&activeWindows.size===3&&meshBytes+bytes>meshBudget){
      const tokens=new Set([...activeWindows.values()].map(w=>w.token));
      for(const entry of recentMeshes.values())
        if(entry.window&&tokens.has(entry.window)&&entry.bytes>bytes&&entry.bytes+bytes>meshBudget)return;
    }
    // Remove entries that cannot coexist with the new mesh before LRU.
    // Otherwise alternating two large extents also evicts the small local
    // window, even though it fits alongside either of them.
    if(meshBytes+bytes>meshBudget)for(const [id,entry] of recentMeshes){
      if(entry.bytes+bytes<=meshBudget)continue;
      meshBytes-=entry.bytes;
      recentMeshes.delete(id);
    }
    while(recentMeshes.size&&(recentMeshes.size>=64||meshBytes+bytes>meshBudget)){
      const oldest=recentMeshes.keys().next().value!;
      meshBytes-=recentMeshes.get(oldest)!.bytes;
      recentMeshes.delete(oldest);
    }
    meshBytes+=bytes;
    // Keep packed triangle indices private. Array.map can return vectors,
    // whereas Uint32Array.map coerces every callback result to an integer.
    // Reuse an exposed mesh while held by a caller, without pinning its
    // uncompressed index array for the lifetime of the cache entry.
    recentMeshes.set(key,pack?{mesh:{...mesh,indices:new Uint32Array(mesh.indices)},bytes,window,exposed:new WeakRef(mesh)}:{mesh,bytes});
  }
}
function recallMesh(key:string){
  const hit=recentMeshes.get(key);
  if(!hit)return;
  recentMeshes.delete(key);
  recentMeshes.set(key,hit);
  if(!hit.exposed)return hit.mesh;
  const current=hit.exposed.deref();
  if(current)return current;
  const packed=hit.mesh.indices,indices=new Array<number>(packed.length);
  for(let i=0;i<packed.length;i++)indices[i]=packed[i];
  const mesh={...hit.mesh,indices};
  hit.exposed=new WeakRef(mesh);
  return mesh;
}
// The same component can occur in many intersections and different residuals.
// Only the immutable contour is shared. Recompute the factorization and the
// actual mathematical result (including multiplicities) on every request.
function componentPreview(equations:readonly Equation[],section:PlaneSection|undefined,resolution:number,radius=4){
  const key=JSON.stringify(['component',equations,section,radius,resolution]);
  const hit=recallMesh(key);
  if(hit)return hit;
  const mesh=previewLocus(equations,section,resolution,radius);
  rememberMesh(key,mesh);
  return mesh;
}
function commonPreview(common:Equation,resolution:number,radius=4){
  if(common.terms.every(t=>t.powers[3]===common.degree))return {commonReason:'公共曲面只在无穷远处'};
  try{return {commonMap:componentPreview([common],undefined,resolution,radius)};}
  catch(e){return {commonReason:e instanceof Error?e.message:String(e)};}
}
export function systemPreview(result:ConstructionResult,resolution:number,radius?:number):ConstructionResult{
  if(result.status!=='valid'||!result.value.system)return result;
  const {common,commonCurve}=result.value.system;
  if(!common&&!commonCurve)return result;
  const surface=common?commonPreview(common,resolution,radius):{};
  const curves=result.value.system.commonCurves??(commonCurve?[commonCurve]:[]);
  const maps:SampledMap[]=[],missing:string[]=[];
  for(const [i,pair] of curves.entries()){
    try{maps.push(componentPreview(pair,planeSection(pair),resolution,radius));}
    catch(e){missing.push((curves.length>1?'第 '+(i+1)+' 条曲线无法显示. ':'')+(e instanceof Error?e.message:'公共曲线超出显示范围'));}
  }
  const sampledMap=maps.length<=1?maps[0]:combineCurves(maps);
  const residualReason=missing.join(' / ')||undefined;
  return {...result,commonMap:undefined,commonReason:undefined,...surface,sampledMap,residualReason};
}
function combineCurves(maps:SampledMap[]):SampledMap{
  const vertices:number[]=[],indices:number[]=[],parts:{start:number;count:number}[]=[];
  for(const map of maps){
    const start=indices.length,offset=vertices.length/3;
    for(const x of map.vertices)vertices.push(x);
    for(const j of map.indices)indices.push(j+offset);
    for(const p of map.parts??[{start:0,count:map.indices.length}])parts.push({start:start+p.start,count:p.count});
  }
  const isolated=maps.flatMap(m=>m.isolated??[]);
  const unresolved=maps.reduce((s,m)=>s+(m.coverage?.unresolved??0),0);
  const status=maps.some(m=>m.coverage?.status==='partial')?'partial':
    maps.every(m=>m.coverage?.status==='verified')?'verified':'unverified';
  return {vertices,indices,parts,normals:[],...(isolated.length&&{isolated}),coverage:{status,unresolved}};
}
function sharedLocus(value:GeometryValue,split:Shared,resolution:number,radius=4):ConstructionResult{
  const {common,quotients,line}=split;
  let residualLine,sampledMap,residualReason;
  const {commonMap,commonReason}=commonPreview(common,resolution,radius);
  const section=value.planeSection;
  if(quotients.every(q=>q.degree>0)){
    try{
      if(line?.ideal)residualReason='余式直线在无穷远处';
      else if(line)residualLine=lineDisplay(line);
      else sampledMap=componentPreview(quotients,section,resolution,radius);
    }catch(e){residualReason=e instanceof Error?e.message:String(e);}
  }
  const visible=!!(commonMap||residualLine||sampledMap);
  return {status:'valid',value,display:visible?[]:null,commonMap,commonReason,residualLine,sampledMap,residualReason,
    displayReason:visible?undefined:'交集没有可显示的预览'};
}
function highPlaneSection(equations:Equation[]){
  // A nonzero exact restriction rules out the only possible common
  // factor of a plane and a surface. A failed restriction proves nothing.
  if(equations.length===2&&equations.some(e=>e.degree===1)&&equations.some(e=>e.degree>12)){
    const section=planeSection(equations);
    if(section?.restriction.terms.length)return section;
  }
}
export function locus(kind:'curve'|'surface',equations:Equation[],resolution:number,radius=4,kernel?:KernelPort):ConstructionResult{
  if(equations.some(exceedsPreviewBudget))
    return {status:'valid',display:null,displayReason:previewBudget,value:{kind,points:[],equations,
      ...equations.length===2&&{split:{status:'unknown',reason:previewBudget}}}};
  const high=highPlaneSection(equations);
  if(high)return implicitPreview({kind,points:[],equations,split:{status:'coprime'},planeSection:high},resolution,radius,kernel);
  if(equations.length===2&&equations.some(e=>e.degree>128||e.degree>12&&e.terms.length>1024))
    return implicitPreview({kind,points:[],equations,split:{status:'unknown',reason:'方程组超出实时公共因子预算'}},resolution,radius,kernel);
  let split=equations.length===2?splitEquations(equations[0],equations[1]):undefined;
  // Coprimality is invariant under a common invertible change of frame.
  if(split?.status==='unknown'&&equations[0].frame&&JSON.stringify(equations[0].frame)===JSON.stringify(equations[1].frame)){
    const local=splitEquations({...equations[0],frame:undefined},{...equations[1],frame:undefined});
    if(local.status==='coprime')split=local;
  }
  const section=split?.status==='shared'?planeSection(split.quotients):split?.status==='coprime'?planeSection(equations):undefined;
  let ellipticQuartic:true|undefined;
  if(kernel&&kind==='curve'&&split?.status==='coprime'&&equations.every(e=>e.degree===2)){
    // Use exact common coordinates only. Preserve the stored equations and
    // their individual frames even if the coefficient field is unsupported.
    try{
      const same=JSON.stringify(equations[0].frame)===JSON.stringify(equations[1].frame);
      const pair=same?equations:equations.map(worldEquation);
      const check=kernel.evaluate({protocolVersion:1,op:'construct',tool:'SmoothQuadricPair',
        scalars:pair.flatMap(quadricCoefficients)});
      if(check.status==='exact'&&check.value===true)ellipticQuartic=true;
    }catch{/* An unavailable exact change of basis leaves the general path intact. */}
  }
  return implicitPreview({kind,points:[],equations,split,planeSection:section,...(ellipticQuartic&&{ellipticQuartic})},resolution,radius,kernel);
}
// Only the implicit surface tools opt in. A change of sampling window
// needs neither a mesh nor another exact frame inversion for the same value.
const analyticPreviews=new WeakMap<GeometryValue,ConstructionResult>();
function quadricMetric(e:Equation){
  try{return roundForm([worldEquation(e)]);}catch{/* Exact quadric remains available. */}
}
function recognizedForm(equations:Equation[],kind:ObjectKind,kernel:KernelPort,resolution:number,radius?:number,extent?:GeometryValue['extent']){
  const [a,b]=equations;
  const invalid={status:'invalid',reason:'当前方程未确定所需类型'} as const;
  const linear=(e:Equation)=>compute(kernel,{protocolVersion:1,op:'construct',
    tool:e.frame?'BaryPlane':'HomogeneousPlane',points:e.frame,scalars:planeCoefficients(e)}) as GeometryValue;
  if(kind==='plane'||kind==='line'){
    if(equations.some(e=>e.degree!==1))return invalid;
    if(kind==='plane')return output(kernel,{...linear(a),equations});
    const planes=equations.map(e=>linear(e).coordinates!);
    const line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',planes}) as GeometryValue;
    return output(kernel,{...line,equations,extent:extent??'line'});
  }
  if(kind==='quadric'){
    if(a.degree!==2)return invalid;
    const q=compute(kernel,{protocolVersion:1,op:'construct',tool:a.frame?'BaryQuadric':'QuadricForm',
      points:a.frame,scalars:quadricCoefficients(a)}) as GeometryValue;
    return output(kernel,{...q,...quadricMetric(a),equations});
  }
  if(kind==='circle'||kind==='sphere'){
    if(kind==='sphere'?a.degree!==2:!b||a.degree+b.degree!==3)return invalid;
    const world=equations.map(worldEquation),ball=roundForm(world);
    if(!ball)return invalid;
    const plane=world.find(e=>e.degree===1);
    const value=compute(kernel,{protocolVersion:1,op:'construct',tool:plane?'FixedCircle':'FixedSphere',
      points:[ball.center],planes:plane?[planeCoefficients(plane)]:[],scalars:[ball.radiusSquared]}) as GeometryValue;
    return output(kernel,{...value,equations});
  }
  // FixedConic needs a ternary form in a specific chart. Use the actual
  // restriction, never the square-free support used only for preview.
  if(kind==='curve'&&b&&a.degree+b.degree===3){
    const section=planeSection(equations);
    if(!section||section.restriction.degree!==2||isAlgebraicEquation(section.plane))return;
    const rows=planeProjection(section.plane);
    const indices=[0,1,2,3].filter(i=>rows[i][i][0]);
    const form=kernel.evaluate({protocolVersion:1,op:'construct',tool:'FixedConic',indices,
      scalars:[...planeCoefficients(section.plane),...quadricCoefficients(section.restriction)]});
    if(form.status!=='exact')return;
    const {preview,...value}=form.value as GeometryValue&{preview:number[]|null};
    const round=roundForm([section.plane,section.restriction]);
    return conicResult({...value,...round,equations,planeSection:section},preview,resolution,radius??10);
  }
}
export function implicitQuadric(equation:Equation,kernel:KernelPort):ConstructionResult{
  const frame=equation.frame,scalars=quadricCoefficients(equation);
  const form=kernel.evaluate({protocolVersion:1,op:'construct',tool:frame?'BaryQuadric':'QuadricForm',points:frame,scalars});
  const q=form.status==='exact'?form.value as GeometryValue:undefined;
  const value:GeometryValue={kind:'surface',points:[],equations:[equation],
    ...(q&&{rank:q.rank,quadratic:q.quadratic,...quadricMetric(equation)})};
  const preview:ConstructionResult=form.status==='exact'?output(kernel,form.value as GeometryValue):
    {status:'valid',value,display:null,displayReason:'reason' in form?form.reason:'unsupported-real-locus'};
  const result=preview.status==='valid'?{...preview,value}:preview;
  analyticPreviews.set(value,result);
  return result;
}
// The display-only pass reuses the exact worker result, including any
// certified factorization. It does not revisit the construction graph.
export function implicitPreview(value:GeometryValue,resolution:number,radius=4,kernel?:KernelPort,staticFocus=kernel?.surfaceFocus,
  surfacePreview=kernel?.surfacePreview):ConstructionResult{
  const {split,planeSection:section}=value;
  const equations=value.equations!;
  if(equations.some(exceedsPreviewBudget))return {status:'valid',value,display:null,displayReason:previewBudget};
  if(split?.status==='shared')return sharedLocus(value,split,resolution,radius);
  if(split?.status==='unknown')return {status:'valid',value,display:null,displayReason:'公共因子未确认. '+split.reason};
  const analytic=analyticPreviews.get(value);
  if(analytic)return analytic;
  const focus=equations.length===1&&equations[0].degree>2?staticFocus:undefined;
  const selected=equations.length===1&&!section&&equations[0].degree>=3&&
    equations[0].degree<=displayRayLimits.degree&&isAlgebraicEquation(equations[0]);
  const delegate=()=>{
    if(!kernel?.deferImplicitSurface||value.kind!=='surface'||value.approximate||section||split)return false;
    const e=equations[0];
    // Only the display job crosses the worker boundary. Keep the ordered
    // source and its exact frame on the original mathematical result.
    const job=!selected&&e.degree>12&&!packWeightLift(e)?.spatialPower?compactChart(e):e;
    return kernel.deferImplicitSurface(job,resolution,radius,focus);
  };
  if(surfacePreview&&equations.length===1&&equations[0].degree>2){
    if(delegate())return {status:'valid',value,display:null};
    try{
      // Keep the dyadic window on an even grid, including over-budget frames.
      const n=surfacePreview==='reduced'?Math.max(24,2*Math.round(resolution*.39)):resolution;
      if(selected)return sampledResult(value,{...sparsePreview(equations[0],radius,n,kernel),samplingRadius:radius});
      const lifted=!value.approximate&&value.kind==='surface'&&
        (liftedPowerPreview(equations[0],radius,n)??liftedPerturbationPreview(equations[0],radius,n));
      if(lifted)return sampledResult(value,{...lifted,samplingRadius:radius});
      const input=equations[0].degree>12?compactChart(equations[0]):equations[0];
      const local=!value.approximate&&(lowLayerPreview(input,radius,n)??triangularPreview(input,radius,n)??windowPreview(input,radius,n));
      if(local)return sampledResult(value,{...local,samplingRadius:radius});
      const e=input.degree>12?input:compactChart(input);
      // For separable even-power shells the static chart is cheaper and
      // much more accurate than cutting the entire enclosing lattice.
      // Bound the translation check and keep mixed/frame forms on f64.
      let shell;
      if(!e.frame&&e.degree%2===0&&e.degree<=12&&e.terms.length<=3*e.degree+1&&
        e.terms.every(t=>t.powers.slice(0,3).filter(Boolean).length<=1)){
        try{shell=powerPreview(e,radius,2*Math.round(n*5/12));}
        catch{/* Unavailable chart: retain the bounded preview. */}
      }
      const mesh=e.degree>12?sparsePreview(e,radius,n,kernel):
        shell?.indices.length?shell:(!focus&&!value.approximate?translatedGrid(e,radius,n,kernel):undefined)??
          interactivePieces(e,radius,n,focus)??interactiveMesh(previewField(e,kernel),radius,n,focus);
      return sampledResult(value,{...withCoverage(mesh),samplingRadius:radius});
    }catch(error){
      return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};
    }
  }
  // The ruling covers the projective curve independently of the grid
  // window. Real object/parent clips are applied by the stroke and hit paths.
  if(value.ellipticQuartic){
    const key=JSON.stringify(['smooth-pair',equations,resolution]);
    try{
      const sampledMap=recallMesh(key)??quadricPairPreview(equations.map(e=>previewEquation(worldEquation(e))),resolution);
      if(sampledMap){
        if(!recentMeshes.has(key))rememberMesh(key,sampledMap);
        return {status:'valid',value,display:[],sampledMap};
      }
    }catch{/* Keep the regular implicit preview for ill-conditioned charts. */}
  }
  if(kernel&&section?.restriction.degree===2){
    const lines=componentLines(value,kernel,radius);
    if(lines)return lines;
  }
  const surface=equations.length===1&&equations[0].degree>2;
  const signature=surface?packWeightLift(equations[0])??equations:equations;
  const key=JSON.stringify([signature,section,radius,resolution,!!kernel,focus]);
  const live=windowLookup(surface?JSON.stringify([signature,section,resolution,!!kernel,focus]):undefined,radius);
  const recent=recallMesh(key)??live;
  if(recent){
    const token=trackWindow(radius,recent),entry=recentMeshes.get(key);
    if(entry&&token)entry.window=token;
    return sampledResult(value,recent);
  }
  // Only a miss of the exact static key (including kernel availability)
  // warrants starting an isolated display job. Interactive meshes are
  // handled above and never enter this cache.
  if(surface&&delegate())return {status:'valid',value,display:null};
  const sampled=(mesh:SampledMap)=>{
    const sampledMap=equations.length===1?{...mesh,samplingRadius:radius}:mesh;
    rememberMesh(key,sampledMap,surface&&mesh.normals.length>0&&!mesh.parts,trackWindow(radius,sampledMap));
    return sampledResult(value,sampledMap);
  };
  let input=equations[0];
  if(selected)try{return sampled(sparsePreview(input,radius,resolution,kernel));}
  catch(error){return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};}
  if((surface||section)&&!value.approximate)try{
    const mixed=surface&&value.kind==='surface'&&liftedPerturbationPreview(input,radius,resolution);
    if(mixed)return sampled(mixed);
    const layers=lowLayerPreview(input,radius,resolution,section);
    if(layers)return sampled(layers);
    if(surface){
      if(input.degree>12&&input.degree<=64&&input.degree%2===0&&resolution<=160)input=compactChart(input);
      const triangular=triangularPreview(input,radius,resolution)??windowPreview(input,radius,resolution);
      if(triangular)return sampled(triangular);
      const translated=!focus&&!section&&translatedGrid(input,radius,resolution,kernel);
      if(translated)return sampled(translated);
    }
  }catch(error){return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};}
  const high=equations.some(e=>e.degree>12);
  const low=!high&&!equations.some(isAlgebraicEquation)&&lowerDimensionalPreview(section?[section.plane,section.support]:equations,radius,resolution);
  if(low)return {status:'valid',value,...low};
  if(!high&&equations.length===1){
    try{
      const point=isolatedReal(worldEquation(previewSupport(equations[0])));
      if(point)return point.every(x=>Math.abs(x)<=radius)?{status:'valid',value,display:[point]}:
        {status:'valid',value,display:null,displayReason:'孤立实点位于显示范围外'};
    }catch{/* An unsupported change of frame can still use the sampled preview. */}
  }
  try{
    const mesh=high&&surface?sparsePreview(input,radius,resolution,kernel):
      previewLocus(equations.map(e=>displayEquation(e,kernel)),section,resolution,radius,focus);
    return sampled(mesh);
  }
  catch(error){return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};}
}
function exactInteger(text:string,kernel?:KernelPort){
  if(kernel&&!/^\d+$/.test(text)){
    const response=kernel.evaluate({protocolVersion:1,op:'real',source:text});
    if(response.status!=='exact')return NaN;
    text=(response.value as {exact:string}).exact;
  }
  return /^\d+$/.test(text)?Number(text):NaN;
}
function inputLimits(bound:number|string,kernel?:KernelPort,extended=false){
  const text=String(bound);
  // Expressions include slider values. Only a literal grants a larger budget.
  if(!/^\d+$/.test(text))extended=false;
  const max=exactInteger(text,kernel);
  const limits=extended?sparseConstructionLimits:constructionLimits;
  if(!Number.isSafeInteger(max)||max<1||max>limits.maxDegree)return;
  return max===limits.maxDegree?limits:{...limits,maxDegree:max,maxAxisDegree:max,maxExponent:max};
}
// Rounded coefficients are local to preview generation. They must not
// enter the equation, factorization or intersection caches.
export function previewPolynomial(kind:'surface'|'curve',sources:readonly string[],frame:readonly HomogeneousInput[]|undefined,resolution:number,radius=4,kernel?:KernelPort,max:number|string=12):ConstructionResult{
  const limits=inputLimits(max,kernel,true);
  if(!limits)return {status:'invalid',reason:'最高次数无效'};
  const equations=sources.map(s=>parseEquation(s,frame,limits));
  const value:GeometryValue={kind,points:[],approximate:true};
  numericPaths.set(value,{equations});
  try{
    if(equations.some(exceedsPreviewBudget))throw new Error(previewBudget);
    const section=highPlaneSection(equations);
    if(!section&&equations.length>1&&equations.some(e=>e.degree>constructionLimits.maxDegree))
      throw new Error(previewBudget);
    const mesh=section?previewLocus(equations,section,resolution,radius):
      equations.length===1&&equations[0].degree>12?sparsePreview(equations[0],radius,resolution,kernel):
      displayContour(equations.map(e=>displayEquation(e,kernel)),radius,resolution,kernel?.surfaceFocus);
    const sampledMap=kind==='surface'&&equations[0].degree>2?{...mesh,samplingRadius:radius}:mesh;
    return sampledResult(value,sampledMap);
  }
  catch(e){return {status:'valid',value,display:null,displayReason:e instanceof Error?e.message:String(e)};}
}
type IntersectionSystem=NonNullable<GeometryValue['system']>;
function unresolvedSystem(system:IntersectionSystem){
  const chart=system.charts.find(c=>c.status==='unresolved');
  if(chart)return chart.reason??'尚未分离全部孤立交点';
  if(system.charts.some(c=>c.status==='component'))return '正维分量尚未分离, 无法确定全部孤立交点';
}
// Never reject an already certified point just because another chart is
// unresolved. A missing entry is conclusive only after all charts finish.
function systemRoots(system:IntersectionSystem,index?:number){
  if(index!==undefined&&index>system.points.length){
    const reason=unresolvedSystem(system);
    if(reason)throw new Error(reason);
  }
  return system.points.map(p=>p.ideal?{...p,multiplicityScope:'infinity-slice' as const}:p);
}

// The pointer needs only isolated certified roots. Avoid meshing any
// positive-dimensional components just to identify nearby points.
export function exactCrossings(inputs:readonly GeometryValue[],index?:number){
  if(inputs.some(v=>v.approximate)||inputs.length!==2)throw new Error('需要两个精确的几何对象');
  const [a,b]=inputs;
  if(a.kind==='line'||a.kind==='segment'||a.kind==='curve'&&(a.cubic||a.parameterMap)){
    return restrict(a,b).section.roots;
  }
  const result=intersectSystem(inputs);
  if(result.status!=='valid')throw new Error(result.reason);
  if(!result.value.system)throw new Error('无法确定孤立交点');
  return systemRoots(result.value.system,index);
}

type ExactRoot={admissible?:boolean;coordinates?:HomogeneousInput;multiplicity:number}&Pick<GeometryValue,'multiplicityScope'>;
export function exactSectionPoint(kernel:KernelPort,root?:ExactRoot):ConstructionResult{
  if(!root||root.admissible===false)return {status:'invalid',reason:'序号不存在或在路径范围外'};
  if(!root.coordinates)return {status:'unsupported',reason:'该根的精确坐标超出当前支持范围'};
  const {coordinates}=compute(kernel,{protocolVersion:1,op:'point',point:root.coordinates}) as Required<Pick<GeometryValue,'coordinates'>>;
  return output(kernel,{kind:'point',coordinates,points:[coordinates],multiplicity:root.multiplicity,
    ...(root.multiplicityScope&&{multiplicityScope:root.multiplicityScope})});
}

export function algebraEvaluator(t:ExtensionTool):ToolSpecification['evaluate']{
  return guarded((d,inputs,kernel)=>{
    const args=d.parameters.scalars??[];
    if(args.length!==(t.scalars??0))return {status:'invalid',reason:'参数数量不符'};
    try{
      if(t.algebra==='implicit'){
        const frame=inputs.length?checkedFrame(inputs,kernel):undefined;
        // Unbudgeted slider constructions retain their original live work
        // limit, including previous drawings and extracted personal tools.
        const specified=t.id.endsWith('Budget');
        const restored=t.id.startsWith('FixedBaryImplicit');
        const limits=restored?sparseConstructionLimits:inputLimits(
          specified?args.at(-1)!:d.inputs.length>inputs.length?12:constructionLimits.maxDegree,kernel,specified);
        if(!limits)return {status:'invalid',reason:'最高次数须介于 1 和 '+(specified?sparseConstructionLimits:constructionLimits).maxDegree+' 之间'};
        const sources=specified?args.slice(0,-1):args;
        if(/^(?:Bary)?ImplicitCurve(?:Points|Budget)?$/.test(t.id)&&sources.some(s=>/^\s*Complex\(/i.test(s))){
          const section=complexEquation(sources,frame,limits);
          if(section)return section;
        }
        const equations=sources.map(s=>parseEquation(s,frame,limits));
        if(t.id.endsWith('ImplicitTwistedCubic'))return implicitCubic(d,equations,kernel);
        if(inferredEquationNames.includes(t.id)){
          const result=recognizedForm(equations,t.kind,kernel,surfaceResolution(d,192),d.appearance?.bounds,d.parameters.extent);
          if(result)return result;
        }
        if(t.kind==='surface'&&equations[0].degree===2)return implicitQuadric(equations[0],kernel);
        return locus(t.kind==='curve'?'curve':'surface',equations,surfaceResolution(d,36),d.appearance?.bounds,kernel);
      }
      if(t.algebra!=='extract'&&(inputs.some(v=>v.approximate)||
          t.algebra==='system'&&inputs.some(v=>v.parameterMap||v.kind==='segment'||v.extent==='ray'||v.extent==='segment')||
          t.algebra==='section'&&inputs[1].parameterMap||
          t.algebra==='pair'&&inputs.every(v=>v.parameterMap))){
        if(t.id==='Intersectquadric_plane'){
          const tangent=tangentPreview(inputs,kernel,d.appearance?.bounds);
          if(tangent)return tangent;
        }
        return numericalIntersection(inputs,t.kind==='curve',kernel,d.appearance?.bounds,surfaceResolution(d,36));
      }
      if(t.algebra==='common'){
        const source=inputs[0],shared=source.split;
        if(t.command==='CommonCurve'||t.command==='CommonLine'){
          const i=Number(args[0]),system=source.system;
          const pair=args.length?system?.commonCurves?.[i-1]:system?.commonCurve;
          if(!pair)return {status:'invalid',reason:args.length?'公共曲线序号不存在':'此交集没有已分离的公共曲线'};
          if(t.command==='CommonLine'){
            if(pair.some(e=>e.degree!==1))return {status:'invalid',reason:'该分量未分解为直线, 请使用 CommonCurve'};
            const planes=pair.map(e=>{
              const row=['0','0','0','0'];
              for(const term of e.terms)row[term.powers.indexOf(1)]=term.coefficient;
              return row as unknown as HomogeneousInput;
            });
            const line=compute(kernel,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',planes}) as GeometryValue;
            return output(kernel,line);
          }
          return locus('curve',[...pair],surfaceResolution(d,36),d.appearance?.bounds,kernel);
        }
        const parts=source.system?.planeFactors??(shared?.status==='shared'?shared.planeFactors:undefined);
        let common=source.system?.common??(shared?.status==='shared'?shared.common:undefined);
        if(!common)return {status:'invalid',reason:'此交集没有已确认的公共曲面'};
        if(args.length||t.command==='CommonRemainder'){
          if(!parts||parts.warning)return {status:'unsupported',reason:parts?.warning??'公共因子尚未分解'};
          if(args.length){
            const n=Number(args[0]),entry=parts.planes[n-1];
            if(!Number.isSafeInteger(n)||!entry)return {status:'invalid',reason:'公共平面序号不存在'};
            if(t.kind==='scalar')return {status:'valid',display:null,value:{kind:'scalar',points:[],
              scalar:{dimension:0,exact:String(entry.multiplicity),approximation:entry.multiplicity}}};
            common=entry.equation;
          }else{
            if(!parts.remainder.degree)return {status:'invalid',reason:'已无剩余公共曲面'};
            common=parts.remainder;
          }
        }
        if(t.kind==='surface')return locus('surface',[common],surfaceResolution(d,36),d.appearance?.bounds,kernel);
        if(common.degree!==1)return {status:'invalid',reason:'公共因子为高次式, 请使用 CommonSurface'};
        const scalars=['0','0','0','0'];
        for(const term of common.terms)scalars[term.powers.indexOf(1)]=term.coefficient;
        const plane=compute(kernel,{protocolVersion:1,op:'construct',tool:'HomogeneousPlane',scalars}) as GeometryValue;
        return output(kernel,plane);
      }
      if(t.algebra==='system'||t.algebra==='section'&&inputs[0].kind==='curve'&&inputs[0].equations)
        return systemPreview(intersectSystem(inputs),surfaceResolution(d,36),d.appearance?.bounds);
      if(t.algebra==='extract'){
        const n=exactInteger(args[0],kernel),{section,system}=inputs[0];
        if(!Number.isSafeInteger(n)||n<1)return {status:'invalid',reason:'请输入正整数序号'};
        if(t.command==='ComplexSectionPoint'){
          if(section?.realPathOnly)return {status:'invalid',reason:'线段与射线只接受实参数. 请先构造载线'};
          const extended=t.id==='ComplexSectionPointBudget';
          if(extended&&args[1].trim()!==extendedDimension)return invalidDimension;
          const root=complexSectionPoint(inputs[0],n,extended);
          if(!root){
            const reason=system&&(unresolvedSystem(system)??system.charts.find(c=>c.supportDegree===undefined&&c.nonRealReason)?.nonRealReason);
            return reason?{status:'unsupported',reason}:{status:'invalid',reason:'已分离的非实根中没有此序号'};
          }
          const {coordinates}=compute(kernel,{protocolVersion:1,op:'point',point:root.coordinates}) as Required<Pick<GeometryValue,'coordinates'>>;
          return output(kernel,{kind:'point',coordinates,points:[coordinates],multiplicity:root.multiplicity,
            ...(root.multiplicityScope&&{multiplicityScope:root.multiplicityScope}),
            ...(!root.block&&{nonrealRoot:{parameter:root.parameter,weight:root.weight,source:section?'section':'system'}})});
        }
        return exactSectionPoint(kernel,system?systemRoots(system,n)[n-1]:section?.roots[n-1]);
      }
      if(t.algebra==='pair'){
        const mapped=inputs[0].parameterMap?0:1;
        const map=inputs[mapped].parameterMap;
        if(map)return surfaceSection(map,equationOf(inputs[1-mapped],true));
        return locus('curve',inputs.map(v=>equationOf(v,true)),surfaceResolution(d,36),d.appearance?.bounds,kernel);
      }
      return sectionResult(restrict(inputs[0],inputs[1]));
    }catch(error){
      if(error&&typeof error==='object'&&'status' in error)throw error;
      return {status:'unsupported',reason:error instanceof Error?error.message:String(error)};
    }
  });
}

export function sectionResult({section,sectionDisplay}:ReturnType<typeof restrict>):ConstructionResult{
  const display=sectionDisplay.flatMap((p,i)=>p&&section.roots[i].admissible?[p]:[]);
  return {status:'valid',value:{kind:'pointSet',points:[],section},sectionDisplay,display};
}
