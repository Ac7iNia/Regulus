import type {ExportImage} from './publicationSettings';

// Only retain completed files for expensive pages in this dialog. Each
// preview owns its own short-lived object URLs, even when the bytes match.
export function publicationFiles(capacity=32*1024*1024){
  const files=new Map<string,{current:()=>boolean;image:ExportImage;bytes:number}>();
  function get(key:string){
    for(const [id,file] of files)if(!file.current())files.delete(id);
    const hit=files.get(key);
    if(hit){
      files.delete(key);
      files.set(key,hit);
      return hit.image;
    }
  }
  function set(key:string,current:()=>boolean,image:ExportImage,signal:AbortSignal){
    // Higher degree surfaces can carry sampling warnings even on success.
    // Keep the warnings with the file and charge their full string storage.
    const warnings=image.diagnostics?.reduce((sum,msg)=>sum+16+2*msg.length,0)??0;
    const orders=image.displayOrder?.reduce((sum,[first,second,detail])=>sum+32+2*(first.length+second.length+detail.length),0)??0;
    const bytes=image.blob.size+(image.preview?.size??0)+2*key.length+warnings+orders;
    if(signal.aborted||!image.blob.size||image.preview?.size===0||bytes>capacity||!current())return;
    const saved={...image,diagnostics:image.diagnostics?.slice()};
    if(saved.diagnostics)Object.freeze(saved.diagnostics);
    if(image.displayOrder)saved.displayOrder=Object.freeze(image.displayOrder.map(([a,b,detail])=>Object.freeze([a,b,detail] as const)));
    files.delete(key);
    files.set(key,{current,image:Object.freeze(saved),bytes});
    let total=0;
    for(const file of files.values())total+=file.bytes;
    for(const [id,file] of files){
      if(total<=capacity&&files.size<=4)break;
      files.delete(id);
      total-=file.bytes;
    }
  }
  return {get,set};
}
