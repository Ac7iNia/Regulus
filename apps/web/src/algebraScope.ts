import {partName,partValue} from './algebraFragments.ts';
import {evaluateFormula,normalizeExpression,objectType,type AlgebraValue} from '@projective3d/basic/algebra';
import {geometryFormula,sameDrawingSource,type Drawing} from './algebraGeometry.ts';
import {intrinsicFormula,isIntrinsic,sameIntrinsicSource} from './algebraIntrinsic.ts';
import {drawingKeys,usesDrawing,type FormulaRow,type Recipe} from './algebraDocument.ts';
import {formulaDependencies,orderedFormulaRows} from './algebraDag.ts';
import type {Domain} from './algebraSheets.ts';
export {dependentRows} from './algebraDag.ts';

export type CellResult=ReturnType<typeof evaluateFormula>;
export type AlgebraObject={id:string;name:string;type:string;value:AlgebraValue;row:FormulaRow};
type Rows=readonly FormulaRow[];
export interface Scope{
  rows:Rows;
  linked?:ReadonlyMap<string,AlgebraObject>;
  domain:Domain;
  drawing?:Drawing;
  results:Map<string,CellResult>;
  objects:Map<string,AlgebraObject>;
  names:Map<string,string>;
}
function evaluate(input:string,domain:Domain,resolve:(key:string)=>AlgebraValue|undefined,restore=false):CellResult{
  const intrinsic=intrinsicFormula(input,resolve);
  if(intrinsic)return intrinsic.name==='i'&&domain==='C'?{name:'i',error:'复数域中 i 为虚数单位'}:intrinsic;
  let numerical=false;
  const result=evaluateFormula(input,domain,key=>{
    const value=resolve(key);
    if(isIntrinsic(value))numerical=true;
    return value;
  },restore);
  if(numerical&&!isIntrinsic(result.value))return {name:result.name,error:'绘图度量和数值张量不能用于精确代数运算'};
  return result;
}
export function replayInput({rows,domain,mode}:Recipe,drawing?:Drawing):AlgebraValue|undefined{
  const source=evaluateRows(rows,domain,undefined,mode==='private'?drawing:undefined);
  return source.results.get(rows.at(-1)!.id)?.value;
}
function compute(row:FormulaRow,scope:Scope):CellResult{
  if(row.referenceId){
    const source=scope.results.get(row.referenceId);
    return source?{...source,name:undefined}:{error:'引用失效'};
  }
  if(row.link){
    const {id,name,type}=row.link;
    const source=scope.linked?.get(id);
    if(!source)return {name,error:'全局来源已失效'};
    if(source.type!==type)return {name,error:'全局来源类型已更改'};
    return {name,value:source.value};
  }
  const frozen=new Map<string,AlgebraValue>();
  if(row.fixed){
    for(const [key,recipe] of Object.entries(row.fixed)){
      const {name}=recipe;
      const value=replayInput(recipe,scope.drawing);
      if(!value)return {name,error:'固定来源不可用'};
      if(key==='__all')return {name,value:{...value,objectId:row.id}};
      frozen.set(key,value);
    }
  }
  if(row.expression&&row.draft.value.includes('Pick')){
    for(const [name,id] of Object.entries(row.bindings??{})){
      const role=partName.exec(name)?.[1];
      if(!role)continue;
      const value=partValue(scope.rows.find(source=>source.id===id),role,scope);
      if(!value)return {error:'子式已变化, 请重新选择'};
      frozen.set(name,value);
    }
  }
  const resolve=(name:string)=>{
    if(frozen.has(name))return frozen.get(name);
    const id=row.bindings&&Object.hasOwn(row.bindings,name)?row.bindings[name]:undefined;
    return id?scope.objects.get(id)?.value??scope.results.get(id)?.value:undefined;
  };
  const geometry=geometryFormula(row.draft.value,scope.drawing,row);
  const result:CellResult=geometry??evaluate(row.expression??row.draft.value,scope.domain,resolve,true);
  if(!geometry&&row.bindings&&Object.keys(row.bindings).some(key=>!resolve(key)))return {name:result.name,error:'引用的代数对象已失效'};
  return attachIdentity(row,scope,result);
}

function attachIdentity(row:FormulaRow,scope:Scope,result:CellResult){
  // Direct declarations own the indeterminates. Aliases, sheet links and
  // values over this ring keep the source space, even after a rename.
  const space=result.value?.space;
  if(result.value?.classical===true&&space&&typeof space==='object'&&
      ['PolynomialRing','CoordinateRing','QuotientRing','Quotient'].includes(result.operation??'')){
    result.value={...result.value,space:{...space,id:row.id}};
  }
  if(result.identity&&result.value){
    const source=result.value.source as AlgebraValue;
    const owner=source.objectId&&scope.objects.get(source.objectId);
    if(owner)result.name='id_'+owner.name;
  }
  if(result.name&&result.value){
    const display=result.value.family==='abstract'?result.name:result.value.display;
    result.value={...result.value,display,objectId:row.id};
  }
  return result;
}

