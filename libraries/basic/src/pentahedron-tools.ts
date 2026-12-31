import type {ConstructionResult,DisplayVector3,GeometryValue,HomogeneousInput,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,compute,guarded,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from './descriptor-mode.ts';
import {completePentahedron,pentahedronIncidence,pentahedronPatches,pentahedronPreview} from './pentahedron-incidence.ts';
import {sylvesterPlanes} from './sylvester.ts';

const inRange=(v:DisplayVector3)=>v.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8);
function build(kernel:KernelPort,source:()=>{planeFamily:readonly HomogeneousInput[];sourceIndices?:readonly number[]}):ConstructionResult{
  try{
    const {planeFamily,sourceIndices}=source();
    const value:GeometryValue={kind:'pentahedron',planeFamily,points:[]};
    const shape=(previewVertices:readonly (DisplayVector3|null)[],edges:readonly (readonly number[])[])=>({
      previewVertices,edges,patches:pentahedronPatches(previewVertices,edges),...sourceIndices&&{sourceIndices}
    });
    let incidence;
    try{incidence=pentahedronIncidence(planeFamily,kernel);}
    catch(error){
      if(sourceIndices||!(error instanceof Error)||error instanceof RangeError)throw error;
      // Each plane is exact even when three distinct root fields cannot be joined.
      const preview=pentahedronPreview(planeFamily,kernel);
      if(preview?.vertices.every(v=>v&&inRange(v)))return {status:'valid',display:[],
        value:{...value,pentahedron:shape(preview.vertices,preview.edges)}};
      return {status:'valid',value,display:null,displayReason:'五面体顶点超出显示范围, 可用 MemberPlane 提取面'};
    }
    const {points,edges,finite}=incidence;
    const vertices=points.map(point=>{
      const r=kernel.evaluate({protocolVersion:1,op:'display-point',point});
      if(r.status!=='approximate')return null;
      const v=(r.value as {coordinates:DisplayVector3}).coordinates;
      return inRange(v)?v:null;
    });
    return {status:'valid',value:{...value,points,pentahedron:{...shape(vertices,edges),finite}},display:[]};
  }catch(error){
    if(!(error instanceof Error))throw error;
    return {status:error instanceof RangeError?'invalid':'unsupported',reason:error.message};
  }
}
export const evaluateCompletePentahedron:ToolSpecification['evaluate']=guarded((_,inputs,kernel)=>{
  if(inputs.length!==7||inputs.some(p=>p.kind!=='point'))
    return {status:'invalid',reason:'需要四个辅助顶点和三个截点'};
  if(inputs.some(p=>!p.coordinates||p.approximate))
    return {status:'unsupported',reason:'完全五面体需要七个精确点'};
  return build(kernel,()=>completePentahedron(inputs.map(p=>p.coordinates!),kernel));
});
const evaluate:ToolSpecification['evaluate']=guarded((d,[input],kernel)=>{
  if(d.tool.name==='PentahedronPlane'){
    const index=d.parameters.scalars?.[0];
    if(typeof index!=='string'||!/^[1-5]$/.test(index)||input.planeFamily?.length!==5)
      return {status:'invalid',reason:'完全五面体的面序号须为 1 至 5'};
    return output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'HomogeneousPlane',
      scalars:input.planeFamily[Number(index)-1]}) as GeometryValue);
  }
  return build(kernel,()=>({planeFamily:sylvesterPlanes(input,kernel)}));
});
// A bounded cell is display geometry. The plane remains an exact, unbounded
// projective plane for all subsequent constructions.
function patchMesh(data:NonNullable<GeometryValue['pentahedron']>,index:number){
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  for(const tri of data.patches[index]){
    const [a,b,c]=tri.map(i=>data.previewVertices[i]!);
    const u=b.map((x,i)=>x-a[i]),v=c.map((x,i)=>x-a[i]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    const length=Math.hypot(...n);
    if(!length)continue;
    const normal=n.map(x=>x/length);
    const i=vertices.length/3;
    vertices.push(...a,...b,...c);normals.push(...normal,...normal,...normal);indices.push(i,i+1,i+2);
  }
  return {vertices,normals,indices};
}
export const evaluatePentahedronPart:ToolSpecification['evaluate']=guarded((d,[parent],kernel)=>{
  const indices=d.parameters.indices,i=indices?.[0],data=parent.pentahedron;
  if(indices?.length!==1||i===undefined||!Number.isInteger(i)||i<0||i>=(d.kind==='plane'?5:10)||parent.planeFamily?.length!==5)
    return {status:'invalid',reason:'完全五面体部件序号无效'};
  if(d.kind==='plane'){
    const value=compute(kernel,{protocolVersion:1,op:'construct',tool:'HomogeneousPlane',scalars:parent.planeFamily[i]}) as GeometryValue;
    const r=output(kernel,value);
    if(r.status!=='valid'||!r.display)return r;
    const mesh=data&&patchMesh(data,i);
    return mesh?.indices.length?{...r,sampledMap:mesh}:{...r,fullPlaneOnly:true};
  }
  if(!data)return {status:'unsupported',reason:'无法确定完全五面体的顶点'};
  if(!parent.points.length){
    // Only the planes are exact when a compositum exceeds the kernel budget.
    const preview={approximate:true,points:[]} as const;
    if(d.kind==='point')return output(kernel,{...preview,kind:'point',previewPoint:data.previewVertices[i]!});
    const [a,,b]=data.edges[i];
    return output(kernel,{...preview,kind:'segment',extent:'segment',previewBasis:[data.previewVertices[a]!,data.previewVertices[b]!]});
  }
  if(d.kind==='point'){
    const coordinates=parent.points[i];
    return output(kernel,{kind:'point',coordinates,points:[coordinates]});
  }
  const [a,b,c]=data.edges[i].map(k=>parent.points[k]);
  // Two conjugate intersections can span a real line with only one
  // real vertex. Use the kernel's real carrier, never a complex segment.
  if([a,b,c].some(p=>p.some(x=>typeof x!=='string'&&x[1]!=='0'))){
    const r=output(kernel,{kind:'line',extent:'line',points:[a,b]});
    return r.status==='valid'?{...r,value:{...r.value,kind:'segment'}}:r;
  }
  const w=c[3],ideal=typeof w==='string'?w==='0':w[0]==='0'&&w[1]==='0';
  return output(kernel,{kind:'segment',extent:ideal?'line':'segment',points:[a,ideal?b:c]});
});
const common={library:basicLibrary,evaluate:metadataOnly?undefined:evaluate};
export const pentahedronTools:ExtensionTool[]=[
  {...common,id:'SylvesterPentahedron',command:'SylvesterPentahedron',label:'Sylvester 五面体',group:'cubic',
    kind:'pentahedron',inputs:['surface'],description:'选择一张三次曲面, 由其方程的五个线性形式的立方和分解反求完全五面体.'},
  {...common,id:'PentahedronPlane',command:'MemberPlane',label:'完全五面体的面',group:'command',
    kind:'plane',inputs:['pentahedron'],fields:['面序号'],defaults:['1'],scalars:1,description:'按序号提取完全五面体的一个面.'}
];
