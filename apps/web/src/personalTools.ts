import {drawingDependencies,maxToolDepth,installTool,identifyTool,extractTool,readTool,verifiedToolData,personalDependencies,readToolFiles,toolPresentation,type ToolPresentation,type PersonalTool} from '@projective3d/document';
import type {ConstructionDefinition as Definition,LibraryImport} from '@projective3d/contracts';
import {sameLibrary} from '@projective3d/library';
import {createMetadataRegistry,checkPersonalName,importPersonal,libraries,suggestedAlias} from './toolkit.ts';
import {personalChoices,validateOverload,variants} from './personalDispatch.ts';

export {personalDependencies};
const prefix='projective3d:personal:sha256:v1:';
export type Catalog={tools:PersonalTool[];waiting:PersonalTool[];damaged:string[];warning:string};
export const emptyCatalog:Catalog={tools:[],waiting:[],damaged:[],warning:''};

// Organize the installed packages independently of which drawing is open.
// Include all overloads in the main tool's group when sharing or importing.
export function installedGroups(installed:readonly PersonalTool[]){
  const groups=new Map<string,PersonalTool[]>();
  for(const choice of personalChoices(installed,installed.map(t=>t.library))){
    if(choice.parent)continue;
    const label=choice.tool.presentation?.group??'个人';
    const items=groups.get(label)??[];
    items.push(...variants(choice));
    groups.set(label,items);
  }
  return groups;
}
export function importGroup(members:readonly PersonalTool[],imports:readonly LibraryImport[]){
  let next=[...imports];
  for(const t of members)if(!next.some(i=>sameLibrary(t.library,i)))next=importPersonal(t,next,suggestedAlias(t,next));
  return next;
}

export function presentTool(tool:PersonalTool,settings:ToolPresentation,installed:readonly PersonalTool[]){
  const next={...tool,presentation:toolPresentation(settings)};
  if(next.presentation?.overload!==tool.presentation?.overload)validateOverload(next,installed);
  if(new TextEncoder().encode(JSON.stringify(next)).length>1024*1024)throw new Error('工具文件上限为 1 MB, 请精简说明或图标');
  return next;
}

// A metadata edit never replaces a package in the math registry. Check the
// last stored revision first so another tab's edits cannot be lost silently.
export function updatePresentation(catalog:Catalog,original:PersonalTool,settings:ToolPresentation):Catalog{
  if(!catalog.tools.includes(original))throw new Error('工具库已变化, 请重新选择');
  const next=presentTool(original,settings,catalog.tools);
  const key=prefix+original.library.package;
  const before=JSON.stringify(original),after=JSON.stringify(next);
  if(before===after)return catalog;
  if(window.localStorage.getItem(key)!==before)throw new Error('本机工具已变化, 请刷新后重试');
  try{window.localStorage.setItem(key,after);}
  catch{throw new Error('无法保存工具设置, 请检查浏览器存储空间');}
  return {...catalog,tools:catalog.tools.map(t=>t===original?next:t)};
}

// Use a scratch registry for both startup and installation previews. Only an
// explicitly accepted, completely validated batch reaches the live registry.
function resolveTools(installed:PersonalTool[],candidates:PersonalTool[],damaged:string[],requested=new Set<string>()):Catalog{
  const base=createMetadataRegistry();
  for(const t of installed)installTool(base,t);
  const tools=[...installed];
  const pending=new Map(candidates.map(t=>[t.library.package,{tool:t,deps:personalDependencies(t)}]));
  for(let level=0;level<maxToolDepth&&pending.size;level++){
    const ready=[...pending].filter(([,item])=>item.deps.every(ref=>base.installedTool(ref)));
    if(!ready.length)break;
    for(const [key,{tool}] of ready){
      pending.delete(key);
      try{
        checkPersonalName(tool.library.alias);
        installTool(base,tool);
        tools.push(tool);
      }catch(error){
        if(requested.has(key))throw error;
        damaged.push(key);
      }
    }
  }
  const waiting=[...pending.values()].map(item=>item.tool);
  function reason(ids:Set<string>){
    for(const id of ids){
      for(const ref of pending.get(id)?.deps??[]){
        if(base.installedTool(ref))continue;
        const provider=pending.get(ref.package);
        if(!provider||!sameLibrary(ref,provider.tool.library))
          return '缺少依赖工具 '+ref.name+', 请安装 '+ref.version+' 版 ('+ref.package.slice(-10)+')';
        ids.add(ref.package);
      }
    }
    return '工具依赖成环或层数超限';
  }
  const blocked=waiting.filter(t=>requested.has(t.library.package));
  if(blocked.length)throw new Error(reason(new Set(blocked.map(t=>t.library.package))));
  const warning=pending.size?reason(new Set(pending.keys())):damaged.length?'部分个人工具无法读取, 请检查版本与依赖':'';
  return {tools,waiting,damaged,warning};
}

