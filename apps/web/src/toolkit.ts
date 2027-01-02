import {centerPicker,specialPicker,isTetraLocus} from './toolShelf.ts';
import {curveCandidates,curveDescriptor} from './curveTools.ts';
import {polarities} from './polarity.ts';
import {matchingTool,personalChoices} from './personalDispatch.ts';
import {expandMemberWildcards} from './memberWildcards.ts';
import {newReference} from '@projective3d/basic/reference-tetrahedron';
import {callTool,type PersonalTool} from '@projective3d/document';
import {nativePartKey,type ConstructionDefinition,type LibraryImport} from '@projective3d/contracts';
import * as basic from '@projective3d/basic';
import {frameAliases,sameLibrary} from '@projective3d/library';

import {vertexCommand,type Family,tetrahedronTools} from '@projective3d/basic/tetrahedron';

export const libraries=[basic.BASIC_IMPORT];
// Old calls and ordinary point picking still use the registered definitions.
const hiddenCubicTools=new Set(['CubicPoint','CubicPointPair','CubicQuadric']);
export const tools=basic.tools.filter(t=>!hiddenCubicTools.has(t.id));
const specialTool:basic.ToolDescriptor={...specialPicker,command:specialPicker.id,group:'polyhedron',kind:'tetrahedron',inputs:['point','point','point'],fields:['类型']};
export const descriptor=(id:string)=>id===specialPicker.id?specialTool:curveDescriptor(id)??basic.descriptor(id);
// The unnumbered picker resolves to one of the original named tools only on confirmation.
export const tetraCenters=tetrahedronTools.filter(t=>t.group==='tetrahedron'&&t.kind==='point'&&
  (t.inputs.length===1&&t.inputs[0]==='tetrahedron'||t.inputs.length===4&&t.inputs.every(k=>k==='point')));
const tetraFeatures=[...tetraCenters,...tetrahedronTools.filter(t=>isTetraLocus(t.command)&&t.inputs[0]==='isoconjugation')];
export function toolCandidates(id:string){
  // Pick the ordinary carrier before the more general Lie input type.
  if(id==='FlipSphere')return ['OrientSphere','OrientPlane','FlipSphere'].map(key=>basic.descriptor(key)!);
  if(id==='SphereSeries')return [...basic.toolCandidates(id),basic.descriptor('OppositeSphereSeries')!];
  if(id===specialPicker.id)return [specialTool];
  if(id==='Polarity')return polarities;
  if(id==='IdealPoint')return [...basic.toolCandidates(id),...basic.toolCandidates('CubicIdealPoint')];
  if(id===centerPicker.id)return tetraFeatures;
  return curveCandidates(id)??basic.toolCandidates(id);
}
export const hasLibrary=(imports:readonly LibraryImport[]|undefined,library:LibraryImport)=>!!imports?.some(i=>sameLibrary(i,library));
export const createMetadataRegistry=basic.createMetadataRegistry;
export const createRegistry=basic.createBasicRegistry;
export const buildDefinition=(id:string,inputs:readonly ConstructionDefinition[],scalars:readonly string[],existing:readonly ConstructionDefinition[],name?:string,frameId?:string)=>
  basic.buildDefinition(id,inputs,scalars,existing,name,undefined,frameId);
export function buildBranches(tool:string,inputs:readonly ConstructionDefinition[],index:string,withTetrahedron:boolean,existing:readonly ConstructionDefinition[],frameId?:string,naming?:basic.CorrespondenceNaming){
  const definitions=basic.buildDefinition(tool,inputs,index?[index]:[],existing,undefined,undefined,frameId,naming);
  if(withTetrahedron&&!index){
    const vertices=[...definitions];
    if(descriptor(tool)?.command==='FarPoint'){
      // Inputs may have been picked in either order. The stored order ends in P.
      vertices.unshift(inputs.find(d=>d.id===definitions[0].inputs.at(-1))!);
    }
    definitions.push(...buildDefinition('Tetrahedron',vertices,[],[...existing,...definitions],undefined,frameId));
  }
  return definitions;
}
export const parseCommand=(source:string,definitions:readonly ConstructionDefinition[],imports:readonly LibraryImport[],frameId?:string)=>
  basic.parseCommand(source,definitions,imports,undefined,frameId);

