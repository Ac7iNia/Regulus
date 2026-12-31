import type {GeometryValue,HomogeneousInput,KernelPort,LibraryImport} from '@projective3d/contracts';
import {compute,geometryRequest,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {symmetric,alternating,permute} from '../algebra/permutations.ts';

// Geometry values are immutable per revision. Share one frame conversion
// across sibling nodes. Cache neither pixel positions nor renderer state.
function branches(perms:number[][]){
  const frames=new WeakMap<GeometryValue,WeakMap<GeometryValue,{weights:HomogeneousInput;images:GeometryValue[]}>>();
  return (frame:GeometryValue,point:GeometryValue,index:number,kernel:KernelPort)=>{
    let cache=frames.get(frame);
    if(!cache)frames.set(frame,cache=new WeakMap());
    let entry=cache.get(point);
    if(!entry){
      const result=compute(kernel,geometryRequest('FrameCoordinates',[frame,point])) as {coordinates:HomogeneousInput};
      entry={weights:result.coordinates,images:[]};
      cache.set(point,entry);
    }
    const {images,weights}=entry;
    if(!images[index]){
      const vector=permute(perms[index],weights);
      images[index]=compute(kernel,geometryRequest('BaryPoint',[frame],vector)) as GeometryValue;
    }
    return images[index];
  };
}

export function orbitTools(library:LibraryImport):ExtensionTool[]{
  return [alternating,symmetric].map((perms,i)=>{
    const id=i?'FullTetraOrbit':'TetraOrbit',branch=branches(perms);
    return {id,command:id,library,kind:'point',group:'command',label:i?'四面体全置换轨道':'四面体偶置换轨道',
      description:'按四面体顶点置换重心权重, 省略序号创建全部像.',inputs:['tetrahedron','point'],
      fields:['置换序号'],scalars:1,branches:perms.map(p=>p.join(' ')),
      evaluate:metadataOnly?undefined:(definition,[frame,point],kernel)=>{
        const args=definition.parameters.scalars;
        const index=Number(args?.[0])-1;
        if(args?.length!==1||!Number.isInteger(index)||!perms[index])return {status:'invalid',reason:'轨道序号无效'};
        const value=branch(frame,point,index,kernel),result=output(kernel,value);
        if(result.status!=='valid'||!result.display?.length)return result;
        // The kernel normalizes at the first nonzero coordinate. Suppression
        // belongs to the live document, not to the list of possible images.
        const key=JSON.stringify([id,definition.inputs,definition.parameters.inputMembers,value.coordinates]);
        return {...result,orbitImage:{key,index}};
      }};
  });
}
