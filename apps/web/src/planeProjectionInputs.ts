import {buildDefinition,memberDefinition,resolveTool} from '@projective3d/basic';
import type {ConstructionDefinition,ObjectKind} from '@projective3d/contracts';

export const projectionModes={
  orthogonal:'正交投影',parallel:'定向平行投影',central:'中心投影',perspective:'透视对应',
  points:'四对点对应',lines:'四对直线对应',image:'取对应像',preimage:'取对应原像'
};
export type ProjectionMode=keyof typeof projectionModes;
export type ProjectionFields=Readonly<Record<string,string>>;
export const originals:ObjectKind[]=['point','line','segment','circle','curve'];
const carriers:ObjectKind[]=['plane','triangle','polygon'];
const lines:ObjectKind[]=['line','segment'];

// Form fields and ordered command slots share one description. Never recover
// a slot from the displayed name, or infer membership from the sheet preview.
export function projectionRecipe(mode:ProjectionMode){
  const input=(key:string,label:string,kinds:ObjectKind[])=>({key,label,kinds});
  const source=input('source','原平面',carriers),target=input('target','像平面',carriers);
  const point=input('center','投影中心',['point']);
  switch(mode){
    case 'image':case 'preimage':
      return {command:mode==='image'?'PlaneImage':'PlanePreimage',slots:[
        input('map','射影对应',['projectiveMap']),source,target,input('object',mode==='image'?'原像':'像',originals)
      ]};
    case 'perspective':return {command:'Perspective',slots:[point,source,target]};
    case 'points':case 'lines':{
      const row=(prefix:string,name:string)=>[1,2,3,4].map(i=>input(prefix+i,name+i,mode==='points'?['point']:lines));
      return {command:'Correspondence',slots:[source,target,...row('from','原像'),...row('to','像')]};
    }
    default:
      return {command:'Project',slots:[input('object','原像',originals),input('target','目标平面',carriers),
        ...mode==='parallel'?[input('direction','投影方向',['vector',...lines])]:mode==='central'?[point]:[]]};
  }
}

export function planeProjectionDefinitions(mode:ProjectionMode,fields:ProjectionFields,
  definitions:readonly ConstructionDefinition[],frameId?:string){
  const {slots,command}=projectionRecipe(mode);
  const inputs=slots.map(({key,label,kinds})=>{
    const d=definitions.find(d=>!d.internal&&d.id===fields[key]);
    if(!d||!kinds.includes(d.kind))throw Error('请选择'+label);
    return d;
  });
  // Triangle and polygon sheets provide their existing virtual carrier.
  // Persist the host ID and member key, without adding auxiliary planes.
  const proxies=inputs.map(d=>d.kind==='triangle'||d.kind==='polygon'?memberDefinition(d,'f')!:d);
  const {tool}=resolveTool(command,proxies,0);
  const members=inputs.map((x,i)=>x===proxies[i]?null:'f');
  const result=buildDefinition(tool.id,proxies,[],definitions,undefined,undefined,frameId);
  const object=inputs[slots.findIndex(s=>s.key==='object')];
  return result.map(d=>({
    ...d,inputs:inputs.map(x=>x.id),
    parameters:members.some(Boolean)?{...d.parameters,inputMembers:members}:d.parameters,
    appearance:d.kind==='curve'&&object?.appearance?.projectiveDomain?{...d.appearance,projectiveDomain:true}:d.appearance
  }));
}
