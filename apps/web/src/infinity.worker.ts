import {createMathKernel} from '@projective3d/kernel';
import type {GeometryValue} from '@projective3d/contracts';
import url from '../../../packages/kernel/generated/math_kernel.wasm?url';
import {infinityItems,type Item} from './infinityGeometry.ts';

export type Request={revision:number;values:[string,GeometryValue][]};
export type Reply={revision:number;items:Item[];issues:[string,string][];complete:boolean};
const ready=fetch(url).then(r=>r.arrayBuffer()).then(buffer=>createMathKernel(buffer));
let latest=0;
self.onmessage=async({data}:{data:Request})=>{
  const {revision,values}=data;latest=revision;
  const kernel=await ready;
  const issues:Reply['issues']=[],items:Item[]=[];
  const send=(complete:boolean)=>self.postMessage({revision,issues,items,complete} satisfies Reply);
  const heavy=(v:GeometryValue)=>+(v.kind==='curve'||v.kind==='circle');
  values.sort((a,b)=>heavy(a[1])-heavy(b[1]));
  let last=performance.now();
  for(const [id,v] of values){
    if(latest!==revision)return;
    if(performance.now()-last>40||heavy(v)&&items.length&&items.at(-1)?.layer!=='curves'){
      send(false);await new Promise(resolve=>setTimeout(resolve,0));last=performance.now();
      if(latest!==revision)return;
    }
    try{items.push(...infinityItems(id,v,kernel));}
    catch(e){issues.push([id,e instanceof Error?e.message:(e as {reason?:string})?.reason??'无法认证方向']);}
  }
  if(latest===revision)send(true);
};