export async function loadPersonalTools():Promise<Catalog>{
  try{
    const storage=window.localStorage,candidates:PersonalTool[]=[],damaged:string[]=[];
    for(let i=0;i<storage.length;i++){
      const key=storage.key(i);
      if(!key?.startsWith(prefix))continue;
      const id=key.slice(prefix.length);
      try{
        const source=storage.getItem(key)!;
        const tool=await verifiedToolData(source);
        if(id!==tool.library.package)throw new Error();
        checkPersonalName(tool.library.alias);
        candidates.push(tool);
      }catch{damaged.push(id);}
    }
    return resolveTools([],candidates,damaged);
  }catch{return {...emptyCatalog,warning:'浏览器不允许读取个人工具'};}
}

export function planInstallation(catalog:Catalog,selected:PersonalTool[],wanted?:LibraryImport){
  const installed=new Set(catalog.tools.map(t=>t.library.package));
  const incoming=selected.filter(t=>!installed.has(t.library.package));
  const requested=new Set(incoming.map(t=>t.library.package));
  const damaged=catalog.damaged.filter(id=>!requested.has(id));
  const next=resolveTools(catalog.tools,[...catalog.waiting,...incoming],damaged,requested);
  const added=next.tools.slice(catalog.tools.length);
  if(wanted)verifyRequestedTool(added.find(t=>sameLibrary(t.library,wanted)),wanted);
  const restored=added.filter(t=>!requested.has(t.library.package));
  const skipped=selected.filter(t=>installed.has(t.library.package));
  return {catalog,next,added,restored,skipped};
}
export type InstallPlan=ReturnType<typeof planInstallation>;
export async function previewInstallation(catalog:Catalog,files:readonly string[],wanted?:LibraryImport){
  return planInstallation(catalog,await readToolFiles(files),wanted);
}

// Save only after the full plan is valid. On a quota failure restore any
// changed keys, including damaged entries repaired by an exact original.
export function storeInstallation(plan:Pick<InstallPlan,'catalog'|'added'>){
  const written=new Map<string,string|null>();
  try{
    const storage=window.localStorage;
    for(const tool of plan.added){
      const id=tool.library.package,key=prefix+id,source=JSON.stringify(tool);
      const old=storage.getItem(key);
      if(old===source)continue;
      if(old!==null&&!plan.catalog.damaged.includes(id)&&!plan.catalog.waiting.some(t=>t.library.package===id))
        throw new Error('本机工具已变化');
      storage.setItem(key,source);
      written.set(key,old);
    }
  }catch{
    try{
      for(const [key,old] of [...written].reverse()){
        if(old===null)window.localStorage.removeItem(key);
        else window.localStorage.setItem(key,old);
      }
    }catch{throw new Error('本机存储恢复失败, 请刷新并核对工具库');}
    throw new Error('无法保存整批工具, 请检查本机存储或刷新后重试');
  }
}

export async function preparePersonalTool(alias:string,definitions:readonly Definition[],inputs:string[],outputs:string[],version='1.0.0',base=createMetadataRegistry()){
  return identifyTool(readTool(JSON.stringify(extractTool(alias,definitions,inputs,outputs,version)),base));
}
export function savePersonalTool(tool:PersonalTool,installed:PersonalTool[]){
  if(installed.some(t=>sameLibrary(t.library,tool.library)))throw new Error('此版本已安装');
  checkPersonalName(tool.library.alias);
  storeInstallation({catalog:emptyCatalog,added:[tool]});
  return tool;
}

// A removed import can still be referenced by objects in the drawing.
export function missingTools(installed:readonly PersonalTool[],imports:readonly LibraryImport[],definitions:readonly Definition[],waiting:readonly PersonalTool[]=[]){
  const available=[...libraries,...waiting.map(t=>t.library),...installed.map(t=>t.library)];
  const missing=new Map<string,{library:LibraryImport;objects:string[]}>();
  function track(library:LibraryImport,name?:string){
    if(available.some(lib=>sameLibrary(lib,library)))return;
    const id=library.package+'@'+library.version;
    if(!missing.has(id))missing.set(id,{library,objects:[]});
    if(name)missing.get(id)!.objects.push(name);
  }
  for(const lib of imports)track(lib);
  for(const {name,tool} of definitions)track({package:tool.package,version:tool.version,alias:tool.name},name);
  if(waiting.length){
    for(const dep of drawingDependencies([...installed,...waiting],imports,definitions)){
      if(!dep.tool&&!dep.direct)track(dep.library);
    }
  }
  return [...missing.values()];
}
export function verifyRequestedTool(tool:PersonalTool|undefined,wanted?:LibraryImport){
  if(wanted&&(!tool||!sameLibrary(tool.library,wanted)))throw new Error('文件与所需工具不符, 请安装 '+wanted.alias+'@'+wanted.version+' ('+wanted.package.slice(-10)+')');
}
