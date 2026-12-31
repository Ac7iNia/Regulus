import {initialViewOptions,partKey,type ConstructionDefinition as Definition,type KernelPort} from '@projective3d/contracts';
import {ConstructionDocument,IncrementalEvaluator} from '@projective3d/document';
import type {ProgramTask,ProgramReply} from './commandProgramClient.ts';
import {createRegistry,parseCommand} from './toolkit.ts';
import {ggbBranchMatches,locateGgbPoint} from './ggbPoints.ts';
import {tangentMatches} from './ggbTangent.ts';
import {prepareGgbSection} from './ggbPolySection.ts';
import {resolveGgbView} from './ggbView.ts';
import {ggbTimeout,type GgbPlan,type GgbNode} from './ggbTypes.ts';

const kindByType:Record<string,string>={
  点:'point',直线:'line',射线:'line',线段:'segment',平面:'plane',球:'sphere',圆:'circle',圆锥曲线:'curve',
  四面体:'tetrahedron',三角形:'triangle',多边形:'polygon',数值:'scalar',长度:'scalar',常数:'scalar',
  轨迹:'curve',有限圆锥:'surface',函数:'scalar',参数曲线:'curve',参数曲面:'surface',列表:'list',向量:'vector',二次曲面:'quadric',隐式曲线:'curve',隐式曲面:'surface'
};

export type GgbProgress=(event:{phase:'append'|'evaluate'|'collect';step?:number;kind?:string;tool?:string})=>void;