const reservedNames=new Set(['twistedcubic',...libraries.map(lib=>lib.alias),...tools.flatMap(t=>[t.id,t.command]),
  'Transform','WorldTransform','BaryTransform','WorldProjectiveMap','WorldSemilinearMap','WorldCorrelation','WorldConjugateCorrelation','WorldHermitianPolarity',
  'WorldMatrix','BaryMatrix','WorldPlucker','BaryPlucker','Determinant','Measure','Volume','Intersections','Detach','del','import','pi','e','x','y','z','w','sqrt','sin','cos','tan','exp','log','ln','abs'
].map(n=>n.toLowerCase()));
export function checkPersonalName(name:string){
  if(!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name))throw new Error('名称须以英文字母开头, 最多 40 个字母, 数字或下划线');
  if(reservedNames.has(name.toLowerCase()))throw new Error('名称已被使用或保留');
}
export function importPersonal(tool:PersonalTool,imports:readonly LibraryImport[],alias=tool.library.alias){
  checkPersonalName(alias);
  const rest=imports.filter(l=>!sameLibrary(l,tool.library));
  if(rest.some(l=>l.alias===alias))throw new Error('库别名已使用, 请指定其他别名');
  return [...rest,{...tool.library,alias}];
}
export function suggestedAlias(tool:PersonalTool,imports:readonly LibraryImport[]){
  const {alias,version}=tool.library;
  const existing=imports.find(l=>sameLibrary(l,tool.library));
  if(existing)return existing.alias;
  if(!imports.some(l=>l.alias===alias))return alias;
  const suffix='_'+version.replaceAll('.','_');
  let n=1;
  for(;;){
    const end=suffix+(n===1?'':'_'+n);
    const candidate=alias.slice(0,40-end.length)+end;
    if(!imports.some(l=>l.alias===candidate))return candidate;
    n++;
  }
}

