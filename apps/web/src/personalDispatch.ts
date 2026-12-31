import type {LibraryImport,ObjectKind} from '@projective3d/contracts';
import type {PersonalTool} from '@projective3d/document';
import {compatibleKind,sameLibrary} from '@projective3d/library';

export type PersonalChoice={
  tool:PersonalTool;alias:string;
  overloads?:PersonalTool[];
  parent?:string;
};
type Input={kind:ObjectKind};

// A tool with a line argument already accepts segments. Don't allow ambiguity
// to depend on the installation order of the packages.
function overlapping(a:PersonalTool,b:PersonalTool){
  return a.args.length===b.args.length&&a.args.every(({kind},i)=>
    compatibleKind(kind,b.args[i].kind)||compatibleKind(b.args[i].kind,kind));
}
export function validateOverload(tool:PersonalTool,installed:readonly PersonalTool[]){
  const parent=tool.presentation?.overload;
  if(!parent)return;
  const main=installed.find(t=>t.library.package===parent);
  if(!main||parent===tool.library.package||main.presentation?.overload)throw new Error('请选择一个已安装的独立工具作为主入口');
  const others=installed.filter(t=>t.library.package!==tool.library.package);
  if(others.some(t=>t.presentation?.overload===tool.library.package))throw new Error('请先解除其他工具与当前工具的合并关联');
  if([main,...others.filter(t=>t.presentation?.overload===parent)].some(t=>overlapping(tool,t)))
    throw new Error('输入参数的数量或类型与已有分支重叠, 无法自动区分');
}

// Only explicit imports take part. Every package keeps its direct alias for
// unambiguous calls, including when its main tool is absent in this drawing.
export function personalChoices(tools:readonly PersonalTool[],imports:readonly LibraryImport[]=[]):PersonalChoice[]{
  const items:PersonalChoice[]=imports.flatMap(entry=>{
    const tool=tools.find(t=>sameLibrary(t.library,entry));
    return tool?[{tool,alias:entry.alias}]:[];
  });
  const byId=new Map(items.map(item=>[item.tool.library.package,item]));
  for(const branch of items){
    const parent=branch.tool.presentation?.overload;
    const main=parent&&byId.get(parent);
    if(!main||main.tool.presentation?.overload||overlapping(main.tool,branch.tool))continue;
    // Independently shared files can claim the same signature. Leave every
    // conflicting branch directly accessible instead of guessing a winner.
    if(items.some(c=>c!==branch&&c.tool.presentation?.overload===parent&&overlapping(c.tool,branch.tool)))continue;
    branch.parent=main.alias;
    (main.overloads??=[]).push(branch.tool);
  }
  return items;
}

const spatial=new Set(['sphere','quadric','tetrahedron','surface','plane']);
export function variants(choice:PersonalChoice,planar=false){
  const tools=[choice.tool,...choice.overloads??[]];
  return planar?tools.filter(t=>!t.args.some(a=>spatial.has(a.kind))):tools;
}

export function candidates(choice:PersonalChoice,inputs:readonly Input[],planar=false){
  return variants(choice,planar).filter(t=>inputs.length<=t.args.length&&inputs.every((d,i)=>compatibleKind(d.kind,t.args[i].kind)));
}
export function matchingTool(choice:PersonalChoice,inputs:readonly Input[],planar=false){
  return candidates(choice,inputs,planar).find(t=>t.args.length===inputs.length);
}
export function nextKinds(choice:PersonalChoice,inputs:readonly Input[],planar=false){
  return [...new Set(candidates(choice,inputs,planar).flatMap(t=>t.args.slice(inputs.length,inputs.length+1).map(a=>a.kind)))];
}
