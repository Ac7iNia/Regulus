import {formulaTooLong} from '@projective3d/basic/algebra';
import {drawingKeys,hasDrawingInput,syncReferences,type FormulaRow} from './algebraDocument.ts';
import {formulaAncestors,orderedFormulaRows} from './algebraDag.ts';
import {bindFormula,evaluateRows,type Scope} from './algebraScope.ts';
import {AlgebraSheet,type AlgebraBook} from './algebraSheets.ts';
import {algebraWorker,classicalRow,classicalText} from './algebraCompute.ts';

type Rows=readonly FormulaRow[];
type Snapshot={id:string;version:number;rows:Rows};
type Revision={version:number;rows:Rows;tests:string[];geometry?:string[]};
export type Template=Snapshot&Revision&{kind:'template';history?:Revision[]};
export type Instance=Snapshot&{kind:'instance';keys:string[];inputs:string[]};
export type Research=Template|Instance;
export type Inputs=Readonly<Record<string,string>>;

function check(ok:unknown,message:string):asserts ok{
  if(!ok)throw new Error(message);
}
// Template substitution changes the identities underlying the certificates.
// It cannot reuse them as a proof for a different instantiation.
const unsupported='模板暂不支持代数几何计算';
function checkTemplate(rows:Rows){
  check(!algebraWorker||!rows.some(classicalRow),unsupported);
}
function portable(rows:Rows){
  checkTemplate(rows);
  check(!rows.some(row=>row.link||row.fixed||row.shared),'请先将共享或固定的数据转为独立定义');
  check(!rows.some(row=>row.bindings?.__metric||row.bindings?.__tensor),'模板暂不支持关联绘图度量或张量');
  check(!rows.some(hasDrawingInput),
    '请先将关联绘图的矩阵转为固定矩阵');
}
function verify(scope:Scope,tests:readonly string[],publishing=false){
  for(const result of scope.results.values()){
    if(result.error)throw new Error((result.name??'公式')+' - '+result.error);
    if(result.name)check(result.value,'无法验证 '+result.name);
  }
  for(const id of tests){
    const value=scope.results.get(id)?.value;
    const proven=value?.equal===true||value?.status==='proved'&&value.value===true;
    check(value?.kind==='boolean'&&(proven||publishing&&value.status==='unknown'),'前提不成立或无法验证');
  }
}
export function parameters(scope:Scope){
  return Array.from(scope.objects.values()).filter(object=>{
    const {value,id}=object;
    const operation=scope.results.get(id)?.operation;
    return value.family==='abstract'||!!value.formal&&!!operation?.endsWith('Element');
  });
}

export function selectFragment(rows:Rows,roots:string[]){
  const ids=new Set([...roots,...formulaAncestors(rows,roots).map(row=>row.id)]);
  return rows.filter(row=>ids.has(row.id));
}
function past(info?:Template){
  if(!info)return;
  const {version,rows,tests,geometry}=info;
  return [...info.history??[],{version,rows,tests,geometry}].slice(-20);
}
export function restorePublication(book:AlgebraBook,version:number){
  const sheet=book.active,prior=sheet.research;
  check(prior?.kind==='template','请先发布模板');
  const saved=prior.history?.find(item=>item.version===version);
  check(saved&&Number.isSafeInteger(prior.version+1),'未找到历史版本');
  checkTemplate(saved.rows);
  verify(evaluateRows(saved.rows,sheet.domain,sheet.scope),saved.tests,true);
  book.change(()=>{
    sheet.research={...prior,...saved,geometry:saved.geometry,history:past(prior),version:prior.version+1};
    book.notify();
  });
}
export function publishTemplate(book:AlgebraBook,tests:string[]=[],selection?:string[],geometryInputs=false){
  const sheet=book.active,prior=sheet.research;
  check(prior?.kind!=='instance','请先解绑实例');
  const {rows:all,edit}=sheet.snapshot();
  check(!edit&&!sheet.stale,'请先结束公式编辑并重新计算');
  const selected=selection?selectFragment(all,[...selection,...tests]):all;
  const geometry:string[]=[];
  const rows=geometryInputs?selected.map((row):FormulaRow=>{
    if(!row.bindings?.__point)return row;
    const item=sheet.scope.results.get(row.id);
    check(item?.name&&item.value?.kind==='matrix'&&!row.referenceId,'请为几何输入指定名称');
    geometry.push(row.id);
    return {id:row.id,draft:{format:'text',value:item.name+':='+item.value.display}};
  }):selected;
  portable(rows);
  const scope=evaluateRows(rows,sheet.domain,sheet.scope);
  verify(scope,tests,true);
  check(parameters(scope).length||geometry.length,'请先声明抽象结构或形式元素');
  const version=(prior?.version??0)+1;
  check(Number.isSafeInteger(version),'模板版本超出范围');
  book.change(()=>{
    sheet.research={kind:'template',id:prior?.id??crypto.randomUUID(),version,rows,tests:[...new Set(tests)],history:past(prior),geometry:geometry.length?geometry:undefined};
    book.notify();
  });
}
export function sourceOf(book:AlgebraBook,link:Instance){
  return book.sheets.find(sheet=>sheet.research?.kind==='template'&&sheet.research.id===link.id);
}
export function savedInputs(link:Instance){
  return Object.fromEntries(link.keys.map((key,index)=>[key,link.inputs[index]]));
}

