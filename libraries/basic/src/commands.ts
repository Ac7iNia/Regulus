import {bindMembers,resolveMember} from './tetrahedron/members.ts';
import {modules,commandModules} from './builtins.ts';
import {dualConstruction} from './projective/dual.ts';
import {relationKind,rangeEndpoint} from './projective/relation-kind.ts';
import {lineEquation} from './lineEquation.ts';
import {lineGeometryAliases} from './line-geometry/index.ts';
import {differentialCommands} from './differential-tools.ts';
import {locusInputs} from './locus-drivers.ts';
import {bindLinear,linearTools} from './linear-expression.ts';
import {doubleSixColors,equationQuadric,featureKey,frameAliases,imageSourceId,inferredEquation} from '@projective3d/library';
import {hasFrameSlots} from './frame-values.ts';
import {inlineDeterminants} from './determinant.ts';
import {matrixParameters,matrixRows,sparseParameters} from './matrices.ts';
import {inferInput} from './infer.ts';
import {partKey,uniqueParts,type ConstructionDefinition,type LibraryImport,type ObjectKind} from '@projective3d/contracts';
import {intrinsic,intrinsicCall,intrinsicDefinition} from './riemannian/catalog.ts';
import { BASIC_IMPORT, descriptor, tools, type ToolDescriptor, orderedInputs, resolveTool } from './catalog.ts';
import {sameLibrary} from '@projective3d/library';
import {expressionTools} from './dynamic.ts';
import {lieParameterTools} from './lie/tools.ts';
import {acceptsComplexFormula,baryCoefficients,bindExpressions,complexFunction,isFunction,linearTemplate,polynomialTools,realMap} from './expressions.ts';
import {formulaText,splitArguments} from './formula.ts';
import { basicReference, pointDefinition, tetrahedronDefinitions, tetrahedronParts, triangleEdges } from './index.ts';
import {symmetryAction} from './symmetry.ts';
import {sphericalAliases} from './spherical.ts';
import {triangleFeatureName} from './triangle/index.ts';
import {derivedName,type CorrespondenceNaming} from './construction-names.ts';

