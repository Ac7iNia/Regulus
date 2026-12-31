import {decodeDrawing} from '@projective3d/document';

const prefix='projective3d:draft:v1:';
const limit=5;
export interface DraftEntry {key:string; time:number; names:string}
export function listDrafts(store:Storage):DraftEntry[]{
  const drafts:DraftEntry[]=[];
  for(let i=0;i<store.length;i++){
    const key=store.key(i);
    if(!key?.startsWith(prefix))continue;
    const raw=store.getItem(key);
    if(!raw)continue;
    try{
      const {time,names,source}=JSON.parse(raw);
      if(Number.isSafeInteger(time)&&Number.isFinite(new Date(time).getTime())&&typeof names==='string'&&typeof source==='string')drafts.push({key,time,names});
    }catch{/* A damaged record must not hide other drawings or be silently deleted. */}
  }
  return drafts.sort((a,b)=>b.time-a.time);
}
export function readDraft(store:Storage,key:string){
  const raw=key.startsWith(prefix)&&store.getItem(key);
  if(!raw)throw new Error('草稿已不存在');
  return decodeDrawing(JSON.parse(raw).source);
}
export function writeDraft(store:Storage,id:string,source:string,time=Date.now()){
  const drawing=decodeDrawing(source);
  const camera=drawing.view?.workspace?.cameras[0];
  if(!drawing.definitions.length&&!drawing.pageTexts?.length&&!drawing.collections?.length&&!camera)return;
  const key=prefix+id;
  const names=drawing.definitions.slice(0,4).map(d=>d.name).join(', ').slice(0,44)||drawing.pageTexts?.[0].markdown.trim().slice(0,44)||drawing.collections?.[0].name.slice(0,44)||camera?.name||(camera?'摄像机 '+camera.id.slice(7):'');
  // Each tab/drawing has its own key. Never discard the last usable copy
  // to make space before the new write succeeds.
  // Store only the supported drawing fields. Never retain unknown envelope
  // data from the original file, including any attached history or cache.
  store.setItem(key,JSON.stringify({time,names,source:JSON.stringify(drawing)}));
  const old=listDrafts(store).filter(d=>d.key!==key);
  for(const entry of old.slice(limit-1))store.removeItem(entry.key);
}