// Stable dependencies, not line positions or the latest spelling, control
// invalidation. Keystrokes and chapter folding reuse prior exact values.
export function evaluateRows(rows:Rows,domain:Domain,previous?:Scope,drawing?:Drawing,linked?:Scope['linked'],
    options?:{defer?:string;bound?:{row:FormulaRow;result:CellResult}}):Scope{
  if(previous?.domain!==domain)previous=undefined;
  if(previous?.rows===rows&&previous.linked?.size===linked?.size&&
      (!linked||[...linked].every(([id,value])=>previous?.linked?.get(id)?.value===value.value))){
    if(previous.drawing===drawing)return previous;
    if(!rows.some(usesDrawing))return {...previous,drawing};
  }
  const scope:Scope={rows,domain,drawing,linked,results:new Map(),objects:new Map(),names:new Map()};
  const old=new Map(previous?.rows.map(row=>[row.id,row]));
  for(const row of orderedFormulaRows(rows)){
    const before=old.get(row.id);
    const same=before===row||before&&before.draft===row.draft&&before.referenceId===row.referenceId&&
      before.bindings===row.bindings&&before.expression===row.expression&&before.fixed===row.fixed&&before.link===row.link;
    const reuse=same&&(!row.link||linked?.get(row.link.id)?.value===previous?.linked?.get(row.link.id)?.value)&&
      (!usesDrawing(row)||previous?.drawing===drawing||sameIntrinsicSource(row,previous?.drawing,drawing)||
        sameDrawingSource(row,previous?.drawing,drawing))&&
      formulaDependencies(row).every(id=>scope.results.get(id)===previous?.results.get(id));
    let result=reuse?previous?.results.get(row.id):undefined;
    if(!result||result.error){
      if(options?.defer)result={error:options.defer};
      else if(options?.bound?.row===row)result=attachIdentity(row,scope,options.bound.result);
      else result=compute(row,scope);
    }
    const {name,value}=result;
    if(name){
      if(scope.names.has(name))result={name,error:'同名定义已存在'};
      else{
        scope.names.set(name,row.id);
        if(value)scope.objects.set(row.id,{id:row.id,name,type:objectType(value),value,row});
      }
    }
    scope.results.set(row.id,result);
  }
  return scope;
}

export function bindFormula(input:string,scope:Scope,editId?:string,picked?:ReadonlyMap<string,AlgebraValue>,
    references?:ReadonlyMap<string,string>):CellResult&{bindings?:FormulaRow['bindings']}{
  const bindings=new Map<string,string>();
  const original=editId?scope.rows.find(row=>row.id===editId):undefined,ids=original?.bindings;
  // Editing just the worksheet name must not capture a reused drawing name.
  // Foreign workbook IDs are absent and still require explicit re-entry.
  const source=ids&&drawingKeys.map(key=>ids[key]).find(Boolean);
  const preserve=original&&source&&scope.drawing?.definitions.some(d=>d.id===source)&&
    normalizeExpression(input).split(':=').at(-1)?.trim()===normalizeExpression(original.draft.value).split(':=').at(-1)?.trim();
  const geometry=geometryFormula(input,scope.drawing,preserve?original:undefined);
  if(geometry?.name==='i'&&scope.domain==='C')return {name:'i',error:'复数域中 i 为虚数单位'};
  const result:CellResult=geometry??evaluate(input,scope.domain,name=>{
    const target=references?.get(name);
    if(target){
      bindings.set(name,target);
      return picked?.get(name)??scope.results.get(target)?.value;
    }
    if(picked?.has(name))return picked.get(name);
    // If an upstream definition moved or was renamed, its old spelling in
    // this draft still denotes the original ID, even after name reuse.
    const prior=ids&&Object.hasOwn(ids,name)?ids[name]:undefined;
    let id=prior&&scope.results.has(prior)?prior:scope.names.get(name);
    // A printed base may be a standard field or a residue ring. Bind a
    // unique instance once, then keep its real ID across renames.
    if(!id&&/^(?:[ℚℝℂ𝔽]|[𝔽ℤ]_\d+)$/u.test(name)){
      const display=name.replace(/^ℤ_(\d+)$/,'ℤ/$1ℤ');
      const candidates=[...scope.objects.values()].filter(o=>
        ['field','ring'].includes(o.type)&&
        (o.value.display===display||o.value.family==='abstract'&&o.name===name.normalize('NFKC')));
      if(candidates.length===1)id=candidates[0].id;
    }
    if(!id)return;
    const object=scope.objects.get(id);
    if(object)bindings.set(name,id);
    return object?.value;
  });
  if(result.name){
    const prior=scope.names.get(result.name);
    if(prior&&prior!==editId)return {name:result.name,error:'本表已有 '+result.name+', 请编辑原定义或更换名称'};
  }
  if(geometry)return geometry;
  // Legacy unnamed text may be stored unevaluated. An operation on a
  // resolved classical operand is a checked expression, even without :=.
  // Keep its diagnostic before dropping unsuccessful bindings.
  if(result.error&&[...bindings.values()].some(id=>scope.results.get(id)?.value?.classical===true))
    throw new Error(result.error);
  if(original&&bindings.size&&result.value){
    const candidate:FormulaRow={id:original.id,draft:original.draft,bindings:Object.fromEntries(bindings)};
    orderedFormulaRows(scope.rows.map(row=>row===original?candidate:row));
  }
  return {...result,bindings:result.value&&bindings.size?Object.fromEntries(bindings):undefined};
}