function personalCall(source:string,definitions:readonly ConstructionDefinition[],imports:readonly LibraryImport[],personal:readonly PersonalTool[],frameId?:string){
  const call=/^(?:([\p{L}_][\p{L}\p{N}_]*)\s*=\s*)?([A-Za-z]\w*)\s*\((.*)\)$/u.exec(source);
  const entry=call&&imports.find(l=>l.alias===call[2]&&l.package.startsWith('projective3d.personal.'));
  const custom=entry&&personal.find(t=>sameLibrary(t.library,entry));
  if(entry&&!custom)throw new Error('请安装 '+entry.alias+'@'+entry.version+' ('+entry.package.slice(-10)+')');
  if(call&&!custom&&personal.some(t=>t.library.alias===call[2]))throw new Error('请先导入 '+call[2]+' 或使用当前别名');
  if(custom&&call){
    const aliases=frameAliases(definitions,definitions.find(d=>d.id===frameId));
    const binding=call[3].includes('.')?basic.bindMembers(call[3],definitions,frameId):undefined;
    const inputs=basic.splitArguments(binding?.rewritten??call[3]).map(name=>{
      if(/^Bary(?:Matrix|Plucker)\s*\(/i.test(name))throw new Error('请先创建具名重心矩阵, 再作为个人工具输入');
      const d=(binding?.definitions??definitions).find(x=>!x.internal&&x.name===name)??aliases.get(name);
      if(!d)throw new Error('找不到输入 '+name);
      return d;
    });
    const choice=personalChoices(personal,imports).find(c=>c.tool===custom)!;
    const selected=matchingTool(choice,inputs);
    if(!selected)throw new Error('工具输入数量或类型不匹配');
    const outputs=callTool(selected,inputs,definitions,imports,call[1]);
    return {definitions:binding?outputs.map(binding.restore):outputs};
  }
}

function polygonSize(d:ConstructionDefinition){
  if(d.tool.name==='Polygon')return d.inputs.length;
  if(d.tool.name==='FacePolygon')return 3;
  if(d.tool.name==='PentahedronRegion')return d.parameters.indices?.length;
}

// Document operations share the ordinary tool grammar. A replacement keeps
// its old identity and never creates hidden siblings or overwrites by name.
export function parseAction(text:string,definitions:readonly ConstructionDefinition[],imports:readonly LibraryImport[],frameId?:string,personal:readonly PersonalTool[]=[]):
  ReturnType<typeof parseCommand>|{detach:string}|{bind:string;frameId:string}|{replacement:ConstructionDefinition}{
  const source=basic.formulaText(text,false);
  if(source.includes('.')&&(source.includes('*')||source.includes('.edges')||source.includes('.faces'))){
    const batch=expandMemberWildcards(source,definitions,frameId,(item,existing)=>
      personalCall(item,existing,imports,personal,frameId)??parseCommand(item,existing,imports,frameId));
    if(batch)return batch;
  }
  const load=/^import\s+([A-Za-z]\w*)(?:@([\d.]+))?(?:\s+as\s+([A-Za-z]\w*))?$/.exec(source);
  if(load){
    const candidates=personal.filter(t=>t.library.alias===load[1]&&(!load[2]||t.library.version===load[2]));
    if(candidates.length>1)throw new Error(load[2]?'同名版本有多份内容, 请在工具库中选择':'存在多个版本, 请指定工具名@版本号');
    if(candidates.length)return {imports:importPersonal(candidates[0],imports,load[3])};
    if(load[2])throw new Error('请安装 '+load[1]+'@'+load[2]);
  }
  const bind=/^Bind\s*\(\s*([^(),\s]+)\s*(?:,\s*([^(),\s]+)\s*)?\)$/i.exec(source);
  if(bind){
    if(!hasLibrary(imports,basic.BASIC_IMPORT))throw new Error('请先导入 basic');
    const active=definitions.find(d=>d.id===frameId);
    const frame=bind[2]?definitions.find(d=>d.name===bind[2]):active;
    if(frame?.kind!=='tetrahedron')throw new Error('请选择或指定一个四面体标架');
    const dot=bind[1].indexOf('.');
    const point=dot>0?basic.resolveMember(bind[1].slice(0,dot),bind[1].slice(dot+1),definitions).actual:
      definitions.find(d=>d.name===bind[1])??frameAliases(definitions,active).get(bind[1]);
    if(point?.kind!=='point')throw new Error('找不到点 '+bind[1]);
    return {bind:point.id,frameId:frame.id};
  }
  const detach=/^Detach\s*\(\s*([^(),\s]+)\s*\)$/i.exec(source);
  const change=/^([^=(),\s]+?)\s*(?::\s*=|≔)\s*(.+)$/.exec(source);
  if(!detach&&!change)return personalCall(source,definitions,imports,personal,frameId)??parseCommand(text,definitions,imports,frameId);
  const name=(detach??change)![1];
  // Editing requires an existing object. Virtual members are read-only.
  const dot=name.indexOf('.');
  const old=dot>0?basic.resolveMember(name.slice(0,dot),name.slice(dot+1),definitions).actual:
    definitions.find(d=>d.name===name)??frameAliases(definitions,definitions.find(d=>d.id===frameId)).get(name);
  if(!old)throw new Error('找不到对象 '+name);
  if(detach){
    if(!old.inputs.length)throw new Error('对象已经独立');
    return {detach:old.id};
  }
  const result=personalCall(change![2],definitions,imports,personal,frameId)??parseCommand(change![2],definitions,imports,frameId);
  if(!('definitions' in result))throw new Error('重定义需要单个对象');
  const [next,...parts]=result.definitions;
  // Reuse the existing structural IDs, preserving deletions and detached
  // parts. Only a fresh construction inserts the default children.
  if(!next||!parts.every(d=>d.partMode==='auto'&&d.inputs[0]===next.id&&nativePartKey(d)&&
    (next.kind==='triangle'&&d.tool.name==='TriangleEdge'||
      next.kind==='polygon'&&d.tool.name.startsWith('Polygon')||
      next.kind==='pentahedron'&&d.tool.name.startsWith('Pentahedron'))))
    throw new Error('重定义需要单个对象');
  if(next.kind!==old.kind)throw new Error('重定义须保持对象类型');
  if(next.kind==='polygon'){
    const size=polygonSize(next);
    if(!size||size!==polygonSize(old))throw new Error('多边形重定义须保持相同的已知顶点数');
  }
  return {replacement:{...next,id:old.id,name:old.name,appearance:old.appearance,
    ...(old.preferName&&{preferName:old.preferName}),
    ...(old.partStyles&&{partStyles:old.partStyles,vertexStyleOrder:old.vertexStyleOrder})}};
}
export function metricReference(existing:readonly ConstructionDefinition[],metric:{family:Family;rows:string[][]}){
  const reference=newReference(existing);
  const [matrix]=buildDefinition('Matrix',[],metric.rows.map(row=>'('+row.join(',')+')'),existing);
  for(let i=0;i<4;i++){
    const {name,id}=reference.definitions[i];
    const [point]=buildDefinition(vertexCommand(metric.family),[matrix],[String(i+1)],existing,name);
    reference.definitions[i]={...point,id};
  }
  reference.definitions.unshift(matrix);
  return reference;
}
