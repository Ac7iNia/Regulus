import type {KernelPort} from '@projective3d/contracts';
import {drawingDependencies,encodeToolBundle,readToolFiles,type PersonalTool} from '@projective3d/document';
import {compileGgb,type GeogebraIssue} from './geogebra.ts';
import {ggbToolLibrary,type GgbTag} from './geogebraFile.ts';
import {decimal} from './ggbSlider.ts';
import {stageGeogebra} from './ggbStage.ts';
import {preparePersonalTool} from './personalTools.ts';
import {checkPersonalName,createMetadataRegistry,libraries} from './toolkit.ts';

export type GgbToolExtraction={
  bundle?:string;
  tools:{name:string;alias:string;inputs:number;outputs:number}[];
  issues:GeogebraIssue[];
  scripts:boolean;
};

function section(tag:GgbTag,name:string){
  const matches=tag.children.filter(t=>t.name===name);
  if(matches.length!==1)throw new Error('工具缺少或重复 '+name);
  return matches[0];
}
function signature(tag:GgbTag,name:string){
  const {attrs}=section(tag,name),keys=Object.keys(attrs);
  if(!keys.length||keys.length>32)throw new Error('工具须有 1 至 32 个输入和 1 至 32 个输出');
  const labels=keys.map((_,i)=>attrs['a'+i]);
  if(labels.some(s=>!s)||new Set(labels).size!==labels.length)throw new Error('工具参数槽缺失或重复');
  return labels;
}

// A 3D line's demonstration value is an affine origin and an ideal direction.
// The self-contained call below is reduced to just a line slot on extraction.
function sampleLine(element:GgbTag,occupied:Set<string>):GgbTag[]{
  const coords=section(element,'coords').attrs;
  if(decimal(coords.ow)==='0'||decimal(coords.vw)!=='0')throw new Error('三维直线示范方向或原点无效');
  function point(prefix:string):GgbTag{
    let index=1;
    while(occupied.has('GgbSample'+index))index++;
    const label='GgbSample'+index;
    occupied.add(label);
    const attrs=Object.fromEntries([...'xyzw'].map(k=>[k,decimal(coords[prefix+k])]));
    return {name:'element',attrs:{type:'point3d',label},children:[{name:'coords',attrs,children:[]}]};
  }
  const origin=point('o'),direction=point('v');
  return [origin,direction,{name:'command',attrs:{name:'Line'},children:[
    {name:'input',attrs:{a0:origin.attrs.label,a1:direction.attrs.label},children:[]},
    {name:'output',attrs:{a0:element.attrs.label},children:[]}
  ]}];
}

// Build a single isolated invocation. The formal inputs supply the test values;
// extractTool replaces their definitions with typed argument slots. Output
// elements may guide branch selection but must never supply independent values.
function invocation(macro:GgbTag){
  const inputs=signature(macro,'macroInput'),outputs=signature(macro,'macroOutput');
  const body=section(macro,'construction').children;
  const tags:GgbTag[]=[];
  const occupied=new Set([...inputs,...outputs]);
  for(const label of [...inputs,...outputs]){
    const elements=body.filter(t=>t.name==='element'&&t.attrs.label===label);
    if(elements.length>1||!elements.length&&inputs.includes(label))throw new Error('工具参数缺少唯一的类型声明');
    if(inputs.includes(label)&&elements[0].attrs.type==='line3d')tags.push(...sampleLine(elements[0],occupied));
    if(elements.length)tags.push(elements[0]);
  }
  tags.push({name:'command',attrs:{name:macro.attrs.cmdName},children:[
    {...section(macro,'macroInput'),name:'input'},{...section(macro,'macroOutput'),name:'output'}
  ]});
  return {tags,inputs,outputs};
}

function toolAlias(name:string,taken:Set<string>){
  try{
    checkPersonalName(name);
    return name;
  }catch{
    // Keep Unicode in the presentation. Derive a portable ASCII command that
    // does not depend on the order in which unrelated macros were exported.
    const base=('GgbTool_'+[...name].map(c=>c.codePointAt(0)!.toString(16)).join('_')).slice(0,36);
    let alias=base,index=1;
    while(taken.has(alias))alias=base+'_'+index++;
    taken.add(alias);
    return alias;
  }
}

/** Produce a verified, self-contained .rgltools file. No installation, imports
 * into the current drawing, or access to installed personal libraries. */
export async function extractGgbTools(bytes:Uint8Array,kernel:KernelPort):Promise<GgbToolExtraction>{
  const {macros,scripts}=await ggbToolLibrary(bytes);
  if(macros.length>128)throw new Error('每个工具包最多包含 128 个工具');
  const result:GgbToolExtraction={tools:[],issues:[],scripts};
  const tools:PersonalTool[]=[],registry=createMetadataRegistry();
  const taken=new Set(macros.map(m=>m.attrs.cmdName));
  const deadline=performance.now()+12000;
  for(const macro of macros){
    if(performance.now()>deadline)throw new Error('工具提取超时');
    const command=macro.attrs.cmdName;
    const name=(macro.attrs.toolName?.trim()||command||'未命名工具').slice(0,48);
    try{
      if(!command||command.length>128)throw new Error('工具命令缺失或过长');
      const {tags,inputs,outputs}=invocation(macro);
      const {plan,items,issues}=compileGgb(tags,macros);
      if(issues.length)throw new Error(issues[0].reason);
      const reply=stageGeogebra({program:'ggb-tools',toolExtraction:true,revision:0,definitions:[],imports:libraries,
        personal:[],lines:[],importMode:'ggb'},plan,kernel);
      if('error' in reply)throw new Error(reply.error.message);
      if(reply.ggbIssues?.length)throw new Error(reply.ggbIssues[0].reason);
      // A fresh staging document uses random IDs. Canonicalize private node
      // names before digesting so the same tool exports identically each time.
      const definitions=reply.changes.map((d,i)=>d.internal?{...d,name:'$local'+i}:d);
      const ids=new Map(definitions.map(d=>[d.name,d.id]));
      const labels=new Map(items.map(i=>[i.originalLabel??i.label,i.label]));
      function id(source:string){
        const key=labels.get(source),value=key&&ids.get(key);
        if(!value)throw new Error('工具参数或输出未能还原');
        return value;
      }
      const alias=toolAlias(command,taken);
      const tool=await preparePersonalTool(alias,definitions,inputs.map(id),outputs.map(id),'1.0.0',registry);
      tools.push({...tool,presentation:{name}});
      result.tools.push({name,alias,inputs:inputs.length,outputs:outputs.length});
    }catch(error){
      result.issues.push({label:name,reason:error instanceof Error?error.message.slice(0,200):'工具无法提取'});
    }
  }
  if(tools.length){
    const bundle=encodeToolBundle(drawingDependencies(tools,tools.map(t=>t.library),[]));
    await readToolFiles([bundle]);
    result.bundle=bundle;
  }
  return result;
}
