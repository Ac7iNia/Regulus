import {formulaTooLong} from '@projective3d/basic/algebra';
import {validateLinks} from './algebraSharing.ts';
import {copyResearch,type Research} from './algebraTemplates.ts';
import {AlgebraSheet,type AlgebraBook,type Domain,domains} from './algebraSheets.ts';
import {drawingKeys,hasDrawingInput,type FormulaRow,type Manuscript} from './algebraDocument.ts';
import {orderedFormulaRows} from './algebraDag.ts';

export const maxAlgebraBytes=8*1024*1024;
export const workbookFormat='projective3d.algebra';
type StoredSheet=Manuscript&{name:string;domain:Domain;research?:Research};

function check(ok:unknown,message='工作簿内容无效'):asserts ok{
  if(!ok)throw new Error(message);
}
function object(value:unknown,keys?:string[]):asserts value is Record<string,unknown>{
  check(value&&typeof value==='object'&&!Array.isArray(value));
  if(keys)check(Object.keys(value).every(key=>keys.includes(key)));
}
function id(value:unknown):asserts value is string{
  check(typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value),'工作表行标识无效');
}
function draft(value:unknown):asserts value is FormulaRow['draft']{
  object(value,['format','value']);
  check(value.format==='text'||value.format==='latex'||value.format==='source');
  check(typeof value.value==='string'&&!value.value.includes('\0'));
  check(value.value.length<=65536,'单行内容超过 65536 个字符');
}
function row(value:unknown,editing=false,depth=0,extended=false):asserts value is FormulaRow{
  object(value,['id','draft','heading','collapsed','referenceId','bindings',...extended?['shared','link','fixed','expression','layout','cell']:[]]);
  if(value.cell!==undefined){
    object(value.cell,['id','kind','collapsed']);
    id(value.cell.id);
    check(!value.heading&&value.cell.kind===(value.layout==='prose'?'markdown':'math'),'笔记本块类型不符');
    check(value.cell.collapsed===undefined||value.cell.collapsed===true);
    if(value.cell.kind==='markdown')
      check(!value.referenceId&&!value.bindings&&!value.fixed&&!value.link&&!value.shared&&!value.expression,'文稿不能包含计算依赖');
  }
  if(value.layout!==undefined)check(!value.heading&&typeof value.layout==='string'&&['wrap','scroll','hidden','collapsed','prose'].includes(value.layout));
  if(value.shared!==undefined)check(!value.heading&&value.shared===true&&!value.link);
  if(value.expression!==undefined)check(!value.heading&&typeof value.expression==='string'&&!formulaTooLong(value.expression));
  if(value.link!==undefined){
    object(value.link,['id','type','name']);
    id(value.link.id);
    check(!depth&&!value.referenceId&&!value.bindings&&!value.heading&&!value.fixed&&typeof value.link.name==='string'&&
      /^[\p{L}][\p{L}\d_]*$/u.test(value.link.name)&&typeof value.link.type==='string');
  }
  if(value.fixed!==undefined){
    object(value.fixed);
    check(depth<16&&!value.heading,'固定来源嵌套过深');
    for(const [key,recipe] of Object.entries(value.fixed)){
      check(/^[\p{L}_][\p{L}\d_]*$/u.test(key));
      object(recipe,['domain','rows','mode','name']);
      check(recipe.mode==='fixed'||recipe.mode==='private');
      check(recipe.name===undefined||typeof recipe.name==='string'&&/^[\p{L}][\p{L}\d_]*$/u.test(recipe.name));
      check(Array.isArray(recipe.rows)&&recipe.rows.length>0);
      validateSheet({name:'固定来源',domain:recipe.domain,rows:recipe.rows,pending:{format:'text',value:''}},depth+1,true);
    }
  }
  id(value.id);
  draft(value.draft);
  check(editing||value.draft.value.trim());
  if(value.heading!==undefined){
    check(!editing&&value.draft.format==='text'&&[1,2,3].some(level=>level===value.heading));
    check(value.collapsed===undefined||typeof value.collapsed==='boolean');
    check(value.referenceId===undefined&&value.bindings===undefined);
  }else check(value.collapsed===undefined);
  if(value.referenceId!==undefined){
    check(!editing);
    id(value.referenceId);
  }
  if(value.bindings!==undefined){
    object(value.bindings);
    for(const [name,target] of Object.entries(value.bindings)){
      check(/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name),'变量名称无效');
      id(target);
    }
  }
}

