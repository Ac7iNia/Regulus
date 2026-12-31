import type {GeometryValue,ToolSpecification} from '@projective3d/contracts';
import {basicLibrary,compute,guarded,output,tetrahedronFaces,type ConstructionRegistry} from '@projective3d/library';
import {boundedContours} from './pentahedron-incidence.ts';
import {evaluatePolygon} from './polygon.ts';
import {preview} from './numeric-construction.ts';

// Use only the order and finite real flags proved by pentahedronIncidence.
// Missing flags indicate that only an approximate arrangement was available.
export function pentahedronCells(data:NonNullable<GeometryValue['pentahedron']>,face:number):number[][]{
  const {finite,edges}=data;
  if(!Number.isInteger(face)||face<1||face>5||finite?.length!==10||edges.length!==10)return [];
  if(edges.some(line=>line.length!==3||new Set(line).size!==3||
    line.some(i=>!Number.isInteger(i)||i<0||i>=10)))return [];
  return boundedContours(edges,finite,face-1);
}

// A selected cell retains the same cyclic vertex identities even if a
// neighbouring cell disappears or the display winding is reversed. A
// different ordering of the same four indices can encode a bow tie.
export function sameRing(a:readonly number[],b:readonly number[]){
  if(a.length!==b.length)return false;
  const n=a.length,start=b.indexOf(a[0]);
  return start>=0&&[1,-1].some(d=>a.every((k,i)=>k===b[(start+i*d+n)%n]));
}

const tetraFace:ToolSpecification['evaluate']=guarded((d,[parent],kernel)=>{
  const args=d.parameters.scalars;
  if(args?.length!==1||!/^[1-4]$/.test(args[0]))return {status:'invalid',reason:'所对顶点的序号须为 1 至 4'};
  if(parent.approximate&&d.tool.name==='FaceTriangle')return preview(d,[parent],[],kernel);
  if(parent.approximate||parent.points.length!==4)return {status:'unsupported',reason:'四面体的面需要四个精确顶点'};
  const points=tetrahedronFaces[Number(args[0])-1].map(i=>parent.points[i]);
  if(d.tool.name==='FacePolygon')return evaluatePolygon(kernel,points);
  return output(kernel,compute(kernel,{protocolVersion:1,op:'construct',tool:'Triangle',points}) as GeometryValue);
});

const pentaFace:ToolSpecification['evaluate']=guarded((d,[parent],kernel)=>{
  const {scalars:args,indices}=d.parameters;
  if(args?.length!==2||!/^[1-5]$/.test(args[0])||!/^[1-3]$/.test(args[1]))
    return {status:'invalid',reason:'面序号须为 1 至 5, 区域序号须为 1 至 3'};
  const data=parent.pentahedron;
  if(parent.approximate||parent.points.length!==10||data?.finite?.length!==10)
    return {status:'unsupported',reason:'五面体的区域需要精确顶点和交线次序'};
  const cells=pentahedronCells(data,Number(args[0]));
  const ring=indices?cells.some(c=>sameRing(c,indices))&&indices:cells[Number(args[1])-1];
  if(!ring)return {status:'invalid',reason:'所选面上没有这个有界区域'};
  const result=evaluatePolygon(kernel,ring.map(k=>parent.points[k]));
  return result.status==='valid'?{...result,value:{...result.value,faceRing:ring}}:result;
});

export function registerFaceRegions(registry:ConstructionRegistry){
  for(const [name,output] of [['FaceTriangle','triangle'],['FacePolygon','polygon'],['PentahedronRegion','polygon']] as const){
    const complete=name==='PentahedronRegion';
    registry.register({reference:{package:basicLibrary.package,version:basicLibrary.version,name},
      inputs:[complete?'pentahedron':'tetrahedron'],output,guarantee:'exact-supported-field',acceptsNumeric:name==='FaceTriangle',
      domain:complete?'Bounded cell of four lines on a numbered face':'Ordered face opposite a numbered vertex',
      degeneracy:'Missing exact vertices or unavailable finite region',
      evaluate:complete?pentaFace:tetraFace});
  }
}
