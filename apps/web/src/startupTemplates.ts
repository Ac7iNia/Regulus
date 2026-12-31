import {BASIC_IMPORT} from '@projective3d/basic';
import {newReference} from '@projective3d/basic/reference-tetrahedron';
import {initialViewOptions,type DefaultStyles} from '@projective3d/contracts';
import {decodeDrawing,encodeDrawing} from '@projective3d/document';
import {projectFormat} from './algebraProject.ts';
import {loadGlobalDefaultStyles} from './defaultStyleStorage.ts';
import {readDraft} from './drafts.ts';
import {blankProjectFile,projectTitle,type ProjectDrawing} from './projectTabs.ts';

export const startupTemplatesKey='projective3d.startup-templates.v1';
export const recentProjectsKey='projective3d.recent-projects.v1';
export const startupDialogKey='projective3d.startup-dialog.v1';

export const MAX_CUSTOM_TEMPLATES=24;
export const MAX_TEMPLATE_NAME_LENGTH=60;
export const MAX_TEMPLATE_SOURCE_BYTES=512*1024;
export const MAX_RECENT_PROJECTS=12;
export const MAX_RECENT_SOURCE_BYTES=512*1024;

export type BuiltinTemplateId='blank'|'reference-tetrahedron'|'grace-sphere';

export interface BuiltinStartupTemplate{
  readonly id:BuiltinTemplateId;
  readonly name:string;
  readonly icon:'file'|'sample'|'sphere';
  readonly builtin:true;
}

export const BUILTIN_STARTUP_TEMPLATES:readonly BuiltinStartupTemplate[]=[
  {id:'blank',name:'空白画布',icon:'file',builtin:true},
  {id:'reference-tetrahedron',name:'参考四面体',icon:'sample',builtin:true},
  {id:'grace-sphere',name:'Grace 球',icon:'sphere',builtin:true},
];

export interface CustomStartupTemplate{
  readonly id:string;
  readonly name:string;
  readonly createdAt:number;
  readonly updatedAt:number;
  readonly source:string;
}

export interface RecentProjectEntry{
  readonly id:string;
  readonly name:string;
  readonly source:string;
  readonly timestamp:number;
  readonly snapshot?:string;
  readonly draftKey?:string;
}

type ReadStore=Pick<Storage,'getItem'>;
type WriteStore=Pick<Storage,'getItem'|'setItem'>;

function byteLength(text:string){
  return new TextEncoder().encode(text).length;
}

function validTimestamp(value:unknown):value is number{
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&Number.isFinite(new Date(value).getTime());
}

export function blankStartupDrawing(defaultStyles:DefaultStyles=loadGlobalDefaultStyles()):ProjectDrawing{
  return blankProjectFile(defaultStyles);
}

export function referenceTetrahedronDrawing(defaultStyles:DefaultStyles=loadGlobalDefaultStyles()):ProjectDrawing{
  const reference=newReference([]);
  return decodeDrawing(
    encodeDrawing(
      reference.definitions,
      [BASIC_IMPORT],
      defaultStyles,
      reference.id,
      {options:initialViewOptions,grouped:true},
    ),
  );
}

export function readStartupDialogPreference(store?:ReadStore|null):boolean{
  try{
    const target=store===undefined?(typeof localStorage!=='undefined'?localStorage:null):store;
    if(!target)return true;
    const raw=target.getItem(startupDialogKey);
    if(raw===null)return true;
    return raw!=='false'&&raw!=='0';
  }catch{
    return true;
  }
}

export function writeStartupDialogPreference(store:Pick<Storage,'setItem'>,enabled:boolean):void{
  store.setItem(startupDialogKey,enabled?'true':'false');
}

export function isAutomatedBrowser(env?:{webdriver?:boolean;userAgent?:string}):boolean{
  const nav=typeof navigator!=='undefined'?navigator:undefined;
  const webdriver=env?.webdriver??Boolean(nav?.webdriver);
  if(webdriver)return true;
  const ua=env?.userAgent??(nav?.userAgent??'');
  return /Headless/i.test(ua);
}