function validateResearch(value:unknown,extended=false,prior=false):asserts value is Research{
  object(value);
  check(value.kind==='template'||value.kind==='instance');
  object(value,['kind','id','version','rows',...(value.kind==='template'?['tests',...extended?['geometry',...prior?[]:['history']]:[]]:['keys','inputs'])]);
  id(value.id);
  check(typeof value.version==='number'&&Number.isSafeInteger(value.version)&&value.version>=1);
  const snapshot:unknown={name:'模板',domain:'R',rows:value.rows,pending:{format:'text',value:''}};
  validateSheet(snapshot,0,extended);
  const rows=snapshot.rows;
  check(rows.length>0&&rows.every(item=>!item.shared&&!item.link&&!item.fixed&&(!item.bindings||
    !hasDrawingInput(item)||
    extended&&value.kind==='instance'&&!!item.bindings.__point&&!!item.bindings.__frame&&!item.bindings.__metric&&!item.bindings.__tensor)));
  if(value.kind==='template'){
    const ids=new Set(rows.filter(row=>!row.heading).map(row=>row.id));
    if(value.geometry!==undefined)check(Array.isArray(value.geometry)&&value.geometry.every(key=>ids.has(key)));
    if(value.history!==undefined){
      check(Array.isArray(value.history)&&value.history.length<=20);
      let previous=0;
      for(const entry of value.history){
        object(entry,['rows','version','tests','geometry']);
        check(typeof entry.version==='number'&&entry.version>previous&&entry.version<value.version);
        validateResearch({...entry,kind:'template',id:value.id},true,true);
        previous=entry.version;
      }
    }
    check(Array.isArray(value.tests)&&value.tests.every(test=>ids.has(test))&&new Set(value.tests).size===value.tests.length);
  }else{
    check(Array.isArray(value.keys)&&value.keys.length===rows.length&&new Set(value.keys).size===rows.length);
    value.keys.forEach(key=>id(key));
    check(Array.isArray(value.inputs)&&value.inputs.length===rows.length&&
      value.inputs.every(input=>typeof input==='string'&&!formulaTooLong(input)&&!input.includes('\0')));
  }
}

function validateSheet(value:unknown,depth=0,extended=false):asserts value is StoredSheet{
  object(value,['name','domain','rows','pending','edit','research',...extended&&!depth?['notebook']:[]]);
  if(value.notebook!==undefined){
    const n=value.notebook;
    object(n,['kind','source','caret','target','after','first','fromPending']);
    check(n.kind==='markdown'||n.kind==='math');
    check(typeof n.source==='string'&&n.source.length<=65536&&!n.source.includes('\0'),'笔记本草稿无效或过长');
    if(n.target!==undefined)id(n.target);
    if(n.after!==undefined)id(n.after);
    check(n.caret===undefined||typeof n.caret==='number'&&Number.isSafeInteger(n.caret)&&n.caret>=0&&n.caret<=n.source.length);
    check([n.first,n.fromPending].every(flag=>flag===undefined||typeof flag==='boolean'));
    check(!value.edit&&[n.target,n.after,n.first,n.fromPending].filter(Boolean).length<=1,'笔记本草稿位置冲突');
  }
  if(value.research!==undefined)validateResearch(value.research,extended);
  check(typeof value.name==='string'&&value.name.trim()===value.name&&value.name.length>0&&!/[\x00-\x1f]/.test(value.name));
  check(typeof value.domain==='string'&&Object.hasOwn(domains,value.domain),'工作表数域无效');
  draft(value.pending);
  check(Array.isArray(value.rows));
  const positions=new Map<string,number>(),rows:FormulaRow[]=[];
  const cells=new Set<string>();
  for(const item of value.rows){
    row(item,false,depth,extended);
    check(!positions.has(item.id),'工作表行标识重复');
    const key=item.cell?.id??item.id,prior=rows.at(-1)?.cell;
    if(cells.has(key)){
      check(item.cell?.kind==='math'&&prior?.id===key&&prior.kind===item.cell.kind&&
        prior.collapsed===item.cell.collapsed,'笔记本块必须连续且类型一致');
    }
    cells.add(key);
    positions.set(item.id,rows.length);
    rows.push(item);
  }
  // Missing targets are tombstones, never look them up by name or position.
  function links(item:FormulaRow){
    function prior(target:string){
      const pos=positions.get(target);
      check(target!==item.id&&(pos===undefined||!rows[pos].heading&&rows[pos].layout!=='prose'),'工作表引用无效');
      return pos===undefined?undefined:rows[pos];
    }
    if(item.referenceId!==undefined){
      const source=prior(item.referenceId);
      if(source){
        check(source.draft.format===item.draft.format&&source.draft.value===item.draft.value,'引用内容不一致');
        const bindings=Object.entries(source.bindings??{});
        check(bindings.length===Object.keys(item.bindings??{}).length&&
          bindings.every(([name,id])=>item.bindings?.[name]===id),'引用绑定不一致');
      }
    }
    for(const [key,target] of Object.entries(item.bindings??{}))if(!drawingKeys.includes(key))prior(target);
  }
  rows.forEach(links);
  orderedFormulaRows(rows);
  if(value.edit!==undefined){
    row(value.edit,true,depth,extended);
    const index=positions.get(value.edit.id);
    check(index===undefined||!rows[index].heading);
    if(index!==undefined){
      const original=rows[index];
      check((original.cell?.id??original.id)===(value.edit.cell?.id??value.edit.id)&&
        (original.layout==='prose')===(value.edit.layout==='prose'),'编辑目标与笔记本块不符');
    }
    links(value.edit);
    const edited=rows.slice();
    edited[index??rows.length]=value.edit;
    orderedFormulaRows(edited);
  }
}

