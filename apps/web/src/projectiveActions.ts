import type {ConstructionDefinition as Definition,ObjectKind} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {automaticName,splitArguments,rangeEndpoint,relationKind} from '@projective3d/basic';
import {PROJECTIVE_IMPORT} from '@projective3d/basic/projective';
import {buildDefinition,hasLibrary,parseAction,tools} from './toolkit.ts';
import {exactInput,kleinFrame,mapMatrix,resolveRelation,type MapTool} from './projectiveMethods.ts';
import {canChain,imageCandidate} from './projectiveValidation.ts';

export type MatrixDraft={rows:number;cols:number;cells:string[]};
export type MapTab='define'|'image'|'compare';
export type MapRequest={tool?:MapTool;tab:MapTab;map?:string;ids:readonly string[]};
export type ImagePair={original:Definition;image:Definition};
export type MapOperation=
  |{kind:'matrix';frame?:string;name:string;matrix:string|readonly string[]}
  |{kind:'pairs';frame?:string;name:string;source:readonly string[];target:readonly string[]}
  |{kind:'relation';variant:string;name:string;inline?:MatrixDraft;frame?:string;ids:readonly string[];scalars?:readonly string[];conjugate?:boolean}
  |{kind:'image';map:string;ids:readonly string[];inverse?:boolean}
  |{kind:'inverse';map:string;name:string}
  |{kind:'compose';map:string;after:string;name:string};

const images=tools.filter(t=>t.library?.package===PROJECTIVE_IMPORT.package&&/^Map(Strict)?Image/.test(t.id));
const imageTool=(kind:ObjectKind)=>images.find(t=>t.id.startsWith('MapImage')&&t.inputs[1]===(kind==='segment'?'line':kind));
export function canMap(d:Definition){return !!imageTool(d.kind);}
export function isMap(d:Definition){return !d.internal&&(d.kind==='projectiveMap'||!!relationKind(d));}
const operations={
  space:['InverseMap','ComposeMaps'],
  range:['RangeInverse','RangeCompose'],
  correlation:['InverseCorrelation','ComposeCorrelations'],
  planarPolarity:['InversePlanarPolarity','ComposePlanarPolarities'],
  ruling:['RulingMapInverse',undefined],
  klein:['KleinKleinInverse','KleinComposeKlein'],
  biform:['BiformReverseCorrespondence','BiformCompose']
} as const;
type Results=SessionState['results'];
export function canCompose(first:Definition,after:Definition,definitions:readonly Definition[],results?:Results){
  if(!isMap(first)||!isMap(after)||relationKind(first)==='ruling'||relationKind(first)!==relationKind(after)||!canChain(first,after,results))return false;
  if(!relationKind(first))return true;
  if(!exactInput(first,results)||!exactInput(after,results))return false;
  return relationKind(first)!=='range'||rangeEndpoint(first,definitions,false)===rangeEndpoint(after,definitions,true);
}

