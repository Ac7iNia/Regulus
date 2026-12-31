import type {ConstructionDefinition,LibraryImport,ToolReference} from '@projective3d/contracts';
import {verifiedToolData,type PersonalTool} from './personal.ts';

const format='projective3d.tools.v1';
const prefix='projective3d.personal.';
const maxTools=128;
export const maxBundleBytes=8*1024*1024;
type Reference=Pick<LibraryImport,'package'|'version'>;
const key=(ref:Reference)=>JSON.stringify([ref.package,ref.version]);

export function personalDependencies(tool:PersonalTool){
  const refs=new Map<string,ToolReference>();
  for(const {tool:ref} of tool.nodes)if(ref.package.startsWith(prefix))refs.set(key(ref),ref);
  return [...refs.values()];
}

export interface DependencyEntry {
  library:LibraryImport;
  tool?:PersonalTool;
  direct:boolean;
  objects:string[];
  parents:LibraryImport[];
  alias?:string;
}

// Include imports with no instances and instances whose import has been removed.
// A drawing's aliases, object names and IDs never enter the shared bundle.
export function drawingDependencies(tools:readonly PersonalTool[],imports:readonly LibraryImport[],definitions:readonly ConstructionDefinition[]){
  const installed=new Map(tools.map(t=>[key(t.library),t]));
  const entries=new Map<string,DependencyEntry>();
  function entry(library:LibraryImport){
    const id=key(library);
    const tool=installed.get(id);
    if(!entries.has(id))entries.set(id,{library:tool?.library??library,tool,direct:false,objects:[],parents:[]});
    return entries.get(id)!;
  }
  for(const lib of imports)if(lib.package.startsWith(prefix)){
    const item=entry(lib);
    item.direct=true;item.alias=lib.alias;
  }
  for(const {tool,name} of definitions)if(tool.package.startsWith(prefix)){
    const item=entry({package:tool.package,version:tool.version,alias:tool.name});
    item.direct=true;item.objects.push(name);
  }
  // Map iteration also visits newly discovered inner packages exactly once.
  for(const item of entries.values())if(item.tool){
    for(const dep of personalDependencies(item.tool)){
      entry({package:dep.package,version:dep.version,alias:dep.name}).parents.push(item.library);
    }
  }
  return [...entries.values()];
}

export function encodeToolBundle(entries:readonly DependencyEntry[]){
  if(!entries.length)throw new Error('绘图中没有个人工具');
  if(entries.length>maxTools)throw new Error('每个工具包最多包含 128 个工具');
  if(entries.some(e=>!e.tool))throw new Error('请先补齐绘图所需工具库');
  const roots=entries.filter(e=>e.direct).map(({library:{package:id,version}})=>({package:id,version}));
  const source=JSON.stringify({format,roots,tools:entries.map(e=>e.tool)});
  checkSize([source]);
  return source;
}

function checkSize(files:readonly string[]){
  if(!files.length||files.length>maxTools)throw new Error('请选择 1 至 128 个工具文件');
  const encoder=new TextEncoder();
  let total=0;
  for(const source of files){
    if(source.length>maxBundleBytes||(total+=encoder.encode(source).length)>maxBundleBytes)
      throw new Error('工具文件合计上限为 8 MB');
  }
}

// A bundle must contain the complete closure of the declared roots, even
// when the receiving browser happens to have a missing package installed.
function checkRoots(roots:Reference[],tools:PersonalTool[]){
  if(!Array.isArray(roots)||!roots.length||roots.length>maxTools||
    roots.some(r=>typeof r?.package!=='string'||typeof r.version!=='string'||!r.package.startsWith(prefix)))
    throw new Error('工具包的直接依赖清单无效');
  const entries=drawingDependencies(tools,roots.map(r=>({...r,alias:r.package.slice(-10)})),[]);
  if(entries.some(e=>!e.tool))throw new Error('工具包缺少指定版本的依赖');
  if(entries.length!==new Set(tools.map(t=>key(t.library))).size)throw new Error('工具包中含有清单以外的工具');
}

export async function readToolFiles(files:readonly string[]){
  checkSize(files);
  const unique=new Map<string,PersonalTool>();
  let count=0;
  for(const source of files){
    const data=JSON.parse(source);
    const bundled=data?.format===format;
    const parts=bundled?data.tools:[data];
    if(!Array.isArray(parts)||!parts.length||(count+=parts.length)>maxTools)
      throw new Error('一次可读取 1 至 128 个工具');
    const tools:PersonalTool[]=[];
    for(const part of parts){
      // Verify every copy before deduplication, including already installed IDs.
      const tool=await verifiedToolData(bundled?JSON.stringify(part):source);
      unique.set(key(tool.library),tool);
      tools.push(tool);
    }
    if(bundled)checkRoots(data.roots,tools);
  }
  return [...unique.values()];
}
