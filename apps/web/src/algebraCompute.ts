import type {FormulaRow,Manuscript} from './algebraDocument.ts';
import type {Scope} from './algebraScope.ts';
import {isClassicalInput,normalizeExpression} from '@projective3d/basic/algebra';

export type Mutation=
  | {kind:'record';draft:FormulaRow['draft'];preserve:boolean}
  | {kind:'insert';index:number;source:string}
  | {kind:'edit';target:string;source:string};
type Version={project:string;sheetId:string;revision:number};
export type Inputs=Pick<Scope,'rows'|'drawing'|'domain'|'linked'>;
export type AlgebraTask=Version&Inputs&{
  previous?:Scope;
  mutation?:Mutation;
  input?:Pick<Manuscript,'pending'|'edit'>;
};
export type AlgebraReply=Version&{
  scope?:Pick<Scope,'results'|'names'|'objects'>;
  saved?:Pick<Manuscript,'pending'|'edit'|'rows'>;
  selected?:string;
  cell?:string;
  reused?:string[];
  unchanged?:string[];
  error?:string;
};

// Installed only by the browser entry point. A worker reuses the sheet
// model for checking whole edits without recursively bundling itself.
export type WorkerFactory=()=>Worker;
export let algebraWorker:WorkerFactory|undefined;
export function installAlgebraWorker(factory:WorkerFactory|undefined){
  algebraWorker=factory;
}

export function classicalText(text:string){
  return text.split(/\r\n?|\n/).some(line=>{
    const input=normalizeExpression(line);
    return isClassicalInput(input)||/\bEquations\s*\(/.test(input);
  });
}
export function drawingOnly(text:string){
  return /^(?:[\p{L}][\p{L}\d_]*\s*:=\s*)?(?:FrameValue|Equations)\s*\([^(),]+\)\s*=?$/u.test(normalizeExpression(text));
}
const heavy=new WeakMap<FormulaRow,boolean>();
export function classicalRow(row:FormulaRow):boolean{
  if(row.heading||row.layout==='prose')return false;
  const previous=heavy.get(row);
  if(previous!==undefined)return previous;
  const found=classicalText(row.expression??row.draft.value)||
    Object.values(row.fixed??{}).some(recipe=>recipe.rows.some(classicalRow));
  heavy.set(row,found);
  return found;
}

export function acceptResults(task:AlgebraTask,data:AlgebraReply):Scope{
  const {results,objects,names}=data.scope!;
  const old=new Map(task.rows.map(row=>[row.id,row]));
  const unchanged=new Set(data.unchanged);
  const rows=data.saved?.rows.map(row=>unchanged.has(row.id)?old.get(row.id)!:row)??task.rows;
  // Structured clone preserves identity within one message only. Restore
  // references for untouched subgraphs or every downstream sheet looks dirty.
  const reused=new Set(data.reused);
  for(const row of rows){
    const id=row.id;
    if(reused.has(id))results.set(id,task.previous!.results.get(id)!);
    const object=objects.get(id);
    if(object)objects.set(id,{...object,row,value:results.get(id)!.value!});
  }
  return {rows,results,objects,names,domain:task.domain,drawing:task.drawing,linked:task.linked};
}