// Resolve a range's endpoint types once per list, including inverse and
// composition chains. Incidence on the carrier stays an exact kernel test.
function imageResolver(map:Definition,definitions:readonly Definition[],results?:Results,inverse=false){
  const relation=relationKind(map);
  if(!isMap(map)||relation&&!exactInput(map,results))throw new Error('请选择有效的射影变换或对应');
  const source=relation==='range'?rangeEndpoint(map,definitions,!inverse):undefined;
  const target=relation==='range'?rangeEndpoint(map,definitions,inverse):undefined;
  const action=inverse?'MapPreimage':'MapStrictImage';
  return (d:Definition)=>{
    if(d.internal||!imageCandidate(map,d,results,inverse))return;
    if(!relation)return imageTool(d.kind)?.id.replace('MapImage',action);
    if(!exactInput(d,results))return;
    if(relation==='ruling')return d.kind==='point'?'RulingMapImage':undefined;
    const kind=d.kind==='segment'?'line':d.kind;
    if(relation==='biform'){
      const op=inverse?'BiformPreimage':'BiformImage';
      if(mapMatrix(d,results,'parameter'))return op;
      const entry=results?.get(map.id);
      const tag=entry?.status==='valid'?entry.value.biformRange?.entries[inverse?4:0][0]:undefined;
      const target=tag==='1'?'point':tag==='2'?'line':tag==='3'?'plane':undefined;
      return target===kind?op+kind[0].toUpperCase()+kind.slice(1):undefined;
    }
    if(relation==='correlation'&&kind==='lineFamily'){
      const r=results?.get(d.id),type=r?.status==='valid'?r.value.lineFamily?.type:undefined;
      return type==='star'||type==='field'?(inverse?'CorrelateInverselineFamily':'CorrelatelineFamily'):undefined;
    }
    if(relation==='klein'){
      if(kind!=='line'&&kind!=='lineFamily')return;
      if(kind==='lineFamily'){
        const r=results?.get(d.id);
        if(r?.status==='valid'&&!r.value.lineFamily)return;
      }
      return (inverse?'KleinKleinPreimage':'KleinKleinImage')+(kind==='line'?'Line':'Family');
    }
    if(kind!=='point'&&kind!=='line'&&kind!=='plane')return;
    if(relation==='correlation')return (inverse?'CorrelateInverse':'Correlate')+kind;
    if(relation==='planarPolarity')return kind==='plane'?undefined:(inverse?'PlanarCorrelateInverse':'PlanarCorrelate')+kind;
    if(source?.toLowerCase()===kind)return (inverse?'RangePreimage':'Range')+target+source;
  };
}
export function mapSources(map:Definition,definitions:readonly Definition[],results?:Results,inverse=false){
  if(!isMap(map)||relationKind(map)&&!exactInput(map,results))return [];
  const resolve=imageResolver(map,definitions,results,inverse);
  return definitions.filter(d=>resolve(d));
}
export function mappedPairs(definitions:readonly Definition[],map:string):ImagePair[]{
  const byId=new Map(definitions.map(d=>[d.id,d]));
  return definitions.flatMap(image=>{
    if(image.inputs[0]!==map||image.tool.package!==PROJECTIVE_IMPORT.package||
      !images.some(t=>t.id===image.tool.name))return [];
    const original=byId.get(image.inputs[1]);
    return original?[{original,image}]:[];
  });
}

export function mapForSelection(definitions:readonly Definition[],ids:readonly string[]){
  const byId=new Map(definitions.map(d=>[d.id,d]));
  for(const id of ids){
    const d=byId.get(id);
    if(d&&isMap(d))return id;
    const parent=d&&byId.get(d.inputs[0]);
    if(parent&&isMap(parent))return parent.id;
  }
  return definitions.find(isMap)?.id;
}

export function suggestion(defs:readonly Definition[]){
  return automaticName('projectiveMap',defs);
}

// Build a real dependency only at submission. The entries and their
// consumer are added in one undoable transaction.
export function inputMatrix(state:Pick<SessionState,'imports'|'definitions'|'frameId'>,draft:MatrixDraft,name?:string){
  const {rows,cols}=draft,cells=draft.cells.map(s=>s.trim());
  if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||cols<1||rows>17||cols>17||
    cells.length!==rows*cols||cells.some(s=>!s||splitArguments(s).length!==1))throw Error('请在每格填写一个表达式');
  const data=Array.from({length:rows},(_,i)=>'('+cells.slice(i*cols,(i+1)*cols).join(',')+')');
  const parsed=parseAction('Matrix('+data.join(',')+')',state.definitions,state.imports??[],state.frameId);
  if(!('definitions' in parsed)||parsed.definitions.length!==1||parsed.definitions[0].kind!=='matrix')
    throw Error('请输入完整的矩阵');
  const m=parsed.definitions[0];
  return m.name===name?{...m,name:automaticName('matrix',[...state.definitions,m])}:m;
}