// Only native definitions assembled in this isolated document can be referenced.
// No program expansion, edits, library imports or references into the destination.
export function stageGeogebra(task:ProgramTask,plan:GgbPlan,kernel:KernelPort,onStep?:GgbProgress):ProgramReply{
  const registry=createRegistry(),doc=new ConstructionDocument(registry);
  doc.load([],task.imports,task.defaultStyles);
  const {precisionMode,allowNumericFallback,requireDD}=task.precision??initialViewOptions;
  const steps=new Map<string,number>();
  let partial=false;
  const evaluator=new IncrementalEvaluator(registry,kernel,d=>{
    if(performance.now()>deadline){
      partial=true;
      return ggbTimeout;
    }
    if(onStep){
      const step=steps.get(d.name)??stepNumber;
      onStep({phase:'evaluate',step,kind:plan.steps[step-1]?.[0].kind,tool:d.tool.name});
    }
  });
  const ggbIssues:{label:string;reason:string}[]=[],ggbCommands:Record<string,string>=Object.create(null);
  const owners=new Map<string,GgbNode>(),deadline=performance.now()+12000;
  const declared=new Set(task.definitions.map(d=>d.name));
  if(plan.steps.reduce((n,s)=>n+s.length,0)>2048)throw new Error('展开后的构造超过 2048 项');
  let stepNumber=0;
  function evaluate(extra:Definition[]=[],base=doc.definitions){
    const reply=evaluator.evaluate({revision:doc.revision,precisionMode,allowNumericFallback,requireDD,
      definitions:extra.length?[...base,...extra]:base,imports:doc.imports});
    if(reply.error)throw new Error(reply.error);
    return new Map(reply.results);
  }
  function current(label:string){
    const d=doc.definitions.find(d=>d.name===label);
    return d&&evaluate().get(d.id);
  }
  function parse(node:GgbNode,body:string,parts:boolean){
    if(node.kind==='多面体')throw new Error('仅支持该立体的面, 棱和顶点');
    if(!body||body.length>4096||!(/^[A-Za-z][A-Za-z0-9_]{0,39}$/).test(node.label)||declared.has(node.label))
      throw new Error('导入名称冲突或表达式无效');
    // Each explicitly named source edge is a separate editable output. Do
    // not let the parser silently reuse a different edge with equal endpoints.
    const available=parts?doc.definitions.filter(d=>d.kind==='point'):doc.definitions;
    const action=parseCommand(node.label+'='+body,available,doc.imports);
    const polygon=!parts&&node.kind==='多边形'&&'definitions' in action&&action.definitions[0]?.tool.name==='Polygon';
    if(!('definitions' in action)||!action.definitions.length||action.definitions[0].name!==node.label||
      action.definitions.some(d=>d.tool.package!=='projective3d.basic')||!parts&&!polygon&&action.definitions.length!==1)
      throw new Error('导入仅允许匹配的内置构造');
    return polygon?action.definitions.slice(0,1):action.definitions;
  }
  let xyPlane:string|undefined;
  function append(nodes:GgbNode[]){
    const root=nodes[0],parts=nodes.length>1;
    let body=root.body;
    if(root.xy&&!task.toolExtraction){
      if(!xyPlane){
        const taken=new Set(plan.steps.flat().map(n=>n.label));
        let i=1;
        do{xyPlane='GgbXY'+i++;}while(taken.has(xyPlane)||declared.has(xyPlane));
        append([{label:xyPlane,body:'HomogeneousPlane(0,0,1,0)',kind:'平面',internal:true,visible:false}]);
      }
      body='Point('+[xyPlane,...root.xy].join(',')+')';
    }
    if(root.carrier){
      const r=current(root.carrier);
      if(!r||r.status!=='valid')throw new Error('附着载体当前不可用');
      body=locateGgbPoint(root,r.value,kernel);
      if(root.region)body=body.replace(/^Point\([^,]+,/,'PointInPolygon('+root.region+',');
    }
    let defs=parse(root,body,parts);
    if(root.alternate){
      const matches=()=>{
        const r=evaluate([...defs]).get(defs[0].id);
        return r&&(root.kind==='直线'?tangentMatches:ggbBranchMatches)(root,r);
      };
      if(!matches()){
        body=root.alternate;
        defs=parse(root,body,parts);
        if(!matches())throw new Error('结果与源文件分支不符');
      }
    }
    const slots=new Map(nodes.slice(1).map(n=>[n.part,n]));
    if(defs.length!==nodes.length||slots.size!==nodes.length-1)throw new Error('部件数量与源构造不符');
    const mapped=defs.map((d,i)=>{
      const part=partKey(d);
      const node=i===0?root:part&&slots.get(part);
      if(!node||d.kind!==kindByType[node.kind]||declared.has(node.label))throw new Error('原生输出类型或部件不匹配');
      const definition:Definition={...d,name:node.label,
        ...i>0&&{partMode:'named' as const},
        ...d.inputs.length>0&&['point','line','plane'].includes(d.kind)&&
          {parameters:{...d.parameters,finiteReal:true as const}},
        ...node.tick!==undefined&&d.tool.name==='Slider'&&{parameters:{...d.parameters,tick:node.tick}},
        ...(node.visible!==undefined||node.appearance)&&{appearance:{...d.appearance,...node.appearance,...node.visible!==undefined&&{visible:node.visible}}}};
      return {definition,node};
    });
    doc.add(mapped.map(m=>m.definition));
    if(root.hint)ggbCommands[root.label]=root.label+'='+body;
    for(const {definition,node} of mapped){
      owners.set(definition.id,node);
      declared.add(node.label);
    }
  }
  function pair(step:GgbNode[]){
    // Match the two source slots as a single permutation. Matching each
    // independently could bind both labels to the very same intersection.
    const candidates=step.map(node=>{
      const d=parse(node,node.body,false)[0];
      if(d.kind!==kindByType[node.kind])throw new Error('原生输出与源图类型不符');
      return {...d,parameters:{...d.parameters,finiteReal:true as const}};
    });
    const values=evaluate(candidates);
    const fits=(swap:boolean)=>step.every((node,i)=>{
      if(!node.hint)return true;
      const r=values.get(candidates[swap?1-i:i].id);
      return r&&(node.kind==='直线'?tangentMatches:ggbBranchMatches)(node,r);
    });
    const reverse=!fits(false);
    if(reverse&&!fits(true))throw new Error('两个输出与源文件分支无法一一匹配');
    // Reuse the verified IDs so the incremental evaluator does not recompute
    // both radical intersections solely to assign their source names.
    const mapped=step.map((node,i)=>{
      const j=reverse?1-i:i,d=candidates[j];
      if(d.kind!==kindByType[node.kind])throw new Error('输出分支类型不符');
      return {node,body:step[j].body,definition:{...d,name:node.label,
        appearance:{...d.appearance,...node.appearance,...node.visible!==undefined&&{visible:node.visible}}}};
    });
    doc.add(mapped.map(m=>m.definition));
    for(const {definition,node,body} of mapped){
      owners.set(definition.id,node);
      declared.add(node.label);
      ggbCommands[node.label]=node.label+'='+body;
    }
  }
  function align({outputs,normals}:NonNullable<GgbPlan['pointGroups']>[number]){
    const defs=outputs.map(o=>doc.definitions.find(d=>d.name===o.label));
    if(!defs.every((d):d is Definition=>d?.kind==='point'))return;
    const values=evaluate();
    // This is only an initial permutation of complete, independently computed
    // candidates. Never fit coordinates or guess between coincident branches.
    const compare=(results:typeof values)=>outputs.map(o=>defs.filter(d=>{
      const r=results.get(d.id);
      return r&&ggbBranchMatches({kind:'点',body:'',hint:o.hint},r);
    }));
    const direct=(m:Definition[][])=>m.every((row,i)=>row.includes(defs[i]));
    const unique=(m:Definition[][])=>m.every(row=>row.length===1)&&new Set(m.map(row=>row[0])).size===defs.length;
    let matches=compare(values);
    if(direct(matches))return;
    if(!unique(matches)&&normals?.length&&!partial){
      // A horizontal GeoGebra face can use +z even when the ordered cross
      // product points down. Try one alternate convention for this macro only.
      // Require exact horizontal normals and verify the complete output tuple.
      const local=new Set(normals);
      let changed=false;
      const trial=doc.definitions.map(d=>{
        if(!local.has(d.name)||!owners.get(d.id)?.sectionNormal||d.tool.name!=='Cross'||d.inputs.length!==2)return d;
        const r=values.get(d.id);
        if(r?.status!=='valid'||r.value.approximate)return d;
        const v=r.value.vector?.components;
        if(!v||v.length!==3||!v.slice(0,2).every(c=>typeof c==='string'?c==='0':c[0]==='0'&&c[1]==='0')||
          typeof v[2]==='string'||v[2][1]!=='0'||!/^-[1-9]\d*(?:\/[1-9]\d*)?$/.test(v[2][0]))return d;
        changed=true;
        return {...d,inputs:[d.inputs[1],d.inputs[0]]};
      });
      if(changed){
        const other=compare(evaluate([],trial));
        if(!partial&&(direct(other)||unique(other))){
          doc.replace(trial);
          if(direct(other))return;
          matches=other;
        }
      }
    }
    if(!unique(matches)){
      for(const d of defs)ggbIssues.push({label:owners.get(d.id)?.originalLabel??d.name,reason:'工具输出与源图分支不符'});
      const invalid=new Set(defs.map(d=>d.id));
      for(const d of doc.definitions)if(d.inputs.some(id=>invalid.has(id)))invalid.add(d.id);
      doc.replace(doc.definitions.filter(d=>!invalid.has(d.id)));
      return;
    }
    const labels=defs.map(d=>owners.get(d.id)!);
    const assigned=new Map(matches.map(([d],i)=>[d.id,labels[i]]));
    doc.replace(doc.definitions.map(d=>{
      const node=assigned.get(d.id);
      if(!node)return d;
      owners.set(d.id,node);
      ggbCommands[node.label]=node.label+'='+labels[defs.indexOf(d)].body;
      return {...d,name:node.label,appearance:{...node.appearance,visible:node.visible??true}};
    }));
  }
  const checkpoints=new Map(plan.pointGroups?.map(g=>[g.after,g]));
  doc.begin();
  for(const [index,step] of plan.steps.entries()){
    if(partial||performance.now()>deadline){
      partial=true;
      for(const node of step)if(!node.internal)ggbIssues.push({label:node.originalLabel??node.label,reason:ggbTimeout});
      continue;
    }
    stepNumber=index+1;
    onStep?.({phase:'append',step:stepNumber,kind:step[0]?.kind});
    if(onStep)for(const n of step)steps.set(n.label,stepNumber);
    let batch=step;
    if(step.length===12&&step[0].kind==='四面体'&&step[1].body.startsWith('RegularApex(')){
      try{
        append([step[1]]);
        batch=[step[0],...step.slice(2)];
      }catch(error){
        for(const n of step)if(!n.internal)ggbIssues.push({label:n.originalLabel??n.label,
          reason:error instanceof Error?error.message:'无法恢复正四面体'});
        continue;
      }
    }
    if(step.length>1&&step[0].kind==='多边形'&&step[0].body.startsWith('Intersect(')){
      try{batch=prepareGgbSection(step,append,current);}
      catch(error){
        for(const n of step)if(!n.internal&&!declared.has(n.label))ggbIssues.push({label:n.originalLabel??n.label,
          reason:error instanceof Error?error.message:'截面无法匹配'});
        continue;
      }
    }
    if(step.length===2&&step.some((n,i)=>(n.kind==='点'||n.kind==='直线')&&n.alternate===step[1-i].body)){
      try{pair(step);batch=[];}
      catch(error){
        for(const n of step)if(!n.internal)ggbIssues.push({label:n.originalLabel??n.label,
          reason:error instanceof Error?error.message:'交点无法匹配'});
        continue;
      }
    }
    const groups=batch.some(n=>n.part)?[batch]:batch.map(n=>[n]);
    for(const group of groups){
      try{append(group);}
      catch(error){
        for(const node of group)if(!node.internal)ggbIssues.push({label:node.originalLabel??node.label,
          reason:error instanceof Error?error.message:'构造未能转换'});
      }
    }
    const tuple=checkpoints.get(index+1);
    if(tuple)align(tuple);
  }
  doc.end();
  const results=evaluate(),live=new Set<string>(),rejected=new Map<string,string>();
  onStep?.({phase:'collect'});
  for(const d of doc.definitions){
    const node=owners.get(d.id)!,result=results.get(d.id);
    const upstream=d.inputs.find(id=>rejected.has(id));
    // The native kernel also admits complex and ideal intersections. A real
    // Euclidean drawing cannot use their midpoint as a seemingly valid point.
    if(upstream)rejected.set(d.id,rejected.get(upstream)!);
    else if(result?.status!=='valid'){
      // Explicitly undefined intersections can revive after a drag. Missing
      // dependencies, unsupported operations and bad snapshots cannot.
      if(!node.initiallyUndefined||result?.status!=='invalid'||!d.tool.name.startsWith('Intersect'))
        rejected.set(d.id,result?.reason??'无法计算');
      else ggbCommands[node.label]=node.label+'='+node.body+' (当前未定义)';
    }
    else if(d.kind==='point'&&d.inputs.length&&
      (result.displayReason==='non-real'||result.displayReason==='at-infinity'))
      rejected.set(d.id,'在原图的实欧氏几何中没有有限点');
    else if(node.hint&&!node.alternate&&!(node.kind==='直线'?tangentMatches:ggbBranchMatches)(node,result))
      rejected.set(d.id,'结果与源文件初始位置不符');
    if(node.internal)continue;
    if(rejected.has(d.id))ggbIssues.push({label:node.originalLabel??node.label,reason:rejected.get(d.id)!});
    else live.add(d.id);
  }
  // An unsupported branch cannot leave private definitions in an otherwise
  // valid drawing. Retain the union of ancestors of the accepted outputs.
  const byId=new Map(doc.definitions.map(d=>[d.id,d]));
  for(const id of live)for(const input of byId.get(id)!.inputs)live.add(input);
  const changes:Definition[]=[];
  for(const d of doc.definitions){
    if(!live.has(d.id))continue;
    if(owners.get(d.id)!.internal){
      const {partMode:_,...local}=d;
      changes.push({...local,internal:true,programLocal:true,name:'$'+d.id,appearance:{visible:false}});
    }else changes.push(d);
  }
  const exported=new Map(changes.filter(d=>!d.internal).map(d=>[d.name,d.id]));
  const ggbTexts=plan.pageTexts?.flatMap(text=>{
    if(!text.references?.length)return [text];
    if(text.references.some(ref=>!exported.has(ref.id))){
      ggbIssues.push({label:text.name??'文本',reason:'动态文本引用的构造未能导入'});
      return [];
    }
    return [{...text,references:text.references.map(ref=>({...ref,id:exported.get(ref.id)!}))}];
  });
  if(partial&&(!changes.length&&!ggbTexts?.length||task.toolExtraction))throw new Error(ggbTimeout);
  return {...partial&&{ggbPartial:true},program:task.program,revision:task.revision,changes,imports:task.imports,ggbIssues,ggbCommands,ggbTexts,
    ggbView:resolveGgbView(plan.view,changes,plan.steps)};
}