function decode(text:string){
  check(typeof text==='string'&&text.length<=maxAlgebraBytes&&new TextEncoder().encode(text).length<=maxAlgebraBytes,'工作簿超过 8 MiB');
  let file:unknown;
  try{file=JSON.parse(text);}
  catch{throw new Error('工作簿 JSON 无效');}
  object(file,['format','version','active','sheets','schema']);
  const extended=file.version===2&&file.schema==='workbook';
  check(file.format===workbookFormat&&(extended||file.version===1&&file.schema===undefined),'不支持的工作簿格式或版本');
  check(Array.isArray(file.sheets)&&file.sheets.length>0);
  check(typeof file.active==='number'&&Number.isInteger(file.active)&&file.active>=0&&file.active<file.sheets.length);
  const sheets:StoredSheet[]=[];
  const templates=new Set<string>(),allIds=new Set<string>();
  for(const sheet of file.sheets){
    validateSheet(sheet,0,extended);
    if(extended)for(const row of sheet.rows){
      check(!allIds.has(row.id),'全局行标识重复');
      allIds.add(row.id);
    }
    if(sheet.research?.kind==='template'){
      check(!templates.has(sheet.research.id),'模板标识重复');
      templates.add(sheet.research.id);
    }
    sheets.push(sheet);
  }
  return {active:file.active,sheets};
}

function storeDraft({format,value}:FormulaRow['draft']){return {format,value};}
function storeRow({id,draft,heading,collapsed,referenceId,bindings,shared,link,fixed,expression,layout,cell}:FormulaRow){
  return {id,draft:storeDraft(draft),heading,collapsed,referenceId,bindings,shared,link,fixed,expression,layout,cell};
}
export function serializeBook(book:AlgebraBook):string{
  const sheets=book.sheets.map(sheet=>{
    const {pending,rows,edit,notebook}=sheet.snapshot();
    return {name:sheet.name,domain:sheet.domain,research:sheet.research,pending:storeDraft(pending),rows:rows.map(storeRow),edit:edit&&storeRow(edit),notebook};
  });
  const extended=sheets.some(s=>s.notebook||s.research||[...s.rows,s.edit].some(r=>r&&(r.cell||r.shared||r.link||r.fixed||r.expression||r.layout)));
  const text=JSON.stringify({format:workbookFormat,...extended?{version:2,schema:'workbook'}:{version:1},active:book.sheets.indexOf(book.active),sheets});
  decode(text); // Never offer a download that this version cannot reopen.
  return text;
}

export function importBook(book:AlgebraBook,text:string,mode:boolean|'legacy'=false):AlgebraSheet{
  const paired=mode===true,replace=paired||mode==='legacy';
  const {active,sheets}=decode(text);
  if(replace&&book.hasContent)throw new Error('只能在空白工作簿中载入工程');
  const used=new Set(replace?[]:book.sheets.map(sheet=>sheet.name));
  const suffix=new Map<string,number>();
  const ids=new Map<string,string>();
  const copies=sheets.map(({name,domain,...content})=>{
    const sheet=new AlgebraSheet();
    let n=suffix.get(name)??2;
    sheet.name=name;
    while(used.has(sheet.name))sheet.name=name+' '+n++;
    suffix.set(name,n);
    used.add(sheet.name);
    sheet.domain=domain;
    sheet.loadCopy(content,paired,ids,paired);
    return sheet;
  });
  for(const sheet of copies){
    const rows=sheet.snapshot().rows.map(row=>{
      if(!row.link)return row;
      const id=ids.get(row.link.id)??crypto.randomUUID();
      return {...row,link:{...row.link,id}};
    });
    sheet.revise(rows,true);
  }
  validateLinks({sheets:copies});
  const batch=new Map<string,string>();
  // Allocate source identities first, regardless of the order of the tabs.
  for(const kind of ['template','instance'])sheets.forEach(({rows,research},index)=>{
    if(research?.kind===kind)copies[index].research=copyResearch(research,rows,copies[index].snapshot().rows,batch);
  });
  // Commit only after every sheet has been validated and cloned.
  function append(){
    if(replace)book.sheets.splice(0);
    for(const sheet of copies){
      sheet.book=book;
      sheet.drawing=book.active.drawing;
      book.sheets.push(sheet);
    }
    return book.active=copies[active];
  }
  return replace?append():book.change(append);
}
