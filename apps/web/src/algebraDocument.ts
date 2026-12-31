import type {MathDraft} from './MathInput';
import {orderedFormulaRows} from './algebraDag.ts';

export type HeadingLevel=1|2|3;
export type Recipe={name?:string;rows:readonly FormulaRow[];domain:'R'|'C'|'Q';mode:'private'|'fixed'};
export interface FormulaRow {
  // A missing cell is the legacy one-line block with this row's own ID.
  readonly cell?:{readonly id:string;readonly kind:'math'|'markdown';readonly collapsed?:true};
  readonly layout?:'wrap'|'scroll'|'hidden'|'collapsed'|'prose';
  readonly shared?:boolean;
  readonly link?:{id:string;name:string;type:string};
  readonly fixed?:Readonly<Record<string,Recipe>>;
  readonly expression?:string;
  readonly id:string;
  readonly draft:MathDraft;
  readonly referenceId?:string;
  readonly bindings?:Readonly<Record<string,string>>;
  readonly heading?:HeadingLevel;
  readonly collapsed?:boolean;
}
export const drawingKeys:readonly string[]=['__frame','__point','__slider','__metric','__tensor','__equation','__equations','__agframe','__coordinates','__matrix'];
export function hasDrawingInput({bindings}:FormulaRow){
  return !!bindings&&drawingKeys.some(key=>Object.hasOwn(bindings,key));
}
export function usesDrawing(row:FormulaRow){
  return !!row.fixed||hasDrawingInput(row);
}
type Rows=readonly FormulaRow[];
export type NotebookDraft={kind:'math'|'markdown';source:string;caret?:number;target?:string;after?:string;first?:boolean;fromPending?:boolean};
export interface Manuscript {
  readonly notebook?:NotebookDraft;
  readonly rows:Rows;
  readonly pending:MathDraft;
  readonly edit?:FormulaRow;
}

export const blankFormula=():MathDraft=>({format:'latex',value:''});

// Visual order is independent of references. Missing or cyclic chains keep
// their recorded drafts until the source is restored or detached.
export function brokenReferences(rows:Rows):ReadonlySet<string>{
  const valid=new Set<string>(),children=new Map<string,string[]>();
  for(const row of rows){
    if(row.heading||row.layout==='prose')continue;
    if(row.referenceId===undefined)valid.add(row.id);
    else{
      const list=children.get(row.referenceId)??[];
      list.push(row.id);
      children.set(row.referenceId,list);
    }
  }
  for(const id of valid)for(const child of children.get(id)??[])valid.add(child);
  return new Set(rows.filter(r=>r.referenceId!==undefined&&!valid.has(r.id)).map(r=>r.id));
}

// Revisions of a source (including a freeze) must also update the
// tombstone carried by every dynamic row in the reference chain.
export function syncReferences(rows:Rows):Rows{
  const lookup=new Map<string,FormulaRow>();
  let changed=false;
  for(let row of orderedFormulaRows(rows)){
    const source=row.referenceId&&lookup.get(row.referenceId);
    if(source&&(source.draft.value!==row.draft.value||source.draft.format!==row.draft.format||source.bindings!==row.bindings||source.fixed!==row.fixed||source.expression!==row.expression)){
      const {bindings,fixed,expression,...rest}=row;
      row={...rest,draft:source.draft,...source.bindings&&{bindings:source.bindings},
        ...source.fixed&&{fixed:source.fixed},...source.expression&&{expression:source.expression}};
      changed=true;
    }
    lookup.set(row.id,row);
  }
  return changed?rows.map(row=>lookup.get(row.id)??row):rows;
}

function propagate(rows:Rows,id:string,draft:MathDraft,bindings?:FormulaRow["bindings"]){
  const changed=new Set([id]);
  return rows.map(row=>{
    if(row.id!==id&&(!row.referenceId||!changed.has(row.referenceId)))return row;
    changed.add(row.id);
    const {bindings:old,fixed,expression,...rest}=row;
    if(row.draft.value===draft.value&&row.draft.format===draft.format&&old===bindings&&!fixed&&!expression)return row;
    return bindings?{...rest,draft,bindings}:{...rest,draft};
  });
}

export function visibleRows(rows:Rows){
  let hiddenBy:HeadingLevel|undefined;
  return rows.filter(row=>{
    if(hiddenBy&&(!row.heading||row.heading>hiddenBy))return false;
    hiddenBy=row.collapsed?row.heading:undefined;
    return true;
  });
}

