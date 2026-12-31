import {ConstructionDocument,decodeDrawing} from '@projective3d/document';
import {blankProjectFile} from './projectTabs.ts';
import {mainView} from './workspaceViews.ts';
import {AlgebraBook} from './algebraSheets.ts';
import {importBook,workbookFormat} from './algebraFile.ts';
import {projectFormat,decodeProject} from './algebraProject.ts';
import type {DragMode} from '@projective3d/contracts';

export type StepCounts=ReturnType<ConstructionDocument['historyRange']>;
export type BackupRequest={revision:number;range:StepCounts};
export const limits=ConstructionDocument.historyLimits;
export const backupName='drawing.rglhistory';
type LocalControls={modes:Map<string,DragMode>;anchors:ReadonlyMap<string,number>;locks:ReadonlySet<string>};
export function workspaceControls(){
  const saved=new WeakMap<object,LocalControls>();
  return (previous:object,next:object,current:LocalControls):LocalControls=>{
    saved.set(previous,current);
    return saved.get(next)??{modes:new Map(),anchors:new Map(),locks:new Set()};
  };
}
export type RestoreRequest={
  name:string;source:string;revision:number;summary:ReturnType<ConstructionDocument['inspectHistory']>;
};
type WorkspaceFile=({kind:'project'}&ReturnType<typeof decodeProject>)|{kind:'history';request:RestoreRequest}|{kind:'drawing';drawing:ReturnType<typeof decodeDrawing>};
function checkRevision(doc:ConstructionDocument,revision:number){
  if(doc.revision!==revision||doc.editing)throw new Error('绘图已变化, 请重新打开文件');
}
export async function readWorkspaceFile(file:Pick<File,'size'|'name'|'text'>,doc:ConstructionDocument):Promise<WorkspaceFile>{
  if(file.size>limits.bytes)throw new Error('绘图和工作簿各限 8 MB, 工程和历史备份上限为 16 MB');
  const revision=doc.revision;
  const source=await file.text();
  checkRevision(doc,revision);
  let format:unknown;
  try{format=JSON.parse(source)?.format;}catch{throw new Error('绘图文件不是有效 JSON');}
  if(format===projectFormat)return {kind:'project',...decodeProject(source)};
  if(format==='projective3d-history'){
    return {kind:'history',request:{name:file.name,revision,source,summary:doc.inspectHistory(source)}};
  }
  if(file.size>8*1024*1024)throw new Error('工程文件上限为 8 MB');
  if(format===workbookFormat){
    // Old separate workbooks have no trusted geometry. Never link to
    // same-named points in the open project or retain their old IDs.
    const book=new AlgebraBook();
    importBook(book,source,'legacy');
    book.markSaved();
    return {kind:'project',drawing:blankProjectFile(),book};
  }
  return {kind:'drawing',drawing:decodeDrawing(source)};
}
export function restoreChecked(doc:ConstructionDocument,request:RestoreRequest,previousView=doc.workspace.view){
  checkRevision(doc,request.revision);
  doc.restoreHistory(request.source);
  // Restore the same display-only defaults as a legacy drawing before the first worker task.
  if(previousView)doc.workspace.view??=mainView(previousView);
}

export function defaultSteps(range:StepCounts){
  const undo=Math.min(limits.steps,range.undo),redo=Math.min(limits.steps-undo,range.redo);
  return {undo:String(undo),redo:String(redo)};
}
export function selectedSteps(input:{undo:string;redo:string},available:StepCounts):StepCounts|undefined{
  const undo=Number(input.undo),redo=Number(input.redo);
  if(!/^\d+$/.test(input.undo)||!/^\d+$/.test(input.redo)||undo>available.undo||redo>available.redo||
    undo+redo<1||undo+redo>limits.steps)return;
  return {undo,redo};
}
