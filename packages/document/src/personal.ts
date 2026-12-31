import type {ConstructionDefinition as Definition,ConstructionResult,GeometryValue,LibraryImport,ObjectKind,ToolSpecification} from '@projective3d/contracts';
import {DependencyGraph} from '@projective3d/graph';
import {rangePoint,remapRangePoint} from './bounds.ts';
import {compatibleKind,sameLibrary,type ConstructionRegistry} from '@projective3d/library';
import {decodeDrawing,encodeDrawing} from './persistence.ts';

export interface PersonalTool {
  format:'projective3d.tool.v1'|'projective3d.tool.v2';
  library:LibraryImport;
  args:{name:string;kind:ObjectKind}[];
  nodes:Definition[];
  outputs:string[];
  presentation?:ToolPresentation;
}

// Display settings travel with a tool file, but neither alter the construction
// nor invalidate references in drawings and nested tools.
export type ToolPresentation={
  name?:string;description?:string;group?:string;overload?:string;
  // Integer coordinate pairs in a 240 x 240 square. No imported SVG or HTML.
  strokes?:number[][];
  strokeStyles?:{color?:string;width:number}[];
};

export function toolPresentation(input:ToolPresentation|undefined):ToolPresentation|undefined{
  if(input===undefined)return;
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('工具显示设置无效');
  const result:ToolPresentation={};
  for(const key of ['name','description','group'] as const){
    const value=input[key];
    if(value===undefined)continue;
    if(typeof value!=='string'||value.length>({name:48,description:480,group:24})[key])throw new Error('工具名称, 说明或分组过长');
    if(value.trim())result[key]=value.trim();
  }
  if(result.group&&!/^[\p{L}\p{N} _-]+$/u.test(result.group))throw new Error('分组名可用文字, 数字, 空格, 下划线和短横线');
  if(input.overload!==undefined){
    if(typeof input.overload!=='string'||!/^projective3d\.personal\.[a-f0-9]{64}$/.test(input.overload))throw new Error('重载工具标识无效');
    result.overload=input.overload;
  }
  const strokes=input.strokes;
  if(strokes!==undefined){
    if(!Array.isArray(strokes)||strokes.length>64||strokes.some(line=>!Array.isArray(line)||line.length<2||
        line.length>1024||line.length%2||line.some(n=>!Number.isInteger(n)||n<0||n>240)))throw new Error('手绘图标的笔画无效或过多');
    if(strokes.length)result.strokes=strokes;
  }
  if(input.strokeStyles!==undefined){
    if(!Array.isArray(input.strokeStyles)||input.strokeStyles.length!==(strokes?.length??0))throw new Error('笔画和样式数量不一致');
    if(input.strokeStyles.length)result.strokeStyles=input.strokeStyles.map(style=>{
      if(!style||!Number.isInteger(style.width)||style.width<1||style.width>5||
        style.color!==undefined&&(typeof style.color!=='string'||!/^#[\da-f]{6}$/i.test(style.color)))throw new Error('图标笔画的颜色或粗细无效');
      return style.color?{color:style.color,width:style.width}:{width:style.width};
    });
  }
  return Object.keys(result).length?result:undefined;
}

const prefix='projective3d.personal.';
const versionPattern=/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
function unique(ids:readonly string[]){
  if(!ids.length||new Set(ids).size!==ids.length)throw new Error('请指定非空且不重复的对象列表');
}
export function extractTool(alias:string,definitions:readonly Definition[],inputs:string[],outputs:string[],version='1.0.0'):PersonalTool{
  if(!versionPattern.test(version))throw new Error('请使用三段数字版本号, 例如 1.0.0');
  if(!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(alias))throw new Error('工具名请用英文字母开头, 可以包含数字和下划线');
  unique(inputs);unique(outputs);
  const graph=new DependencyGraph(definitions),byId=new Map(definitions.map(d=>[d.id,d]));
  if([...inputs,...outputs].some(id=>!byId.has(id)||byId.get(id)?.internal))throw new Error('找不到指定对象');
  if(outputs.some(id=>inputs.includes(id)))throw new Error('输入和输出不能是同一对象');
  const needed=new Set(outputs),used=new Set<string>();
  for(const id of needed){
    if(inputs.includes(id)){used.add(id);continue;}
    const d=byId.get(id)!;
    if(!d.inputs.length&&!d.internal)throw new Error('还需声明输入 '+d.name);
    for(const p of d.inputs)needed.add(p);
  }
  const unused=inputs.find(id=>!used.has(id));
  if(unused)throw new Error('输出未使用输入 '+byId.get(unused)!.name);
  const ordered=graph.order.filter(id=>needed.has(id)&&!used.has(id));
  if(ordered.length>256||inputs.length>32||outputs.length>32)throw new Error('工具超出 32 个输入, 32 个输出或 256 步的上限');
  const ids=new Map([...inputs,...ordered].map((id,i)=>[id,String(i)]));
  const args=inputs.map(id=>{const {name,kind}=byId.get(id)!;return {name,kind};});
  const nodes=ordered.map(id=>{
    const d=byId.get(id)!;
    // Region and label IDs belong to the source drawing, outside the tool's input DAG.
    const node={...remapRangePoint(d),id:ids.get(id)!,inputs:d.inputs.map(key=>ids.get(key)!)};
    if(d.appearance?.regionClips||d.appearance?.planeLabels){
      const {regionClips:_,planeLabels:_labels,...style}=d.appearance;
      node.appearance=style;
    }
    return node;
  });
  const library={package:prefix+crypto.randomUUID(),version,alias};
  const format=nodes.some(n=>n.tool.package.startsWith(prefix))?'projective3d.tool.v2':'projective3d.tool.v1';
  return structuredClone({format,args,nodes,library,outputs:outputs.map(id=>ids.get(id)!)});
}

// Files contain data only. All steps resolve to installed, versioned specifications.
function parseToolData(source:string):PersonalTool{
  if(source.length>1024*1024||new TextEncoder().encode(source).length>1024*1024)throw new Error('工具文件上限为 1 MB');
  const t=JSON.parse(source) as PersonalTool;
  const l=t?.library;
  if(!['projective3d.tool.v1','projective3d.tool.v2'].includes(t?.format)||!l||!/^projective3d\.personal\.(?:[a-f0-9-]{36}|[a-f0-9]{64})$/.test(l.package)||
    typeof l.version!=='string'||!versionPattern.test(l.version)||!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(l.alias)||!Array.isArray(t.args)||!t.args.length||
    t.args.length>32||!Array.isArray(t.outputs)||t.outputs.length>32||!Array.isArray(t.nodes)||t.nodes.length>256)
    throw new Error('个人工具格式或版本无效');
  const args=t.args.map(({name,kind},i)=>({
    id:String(i),name,kind,tool:{package:'argument',version:'1',name:'input'},parameters:{},inputs:[]
  }));
  const drawing=decodeDrawing(encodeDrawing([...args,...t.nodes],[l]));
  // Drawings migrate bundled modules on load. A shared tool must retain the
  // exact package names covered by its digest, including inside nested calls.
  // Resolve those names in the registry only after validating the package.
  const nodes=drawing.definitions.slice(t.args.length).map((node,i)=>{
    if(node.appearance?.regionClips||rangePoint(node)!==undefined)throw new Error('个人工具不能引用绘图裁剪对象');
    if(node.appearance?.planeLabels)throw new Error('个人工具不能引用绘图标签布局');
    const original=t.nodes[i].tool.package;
    return original===node.tool.package?node:{...node,tool:{...node.tool,package:original}};
  });
  if(drawing.definitions.some((d,i)=>d.id!==String(i))||new Set(drawing.definitions.map(d=>d.name)).size!==drawing.definitions.length)
    throw new Error('工具内对象编号或名称重复');
  for(const d of nodes){
    if(!d.inputs.length&&!d.internal||d.inputs.some(i=>!Number.isInteger(+i)||+i>=+d.id))throw new Error('工具含有未声明的输入或循环');
    if(d.tool.package===l.package)throw new Error('工具不能引用自身');
    if(d.tool.package.startsWith(prefix)&&t.format!=='projective3d.tool.v2')throw new Error('嵌套工具需要 v2 格式');
  }
  new DependencyGraph(drawing.definitions);
  unique(t.outputs);
  const used=new Set(t.outputs);
  for(const id of used){
    const d=drawing.definitions[Number(id)];
    if(!d||d.id!==id||t.outputs.includes(id)&&(Number(id)<args.length||d.internal))throw new Error('工具输出不存在或与输入相同');
    for(const i of d.inputs)used.add(i);
  }
  if(used.size!==drawing.definitions.length)throw new Error('工具含有多余的输入或步骤');
  const presentation=toolPresentation(t.presentation);
  return {format:t.format,library:drawing.imports[0],args:args.map(({name,kind})=>({name,kind})),nodes,outputs:t.outputs,...presentation&&{presentation}};
}
export function readTool(source:string,base:ConstructionRegistry):PersonalTool{
  const tool=parseToolData(source);
  compileSteps(base,tool);
  return tool;
}
// The digest identifies the versioned construction, not authorship or presentation.
export async function identifyTool(tool:PersonalTool):Promise<PersonalTool>{
  const library={...tool.library,package:''};
  const data=new TextEncoder().encode(JSON.stringify({...tool,library,presentation:undefined}));
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  const digest=Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
  return {...tool,library:{...library,package:prefix+digest}};
}
// Check file integrity before all dependencies arrive.
// Type checking and resolution are still mandatory before registration.
export async function verifiedToolData(source:string){
  const t=parseToolData(source);
  if((await identifyTool(t)).library.package!==t.library.package)throw new Error('工具内容与标识不符, 请使用原版本');
  return t;
}

export async function toolFromFile(source:string,base:ConstructionRegistry){
  const t=await verifiedToolData(source);
  compileSteps(base,t);
  return t;
}

const resultName=(t:PersonalTool,i:number)=>t.library.alias+(t.outputs.length===1?'':'_'+(i+1));
const output=(t:PersonalTool,i:number)=>t.nodes[Number(t.outputs[i])-t.args.length];

export function outputReference(tool:PersonalTool,index:number):Definition['tool']{
  return {package:tool.library.package,version:tool.library.version,name:resultName(tool,index)};
}

export function personalOutput(tool:PersonalTool,reference:Definition['tool']){
  if(!sameLibrary(reference,tool.library))return;
  const index=tool.outputs.findIndex((_,i)=>resultName(tool,i)===reference.name);
  if(index>=0)return output(tool,index);
}

// Count the actual inner calls per output. A short DAG with repeated
// subtools can otherwise expand far beyond the 256 local nodes.
const costs=new WeakMap<ToolSpecification,{depth:number;calls:number}>();
export const maxToolDepth=8;
function compileSteps(registry:ConstructionRegistry,t:PersonalTool){
  const args=t.args.map(({name,kind},i)=>({
    id:String(i),name,kind,tool:{package:'argument',version:'1',name:'input'},parameters:{},inputs:[]
  }));
  registry.validate([...args,...t.nodes]);
  const resolved=t.nodes.map(node=>{
    const spec=registry.installedTool(node.tool);
    if(!spec)throw new Error('请安装 '+node.tool.name+' 的 '+node.tool.version+' 版 ('+node.tool.package.slice(-10)+')');
    return {node,spec};
  });
  let total=0;
  return t.outputs.map(id=>{
    const needed=new Set([id]);
    for(const key of needed){
      const step=t.nodes[Number(key)-t.args.length];
      if(step)for(const ref of step.inputs)needed.add(ref);
    }
    const steps=resolved.filter(({node})=>needed.has(node.id));
    let calls=0,depth=1;
    for(const {spec} of steps){
      const child=costs.get(spec);
      if(child)depth=Math.max(depth,1+child.depth);
      calls+=child?.calls??1;
    }
    total+=calls;
    if(t.format==='projective3d.tool.v2'&&(depth>maxToolDepth||calls>512||total>4096))
      throw new Error('嵌套工具超出 8 层, 单个输出 512 步或全部输出 4096 步的上限');
    return {id,steps,depth,calls};
  });
}

export function installTool(registry:ConstructionRegistry,t:PersonalTool){
  const compiled=compileSteps(registry,t);
  if(t.outputs.some((_,i)=>registry.installedTool(outputReference(t,i))))throw new Error('工具限定名重复');
  compiled.forEach(({id,steps,depth,calls},index)=>{
    const target=output(t,index);
    const specification:ToolSpecification={
      reference:outputReference(t,index),
      output:target.kind,inputs:t.args.map(a=>a.kind),domain:'Composition of versioned constructions',
      degeneracy:'Propagate each required step',guarantee:'dynamic-expression',acceptsPreview:true,
      evaluate(call,inputs,kernel){
        // Each invocation has private slot storage. No source-drawing ID is dereferenced.
        const values=new Map<string,GeometryValue>(inputs.map((v,i)=>[String(i),v]));
        for(const {node,spec} of steps){
          const deps=node.inputs.map((x,i)=>{
            const key=node.parameters.inputMembers?.[i],value=values.get(x)!;
            return key?registry.projectMember(value,key,kernel):value;
          });
          if(!spec.acceptsPreview&&deps.some(v=>v.approximate))return {status:'unsupported',reason:node.name+' 需要精确输入'};
          const slot=(x:string)=>call.id+'/'+x;
          const d:Definition={...node,id:slot(node.id),inputs:node.inputs.map(slot),
            ...(node.id===id?{appearance:call.appearance,parameters:{...node.parameters,extent:call.parameters.extent??node.parameters.extent}}:{})};
          const result:ConstructionResult=spec.evaluate(d,deps,kernel);
          if(result.status!=='valid')return {...result,reason:node.name+' 无法求值, '+result.reason};
          if(node.id===id)return result;
          values.set(node.id,result.value);
        }
        return {status:'invalid',reason:'工具缺少输出'};
      }
    };
    costs.set(specification,{depth,calls});
    registry.register(specification);
  });
}
export function callTool(t:PersonalTool,inputs:readonly Definition[],existing:readonly Definition[],imports:readonly LibraryImport[],name?:string){
  if(!imports.some(l=>sameLibrary(t.library,l)))throw new Error('请先导入 '+t.library.alias);
  if(inputs.length!==t.args.length||inputs.some((d,i)=>!compatibleKind(d.kind,t.args[i].kind)))throw new Error('工具输入数量或类型不匹配');
  if(name&&t.outputs.length!==1)throw new Error('多个输出请直接调用工具, 不指定单个名称');
  const names=new Set(existing.map(d=>d.name));
  return t.outputs.map((_,i):Definition=>{
    const target=output(t,i);
    let next=name??target.name;
    if(name&&names.has(name))throw new Error('对象名称已使用');
    let suffix=1;
    while(names.has(next))next=target.name+'_'+suffix++;
    names.add(next);
    // List element kind is part of the object's identity in expressions and
    // undo history. A call has no inline expression or private input signature.
    const element=target.kind==='list'&&target.parameters.scalars?.[1];
    return {id:crypto.randomUUID(),name:next,kind:target.kind,
      inputs:inputs.map(d=>d.id),parameters:element?{scalars:['_',element]}:target.parameters.extent?{extent:target.parameters.extent}:{},
      tool:outputReference(t,i),appearance:target.appearance};
  });
}