// Resolve the actual IDs, even for renamed objects and frame aliases. All
// rows are built before a single document.add so failures cannot split a set.
export function planMap(state:Pick<SessionState,'imports'|'definitions'|'frameId'>&{results?:Results},op:MapOperation){
  if(op.kind==='matrix'){
    const {name,matrix,frame}=op;
    return planMap(state,{kind:'relation',variant:'entries',name,frame,
      ids:[typeof matrix==='string'?matrix:''],inline:typeof matrix==='string'?undefined:{rows:4,cols:4,cells:[...matrix]}});
  }
  const {definitions,imports=[],frameId,results}=state;
  if(!hasLibrary(imports,PROJECTIVE_IMPORT))throw new Error('请先导入射影库');
  const byId=new Map(definitions.map(d=>[d.id,d]));
  const lookup=(id:string,kind?:ObjectKind)=>{
    const d=byId.get(id);
    if(!d||d.internal||kind&&kind!==d.kind)throw new Error('请检查输入对象和类型');
    return d;
  };
  const added:Definition[]=[],all=[...definitions],out:string[]=[];
  const add=(tool:string,inputs:Definition[],name?:string,scalars:readonly string[]=[])=>{
    const result=buildDefinition(tool,inputs,scalars,all,name,frameId);
    if(result.length!==1)throw new Error('变换工具应只生成一个输出');
    added.push(...result);all.push(...result);out.push(result[0].id);
  };
  if(op.kind==='image'){
    const map=lookup(op.map),resolve=imageResolver(map,definitions,results,op.inverse);
    if(!op.ids.length)throw new Error('请至少选择一个原像');
    for(const id of new Set(op.ids)){
      const d=lookup(id),tool=resolve(d);
      if(!tool)throw new Error(d.name+' 暂不支持射影变换');
      add(tool,[map,d]);
    }
  }else{
    const name=op.name.trim()||suggestion(definitions);
    if(!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name))throw new Error('名称需以字母或下划线开头, 可包含数字');
    if(definitions.some(d=>d.name===name))throw new Error('名称已被使用');
    if(op.kind==='inverse'||op.kind==='compose'){
      const map=lookup(op.map),relation=relationKind(map);
      if(!isMap(map)||relation&&!exactInput(map,results))throw new Error('请选择有效的射影变换或对应');
      const [inverse,compose]=operations[relation??'space'];
      if(op.kind==='inverse')add(inverse,[map],name);
      else{
        const after=lookup(op.after);
        if(!compose||!canCompose(map,after,definitions,results))throw new Error('请检查两次对应的类型和中间元素');
        add(compose,[after,map],name);
      }
    }else{
      const frame=op.frame?[lookup(op.frame,'tetrahedron')]:[];
      const tool=frame.length?'BaryProjectiveMap':'ProjectiveMap';
      if(op.kind==='relation'){
        const scalars=(op.scalars??[]).map(s=>s.trim());
        const inputs=op.ids.map(id=>{
          if(id||!op.inline||added.length)return lookup(id);
          const m=inputMatrix(state,op.inline,name);
          added.push(m);all.push(m);
          return m;
        });
        if(op.variant==='spatial5'&&inputs.length===10&&inputs.every(d=>d.kind==='point')){
          return planMap(state,{kind:'pairs',source:op.ids.slice(0,5),target:op.ids.slice(5),name,frame:frameId});
        }
        const basis=frame[0]??(frameId&&kleinFrame(op.variant,inputs[0])?lookup(frameId,'tetrahedron'):undefined);
        const resolved=resolveRelation(op.variant,inputs,scalars,basis,results,op.conjugate);
        add(resolved.tool,resolved.inputs,name,scalars);
      }else{
        const points=(ids:readonly string[])=>{
          if(ids.length!==5||new Set(ids).size!==5||ids.includes(''))throw new Error('每列需要五个不同的点');
          return ids.map(id=>lookup(id,'point'));
        };
        add(tool+'Pairs',[...frame,...points(op.source),...points(op.target)],name);
      }
    }
  }
  return {added,out};
}
