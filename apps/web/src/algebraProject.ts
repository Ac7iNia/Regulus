import {decodeDrawing} from '@projective3d/document';
import {AlgebraBook} from './algebraSheets.ts';
import {importBook,serializeBook} from './algebraFile.ts';
import {validateBridge} from './algebraBridgeGraph.ts';

export const projectFormat='projective3d.project';
const maxProjectBytes=16*1024*1024;

// The file menu always writes .p3d.json. Leave geometry-only v1 drawings
// directly readable by earlier releases. A workbook requires the envelope.
export function encodeProject(drawing:string,book:AlgebraBook){
  validateBridge(book,decodeDrawing(drawing).definitions);
  if(new TextEncoder().encode(drawing).length>8*1024*1024)throw new Error('绘图超过 8 MiB');
  if(!book.hasContent)return drawing;
  const text=JSON.stringify({format:projectFormat,version:1,drawing:JSON.parse(drawing),workbook:JSON.parse(serializeBook(book))});
  if(new TextEncoder().encode(text).length>maxProjectBytes)throw new Error('工程超过 16 MiB');
  return text;
}
export function decodeProject(text:string){
  if(new TextEncoder().encode(text).length>maxProjectBytes)throw new Error('工程超过 16 MiB');
  const file=JSON.parse(text);
  if(file?.format==='projective3d')return {drawing:decodeDrawing(text),book:new AlgebraBook()};
  if(file?.format!==projectFormat||file.version!==1||Object.keys(file).some(k=>!['format','version','drawing','workbook'].includes(k)))
    throw new Error('不支持的工程格式或版本');
  const drawing=decodeDrawing(JSON.stringify(file.drawing));
  const book=new AlgebraBook();
  importBook(book,JSON.stringify(file.workbook),true);
  validateBridge(book,drawing.definitions);
  book.markSaved();
  return {drawing,book};
}
