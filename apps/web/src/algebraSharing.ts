import {type AlgebraBook,AlgebraSheet} from './algebraSheets.ts';
import {AlgebraDocument,blankFormula,syncReferences,type FormulaRow,type Recipe} from './algebraDocument.ts';
import {dependentRows,evaluateRows,type AlgebraObject} from './algebraScope.ts';
import {formulaAncestors} from './algebraDag.ts';
import {algebraWorker,classicalRow} from './algebraCompute.ts';

export type Promotion='dynamic'|'dependencies'|'private'|'fixed';
export type Removal='private'|'dependencies'|'fixed'|'cascade';
function check(ok:unknown,message:string):asserts ok{
  if(!ok)throw new Error(message);
}
function owner(book:AlgebraBook,id:string){
  return book.sheets.find(s=>s.snapshot().rows.some(row=>row.shared&&row.id===id));
}
export function published(book:AlgebraBook){
  return book.sheets.flatMap(sheet=>sheet.snapshot().rows.flatMap(row=>{
    const object=row.shared&&sheet.scope.objects.get(row.id);
    return object?[{object,sheet}]:[];
  }));
}

// A sheet can depend on many earlier sheets in the DAG, independent of tab order.
export function validateLinks(book:Pick<AlgebraBook,'sheets'>,change?:{sheet:AlgebraSheet;rows:readonly FormulaRow[]}){
  const rowsOf=(sheet:AlgebraSheet)=>change?.sheet===sheet?change.rows:sheet.snapshot().rows;
  const locations=new Map<string,AlgebraSheet>();
  for(const sheet of book.sheets)for(const row of rowsOf(sheet)){
    if(!row.shared)continue;
    check(!locations.has(row.id),'全局对象标识重复');
    locations.set(row.id,sheet);
  }
  const depths=new Map<AlgebraSheet,number>(),path=new Set<AlgebraSheet>();
  function visit(sheet:AlgebraSheet):number{
    check(!path.has(sheet),'跨表引用成环');
    const prior=depths.get(sheet);
    if(prior)return prior;
    check(path.size<48,'工作表引用层级过深');
    path.add(sheet);
    let depth=1;
    for(const row of rowsOf(sheet)){
      const source=row.link&&locations.get(row.link.id);
      if(source)depth=Math.max(depth,visit(source)+1);
    }
    check(depth<=48,'工作表引用层级过深');
    path.delete(sheet);
    depths.set(sheet,depth);
    return depth;
  }
  book.sheets.forEach(visit);
}
const resolving=new Set<AlgebraSheet>();
// Shared ancestors of a diamond are read only once per synchronous traversal.
// Discard this map before returning to the caller, including on failure.
const resolved=new Map<AlgebraSheet,ReturnType<typeof evaluateRows>>();
export function resolveLinks(sheet:AlgebraSheet){
  const {book}=sheet;
  if(!book||!sheet.snapshot().rows.some(r=>r.link))return;
  check(!resolving.has(sheet),'跨表引用成环');
  const values=new Map<string,AlgebraObject>();
  resolving.add(sheet);
  try{
    for(const {link} of sheet.snapshot().rows){
      if(!link)continue;
      const source=owner(book,link.id);
      if(!source)continue;
      check(!resolving.has(source),'跨表引用成环');
      if(!resolved.has(source))resolved.set(source,source.scope);
      const object=resolved.get(source)!.objects.get(link.id);
      if(object)values.set(link.id,object);
    }
  }finally{
    resolving.delete(sheet);
    if(!resolving.size)resolved.clear();
  }
  return values;
}
export function linkObject(book:AlgebraBook,id:string,alias?:string){
  const sheet=book.active,source=owner(book,id),object=source?.scope.objects.get(id);
  check(source&&object,'全局对象不可用');
  check(!sheet.snapshot().edit&&!sheet.stale,'请先结束公式编辑并重新计算');
  check(source!==sheet,'当前工作表已拥有该对象');
  const name=alias?.trim()||object.name;
  check(/^[a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*$/.test(name)&&!(sheet.domain==='C'&&name==='i'),'请输入有效的本地名称');
  check(!sheet.scope.names.has(name),'本表已有同名对象, 请改用别名');
  check(!sheet.snapshot().rows.some(row=>row.link?.id===id),'本表已引用该对象');
  const row:FormulaRow={id:crypto.randomUUID(),draft:{format:'text',value:name+':='+object.name},link:{id,name,type:object.type}};
  const next=[...sheet.snapshot().rows,row];
  validateLinks(book,{sheet,rows:next});
  sheet.revise(next);
  book.browse('algebra',row.id);
  return row;
}

function ancestors(sheet:AlgebraSheet,ids:string[]){
  return formulaAncestors(sheet.snapshot().rows,ids);
}

// The file carries only source definitions. No serialized calculation result
// is ever trusted as a proof, field, matrix or coordinate.
export function captureValue(sheet:AlgebraSheet,id:string,mode:Recipe['mode']='fixed',depth=0):Recipe{
  check(depth<16,'封装层级过深');
  const scope=sheet.scope,result=scope.results.get(id),value=result?.value;
  check(!sheet.running,'请等待工作表计算');
  check(value&&!result?.error,'当前结果不可用');
  if(mode==='fixed')check(!value.approximate&&value.kind!=='sample'&&!value.formal&&value.kind!=='symbol'&&value.family!=='abstract'&&
    !['unknown','assumed','conditional'].includes(String(value.status)),'缺少可固定的精确值');
  const rows=syncReferences(ancestors(sheet,[id]).map((row):FormulaRow=>{
    const {shared,link,cell,...plain}=row;
    if(link){
      const source=sheet.book&&owner(sheet.book,link.id);
      check(source,'全局来源已失效');
      return {id:row.id,draft:row.draft,fixed:{__all:{...captureValue(source,link.id,mode,depth+1),name:link.name}}};
    }
    if(mode==='fixed'&&(row.bindings?.__equation||row.bindings?.__equations||row.bindings?.__agframe))throw new Error('暂不支持固定几何方程或标架');
    if(mode==='fixed'&&(row.bindings?.__point||row.bindings?.__coordinates||row.bindings?.__matrix)&&!row.referenceId){
      const item=scope.results.get(row.id);
      check(item?.value?.kind==='matrix','缺少精确矩阵');
      return {id:row.id,draft:{format:'text',value:(item.name?item.name+':=':'')+item.value.display}};
    }
    return plain;
  }));
  const domain=sheet.domain;
  // Allocate independent IDs at capture, just as on project reopen. A
  // frozen value must never compare equal solely by the live source ID.
  const snapshot=new AlgebraDocument();
  snapshot.loadCopy({rows,pending:blankFormula()},true);
  const copy=snapshot.snapshot().rows;
  // A snapshot must replay with fresh IDs. Its old proof cannot certify
  // that replay on the UI thread. Explicit Freeze(...) runs in the worker.
  check(!algebraWorker||sheet.inCalculation||!copy.some(classicalRow),
    '暂不支持在此封装代数几何计算, 请在数学块中使用 Freeze');
  const replay=evaluateRows(copy,domain,undefined,mode==='private'?sheet.drawing:undefined).results.get(copy.at(-1)!.id)?.value;
  check(replay?.kind===value.kind&&replay.display===value.display,'无法精确重建该结果');
  return {rows:copy,domain,mode};
}
function captured(sheet:AlgebraSheet,row:FormulaRow,mode:Recipe['mode']):FormulaRow{
  const {id,draft,shared,cell,layout}=row;
  const source=row.link&&sheet.book?owner(sheet.book,row.link.id):sheet;
  check(source,'全局来源已失效');
  return {id,draft,shared,cell,layout,fixed:{__all:{...captureValue(source,row.link?.id??id,mode),name:sheet.scope.results.get(id)?.name}}};
}
export function freezeInput(sheet:AlgebraSheet,id:string,key?:string){
  const {rows}=sheet.snapshot(),row=rows.find(r=>r.id===id);
  check(row&&!row.heading&&!row.referenceId,'请选择独立公式');
  if(!key)return sheet.revise(rows.map(r=>r===row?captured(sheet,r,'fixed'):r));
  const bindings={...row.bindings},source=bindings[key];
  check(!/^Pick[A-Za-z]+_\d+$/.test(key),'无法单独固定子式, 请改为固定整条公式的计算结果');
  check(source&&!key.startsWith('__'),'请选择有效输入');
  const fixed={...row.fixed,[key]:captureValue(sheet,source)};
  delete bindings[key];
  sheet.revise(rows.map(r=>r===row?{...row,bindings,fixed}:r));
}

export function promote(book:AlgebraBook,id:string,mode:Promotion='dynamic'){
  const sheet=book.active,scope=sheet.scope;
  const selected=scope.objects.get(id);
  check(selected&&!selected.row.link,'请选择本表对象');
  const targets=new Set((mode==='dependencies'?ancestors(sheet,[id]):[selected.row])
    .filter(r=>scope.objects.has(r.id)&&!r.link).map(r=>r.id));
  const globals=published(book);
  for(const {object} of globals)check(![...targets].some(key=>key!==object.id&&scope.objects.get(key)?.name===object.name),'全局对象名称冲突');
  const rows=sheet.snapshot().rows.map(r=>{
    if(!targets.has(r.id))return r;
    return {...(mode==='fixed'||mode==='private'?captured(sheet,r,mode):r),shared:true};
  });
  // Publishing can reactivate a previously broken link in another sheet.
  validateLinks(book,{sheet,rows});
  book.change(()=>{sheet.revise(rows,true);book.notify();});
}

export function affectedByRemoval(book:AlgebraBook){
  const removed=book.active;
  const ids=new Set(removed.snapshot().rows.map(row=>row.id));
  const changes=new Map<AlgebraSheet,Set<string>>();
  for(let changed=true;changed;){
    changed=false;
    for(const sheet of book.sheets){
      if(sheet===removed)continue;
      const rows=sheet.snapshot().rows;
      const links=rows.filter(row=>row.link&&ids.has(row.link.id));
      if(!links.length)continue;
      const affected=dependentRows(rows,links.map(row=>row.id));
      changes.set(sheet,affected);
      for(const id of affected)if(!ids.has(id)){ids.add(id);changed=true;}
    }
  }
  return changes;
}
export function deleteSheet(book:AlgebraBook,mode:Removal){
  const removed=book.active,idx=book.sheets.indexOf(removed),changes=affectedByRemoval(book);
  const plans=new Map<AlgebraSheet,FormulaRow[]>();
  const roots=removed.snapshot().rows;
  const targets=new Set(roots.map(row=>row.id));
  const required=new Set<string>();
  for(const [sheet,affected] of changes){
    const rows=sheet.snapshot().rows;
    const next=mode==='cascade'?rows.filter(row=>!affected.has(row.id)):rows.map(row=>{
      if(!row.link||!targets.has(row.link.id))return row;
      required.add(row.link.id);
      return mode==='dependencies'?row:captured(sheet,row,mode);
    });
    if(next.some((r,i)=>r!==rows[i])||next.length!==rows.length)plans.set(sheet,next);
  }
  let retained:FormulaRow[]|undefined;
  if(mode==='dependencies'&&required.size){
    const scope=removed.scope,globals=published(book).filter(p=>p.sheet!==removed);
    const keep=new Set(ancestors(removed,[...required]));
    retained=roots.filter(row=>keep.has(row)).map(row=>{
      const object=scope.objects.get(row.id);
      check(!object||!globals.some(p=>p.object.name===object.name),'必要依赖与其他全局对象同名');
      return object&&!row.link?{...row,shared:true}:row;
    });
  }
  return book.change(()=>{
    for(const [sheet,rows] of plans)sheet.revise(rows,true);
    book.sheets.splice(idx,1);
    const next=book.sheets[idx]??book.sheets[idx-1];
    if(retained){
      const replacement=new AlgebraSheet();
      replacement.name=removed.name+' | 全局依赖';
      while(book.sheets.some(s=>s.name===replacement.name))replacement.name+='_';
      replacement.book=book;
      replacement.drawing=removed.drawing;
      replacement.domain=removed.domain;
      replacement.revise(retained,true);
      book.sheets.push(replacement);
    }
    return book.active=next;
  });
}