// A sibling ends the previous section. Reveal only the target's ancestors.
export function revealRow(rows:Rows,index:number){
  let result:FormulaRow[]|undefined;
  let level:number=rows[index].heading??4;
  for(let i=index-1;i>=0&&level>1;i--){
    const parent=rows[i];
    if(parent.heading&&parent.heading<level){
      level=parent.heading;
      if(parent.collapsed)(result??=rows.slice())[i]={...parent,collapsed:false};
    }
  }
  return result??rows;
}

export function append(rows:Rows,row:FormulaRow){
  return revealRow([...rows,row],rows.length);
}

// Row snapshots share untouched rows. Neither input draft participates in
// history, even if undo temporarily removes the target of an active edit.
const historyLimit=100;
export class AlgebraDocument {
  private content:Manuscript={rows:[],pending:blankFormula()};
  private listeners=new Set<()=>void>();
  private past:Rows[]=[];
  private future:Rows[]=[];
  get hasWriting(){
    const {rows,pending,edit}=this.content;
    return rows.length>0||!!pending.value.trim()||!!edit?.draft.value.trim()||!!this.content.notebook;
  }
  get canUndo(){return this.past.length>0;}
  get canRedo(){return this.future.length>0;}
  snapshot=()=>this.content;
  notebook(notebook?:NotebookDraft){
    if(this.content.notebook!==notebook)this.update({...this.content,notebook});
  }
  subscribe=(listener:()=>void)=>{
    this.listeners.add(listener);
    return ()=>{this.listeners.delete(listener);};
  };
  private update(content:Manuscript){
    this.content=content;
    this.listeners.forEach(listener=>listener());
  }
  protected validateRows(_rows:Rows){}
  protected commit(rows:Rows,input:Pick<Manuscript,'pending'|'edit'>=this.content){
    this.validateRows(rows);
    this.past.push(this.content.rows);
    if(this.past.length>historyLimit)this.past.shift();
    this.future=[];
    this.update({...this.content,pending:input.pending,edit:input.edit,rows});
  }
  checkpoint(){
    return {content:this.content,past:this.past.slice(),future:this.future.slice()};
  }
  resume(state:ReturnType<AlgebraDocument['checkpoint']>){
    this.past=state.past.slice();
    this.future=state.future.slice();
    this.update(state.content);
  }
  revise(rows:Rows,structural=false){
    rows=syncReferences(rows);
    if(structural){
      this.validateRows(rows);
      this.resume({content:{...this.content,rows},past:[],future:[]});
    }else this.commit(rows);
  }
  private restore(from:Rows[],to:Rows[]){
    if(from.length)this.validateRows(from.at(-1)!);
    const rows=from.pop();
    if(!rows)return;
    to.push(this.content.rows);
    this.update({...this.content,rows});
  }
  undo(){this.restore(this.past,this.future);}
  redo(){this.restore(this.future,this.past);}
  draft(draft:MathDraft){
    const {edit}=this.content;
    this.update(edit?{...this.content,edit:{...edit,draft}}:{...this.content,pending:draft});
  }
  edit(row?:FormulaRow){
    const current=row&&this.content.rows.find(item=>item.id===row.id);
    if(row&&(!current||current.heading||current.link||current.referenceId!==undefined))return;
    this.update({...this.content,edit:current});
  }
  reveal(id:string){
    const {rows}=this.content;
    const index=rows.findIndex(row=>row.id===id);
    if(index<0)return;
    const row=rows[index];
    let next=revealRow(rows,index);
    if(row.cell?.collapsed){
      const {id,kind}=row.cell;
      next=next.map(r=>r.cell?.id===id?{...r,cell:{id,kind}}:r);
    }
    if(next!==rows)this.commit(next);
  }
  record(draft:MathDraft){this.commitFormula(draft);}
  protected commitFormula(draft:MathDraft,bindings?:FormulaRow['bindings'],preserveDraft=false,extra:Partial<Pick<FormulaRow,'fixed'|'expression'>>={}){
    if(!draft.value.trim())return;
    const {rows,edit,pending}=this.content;
    if(edit&&rows.some(row=>row.id===edit.id&&row.referenceId===undefined)){
      const next=propagate(rows,edit.id,draft,bindings);
      this.commit(syncReferences(Object.keys(extra).length?next.map(row=>row.id===edit.id?{...row,...extra}:row):next),{pending});
    }else{
      this.commit(append(rows,{id:crypto.randomUUID(),draft,...extra,...bindings&&{bindings}}),{pending:edit||preserveDraft?pending:{...draft,value:''}});
    }
  }
  appendFrom(id:string,mode:'reference'|'copy'){
    return this.appendFormula(id,mode,this.content.pending);
  }
  recordPrevious(){
    const {rows,pending}=this.content;
    const previous=rows.findLast(row=>!row.heading&&row.layout!=='prose');
    return !!previous&&this.appendFormula(previous.id,'reference',{...pending,value:''});
  }
  protected independent(draft:MathDraft):MathDraft{return {...draft};}
  protected independentRow(source:FormulaRow,id:string):FormulaRow{
    return {id,draft:this.independent(source.draft),...source.bindings&&{bindings:source.bindings}};
  }
  private appendFormula(id:string,mode:'reference'|'copy',pending:MathDraft){
    const {rows,edit}=this.content;
    if(edit)return false;
    const source=rows.find(row=>row.id===id);
    if(!source||source.heading||brokenReferences(rows).has(id))return false;
    const key=crypto.randomUUID();
    const entry=mode==='copy'?this.independentRow(source,key):{id:key,referenceId:id,draft:{...source.draft},
      ...source.fixed&&{fixed:source.fixed},...source.expression&&{expression:source.expression},...source.bindings&&{bindings:source.bindings}};
    this.commit(append(rows,entry),{pending});
    return true;
  }
  detach(id:string){
    const {rows}=this.content;
    const target=rows.find(row=>row.id===id);
    if(target?.referenceId===undefined)return false;
    const detached=this.independentRow(target,id);
    this.commit(syncReferences(rows.map(row=>row===target?detached:row)));
    return true;
  }
  remove(id:string){this.removeMany(new Set([id]));}
  protected removeMany(ids:ReadonlySet<string>){
    const {rows}=this.content;
    const remaining=rows.filter(row=>!ids.has(row.id));
    if(remaining.length!==rows.length)this.commit(remaining);
  }
  addHeading(title:string,level:HeadingLevel){
    const value=title.trim();
    if(value)this.commit(append(this.content.rows,{id:crypto.randomUUID(),heading:level,draft:{format:'text',value}}));
  }
  renameHeading(id:string,title:string){
    const value=title.trim();
    const {rows}=this.content;
    if(value&&rows.some(row=>row.id===id&&row.heading&&row.draft.value!==value)){
      this.commit(rows.map(row=>row.id===id?{...row,draft:{...row.draft,value}}:row));
    }
  }
  toggleHeading(id:string){
    const {rows}=this.content;
    if(rows.some(row=>row.id===id&&row.heading)){
      this.commit(rows.map(row=>row.id===id?{...row,collapsed:!row.collapsed}:row));
    }
  }
  loadCopy(source:Manuscript,sameDrawing=false,external?:Map<string,string>,preserveIds=false){
    const {rows,pending,edit,notebook}=structuredClone(source);
    // Missing sources also get fresh IDs, shared by all their orphaned links.
    const ids=new Map<string,string>();
    function remap(id:string){
      const mapped=preserveIds?id:ids.get(id)??crypto.randomUUID();
      ids.set(id,mapped);
      return mapped;
    }
    function copyRow(row:FormulaRow):FormulaRow{
      const copy={...row,id:remap(row.id)};
      if(row.cell)copy.cell={...row.cell,id:remap(row.cell.id)};
      if(external)external.set(row.id,copy.id);
      if(row.fixed){
        copy.fixed=Object.fromEntries(Object.entries(row.fixed).map(([key,recipe])=>{
          const privateRows=new AlgebraDocument();
          privateRows.loadCopy({rows:recipe.rows,pending:blankFormula()},sameDrawing);
          return [key,{...recipe,rows:privateRows.snapshot().rows}];
        }));
      }
      if(!external)delete copy.shared;
      if(row.bindings)copy.bindings=Object.fromEntries(Object.entries(row.bindings).map(([name,id])=>[name,sameDrawing&&drawingKeys.includes(name)?id:remap(id)]));
      return row.referenceId===undefined?copy:{...copy,referenceId:remap(row.referenceId)};
    }
    const copies=rows.map(copyRow);
    this.past=[];
    this.future=[];
    this.update({rows:copies,pending,edit:edit&&copyRow(edit),...notebook&&{notebook:{...notebook,
      ...notebook.target&&{target:remap(notebook.target)},...notebook.after&&{after:remap(notebook.after)}}}});
  }
}