export function shouldAutoOpenStartupDialog(options?:{
  store?:ReadStore|null;
  webdriver?:boolean;
  userAgent?:string;
  search?:string;
}):boolean{
  const search=options?.search??(typeof location!=='undefined'?location.search:'');
  if(search){
    const params=new URLSearchParams(search);
    const explicit=params.get('startup');
    if(explicit==='0'||explicit==='false')return false;
    if(explicit==='1'||explicit==='true')return true;
  }
  if(isAutomatedBrowser(options))return false;
  return readStartupDialogPreference(options?.store);
}

export function normalizeTemplateName(input:string):string{
  const name=input.trim().replace(/\s+/g,' ');
  if(!name||name.length>MAX_TEMPLATE_NAME_LENGTH||/[\x00-\x1f<>:"/\\|?*]/.test(name))
    throw new Error('请输入有效的模板名称');
  return name;
}

export function canonicalizeTemplateSource(rawSource:string):string{
  if(typeof rawSource!=='string'||!rawSource.trim())throw new Error('模板内容无效');
  if(byteLength(rawSource)>MAX_TEMPLATE_SOURCE_BYTES)throw new Error('模板内容过大, 请精简后再保存');
  let drawingSource=rawSource;
  try{
    const parsed=JSON.parse(rawSource);
    if(parsed&&typeof parsed==='object'&&parsed.format===projectFormat&&parsed.version===1&&parsed.drawing){
      drawingSource=JSON.stringify(parsed.drawing);
    }
  }catch{
    // Let decodeDrawing report the syntax error below.
  }
  const drawing=decodeDrawing(drawingSource);
  const canonical=encodeDrawing(
    drawing.definitions,
    drawing.imports,
    drawing.defaultStyles,
    drawing.frameId,
    drawing.view,
    drawing.pageTexts,
    drawing.collections,
    drawing.objectNotes,drawing.canvasWidgets,
  );
  if(byteLength(canonical)>MAX_TEMPLATE_SOURCE_BYTES)throw new Error('模板内容过大, 请精简后再保存');
  return canonical;
}

export function readCustomTemplates(raw:string|null):CustomStartupTemplate[]{
  if(!raw)return [];
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{return [];}
  if(!Array.isArray(parsed))return [];
  const list:CustomStartupTemplate[]=[];
  const seenIds=new Set<string>();
  const seenNames=new Set<string>();
  for(const item of parsed){
    if(!item||typeof item!=='object')continue;
    const record=item as Record<string,unknown>;
    if(typeof record.id!=='string'||!record.id||seenIds.has(record.id))continue;
    if(typeof record.name!=='string')continue;
    let name:string;
    try{name=normalizeTemplateName(record.name);}catch{continue;}
    const nameKey=name.toLocaleLowerCase();
    if(seenNames.has(nameKey))continue;
    if(!validTimestamp(record.createdAt)||!validTimestamp(record.updatedAt))continue;
    if(typeof record.source!=='string')continue;
    let source:string;
    try{source=canonicalizeTemplateSource(record.source);}catch{continue;}
    seenIds.add(record.id);
    seenNames.add(nameKey);
    list.push({id:record.id,name,createdAt:record.createdAt,updatedAt:record.updatedAt,source});
    if(list.length>=MAX_CUSTOM_TEMPLATES)break;
  }
  return list.sort((a,b)=>b.updatedAt-a.updatedAt);
}

export function listCustomTemplates(store:ReadStore):CustomStartupTemplate[]{
  try{return readCustomTemplates(store.getItem(startupTemplatesKey));}
  catch{return [];}
}

function uniqueTemplateName(existing:readonly CustomStartupTemplate[],preferred:string):string{
  const used=new Set(existing.map(t=>t.name.toLocaleLowerCase()));
  if(!used.has(preferred.toLocaleLowerCase()))return preferred;
  let n=2;
  while(n<1000){
    const suffix=' ('+n+')';
    const base=preferred.slice(0,Math.max(1,MAX_TEMPLATE_NAME_LENGTH-suffix.length)).trim();
    const candidate=base+suffix;
    if(!used.has(candidate.toLocaleLowerCase()))return candidate;
    n++;
  }
  throw new Error('已存在同名模板');
}

function persistTemplates(store:Pick<Storage,'setItem'>,templates:readonly CustomStartupTemplate[]){
  try{
    store.setItem(startupTemplatesKey,JSON.stringify(templates));
  }catch{
    throw new Error('本机存储空间不足, 无法保存模板');
  }
}

export function saveCustomTemplate(
  store:WriteStore,
  rawName:string,
  rawSource:string,
  now=Date.now(),
):CustomStartupTemplate[]{
  const name=normalizeTemplateName(rawName);
  const source=canonicalizeTemplateSource(rawSource);
  const current=listCustomTemplates(store);
  const matchIndex=current.findIndex(item=>item.name.toLocaleLowerCase()===name.toLocaleLowerCase());
  let next:CustomStartupTemplate[];
  if(matchIndex>=0){
    const prev=current[matchIndex];
    const updated:CustomStartupTemplate={...prev,name,updatedAt:now,source};
    next=[updated,...current.filter((_,i)=>i!==matchIndex)];
  }else{
    if(current.length>=MAX_CUSTOM_TEMPLATES)
      throw new Error('自定义模板数量已达上限 ('+MAX_CUSTOM_TEMPLATES+'), 请先删除旧模板');
    const created:CustomStartupTemplate={id:crypto.randomUUID(),name,createdAt:now,updatedAt:now,source};
    next=[created,...current];
  }
  persistTemplates(store,next);
  return next;
}

export function renameCustomTemplate(
  store:WriteStore,
  id:string,
  rawName:string,
  now=Date.now(),
):CustomStartupTemplate[]{
  const name=normalizeTemplateName(rawName);
  const current=listCustomTemplates(store);
  const target=current.find(item=>item.id===id);
  if(!target)throw new Error('模板不存在');
  if(current.some(item=>item.id!==id&&item.name.toLocaleLowerCase()===name.toLocaleLowerCase()))
    throw new Error('已存在同名模板');
  const next=current
    .map(item=>item.id===id?{...item,name,updatedAt:now}:item)
    .sort((a,b)=>b.updatedAt-a.updatedAt);
  persistTemplates(store,next);
  return next;
}

export function deleteCustomTemplate(store:WriteStore,id:string):CustomStartupTemplate[]{
  const next=listCustomTemplates(store).filter(item=>item.id!==id);
  persistTemplates(store,next);
  return next;
}

export function loadCustomTemplateDrawing(template:Pick<CustomStartupTemplate,'source'>):ProjectDrawing{
  return decodeDrawing(template.source);
}

export function exportCustomTemplateFile(template:Pick<CustomStartupTemplate,'name'|'source'>):{
  fileName:string;
  content:string;
}{
  const safeName=normalizeTemplateName(template.name).replace(/\.+$/,'')||'模板';
  return {fileName:safeName+'.rgl',content:canonicalizeTemplateSource(template.source)};
}

export function importCustomTemplateFile(
  store:WriteStore,
  fileName:string,
  rawContent:string,
  now=Date.now(),
):{templates:CustomStartupTemplate[];imported:CustomStartupTemplate}{
  const source=canonicalizeTemplateSource(rawContent);
  const current=listCustomTemplates(store);
  if(current.length>=MAX_CUSTOM_TEMPLATES)
    throw new Error('自定义模板数量已达上限 ('+MAX_CUSTOM_TEMPLATES+'), 请先删除旧模板');
  const baseTitle=projectTitle(fileName).replace(/[\x00-\x1f<>:"/\\|?*]/g,' ').trim().slice(0,MAX_TEMPLATE_NAME_LENGTH)||'导入模板';
  const name=uniqueTemplateName(current,normalizeTemplateName(baseTitle));
  const imported:CustomStartupTemplate={id:crypto.randomUUID(),name,createdAt:now,updatedAt:now,source};
  const templates=[imported,...current];
  persistTemplates(store,templates);
  return {templates,imported};
}

export function readRecentProjects(raw:string|null):RecentProjectEntry[]{
  if(!raw)return [];
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{return [];}
  if(!Array.isArray(parsed))return [];
  const entries:RecentProjectEntry[]=[];
  const seen=new Set<string>();
  for(const item of parsed){
    if(!item||typeof item!=='object')continue;
    const record=item as Record<string,unknown>;
    if(typeof record.id!=='string'||!record.id||seen.has(record.id))continue;
    if(typeof record.name!=='string'||!record.name.trim())continue;
    if(typeof record.source!=='string')continue;
    if(!validTimestamp(record.timestamp))continue;
    const draftKey=typeof record.draftKey==='string'&&record.draftKey.startsWith('projective3d:draft:v1:')?record.draftKey:undefined;
    let snapshot:string|undefined;
    if(typeof record.snapshot==='string'&&record.snapshot){
      if(byteLength(record.snapshot)<=MAX_RECENT_SOURCE_BYTES){
        try{decodeDrawing(record.snapshot);snapshot=record.snapshot;}catch{snapshot=undefined;}
      }
    }
    if(!snapshot&&!draftKey)continue;
    seen.add(record.id);
    entries.push({
      id:record.id,
      name:record.name.trim().slice(0,120),
      source:record.source.trim().slice(0,160),
      timestamp:record.timestamp,
      ...(snapshot?{snapshot}:{}),
      ...(draftKey?{draftKey}:{}),
    });
    if(entries.length>=MAX_RECENT_PROJECTS)break;
  }
  return entries.sort((a,b)=>b.timestamp-a.timestamp);
}

export function listRecentProjects(store:ReadStore):RecentProjectEntry[]{
  try{return readRecentProjects(store.getItem(recentProjectsKey));}
  catch{return [];}
}

export function recordRecentProject(
  store:WriteStore,
  input:{name?:string;source:string;snapshot?:string;draftKey?:string;timestamp?:number},
):RecentProjectEntry[]{
  const source=input.source.trim().slice(0,160);
  const name=(input.name?.trim()||projectTitle(source)).slice(0,120);
  const timestamp=input.timestamp??Date.now();
  const draftKey=input.draftKey&&input.draftKey.startsWith('projective3d:draft:v1:')?input.draftKey:undefined;
  let snapshot:string|undefined;
  if(input.snapshot){
    if(byteLength(input.snapshot)<=MAX_RECENT_SOURCE_BYTES){
      try{
        const drawing=decodeDrawing(input.snapshot);
        const canonical=encodeDrawing(
          drawing.definitions,
          drawing.imports,
          drawing.defaultStyles,
          drawing.frameId,
          drawing.view,
          drawing.pageTexts,
          drawing.collections,
          drawing.objectNotes,drawing.canvasWidgets,
        );
        if(byteLength(canonical)<=MAX_RECENT_SOURCE_BYTES)snapshot=canonical;
      }catch{
        snapshot=undefined;
      }
    }
  }
  const current=listRecentProjects(store);
  if(!snapshot&&!draftKey)return current;
  const matchKey=(source||name).toLocaleLowerCase();
  const existing=current.find(entry=>(entry.source||entry.name).toLocaleLowerCase()===matchKey);
  const entry:RecentProjectEntry={
    id:existing?.id??crypto.randomUUID(),
    name,
    source:source||name+'.rgl',
    timestamp,
    ...(snapshot?{snapshot}:{}),
    ...(draftKey?{draftKey}:{}),
  };
  let next=[entry,...current.filter(item=>item.id!==entry.id)].slice(0,MAX_RECENT_PROJECTS);
  while(next.length>0){
    try{
      store.setItem(recentProjectsKey,JSON.stringify(next));
      return next;
    }catch{
      next=next.slice(0,-1);
    }
  }
  return current;
}

export function removeRecentProject(store:WriteStore,id:string):RecentProjectEntry[]{
  const next=listRecentProjects(store).filter(entry=>entry.id!==id);
  store.setItem(recentProjectsKey,JSON.stringify(next));
  return next;
}

export function readRecentProjectDrawing(store:Storage,entry:RecentProjectEntry):ProjectDrawing{
  if(entry.snapshot)return decodeDrawing(entry.snapshot);
  if(entry.draftKey)return readDraft(store,entry.draftKey);
  throw new Error('工程快照不可用');
}