const differentialNames=new Set([...differentialCommands].map(command=>command.toLowerCase()));
const lieSlots=new Map(lieParameterTools.flatMap(t=>[t.command,t.id].map(name=>[name.toLowerCase(),t.inputs.length] as const)));
export function automaticName(kind:ObjectKind, definitions:readonly ConstructionDefinition[],frameId?:string):string {
  const used=new Set(definitions.map(d=>d.name));
  if(frameId&&kind==='point')for(const name of 'ABCDV')used.add(name);
  const candidates=kind==='point'?'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''):[];
  const available=candidates.find(name=>!used.has(name));if(available)return available;
  const prefix={metric:'g',tensor:'T',movingFrame:'F',kleinQuadric:'K',lieSphere:'S',quadricSystem:'N',sphereFamily:'F',lineFamily:'F',projectiveMap:'H',isoconjugation:'J',list:'L',matrix:'M',vector:'v',point:'P',line:'l',segment:'s',plane:'p',sphere:'S',quadric:'Q',circle:'c',curve:'curve',surface:'surface',triangle:'T',polygon:'P',tetrahedron:'T',pentahedron:'P',pointSet:'R',scalar:'m'}[kind];
  let n=1;while(used.has(prefix+n))n++;return prefix+n;
}
export function buildDefinition(toolId:string, inputs:readonly ConstructionDefinition[], scalars:readonly string[], existing:readonly ConstructionDefinition[], name?:string, extensions:readonly ToolDescriptor[]=modules, frameId?:string,naming:CorrespondenceNaming='letters'):ConstructionDefinition[]{
  scalars=scalars.map(s=>inlineDeterminants(formulaText(s)));
  if(linearTools.includes(toolId)){
    const frame=existing.find(d=>d.id===frameId),item=bindLinear(scalars[0]??'',existing,frameAliases(existing,frame),frame,true);
    if(!item||item.tool!==toolId)throw new Error('修改后须保持原来的对象类型');
    return [{...item,tool:basicReference(item.tool),id:crypto.randomUUID(),name:name??automaticName(item.kind,existing,frameId)}];
  }
  if(toolId==='Locus'||toolId==='LocusSlider'){
    const resolved=locusInputs(inputs,existing);
    toolId=resolved.name;
    inputs=resolved.inputs.map(id=>existing.find(d=>d.id===id)!);
  }
  const tool=descriptor(toolId)??extensions.find(t=>t.id===toolId);if(!tool)throw new Error('未知工具');
  const ordered=orderedInputs(tool,inputs);if(!ordered)throw new Error('输入对象类型或数量不匹配');
  const geo=intrinsic(toolId);
  if(geo){
    const objectName=name??automaticName(tool.kind,existing,frameId);
    if(existing.some(d=>d.name===objectName)||['pi','e'].includes(objectName))throw new Error('对象名称已使用或保留');
    return [intrinsicDefinition(geo,scalars,existing,ordered,objectName)];
  }
  // The picker and an omitted command argument create a single undoable
  // pair. A supplied level is a regular exact expression, with no side effects.
  if(!scalars.length&&(tool.command==='DesmicQuartic'||tool.command==='PedalVolumeCubic'||tool.command==='ReyeComplex')){
    const volume=tool.command==='PedalVolumeCubic',prefix=volume?'Vped':'λ';
    const taken=new Set([...existing.map(d=>d.name),name]);
    let label=prefix;
    for(let i=2;taken.has(label);i++)label=prefix+i;
    const [control]=buildDefinition('Slider',[],volume?['-1','1','1/1000']:['-16','16','1/10'],existing,label);
    const slider={...control,parameters:{...control.parameters,tick:volume?990:tool.command==='ReyeComplex'?150:160}};
    return [slider,...buildDefinition(toolId,inputs,[label],[...existing,slider],name,extensions,frameId)];
  }
  if(tool.branches?.length&&scalars.length+1===tool.scalars){
    const outputs:ConstructionDefinition[]=[];
    for(let i=1;i<=tool.branches.length;i++){
      outputs.push(...buildDefinition(toolId,inputs,[...scalars,String(i)],[...existing,...outputs],name?name+i:undefined,extensions,frameId,naming));
    }
    return outputs;
  }
  if(toolId!=='Matrix'&&(tool.scalars??0)!==scalars.length&&!(toolId==='Slider'&&scalars.length===2))throw new Error('请检查数值参数的个数');
  if(toolId.startsWith('AngleBisector')&&!/^[12]$/.test(scalars[0]))throw new Error('平分角的分支须为 1 或 2, 省略时创建两支');
  if(tool.kind==='point'&&toolId.startsWith('Intersect')&&scalars[0]==='all'){
    const first=buildDefinition(toolId,inputs,['1'],existing,name?name+'1':undefined);
    return [...first,...buildDefinition(toolId,inputs,['2'],[...existing,...first],name?name+'2':undefined)];
  }
  const sourceId=imageSourceId(toolId,ordered);
  const origin=sourceId?inputs.find(d=>d.id===sourceId):undefined;
  const color=origin?.appearance?.color;
  const id=crypto.randomUUID(),objectName=name??
    derivedName(tool.command,origin,inputs,scalars,existing,naming)??
    (toolId.startsWith('Triangle')?triangleFeatureName(toolId,inputs[0],scalars,existing):undefined)??
    automaticName(tool.kind,existing,frameId);
  const parts=tool.kind==='triangle'?triangleEdges(id,objectName):
    // The self-polar frame may have ideal or complex vertices. It has no
    // distinguished bounded edges, even when a specific position is finite.
    tool.kind==='tetrahedron'&&tool.command!=='SelfPolarTetrahedron'&&
    (symmetryAction(tool.command)||tool.command.endsWith('Tetrahedron'))?tetrahedronParts(id,objectName):[];
  if(tool.kind==='scalar'&&objectName==='e')throw new Error('e 是自然常数, 请使用其他名称');
  if(tool.kind==='scalar'&&objectName==='pi')throw new Error('pi 是圆周率, 请使用其他名称');
  if(existing.some(d=>d.name===objectName))throw new Error('对象名称已使用');
  if(toolId==='Substitute'&&/^Complex\(/i.test(scalars[0]))throw new Error('代入值需要实数表达式');
  if(toolId==='Matrix')return [{id,name:objectName,tool:basicReference('Matrix'),kind:'matrix',...matrixParameters(scalars,existing,frameId)}];
  // A fixed homogeneous literal stays editable, draggable and bindable.
  // A nested expression or a named coefficient must keep its dependencies.
  const pair=(s:string)=>/^Complex\(/i.test(s)&&wholeFunction(s);
  const literal=toolId!=='Point'&&!/^(Complex|Scalar|Simplify|Expand|Factor|Conjugate|Re|Im|AbsSquared)$/.test(toolId)
    &&scalars.some(pair)&&scalars.every(s=>/^[\d./^(),\s+*-]+$/.test((pair(s)?s.slice(7):s).replace(/(?:sqrt|alg)\(/g,'(')));
  if(scalars.length&&differentialCommands.has(tool.command)){
    const {expressions,refs}=bindExpressions(toolId,scalars,existing,frameId);
    return [{id,name:objectName,kind:tool.kind,tool:basicReference(toolId),inputs:[...ordered,...refs],parameters:{expressions}}];
  }
  if(expressionTools.includes(toolId)&&!literal&&(acceptsComplexFormula(toolId)||!scalars.some(pair))){
    const polynomial=polynomialTools.includes(toolId);
    const dynamic=realMap(toolId,scalars)||['Complex','Re','Im','Conjugate','AbsSquared','Substitute','MatrixSubstitute','Simplify','Expand','Factor','Scalar'].includes(toolId)||toolId==='Slider'||scalars.some(s=>/[^0-9.\s+*/^()\-]/.test(s.replace(/sqrt\s*\(/g,'(')));
    if(dynamic){
      const {expressions,refs}=bindExpressions(toolId,scalars,existing,frameId);
      if(!polynomial||refs.length||expressions.some(hasFrameSlots)||realMap(toolId,expressions)||baryCoefficients(toolId,expressions))
        return [{id,name:objectName,kind:tool.kind,tool:tool.library?{package:tool.library.package,version:tool.library.version,name:toolId}:basicReference(toolId),
          inputs:[...ordered,...refs],parameters:{expressions},...toolId==='Slider'&&{appearance:{visible:true}},...color&&{appearance:{color}}},...parts];
    }
  }
  if(toolId==='Point')return[pointDefinition(id,objectName,[scalars[0],scalars[1],scalars[2],'1'])];
  if(tool.projectiveRelation&&tool.kind==='surface'&&['JoinLocus','MeetLocus','RuledSurface','TangentDevelopable'].includes(tool.command))
    return [{id,name:objectName,tool:basicReference(toolId),kind:'surface',inputs:ordered,parameters:{},
      appearance:{biprojectiveDomain:true}}];
  if(toolId==='Polygon'||toolId==='FacePolygon'||toolId==='FaceTriangle'||toolId==='Triangle'){
    const owner:ConstructionDefinition={id,name:objectName,kind:tool.kind,tool:basicReference(toolId),inputs:ordered,
      parameters:scalars.length?{scalars}:{}};
    const sides=tool.kind==='triangle'?parts:polygonEdges(id,objectName,toolId==='Polygon'?ordered.length:3);
    return uniqueParts(existing,[owner,...sides]);
  }
  if(toolId==='SylvesterPentahedron'||toolId==='CompletePentahedron'){
    const created:ConstructionDefinition[]=[{id,name:objectName,kind:'pentahedron',tool:basicReference(toolId),inputs:ordered,parameters:{}}];
    for(const [part,kind,key,count] of [['Vertex','point','v',10],['Edge','segment','e',10],['Face','plane','f',5]] as const)
      for(let i=0;i<count;i++)created.push({id:id+'-'+key+i,name:objectName+'.'+key+(i+1),kind,partMode:'auto',
        tool:basicReference('Pentahedron'+part),inputs:[id],parameters:{indices:[i]},appearance:{labelVisible:false}});
    return toolId==='CompletePentahedron'?uniqueParts(existing,created):created;
  }
  if(toolId==='DoubleSix'){
    if(new Set(ordered).size!==6)throw new Error('请选择六条不同的直线');
    const family:ConstructionDefinition={id,name:objectName,kind:'lineFamily',tool:basicReference(toolId),inputs:ordered,parameters:{}};
    const created=[family];
    // a1..a5 and b6 already exist. Only extract a6 and b1..b5, as ordinary
    // editable, dependent lines sharing the same exact family evaluation.
    for(let index=6;index<=11;index++){
      const [line]=buildDefinition('MemberLine',[family],[String(index)],[...existing,...created]);
      created.push({...line,appearance:{...line.appearance,color:doubleSixColors[index===6?0:1]}});
    }
    return created;
  }
  if(toolId==='Tetrahedron')return uniqueParts(existing,tetrahedronDefinitions(id,objectName,ordered));
  if(/^(?:BaryTransform|Transform|Map(?:StrictImage|Image|Preimage))(Curve|Surface)(Points)?$/.test(toolId)){
    return [{id,name:objectName,kind:tool.kind,tool:{package:tool.library!.package,version:tool.library!.version,name:toolId},
      inputs:ordered,parameters:{},appearance:{...color&&{color},projectiveDomain:origin?.appearance?.projectiveDomain,
        biprojectiveDomain:origin?.appearance?.biprojectiveDomain}}];
  }
  return[{id,name:objectName,kind:tool.kind,tool:tool.library?{package:tool.library.package,version:tool.library.version,name:toolId}:basicReference(toolId),inputs:ordered,parameters:{...(scalars.length?{scalars}:{} )},appearance:{planeRegion:tool.defaultRegion,...(tool.command==='SteinerInversePedal'||tool.command==='SimsonEnvelope')&&{projectiveDomain:true},...color&&{color}}},...parts];
}
function polygonEdges(id:string,name:string,n:number):ConstructionDefinition[]{
  return Array.from({length:n},(_,i)=>({
    partMode:'auto',id:id+'-edge-'+i,name:name+'.e'+(i+1),kind:'segment',tool:basicReference('PolygonEdge'),
    inputs:[id],parameters:{indices:[i,(i+1)%n],extent:'segment'}
  }));
}
const coordinateForms=new Map<string,[number,string|null,string]>([
  ['point',[4,'HomogeneousPoint','BaryPoint']],['plane',[4,'HomogeneousPlane','BaryPlane']],
  ['line',[6,'PluckerLine','BaryLine']],['quadric',[10,'QuadricForm','BaryQuadric']],
  ['curve',[6,'HomogeneousCurve','BaryCurve']],['surface',[8,'HomogeneousSurface','BarySurface']],
  ['vector',[4,null,'BaryVector']],
]);

function homogeneousTuple(source:string){
  if(!/[:∶]/.test(source))return source;
  const match=/^(?:([^=(),\s]+)\s*=\s*)?(?:Point\s*)?\((.*)\)$/i.exec(source);
  if(!match)return source;
  const parts=splitArguments(match[2].replaceAll('∶',':'),':');
  if(parts.length===1)return source;
  if(parts.length!==4||parts.some(p=>!p||splitArguments(p).length!==1))throw new Error('请用冒号分隔四个齐次分量');
  return (match[1]?match[1]+'=':'')+'Point('+parts.join(',')+')';
}

function wholeFunction(source:string){
  let level=0;
  for(let i=source.indexOf('(');i>=0&&i<source.length;i++){
    if(source[i]==='(')level++;
    else if(source[i]===')'&&--level===0)return i===source.length-1;
  }
  return false;
}

function splitTuple(source:string){
  try{return splitArguments(source.slice(1,-1)).length>1;}catch{return false;}
}
export type CommandResult={definitions:ConstructionDefinition[]}|{imports:LibraryImport[]};
/** A small function-call grammar, never JavaScript/Python evaluation. References resolve to IDs. */
const formerAliases=new Set(['projective','tetrahedron','triangle','line-geometry','twistedcubic','twisted-cubic']);
function reservedWords(catalog:ToolDescriptor[]){
  return new Set([...catalog.flatMap(t=>[t.id.toLowerCase(),t.command.toLowerCase()]),'import','del','detach','volume',
    'intersections','cubic','dual','transform','worldtransform','barytransform','worldprojectivemap','worldmatrix',
    'worldsemilinearmap','worldcorrelation','worldconjugatecorrelation','worldhermitianpolarity']);
}

// Build the fixed catalog once, in declaration order. Indexing by a lower
// case key only narrows the candidates. Qualified ids still match exactly.
function builtInCommands(){
  const catalog=[...tools,...commandModules];
  const byName=new Map<string,ToolDescriptor[]>();
  for(const tool of catalog){
    const keys=new Set([tool.command.toLowerCase(),tool.id.toLowerCase()]);
    const alias=lineGeometryAliases[tool.id];
    if(alias)keys.add(alias.toLowerCase());
    for(const key of keys){
      const list=byName.get(key);
      if(list)list.push(tool);
      else byName.set(key,[tool]);
    }
  }
  return {catalog,byName,reserved:reservedWords(catalog)};
}
let builtInIndex:ReturnType<typeof builtInCommands>|undefined;

export function parseCommand(text:string,definitions:readonly ConstructionDefinition[],imports:readonly LibraryImport[],extensions:readonly ToolDescriptor[]=commandModules,frameId?:string):CommandResult{
  const source=homogeneousTuple(inlineDeterminants(formulaText(text,false)));
  if(definitions.some(d=>d.internal))definitions=definitions.filter(d=>!d.internal);
  if(source.includes('.')){
    const bare=/^([^=(),\s]+)\s*=\s*([^=(),\s.]+)\.([\p{L}_][\p{L}\p{N}_]*'*(?:\.[\p{L}_][\p{L}\p{N}_]*'*){0,5})$/u.exec(source);
    if(bare){
      const {actual,member}=resolveMember(bare[2],bare[3],definitions,undefined,frameId);
      const recipe=member??actual;
      const copy=recipe&&partKey(recipe);
      if(recipe&&(copy||member&&member.tool.name!=='Scalar')){
        if(recipe.kind==='scalar'&&['e','pi'].includes(bare[1]))throw new Error('e 和 pi 是常量, 请使用其他名称');
        if(definitions.some(d=>d.name===bare[1]))throw new Error('对象名称已使用');
        const {kind,tool,inputs,parameters}=recipe;
        return {definitions:[{id:crypto.randomUUID(),name:bare[1],kind,tool,inputs,parameters,...copy&&{partMode:'copy' as const}}]};
      }
    }
    const binding=bindMembers(source,definitions,frameId);
    if(binding){
      const result=parseCommand(binding.rewritten,binding.definitions,imports,extensions,frameId);
      return 'definitions' in result?{definitions:result.definitions.map(binding.restore)}:result;
    }
  }
  const index=extensions===commandModules?(builtInIndex??=builtInCommands()):undefined;
  const catalog=index?.catalog??[...tools,...extensions];
  const load=/^import\s+([A-Za-z_]\w*(?:-\w+)*)(?:\s+as\s+([A-Za-z_]\w*))?$/i.exec(source);
  if(load){
    const requested=load[1].toLowerCase();
    const lib=catalog.map(t=>t.library??BASIC_IMPORT).find(l=>l.alias===(formerAliases.has(requested)?'basic':requested));
    if(!lib)throw new Error('未安装此工具库');
    const alias=load[2]??lib.alias, rest=imports.filter(i=>!sameLibrary(i,lib));
    if(rest.some(i=>i.alias===alias))throw new Error('库别名已使用');
    return{imports:[...rest,{...lib,alias}]};
  }
  const unload=/^del\s+([A-Za-z_]\w*(?:-\w+)*)$/.exec(source);
  const matchesAlias=(i:LibraryImport,name:string)=>i.alias===name||sameLibrary(i,BASIC_IMPORT)&&formerAliases.has(name);
  if(unload){
    const target=imports.find(i=>i.alias===unload[1]);
    if(!target)throw new Error('库别名不存在');
    if(sameLibrary(target,BASIC_IMPORT))throw new Error('basic 是内置工具库, 不能移除');
    return {imports:imports.filter(i=>i!==target)};
  }
  const frame=definitions.find(d=>d.id===frameId&&d.kind==='tetrahedron');
  const aliases=frameAliases(definitions,frame);
  // A declared p12 (or an explicit constructor using that name) is still an ordinary object.
  const reserved=definitions.some(d=>/^p_?(?:12|13|14|23|24|34)$/.test(d.name)&&new RegExp('\\b'+d.name+'\\b').test(source));
  const equation=!reserved&&!/^p_?\d{2}\s*=\s*[A-Za-z_]\w*\s*\(/.test(source)&&lineEquation(source,true);
  if(equation){
    const id=(frame?'Bary':'')+(equation.values.length===21?'QuadraticComplexForm':'LineComplex'),lib=catalog.find(t=>t.id===id)?.library;
    if(!lib||!imports.some(i=>sameLibrary(i,lib)))throw new Error('请先导入 basic');
    return {definitions:buildDefinition(id,frame?[frame]:[],equation.values,definitions,equation.name,extensions,frameId)};
  }
  const operation=linearOperation(source,definitions,aliases);
  if(operation){
    if(!imports.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
    return {definitions:buildDefinition(operation.tool,operation.inputs,operation.scalars,definitions,operation.name,extensions,frameId)};
  }
  const linearSource=source.replace(/\b([A-Za-z_]\w*)\.(?=(?:List|Element|Count|Join|Reverse|Sum|Mean|Rows|Columns|Affine|Combine|Solve|Rank|Nullity|Kernel|Rref|Substitute|Add|Subtract|Multiply)\s*\()/gi,
    (prefix,alias)=>imports.some(i=>i.alias===alias&&sameLibrary(i,BASIC_IMPORT))?'':prefix);
  const extra:ConstructionDefinition[]=[];
  const linear=bindLinear(linearSource,definitions,aliases,frame,false,symbol=>addCoefficient(symbol,definitions,extra));
  if(linear){
    if(!imports.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
    const name=linear.name??automaticName(linear.kind,extra.length?[...definitions,...extra]:definitions,frameId);
    if(definitions.some(d=>d.name===name)||linear.kind==='scalar'&&['pi','e'].includes(name))throw new Error('对象名称已使用');
    return {definitions:[...extra,{...linear,tool:basicReference(linear.tool),id:crypto.randomUUID(),name}]};
  }
  const intent=inferInput(source,definitions,frameId,index?.reserved??reservedWords(catalog));
  if(intent){
    const tool=catalog.find(t=>t.id===intent.id),lib=tool?.library??BASIC_IMPORT;
    if(!tool||!imports.some(i=>sameLibrary(i,lib)))throw new Error('请先导入 '+(tool?lib.alias:intent.id));
    if(intent.frame&&!frame)throw new Error('标架不存在');
    return inferredDefinitions(intent,tool,definitions,imports,catalog,extensions,intent.frame?frame:undefined,frameId);
  }
  const assignment=/^([^=(),\s]+)\s*=\s*(.+)$/.exec(source);
  const right=assignment?.[2]??source;
  const call=/^([A-Za-z_]\w*(?:(?:-\w+)*\.\w+)?)\s*\(/.exec(right)?.[1];
  const tuple=right.startsWith('(')&&right.endsWith(')')&&splitTuple(right);
  if(!tuple&&(!call||complexFunction(call)&&!wholeFunction(right)||isFunction(call)&&call.toLowerCase()!=='distance'||/^Distance\(.*\)\s*[-+*/^]/i.test(right))){
    if(!imports.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
    return {definitions:buildDefinition('Scalar',[],[right],definitions,assignment?.[1],extensions,frameId)};
  }
  const match=/^(?:([^=(),\s]+)\s*=\s*)?(?:([A-Za-z_]\w*(?:-\w+)*)(?:\.([A-Za-z_]\w*))?)?\s*\((.*)\)$/.exec(source);
  if(!match)throw new Error('请检查命令名称, 括号和参数分隔符');
  const [,name,first,second,args]=match;
  const scope=imports.filter(i=>!second||matchesAlias(i,first));
  if(second&&!scope.length)throw new Error('未导入此别名');
  let command=second??first??'Point';
  const inputs:ConstructionDefinition[]=[],scalars:string[]=[];
  const argumentsList=splitArguments(args);
  if(argumentsList.some(arg=>!arg))throw new Error('参数不能为空');
  // Resolve matrix literal rows separately from geometry conversions. The
  // chosen chart is captured here, never read from the view during evaluation.
  const lookup=(arg:string)=>definitions.find(d=>d.name===arg)??aliases.get(arg);
  const geo=intrinsicCall(command,argumentsList,lookup);
  if(geo){
    if(!scope.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
    return{definitions:buildDefinition(geo.id,geo.inputs,geo.values,definitions,name,extensions,frameId)};
  }
  let lowered=command.toLowerCase();
  // Dispatch by the defining construction. Plain matrices keep their
  // original meaning even when their dimensions happen to match.
  const sourceMap=lookup(argumentsList[0]),mapId=sourceMap?.tool.name??'';
  const nonlinear=(d:ConstructionDefinition|undefined)=>d?.kind==='isoconjugation'||
    d?.kind==='matrix'&&/^(?:CremonaTriangle|IsogonalCremonaTriangle|Birational(?:Pair|Compose|Inverse))/.test(d.tool.name);
  const klein=(d:ConstructionDefinition|undefined)=>relationKind(d)==='klein'||d?.kind==='matrix'&&d.tool.name.startsWith('KleinExteriorSquare');
  const action=['image','preimage','transform'].includes(lowered)&&argumentsList.length===2;
  const relation=relationKind(sourceMap);
  if(lowered==='isinvolution'&&relation){
    if(relation==='biform')throw Error('双齐次对应一般不单值, 请指定一维变换');
    command=({range:'IsRangeInvolution',correlation:'IsPolarity',planarPolarity:'IsPolarity',
      ruling:'RulingMapIsInvolution',klein:'IsKleinInvolution'} as const)[relation];
  }
  if(lowered==='compose'&&argumentsList.some(a=>relationKind(lookup(a))==='ruling'))
    throw Error('母线对合的复合一般不再是母线对合, 请按顺序分别求像');
  if(relation==='ruling'&&lowered==='inverse')command='RulingMapInverse';
  if(action&&nonlinear(sourceMap)){
    command=mapId.startsWith('Birational')?(lowered==='preimage'?'BirationalPreimage':'BirationalImage'):
      lowered==='preimage'&&lookup(argumentsList[1])?.kind==='point'?'CremonaPreimage':'CremonaImage';
  }else if(['compose','inverse'].includes(lowered)&&argumentsList.some(a=>nonlinear(lookup(a))))
    command=lowered==='compose'?'BirationalCompose':'BirationalInverse';
  else if(klein(sourceMap)){
    if(lowered==='matrix'&&argumentsList.length===1)command='KleinMatrix';
    if(action)command=lowered==='preimage'?'KleinPreimage':'KleinImage';
    if(lowered==='projectivemap')command='LiftCollineation';
    if(lowered==='inverse')command='KleinInverse';
    if(lowered==='compose'){
      const other=lookup(argumentsList[1]);
      if(relationKind(other)&&!klein(other))throw Error('请复合同一类型的射影对应');
      command='ComposeKlein';
    }
  }else if(action&&sourceMap){
    if(relation==='range')command=(lowered==='preimage'?'RangePreimage':'Range')+rangeEndpoint(sourceMap,definitions,lowered==='preimage');
    else if(relation==='correlation')command=lowered==='preimage'?'CorrelateInverse':'Correlate';
    else if(relation==='planarPolarity')command=lowered==='preimage'?'PlanarCorrelateInverse':'PlanarCorrelate';
    else if(relation==='ruling')command='RulingMapImage';
  }
  if(lowered==='kleinmap'&&relation==='correlation')command='CorrelationKleinMap';
  if(frame&&!second&&argumentsList.length===1&&sourceMap?.kind==='matrix'&&!relation&&
    ['kleinmap','correlationkleinmap','liftcollineation','liftcorrelation'].includes(lowered)){
    command='Bary'+command;
    argumentsList.unshift(frame.name);
  }
  if(['projectivemap','spatialcorrespondence','correspondencebasis','spatialcorrelation','correlationbasis'].includes(lowered)&&argumentsList.length===2&&
    argumentsList.every(a=>a.startsWith('(')&&a.endsWith(')'))){
    const [a,b]=argumentsList.map(s=>splitArguments(s.slice(1,-1)));
    if(a.length!==b.length)throw Error('请按对应顺序给出两组等长的元素');
    if(lowered!=='projectivemap'||a.some(s=>['line','segment','plane'].includes(lookup(s)?.kind??''))){
      if(lowered==='projectivemap')command='SpatialCorrespondence';
      argumentsList.splice(0,2,...a,...b);
    }
  }
  if(lowered==='quadraticcomplex'&&frame&&!second&&
    (argumentsList.length===21||argumentsList.length===1&&sourceMap?.kind==='matrix')){
    argumentsList.unshift(frame.name);
    command='BaryQuadraticComplex';
  }
  lowered=command.toLowerCase();
  if(lowered==='dual'&&argumentsList.length===2&&scope.some(i=>sameLibrary(i,BASIC_IMPORT))){
    const [root,carrier]=argumentsList.map(lookup);
    if(!root||!carrier)throw Error('请指定待对偶的构造和配极对象');
    return {definitions:dualConstruction(root,carrier,definitions,name,buildDefinition,frameId)};
  }
  if(['correspondence','correlation','projectivemap','planecorrelation','rangedualcorrespondence','coniclift'].includes(lowered)&&argumentsList.length>=2){
    const tuple=(arg:string)=>arg.startsWith('(')&&arg.endsWith(')');
    const pair=argumentsList.filter(tuple);
    if(pair.length===2){
      const tuples=pair.map(arg=>splitArguments(arg.slice(1,-1)));
      const sizes=lowered==='planecorrelation'?[4]:lowered==='rangedualcorrespondence'||lowered==='coniclift'?[3]:
        lowered==='correlation'?[4,5,6]:lowered==='correspondence'?[3,4]:
        lookup(argumentsList[0])?.kind==='curve'?[3]:[5];
      if(!sizes.includes(tuples[0].length)||tuples[1].length!==tuples[0].length)
        throw Error(sizes[0]===5?'请按对应顺序给出两组五点或点面':'请按对应顺序给出两组等长的射影标架');
      argumentsList.splice(0,argumentsList.length,...argumentsList.flatMap(arg=>tuple(arg)?splitArguments(arg.slice(1,-1)):[arg]));
    }
  }
  if(lowered==='correlation'&&argumentsList.length>=8&&
      (argumentsList.length!==10||argumentsList.slice(0,5).some(a=>lookup(a)?.kind!=='point'))){
    command='SpatialCorrelation';lowered=command.toLowerCase();
  }
  const byMatrix=/^(world|bary)?(correlation|conjugatecorrelation|hermitianpolarity|semilinearmap)$/.exec(lowered);
  if(byMatrix){
    const [,prefix,op]=byMatrix;
    const constructor=op==='semilinearmap'?'SemilinearMap':op==='hermitianpolarity'?'HermitianPolarity':
      op==='conjugatecorrelation'?'ConjugateCorrelation':'Correlation';
    if(frame&&!second&&prefix!=='world'&&argumentsList.length===1)argumentsList.unshift(frame.name);
    const bary=argumentsList.length===2||argumentsList.length===5;
    if(prefix==='world'&&bary||prefix==='bary'&&!bary)throw Error('请检查变换所用的标架');
    command=(bary?'Bary':'')+constructor;
  }
  if(lowered==='compose'||lowered==='inverse'){
    // Matrix-backed relations have their own inverse and composition laws.
    // Resolve only known definitions. Plain matrices retain matrix inversion.
    const kinds=argumentsList.map(arg=>{
      const d=lookup(arg);
      return d?.kind==='projectiveMap'?'space':relationKind(d);
    });
    if(kinds[0]==='biform'&&lowered==='inverse')command='ReverseCorrespondence';
    const mixed=lowered==='compose'&&kinds.length===2&&kinds[0]!==kinds[1];
    if(mixed&&kinds.includes('biform')&&kinds.includes('range'))
      command=kinds[0]==='biform'?'BiformAfterRange':'BiformBeforeRange';
    else if(mixed&&kinds.includes('planarPolarity')&&kinds.includes('space'))
      command=kinds[0]==='space'?'ComposeMapPlaneCorrelation':'ComposePlaneCorrelationMap';
    else if(kinds.some(k=>k!==kinds[0])&&!kinds.every(k=>!k||k==='biform')&&
      !(lowered==='compose'&&kinds.every(k=>k==='correlation'||k==='space')))
      throw Error('请复合同一类型的射影对应');
    else if(kinds[0]==='range')command=lowered==='compose'?'RangeCompose':'RangeInverse';
    else if(kinds[0]==='planarPolarity')command=lowered==='compose'?'ComposePlanarPolarities':'InversePlanarPolarity';
    else if(kinds.every(k=>k==='correlation'))command=lowered==='compose'?'ComposeCorrelations':'InverseCorrelation';
  }
  const lineChart=/^(world|bary)?(linecomplex|kleinsection|plucker)$/.exec(lowered);
  if(lineChart){
    const [,prefix,op]=lineChart;
    const firstKind=lookup(argumentsList[0])?.kind;
    const size=op==='linecomplex'&&argumentsList.length===6?6:op==='kleinsection'&&(firstKind==='kleinQuadric'||firstKind==='lineFamily')?2:1;
    const matrix=lookup(argumentsList[0])?.kind==='matrix';
    const explicit=lookup(argumentsList[0])?.kind==='tetrahedron'||argumentsList.length>=5&&argumentsList.slice(0,4).every(a=>lookup(a)?.kind==='point');
    const canBind=op==='plucker'||op==='kleinsection'&&(matrix||size===2)||op==='linecomplex'&&(matrix||size===6);
    if(frame&&!second&&!prefix&&canBind&&argumentsList.length===size)argumentsList.unshift(frame.name);
    const bary=explicit||frame&&!second&&!prefix&&canBind&&argumentsList.length===size+1&&argumentsList[0]===frame.name;
    if(prefix==='world'&&explicit||prefix==='bary'&&!explicit)throw new Error('请检查直线几何的标架');
    command=op==='plucker'?'Plucker':(bary?'Bary':'')+(op==='linecomplex'?'LineComplex':'KleinSection');
  }
  const namedMap=/^(world|bary)?(projectivemap|matrix)$/.exec(lowered);
  if(namedMap&&(namedMap[2]==='projectivemap'||lookup(argumentsList.at(-1)??'')?.kind==='projectiveMap')){
    const convert=namedMap[2]==='matrix';
    const pair=argumentsList.slice(-2);
    if(!convert&&pair.length===2&&pair.every(arg=>arg.startsWith('(')&&arg.endsWith(')'))){
      const tuples=pair.map(arg=>splitArguments(arg.slice(1,-1)));
      if(tuples.some(p=>p.length!==5))throw new Error('请按对应顺序给出两组五点');
      argumentsList.splice(-2,2,...tuples.flat());
    }
    const selected=argumentsList.map(arg=>{
      const d=lookup(arg);
      if(!d)throw new Error('找不到变换输入 '+arg);
      return d;
    });
    const last=selected.at(-1)?.kind;
    const cubic=!convert&&selected[0]?.kind==='curve';
    const arity=cubic?selected.length:convert||last==='matrix'?1:last==='list'?2:10;
    if(!cubic&&selected.length===arity&&frame&&!second&&namedMap[1]!=='world')selected.unshift(frame);
    const bary=selected.length>arity;
    if((bary&&namedMap[1]==='world')||(!bary&&namedMap[1]==='bary'))throw new Error('请检查射影变换的标架');
    const op=(bary?'Bary':'')+(convert?'Matrix':'ProjectiveMap');
    // Validate ordered frame slots directly. Permuting a frame changes the
    // action and a failed permutation search on 14 points would be factorial.
    const tool=catalog.find(t=>t.command===op&&t.inputs.length===selected.length&&t.inputs.every((k,i)=>selected[i].kind===k));
    if(!tool)throw new Error(convert?'请指定射影变换, 标架可用四面体或有序四点':'射影变换需要四阶矩阵或按顺序对应的两组五点');
    if(!scope.some(i=>sameLibrary(i,tool.library!)))throw new Error('请先导入 '+tool.library?.alias);
    return {definitions:buildDefinition(tool.id,selected,[],definitions,name,extensions,frameId)};
  }
  if(/^(world|bary)?transform$/.test(lowered)){
    const selected=argumentsList.map(arg=>{
      const d=lookup(arg);
      if(!d)throw new Error('找不到变换输入 '+arg);
      return d;
    });
    if(selected.some(d=>d.kind==='projectiveMap')){
      if(selected.length!==2||selected[0].kind!=='projectiveMap'||lowered==='barytransform')
        throw new Error('射影变换已固定标架, 请使用 Transform(H,对象)');
      const tool=catalog.find(t=>t.command==='Transform'&&orderedInputs(t,selected));
      if(!tool)throw new Error('请选择点, 载线, 平面, 圆, 球, 二次曲面, 曲线或曲面');
      if(!scope.some(i=>sameLibrary(i,tool.library!)))throw new Error('请先导入 '+tool.library?.alias);
      return {definitions:buildDefinition(tool.id,selected,[],definitions,name,extensions,frameId)};
    }
    if(selected.length===2&&frame&&!second&&lowered!=='worldtransform')selected.unshift(frame);
    const bary=selected.length!==2;
    if((bary&&lowered==='worldtransform')||(!bary&&lowered==='barytransform'))throw new Error('请检查变换所用的标架');
    const prefix=bary?'BaryTransform':'Transform';
    const target=catalog.find(t=>t.command.startsWith(prefix)&&orderedInputs(t,selected));
    if(!target)throw new Error('请输入 Transform(M,对象), 或在矩阵前指定标架或四点');
    if(!scope.some(i=>sameLibrary(i,target.library!)))throw new Error('请先导入 '+target.library?.alias);
    return {definitions:buildDefinition(target.id,selected,[],definitions,name,extensions,frameId)};
  }
  const projectivity=/^(world|bary)?(projectivity|projectiveframe)$/.exec(lowered);
  if(projectivity){
    const n=projectivity[2]==='projectivity'?10:5;
    if(n===10&&argumentsList.length===2&&argumentsList.every(a=>a.startsWith('(')&&a.endsWith(')'))){
      const pair=argumentsList.map(a=>splitArguments(a.slice(1,-1)));
      if(pair.some(a=>a.length!==5))throw new Error('请按对应顺序给出两组五点');
      argumentsList.splice(0,2,...pair.flat());
    }
    const count=lookup(argumentsList.at(-1)??'')?.kind==='list'?n/5:n;
    if(argumentsList.length===count&&frame&&!second&&projectivity[1]!=='world')argumentsList.unshift(frame.name);
    const bary=argumentsList.length!==count;
    if((bary&&projectivity[1]==='world')||(!bary&&projectivity[1]==='bary'))throw new Error('请检查射影变换的标架');
    command=(bary?'Bary':'')+(n===10?'Projectivity':'ProjectiveFrame');
  }
  const convert=geometryMatrixCommand(command,argumentsList,definitions,aliases,second?undefined:frame);
  if(convert){
    const tool=catalog.find(t=>t.command===convert.command&&orderedInputs(t,convert.inputs));
    if(!tool)throw new Error('请指定几何对象, 标架可用四面体或依次给出四个顶点');
    if(!scope.some(i=>sameLibrary(i,tool.library??BASIC_IMPORT)))throw new Error('请先导入 '+tool.library?.alias);
    return {definitions:buildDefinition(tool.id,convert.inputs,[],definitions,name,extensions,frameId)};
  }
  // Resolve coordinate representations before treating named coefficients as
  // object arguments. Legacy qualified constructors keep their meanings.
  const carrier=lookup(argumentsList[0]);
  if(carrier?.kind==='sphere'&&argumentsList.length===3){
    command=Object.keys(sphericalAliases).find(id=>sphericalAliases[id].toLowerCase()===lowered)??command;
  }
  if(lowered==='angle'&&argumentsList.length===4)command='DihedralAngle';
  if(lowered==='anglebisector'&&carrier?.kind==='plane')command='AngleBisectorPlane';
  if(lowered==='cubic')command='TriangleCubic';
  if(lowered==='idealpoint'&&(carrier?.kind==='curve'||carrier?.kind==='circle')&&argumentsList.length===2)command='CubicIdealPoint';
  const triangleCoordinates=/^(bary)?(point|line)$/.test(lowered)&&
    (carrier?.kind==='triangle'&&argumentsList.length===4||argumentsList.length===6&&argumentsList.slice(0,3).every(v=>lookup(v)?.kind==='point'));
  if(triangleCoordinates)command=lowered.endsWith('point')?'TrianglePoint':'TriangleLine';
  if(lowered==='point'&&carrier?.kind==='curve'&&argumentsList.length===2&&catalog.some(t=>t.id==='CubicPoint'))command='CubicPoint';
  const attached=lowered==='point'&&carrier&&['circle','sphere','quadric','curve','surface'].includes(carrier.kind);
  const layout=!attached&&!triangleCoordinates&&coordinateForms.get(lowered);
  if(layout){
    const [arity,world,bary]=layout,extra=argumentsList.length-arity;
    if(extra===0){
      if(frame&&!second){command=bary;argumentsList.unshift(frame.name);}
      else if(world)command=world;
    }else if((extra===1&&lookup(argumentsList[0])?.kind==='tetrahedron')||
             (extra===4&&argumentsList.slice(0,4).every(arg=>lookup(arg)?.kind==='point'))){
      command=bary;
    }
  }
  if(lowered==='point'&&argumentsList.length===1){
    const path=lookup(argumentsList[0]);
    if(path?.kind==='line'||path?.kind==='segment')argumentsList.push('1/2');
    if(path?.kind==='plane')argumentsList.push('1/3','1/3');
  }
  if(lowered==='line'&&argumentsList.length===2){
    const kinds=argumentsList.map(arg=>lookup(arg)?.kind);
    if(kinds.every(k=>k==='plane'))command='IntersectPlanes';
    if(kinds.includes('vector')&&kinds.includes('point'))command='LineDirection';
  }
  if(/^(Large|Sparse)?Matrix$/i.test(command)){
    if(!scope.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
    if(/^SparseMatrix$/i.test(command)){
      const sparse=sparseParameters(argumentsList,definitions,frameId);
      const [base]=buildDefinition('Matrix',[],['(0)'],definitions,name,extensions,frameId);
      return {definitions:[{...base,...sparse}]};
    }
    return {definitions:buildDefinition('Matrix',[],matrixRows(argumentsList,/^Large/i.test(command)),definitions,name,extensions,frameId)};
  }
  if(/^determinant$/i.test(command))command='Det';
  if(/^volume$/i.test(command)){
    command='Measure';
    argumentsList.push('"V"');
  }
  if(/^slider$/i.test(command)&&argumentsList.length===2){
    if(!scope.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic');
    return {definitions:buildDefinition('Slider',[],argumentsList,definitions,name)};
  }
  const implicitCommand=/^(Bary)?Implicit(Curve|Surface|Plane|Line|Quadric|Sphere|Circle|Conic|TwistedCubic)$/i.exec(command);
  const mapCommand=/^(Bary|Homogeneous)?(Curve|Surface)$/i.exec(command);
  const anchors=definitions.find(d=>d.name===argumentsList[0])?.kind==='tetrahedron'?1:4;
  const lieStart=lieSlots.get(command.toLowerCase());
  for(const [index,arg] of argumentsList.entries()){
    if(arg.startsWith('"')&&arg.endsWith('"')){const text:unknown=JSON.parse(arg);if(typeof text!=='string')throw new Error('表达式必须是文字');scalars.push(text);continue;}
    if(lowered==='lineseries'&&argumentsList.length===6){scalars.push(arg);continue;}
    // Parameter variables are local, even if an object has the same name.
    if(lieStart!==undefined&&index>=lieStart){scalars.push(arg);continue;}
    if(implicitCommand&&index>=(implicitCommand[1]?anchors:0)){scalars.push(arg);continue;}
    if(mapCommand&&index>=(mapCommand[1]?.toLowerCase()==='bary'?anchors:0)){
      scalars.push(arg);continue;
    }
    const named=definitions.find(d=>d.name===arg);
    const object=named??aliases.get(arg);
    if(differentialNames.has(command.toLowerCase())&&(!object||object.kind==='scalar')){
      scalars.push(arg);continue;
    }
    const weightSlot=/^(DesmicQuartic|PedalVolumeCubic|ReyeComplex|BaryLineComplex|BaryVector|BaryPoint|BaryLine|BaryPlane|BaryQuadric|Measure)$/i.test(command)&&index>=anchors;
    const hasFeature=arg.match(/[\p{L}_][\p{L}\p{N}_]*/gu)?.some(n=>featureKey(n));
    if(/^(?:FreeLine(?:Chart)?|LineComplex|BaryLineComplex(?:Points)?|(?:Bary)?QuadraticComplex|MemberLine|MemberChart|PartialMember|SectionLine|QuadraticSectionLine|ConicMember|PencilMember|PlaneMember|Axis)$/i.test(command)&&(!object||object.kind==='scalar')
      ||/^(ProductQuartic|HessianQuartic)$/i.test(command)&&index===argumentsList.length-1
      ||/^(PolarSurface|SurfacePencil)$/i.test(command)&&index>=2&&!(lowered==='surfacepencil'&&object?.kind==='point')
      ||/^(KummerQuartic|Tetrahedroid|Generator|RulingPlane|TangentPlaneFamily|ReyeMap|FocalPoint|FocalPlane|FocalDirection|FocalDiscriminant|FocalSurface|FocalCurve|Developable|CongruenceLine|PluckerCongruence|FocalPolynomial|TropeConic|TropeNodes|NodeTropes|ConfocalComplex|KummerWebMember)$/i.test(command)&&(!object||object.kind==='scalar')
      ||/^SingularPoint$/i.test(command)&&index>=1&&inputs[0]?.kind!=='lineFamily'
      ||/^(MemberPlane|DiagonalQuadricNet|(?:Orthocentric|Isodynamic|Equifacial|Trirectangular|Regular)Tetrahedron)$/i.test(command)&&index>=1
      ||/^Triangle(Center|Cubic)$/i.test(command)&&index>=(carrier?.kind==='tetrahedron'||carrier?.kind==='triangle'?1:3)
      ||/^Rotate$/i.test(command)&&index===argumentsList.length-1
      ||/^SpherePoint$/i.test(command)&&index>0
      ||/^Triangle(Point|Line)$/i.test(command)&&index>=(carrier?.kind==='triangle'?1:3)
      ||/^PolygonPoint$/i.test(command)&&index>=3
      ||/^EdgePoint$/i.test(command)&&index>=2
      ||/^PointOnPolygon$/i.test(command)&&index>=1
      ||/^CubicPoint$/i.test(command)&&index>0
      ||/^Substitute$/i.test(command)&&index===2
      ||/^(Entry|MatrixEntry|RealBlock)$/i.test(command)&&index>0
      ||/^(Scale|MatrixScale)$/i.test(command)&&object?.kind!=='vector'&&object?.kind!=='matrix'
      ||/^(VectorComponents|Combine)$/i.test(command)&&object?.kind!=='vector'
      ||/^Vector$/i.test(command)&&argumentsList.length===3){
      scalars.push(arg);continue;
    }
    if(/^(Conjugate|Re|Im)$/i.test(command)&&object&&object.kind!=='scalar'&&(named||!hasFeature)){
      inputs.push(object);continue;
    }
    if(weightSlot&&hasFeature){
      if(named)throw new Error('特征量与对象重名, 请用双引号指定特征量: "'+arg+'"');
      scalars.push(arg);
    }
    else if(/^(Complex|Re|Im|Conjugate|AbsSquared|Simplify|Expand|Factor|Scalar|Slider|HomogeneousPoint|HomogeneousPlane|PluckerLine|QuadricForm)$/i.test(command)
      ||weightSlot&&(!object||object.kind==='scalar')
      ||/^(Point|Sphere|SphereRadius|PointOnLine|PointOnPlane)$/i.test(command)&&
        (!object||object.kind==='scalar'||!named&&hasFeature&&(/^(Sphere|SphereRadius)$/i.test(command)||argumentsList.length===3&&!inputs.length)))
      scalars.push(arg);
    else if(object)inputs.push(object);
    else if(/^Complex\([^,]+,[^,]+\)$/i.test(arg))scalars.push(arg);
    else if(/^[\d\s.+*/^()\-]+$/.test(arg)||/^[\d\s.+*/^()\-sqrt]+$/.test(arg)&&arg.includes('sqrt('))scalars.push(arg);
    else throw new Error('请检查对象名或数值 '+arg);
  }
  const all=command.toLowerCase()==='intersections';
  // Preserve the unindexed intersection set for bare equations. Indexed
  // Intersect and the multi-output Intersections retain native semantics.
  if(command.toLowerCase()==='intersect'&&!scalars.length&&inputs.length===2&&
    inputs.some(d=>d.kind==='line'||d.kind==='segment')&&inputs.some(equationQuadric))
    command='IntersectEquation';
  const requestedName=all?'intersect':command.toLowerCase();
  if(requestedName==='asymptote'&&inputs.length===1&&!scalars.length)scalars.push('1');
  const options=index?(index.byName.get(requestedName)??[]):catalog;
  const candidates=options.flatMap(t=>t.command.toLowerCase()===requestedName||t.id===command?[t]:
    lineGeometryAliases[t.id]?.toLowerCase()===requestedName?[{...t,command}]:[]);
  const available=candidates.filter(t=>scope.some(i=>sameLibrary(i,t.library??BASIC_IMPORT)));
  if(!available.length&&candidates.length){
    const lib=candidates[0].library??BASIC_IMPORT;
    throw new Error('请先 import '+lib.alias+', 需要 '+lib.package+'@'+lib.version);
  }
  if(command.toLowerCase()==='intersect'&&scalars.length===1){
    const set=available.find(t=>t.kind==='pointSet'&&orderedInputs(t,inputs));
    if(set)throw new Error('请先用 R=Intersect(路径,曲面) 创建交点集, 再用 SectionPoint(R,序号) 提取交点');
  }
  if(all){
    if(scalars.length)throw new Error('Intersections 只接受几何对象');
    let tool;try{const resolved=resolveTool('Intersect',inputs,0);if(!['point','pointSet'].includes(resolved.tool.kind))throw new Error();tool=resolved.tool;}catch{tool=resolveTool('Intersect',inputs,1).tool;}
    return{definitions:buildDefinition(tool.id,inputs,tool.scalars?['all']:[],definitions,name)};
  }
  if(/^(Multiply|MatrixVector)$/i.test(command)&&inputs[0]?.kind==='vector')
    throw new Error('请将矩阵写在列向量左侧');
  const explicit=available.find(t=>t.id===command);
  const resolved=explicit&&explicit.command!==command?{tool:explicit,inputs:orderedInputs(explicit,inputs)}:resolveTool(command,inputs,!scalars.length&&/^(DesmicQuartic|PedalVolumeCubic|ReyeComplex)$/i.test(command)?1:scalars.length,available);
  if(!resolved.inputs)throw new Error('输入对象类型不匹配');
  return{definitions:buildDefinition(resolved.tool.id,resolved.inputs.map(id=>definitions.find(d=>d.id===id)!),scalars,definitions,name,extensions,frameId)};
}

function addCoefficient(name:string,definitions:readonly ConstructionDefinition[],extra:ConstructionDefinition[]){
  if(extra.length>=16)throw new Error('单次最多自动添加 16 个系数');
  const [d]=buildDefinition('Slider',[],['-5','5','1/10'],[...definitions,...extra],name);
  const slider={...d,parameters:{...d.parameters,tick:60}};
  extra.push(slider);
  return slider;
}

function inferredDefinitions(intent:NonNullable<ReturnType<typeof inferInput>>,tool:ToolDescriptor,
  definitions:readonly ConstructionDefinition[],imports:readonly LibraryImport[],catalog:ToolDescriptor[],
  extensions:readonly ToolDescriptor[],frame:ConstructionDefinition|undefined,frameId?:string):CommandResult{
  const extra:ConstructionDefinition[]=[];
  const values=[...intent.values];
  if(tool.kind==='surface'||tool.kind==='curve'){
    const local=intent.id.includes('Implicit')?['x','y','z','w','X','Y','Z','W']:tool.kind==='curve'?['t']:['u','v'];
    // Resolve coefficients once. The graph keeps the actual argument IDs,
    // so a later rename or frame switch cannot retarget the formula.
    const aliases=frameAliases(definitions,definitions.find(d=>d.id===frameId));
    for(const [i,s] of values.entries())values[i]=s.replace(/[\p{L}_][\p{L}\p{N}_]*'*/gu,(symbol,offset)=>{
      if(local.includes(symbol)||['pi','e'].includes(symbol)||isFunction(symbol)&&s[offset+symbol.length]==='('||definitions.some(d=>d.name===symbol))return symbol;
      if((frame&&symbol==='k')||featureKey(symbol)||aliases.has(symbol)||extra.some(d=>d.name===symbol))return symbol;
      if(symbol===intent.name)throw new Error('构造不能引用自身');
      if(isFunction(symbol)||catalog.some(t=>t.command.toLowerCase()===symbol.toLowerCase()))throw new Error('请输入完整的函数 '+symbol);
      if(!imports.some(i=>sameLibrary(i,BASIC_IMPORT)))throw new Error('请先导入 basic 以创建变量');
      addCoefficient(symbol,definitions,extra);
      return symbol;
    });
  }
  const all=[...definitions,...extra];
  if(/^(Bary)?Implicit(Surface|Curve)$/.test(tool.id)){
    const inferred=inferredEquation(values,!!frame);
    if(inferred)tool=catalog.find(t=>t.id===inferred)??tool;
  }
  const [d]=buildDefinition(tool.id,frame?[frame]:[],values,all,intent.name,extensions,frameId);
  if(/^(Bary)?ImplicitSurface$/.test(tool.id)&&linearTemplate(d,all)){
    const plane=(frame?'Bary':'')+'ImplicitPlane';
    return {definitions:[...extra,...buildDefinition(plane,frame?[frame]:[],values,all,intent.name,extensions,frameId)]};
  }
  return {definitions:[...extra,intent.tick===undefined?d:{...d,parameters:{...d.parameters,tick:intent.tick}}]};
}

// Only dispatch a binary shorthand when the operand types are known.
// Preserve the ordinary scalar, equation and parameter-map parsers otherwise.
function linearOperation(source:string,definitions:readonly ConstructionDefinition[],aliases:ReadonlyMap<string,ConstructionDefinition>){
  const lookup=(s:string)=>definitions.find(d=>d.name===s)??aliases.get(s);
  const neg=/^(?:([^=(),\s]+)\s*=\s*)?-\s*([\p{L}_][\p{L}\p{N}_]*'*)$/u.exec(source);
  const negative=neg&&lookup(neg[2]);
  if(negative?.kind==='matrix')return {tool:'MatrixScale',inputs:[negative],scalars:['-1'],name:neg![1]};
  if(negative?.kind==='vector')return {tool:'Scale',inputs:[negative],scalars:['-1'],name:neg![1]};
  const combination=/^(?:([^=(),\s]+)\s*=\s*)?([+-]?[\w.]+)\s*\*\s*(\w+)\s*([+-])\s*([\w.]+)\s*\*\s*(\w+)$/.exec(source);
  if(combination){
    const [,name,s,u,sign,t,v]=combination;
    const a=lookup(u),b=lookup(v);
    if(a?.kind==='vector'&&b?.kind==='vector')return {tool:'Combine',inputs:[a,b],scalars:[s,sign+t],name};
  }
  const token=/^(?:([^=(),\s]+)\s*=\s*)?([-+]?[^=()+*/\s-]+)\s*([+*/-])\s*([-+]?[^=()+*/\s-]+)$/.exec(source);
  if(!token)return;
  const [,name,left,op,right]=token;
  const a=lookup(left),b=lookup(right);
  if(a?.kind==='list'||b?.kind==='list')return;
  const result=(tool:string,inputs:ConstructionDefinition[],scalars:string[]=[])=>({tool,inputs,scalars,name});
  if(a?.kind==='point'&&b?.kind==='point'&&op==='-')return result('Vector',[b,a]);
  if(a?.kind==='matrix'||b?.kind==='matrix'){
    if(a?.kind==='matrix'&&b?.kind==='matrix'){
      if(op==='/')throw new Error('请用 Inverse 求逆后按顺序相乘');
      return result(op==='+'?'MatrixAdd':op==='-'?'MatrixSubtract':'MatrixMultiply',[a,b]);
    }
    if(op==='*'&&a?.kind==='matrix'&&b?.kind==='vector')return result('MatrixVector',[a,b]);
    if(op==='*'&&b?.kind==='matrix'&&(!a||a.kind==='scalar'))return result('MatrixScale',[b],[left]);
    if((op==='*'||op==='/')&&a?.kind==='matrix'&&(!b||b.kind==='scalar'))return result('MatrixScale',[a],[op==='/'?'1/('+right+')':right]);
    throw new Error('矩阵可相加减, 相乘, 数乘或左乘列向量');
  }
  if(a?.kind!=='vector'&&b?.kind!=='vector')return;
  if(a?.kind==='vector'&&b?.kind==='vector'){
    if(op==='+'||op==='-')return result(op==='+'?'Add':'Subtract',[a,b]);
    throw new Error('向量的乘积请明确使用 Dot 或 Cross');
  }
  if(a&&b&&op==='+'&&(a.kind==='point'||b.kind==='point'))return result('Translate',[a,b]);
  if(op==='*'&&b?.kind==='vector')return result('Scale',[b],[left]);
  if((op==='*'||op==='/')&&a?.kind==='vector')return result('Scale',[a],[op==='/'?'1/('+right+')':right]);
}

function geometryMatrixCommand(name:string,args:string[],definitions:readonly ConstructionDefinition[],
  aliases:ReadonlyMap<string,ConstructionDefinition>,frame?:ConstructionDefinition){
  const command=name.toLowerCase();
  const output=({point:'Point',barypoint:'Point',homogeneouspoint:'Point',plane:'Plane',line:'Line',quadric:'Quadric',baryplane:'Plane',baryline:'Line',baryquadric:'Quadric',
    homogeneousplane:'Plane',pluckerline:'Line',quadricform:'Quadric'} as Record<string,string>)[command];
  if(!args.length||(!output&&!/^(?:world|bary)?matrix$/.test(command)))return;
  const lookup=(s:string)=>definitions.find(d=>d.name===s)??aliases.get(s);
  const source=lookup(args[args.length-1]);
  if(!source)return;
  const input=({lineFamily:'Family',point:'Point',line:'Line',segment:'Line',plane:'Plane',sphere:'Sphere',quadric:'Quadric'} as Record<string,string>)[source.kind];
  if(output?source.kind!=='matrix':!input)return;
  const anchors=args.slice(0,-1).map(s=>{
    const item=lookup(s);
    if(!item)throw new Error('找不到标架输入 '+s);
    return item;
  });
  const explicitWorld=command==='worldmatrix'||['homogeneouspoint','homogeneousplane','pluckerline','quadricform'].includes(command);
  if(explicitWorld&&anchors.length)throw new Error('世界坐标命令不接受标架');
  if(!anchors.length&&frame&&!explicitWorld&&command!=='barymatrix')anchors.push(frame);
  if(!anchors.length&&command.startsWith('bary'))throw new Error('请指定四面体标架');
  const operation=output?output+'FromMatrix':input+'Matrix';
  return {command:(anchors.length?'Bary':'')+operation,inputs:[...anchors,source]};
}
