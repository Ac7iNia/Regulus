import type {ConstructionDefinition,DefaultStyles,DrawingView,LibraryImport,ObjectNotes} from '@projective3d/contracts';
import type {PageText} from './pageTexts.ts';
import type {ObjectCollection} from './collections.ts';
import type {CanvasWidget} from './canvasWidgets.ts';
import {decodeDrawing,encodeDrawing} from './persistence.ts';

export type HistoryEntry={
  records:readonly ConstructionDefinition[];imports:readonly LibraryImport[];styles:DefaultStyles;frameId?:string;pageTexts:readonly PageText[];
  collections:readonly ObjectCollection[];objectNotes:ObjectNotes;
  canvasWidgets:readonly CanvasWidget[];
};
export type HistoryRange={undo:number;redo:number};
export const historyLimits=Object.freeze({steps:200,bytes:16*1024*1024});
const encoder=new TextEncoder();
function checkSize(bytes:number){
  if(bytes>historyLimits.bytes)throw new Error('历史备份上限为 16 MB, 请减少步数');
}
export function checkRange(range:HistoryRange,available:HistoryRange){
  for(const key of ['undo','redo'] as const){
    const n=range[key];
    if(!Number.isSafeInteger(n)||n<0||n>available[key])throw new Error('历史步数无效');
  }
  if(!range.undo&&!range.redo)throw new Error('请至少选择一步历史');
  if(range.undo+range.redo>historyLimits.steps)throw new Error('历史备份最多包含 200 步, 请选择范围');
}

// Entries are chronological, with a single shared view at the cursor. Keep
// this format separate from v1 drawings and the automatic draft writer.
export function encodeHistory(entries:readonly HistoryEntry[],cursor:number,view?:DrawingView){
  const prefix=JSON.stringify({format:'projective3d-history',schemaVersion:1,cursor}).slice(0,-1)+',"entries":[';
  let bytes=encoder.encode(prefix).length+2;
  const frames=entries.map(({records,imports,styles,frameId,pageTexts,collections,objectNotes,canvasWidgets},i)=>{
    const source=encodeDrawing(records,imports,styles,frameId,i===cursor?view:undefined,pageTexts,collections,objectNotes,canvasWidgets);
    // Only canonical, readable drawing data may reach the archive.
    const item=JSON.stringify(decodeDrawing(source));
    bytes+=encoder.encode(item).length+(i?1:0);
    checkSize(bytes);
    return item;
  });
  return prefix+frames.join(',')+']}';
}

export function decodeHistory(source:string){
  checkSize(source.length);
  checkSize(encoder.encode(source).length);
  let raw:unknown;
  try{raw=JSON.parse(source);}catch{throw new Error('历史备份不是有效 JSON');}
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||
    Object.keys(raw).some(k=>!['format','schemaVersion','entries','cursor'].includes(k)))throw new Error('历史备份格式无效');
  const {format,schemaVersion,entries,cursor}=raw as Record<string,unknown>;
  if(format!=='projective3d-history'||schemaVersion!==1)throw new Error('不支持的历史备份格式或版本');
  if(!Array.isArray(entries)||entries.length<2||entries.length>historyLimits.steps+1||
    typeof cursor!=='number'||!Number.isSafeInteger(cursor)||cursor<0||cursor>=entries.length)throw new Error('历史步数或当前位置无效');
  const kinds=new Map<string,string>();
  const drawings=entries.map((entry,i)=>{
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(
      k=>!['format','schemaVersion','context','scalarDomain','imports','definitions','frameId','defaultStyles','view','pageTexts','collections','objectNotes','canvasWidgets'].includes(k)))
      throw new Error('历史备份含无效的绘图记录');
    if(i!==cursor&&entry.view!==undefined)throw new Error('历史备份只能为当前绘图保存视图');
    const drawing=decodeDrawing(JSON.stringify(entry));
    for(const d of drawing.definitions){
      const type=d.kind==='list'?d.kind+'/'+d.parameters.scalars?.[1]:d.kind;
      if(kinds.has(d.id)&&kinds.get(d.id)!==type)throw new Error('历史中同一对象的类型不兼容');
      kinds.set(d.id,type);
    }
    for(const group of drawing.collections??[]){
      if(kinds.has(group.id)&&kinds.get(group.id)!=='collection')throw new Error('历史中同一对象的类型不兼容');
      kinds.set(group.id,'collection');
    }
    return drawing;
  });
  return {drawings,cursor};
}