function identityMap(){
  const ids=new Map<string,string>();
  return (id:string)=>{
    const fresh=ids.get(id)??crypto.randomUUID();
    ids.set(id,fresh);
    return fresh;
  };
}
type MapId=(id:string)=>string;
function remap(row:FormulaRow,key:MapId):FormulaRow{
  const copy={...row,id:key(row.id)};
  if(row.referenceId)copy.referenceId=key(row.referenceId);
  if(row.bindings)copy.bindings=Object.fromEntries(Object.entries(row.bindings).map(([name,id])=>[name,key(id)]));
  return copy;
}

// Sheet copies keep links to their own workbook. An import instead remaps
// all shared source identities within the incoming batch, even orphaned ones.
export function copyResearch(info:Research,from:Rows,to:Rows,batch?:Map<string,string>):Research{
  const ids=new Map(from.map((row,i)=>[row.id,to[i].id]));
  // An unchanged instance must compare against the copied row's drawing
  // bindings. Standalone imports have already isolated those IDs.
  from.forEach((row,i)=>{
    for(const key of drawingKeys){
      const before=row.bindings?.[key],after=to[i].bindings?.[key];
      if(before&&after)ids.set(before,after);
    }
  });
  const fresh=identityMap();
  function imported(key:string){
    if(!batch)return key;
    const id=batch.get(key)??crypto.randomUUID();
    batch.set(key,id);
    return id;
  }
  const source=(id:string)=>batch?imported(info.id+':'+id):id;
  const local=(id:string)=>ids.get(id)??fresh(id);
  const id=batch?imported(info.id):info.kind==='template'?crypto.randomUUID():info.id;
  const rows=info.rows.map(row=>remap(row,local));
  if(batch&&info.kind==='template')for(const row of info.rows)batch.set(info.id+':'+row.id,local(row.id));
  return info.kind==='template'?{...info,id,rows,tests:info.tests.map(local),geometry:info.geometry?.map(local),
    history:info.history?.map(v=>({...v,rows:v.rows.map(row=>remap(row,local)),tests:v.tests.map(local),geometry:v.geometry?.map(local)}))}:
    {...info,id,rows,keys:info.keys.map(source),inputs:info.inputs.slice()};
}

function same(a:FormulaRow,b:FormulaRow){
  const bindings=Object.entries(a.bindings??{});
  return a.id===b.id&&a.draft.value===b.draft.value&&a.draft.format===b.draft.format&&
    a.heading===b.heading&&a.referenceId===b.referenceId&&bindings.length===Object.keys(b.bindings??{}).length&&
    bindings.every(([name,id])=>b.bindings?.[name]===id);
}
export function hasConflict(sheet:AlgebraSheet,link:Instance){
  const {rows}=sheet.snapshot();
  return link.rows.some((row,i)=>!rows[i]||!same(row,rows[i]));
}

