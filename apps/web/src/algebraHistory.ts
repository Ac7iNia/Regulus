import type {AlgebraBook,AlgebraSheet} from './algebraSheets.ts';
import {validateBridge} from './algebraBridgeGraph.ts';

function capture(book:AlgebraBook){
  const sheets=book.sheets.map(sheet=>({
    sheet,name:sheet.name,domain:sheet.domain,research:sheet.research,state:sheet.checkpoint()
  }));
  return {sheets,active:book.active};
}
type Snapshot=ReturnType<typeof capture>;
type Step={before:Snapshot;after:Snapshot};

// Structural changes have their own undo stack. Keep actual sheet instances,
// including drafts and per-sheet undo stacks. Never rewind unrelated edits.
export class BookHistory {
  private past:Step[]=[];
  private future:Step[]=[];
  get canUndo(){return this.past.length>0;}
  get canRedo(){return this.future.length>0;}
  change<T>(book:AlgebraBook,action:()=>T){
    const before=capture(book);
    const result=action();
    this.past.push({before,after:capture(book)});
    if(this.past.length>100)this.past.shift();
    this.future=[];
    return result;
  }
  undo(book:AlgebraBook){return this.restore(book,this.past,this.future,'before');}
  redo(book:AlgebraBook){return this.restore(book,this.future,this.past,'after');}
  private restore(book:AlgebraBook,from:Step[],to:Step[],direction:keyof Step){
    const step=from.at(-1);
    if(!step)return book.active;
    const target=step[direction],current=step[direction==='before'?'after':'before'];
    const present=new Map(current.sheets.map(item=>[item.sheet,item]));
    const restore:Map<AlgebraSheet,()=>void>=new Map();
    for(const item of target.sheets){
      const {sheet,state}=item;
      const old=present.get(sheet);
      if(!old)continue;
      const rows=old.state.content.rows!==state.content.rows;
      if(rows&&sheet.snapshot().rows!==old.state.content.rows||
        old.research!==item.research&&sheet.research!==old.research)
        throw new Error('请先撤销 '+sheet.name+' 中后续的编辑');
      restore.set(sheet,()=>{
        if(old.name!==item.name)sheet.name=item.name;
        if(old.domain!==item.domain)sheet.domain=item.domain;
        if(old.research!==item.research)sheet.research=item.research;
        if(rows){
          const {pending,edit}=sheet.snapshot();
          sheet.resume(pending===state.content.pending&&edit===state.content.edit?state:
            {...state,content:{...state.content,pending,edit}});
        }
      });
    }
    const sheets=new Map(target.sheets.map(({sheet,state})=>{
      const old=present.get(sheet);
      const changed=old&&old.state.content.rows!==state.content.rows;
      return [sheet,changed?state.content.rows:sheet.snapshot().rows] as const;
    }));
    validateBridge(book,book.active.drawing?.definitions??[],{sheets});
    from.pop();
    to.push(step);
    book.sheets.splice(0,book.sheets.length,...target.sheets.map(item=>item.sheet));
    for(const apply of restore.values())apply();
    return book.active=target.active;
  }
}
