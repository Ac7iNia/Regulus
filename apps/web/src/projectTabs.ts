import {AlgebraBook} from './algebraSheets.ts';
import {BASIC_IMPORT} from '@projective3d/basic';
import {initialViewOptions,type DefaultStyles} from '@projective3d/contracts';
import {decodeDrawing,encodeDrawing,newDrawingStyles} from '@projective3d/document';

export type ProjectDrawing=ReturnType<typeof decodeDrawing>;
export interface ProjectTab{
  readonly id:string;
  readonly title:string;
  readonly source:string;
  readonly fileName:string;
  readonly drawing:ProjectDrawing;
  readonly algebraBook:AlgebraBook;
  readonly dirty:boolean;
  readonly placeholder:boolean;
}

const defaultProjectTitle='未命名工程';
export const defaultProjectFileName=defaultProjectTitle+'.rgl';
export function namedProject(input:string){
  const title=input.trim().replace(/(?:\.rgl|(?:\.p3d)?\.json|\.p3d)$/i,'').trim();
  if(!title||title.length>120||/[<>:"/\\|?*\x00-\x1f]|\.$/.test(title)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title))
    throw new Error('请输入有效的工程名称');
  const fileName=title+'.rgl';
  return {title,fileName,source:fileName,placeholder:false};
}
export function projectTitle(source:string){
  const base=source.split(/[\\/]/).pop()??source;
  const name=base.replace(/\.rgl$/i,'').replace(/\.p3d(?:\.json)?$/i,'').replace(/\.json$/i,'').trim();
  return name||defaultProjectTitle;
}
export function projectFileName(source:string){
  const base=source.split(/[\\/]/).pop()??'';
  if(/\.rgl$/i.test(base))return base;
  return /\.(?:p3d\.json|p3d|json)$/i.test(base)?projectTitle(base)+'.rgl':defaultProjectFileName;
}
export function uniqueProjectTitle(tabs:readonly Pick<ProjectTab,'title'>[],preferred:string){
  const used=new Set(tabs.map(tab=>tab.title));
  if(!used.has(preferred))return preferred;
  let n=2;
  while(used.has(preferred+' ('+n+')'))n++;
  return preferred+' ('+n+')';
}
export function blankProjectFile(defaultStyles:DefaultStyles=newDrawingStyles()):ProjectDrawing{
  return decodeDrawing(encodeDrawing([], [BASIC_IMPORT], defaultStyles, undefined,
    {options:initialViewOptions,grouped:true}));
}
export function newProjectTab(drawing:ProjectDrawing,options:{
  title?:string;source?:string;placeholder?:boolean;id?:string;dirty?:boolean;
}={}):ProjectTab{
  const source=options.source??'';
  const title=options.title??projectTitle(source);
  return {
    id:options.id??crypto.randomUUID(),
    title,
    source,
    fileName:source?projectFileName(source):title+'.rgl',
    drawing,algebraBook:new AlgebraBook(),
    dirty:options.dirty??false,
    placeholder:options.placeholder??false,
  };
}
export function openedProjectTab(tabs:readonly ProjectTab[],activeId:string,drawing:ProjectDrawing,source:string){
  const desired=projectTitle(source);
  const index=tabs.findIndex(tab=>tab.id===activeId);
  const replacing=index>=0&&tabs[index].placeholder&&!tabs[index].algebraBook.hasContent;
  const opened=newProjectTab(drawing,{title:uniqueProjectTitle(replacing?tabs.filter((_,i)=>i!==index):tabs,desired),source});
  if(replacing){
    const id=tabs[index].id;
    return {tabs:tabs.map(tab=>tab.id===id?{...opened,id}:tab),activeId:id};
  }
  return {tabs:[...tabs,opened],activeId:opened.id};
}
export function blankProjectTab(tabs:readonly ProjectTab[],blank:ProjectDrawing){
  const created=newProjectTab(blank,{title:uniqueProjectTitle(tabs,defaultProjectTitle),placeholder:true});
  return {tabs:[...tabs,created],activeId:created.id,id:created.id};
}
export function closeProjectTab(tabs:readonly ProjectTab[],activeId:string,closingId:string){
  if(tabs.length<=1)return;
  const index=tabs.findIndex(tab=>tab.id===closingId);
  if(index<0)return;
  const remaining=tabs.filter(tab=>tab.id!==closingId);
  const nextActiveId=closingId===activeId?(remaining[index]?.id??remaining[index-1]?.id??remaining[0].id):activeId;
  return {tabs:remaining,activeId:nextActiveId};
}