function materialize(source:AlgebraSheet,inputs:Inputs,link?:Instance){
  const template=source.research;
  check(template?.kind==='template','未找到模板');
  portable(template.rows);
  const original=evaluateRows(template.rows,source.domain,source.scope);
  verify(original,template.tests,true);
  const params=new Map(parameters(original).map(object=>[object.id,object]));
  for(const id of template.geometry??[]){
    const object=original.objects.get(id);
    check(object?.value.kind==='matrix','模板的几何输入无效');
    params.set(id,object);
  }
  check(params.size,'模板缺少可替换的抽象参数');
  const existing=new Map(link?.keys.map((id,i)=>[id,link.rows[i]]));
  const fresh=identityMap();
  const key=(id:string)=>existing.get(id)?.id??fresh(id);
  const ordered:FormulaRow[]=[],built=new Map<string,FormulaRow>();
  let prefix:Scope|undefined;
  for(const row of orderedFormulaRows(template.rows)){
    const param=params.get(row.id);
    let item=remap(row,key);
    if(param){
      const text=inputs[row.id]?.trim();
      check(text&&!formulaTooLong(param.name+':='+text),'请填写 '+param.name+' 的有效定义');
      const value=param.name+':='+text;
      check(!algebraWorker||!classicalText(value),unsupported);
      prefix=evaluateRows(ordered.slice(),source.domain,prefix,source.drawing);
      const entry=bindFormula(value,prefix);
      if(template.geometry?.includes(row.id))check(entry.bindings?.__point&&entry.bindings.__frame,'请重新绑定几何输入 '+param.name);
      const actual=entry.value;
      check(!entry.error&&entry.name===param.name&&actual,param.name+' - '+(entry.error??'定义无效'));
      check(actual.kind===param.value.kind&&actual.family!=='abstract'&&!actual.formal,param.name+' 的实际类型不符');
      for(const relation of ['base','owner']){
        const target=(param.value[relation] as {objectId?:string}|undefined)?.objectId;
        if(target)check((actual[relation] as {objectId?:string}|undefined)?.objectId===key(target),
          param.name+' 的基结构或所属结构不符');
      }
      item={id:item.id,cell:item.cell,layout:item.layout,draft:{format:'text',value},bindings:entry.bindings};
    }
    if(item.referenceId){
      const target=built.get(item.referenceId);
      check(target,'模板引用失效');
      item={...item,draft:target.draft,bindings:target.bindings};
    }
    ordered.push(item);
    built.set(item.id,item);
  }
  const rows=template.rows.map(row=>built.get(key(row.id))??remap(row,key));
  const tests=template.tests.map(key);
  const scope=evaluateRows(rows,source.domain,prefix,source.drawing);
  verify(scope,tests);
  for(const [id,param] of params){
    const actual=scope.objects.get(key(id));
    check(actual?.type===param.type,param.name+' 的参数类型不符');
  }
  const keys=template.rows.map(row=>row.id);
  const result:Instance={kind:'instance',id:template.id,version:template.version,keys,rows,
    inputs:keys.map(id=>params.has(id)?inputs[id].trim():'')};
  return result;
}

export function instantiate(book:AlgebraBook,inputs:Inputs){
  const source=book.active,link=materialize(source,inputs);
  const instance=new AlgebraSheet();
  instance.domain=source.domain;
  instance.loadCopy({rows:link.rows,pending:{format:'latex',value:''}},true);
  instance.research={...link,rows:instance.snapshot().rows};
  return book.insert(instance,source.name+' 实例');
}

export function previewUpdate(book:AlgebraBook,inputs:Inputs,keepLocal=false){
  const sheet=book.active,link=sheet.research;
  check(link?.kind==='instance','请选择实例');
  const source=sourceOf(book,link);
  check(source,'找不到原模板, 可解绑后继续研究');
  check(sheet.domain===source.domain,'实例与模板数域不一致');
  check(!sheet.snapshot().edit,'请先结束公式编辑');
  check(keepLocal||!hasConflict(sheet,link),'实例中的模板行已修改, 请撤销修改或解绑');
  const next=materialize(source,inputs,link);
  const previous=new Map(link.rows.map(row=>[row.id,row]));
  const changes:{before?:FormulaRow;after?:FormulaRow}[]=[];
  const current=sheet.snapshot().rows;
  const local=new Map(current.map(row=>[row.id,row]));
  const modified=new Set<string>();
  if(keepLocal)link.rows.forEach((row,i)=>{
    const actual=current[i];
    check(actual?.id===row.id,'本地行已移动或删除');
    if(same(row,actual))return;
    const replacement=next.rows.find(item=>item.id===row.id);
    check(!link.inputs[i]&&replacement&&same(row,replacement),'同一行同时修改或参数冲突');
    modified.add(row.id);
  });
  const updated=next.rows.map(row=>{
    const before=previous.get(row.id);
    if(!before||!same(before,row))changes.push({before,after:row});
    previous.delete(row.id);
    if(modified.has(row.id))return local.get(row.id)!;
    return row.heading&&before?{...row,collapsed:local.get(row.id)?.collapsed}:row;
  });
  for(const before of previous.values())changes.push({before});
  const rows=syncReferences([...updated,...current.slice(link.rows.length)]);
  checkTemplate(rows);
  const template=source.research;
  check(template?.kind==='template','原模板已失效');
  const testIds=template.tests.map(key=>next.rows[next.keys.indexOf(key)].id);
  verify(evaluateRows(rows,sheet.domain,sheet.scope,sheet.drawing),testIds);
  return {next,changes,rows};
}
export function updateInstance(book:AlgebraBook,inputs:Inputs,keepLocal=false){
  const {next,rows}=previewUpdate(book,inputs,keepLocal);
  book.active.applyVersion(next,rows);
  book.notify();
}
export function detachInstance(book:AlgebraBook){
  check(book.active.research?.kind==='instance','请选择实例');
  book.change(()=>{book.active.research=undefined;book.notify();});
}
