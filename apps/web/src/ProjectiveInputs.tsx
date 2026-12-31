import {Fragment,type ReactNode} from 'react';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {allowsManualMatrix,mapChoices,mapMethod,mapMethods,methodsFor,type MapTool,type MapVariant} from './projectiveMethods';
import {Icon} from './Icon';
import {ToolSelect} from './ToolSelect';
import {methodHelp} from './projectiveHelp';

export function methodOptions(tool:MapTool){
  return methodsFor(tool).map(m=>({value:m.id,label:m.label,group:methodHelp(m.id)?.[0]}));
}
export const signOptions=Array.from({length:7},(_,i)=>({value:String(i+1),label:String(i+1)}));

// Each row names a command signature and the optional positions absent
// from it. Each group must be entirely blank before it can be removed.
const optional:Record<string,[string,...number[]][]>={
  curves:[['triples',0,1],['sourceCurve',1],['targetCurve',0]],
  onPlanes:[['planePairs',0,1]],
  spatial6:[['spatial4',4,5,10,11],['spatial5',5,11]],
  correlationPairs:[['correlation4',4,5,10,11],['correlation5',5,11]],
  planeDualOnPlanes:[['planeDualPairs',0,1]],
  planeDualBetween:[['planeDualMatrix',1]],
  twoBases:[['oneBasis',3,4]],
  unitBases:[['unitBasis',4,5,6]],
  homologyPlane:[['homology',0]],
  elationPlane:[['elation',0]],
  curveFixed:[['fixed',0]],
  curveConjugate:[['single',0,4],['curveSingle',4],['conjugate',0]],
  fregierSeed:[['fregierAuto',2]],
  twistedBetween:[['twistedPairs',1]],
  twistedMatrixBetween:[['twistedMatrix',1]],
  reyePair:[['reyeComplex',1,2]]
};
const titles:Record<string,string>={
  curves:'三对元素 (含跨类一维对应)',twoBases:'二阶矩阵',
  homologyPlane:'特征值比',elationPlane:'透射参数 (中心在轴上)',
  curveFixed:'两个不动元素',curveConjugate:'共轭对与不动元素或另一共轭对',
  twistedBetween:'三对点',twistedMatrixBetween:'二阶参数矩阵',reyePair:'Reye 线丛'
};
const variants=new Map(mapMethods.flatMap(m=>m.variants.map(v=>[v.id,v] as const)));
const shortForms=new Map(Object.entries(optional).flatMap(([wide,forms])=>forms.map(([id,...skip])=>[id,{wide,skip}] as const)));
function expandedVariants(method:string):MapVariant[]{
  return mapMethod(method).variants.filter(v=>!shortForms.has(v.id))
    .map(v=>titles[v.id]?{...v,label:titles[v.id]}:v);
}
// The direct-map shortcut shares the same carrier and matrix editors.
// Keep specialised choices inside their own projection or basis group.
export function lineGroup(id:string){
  return id==='curves'?id:id==='twoBases'||id==='unitBases'?'twoBases':'lineProject';
}
export function formVariants(method:string):MapVariant[]{
  const forms=expandedVariants(method);
  return method==='line'?forms.filter(v=>lineGroup(v.id)===v.id)
    .map(v=>v.id==='lineProject'?{...v,label:'同类载体间透视'}:v):forms;
}
export function matrixSlot(v:MapVariant){
  return v.candidates[0]?.inputs.indexOf('matrix')??-1;
}

function MapPairs({variant:v,picker,swap,method}:{
  variant:MapVariant;picker:(label:string,i:number)=>ReactNode;swap?:()=>void;method:string;
}){
  const count=v.pairs!;
  const basis=v.id==='twoBases'||v.id==='unitBases';
  const headings=method==='correlation'?['原像','对偶像']:
    method==='plane'||method==='planeCorrelation'?['原像 (点或线)',method==='plane'?'同类像':'对偶像']:
    basis?['原基点','像基点 (可选)']:['原像','像'];
  return <div className="map-pairs" role="group" aria-label="对应元素">
    <span/><span>{headings[0]}</span><span/><span>{headings[1]}</span>
    {Array.from({length:count},(_,i)=><div key={i}>
      <span>{basis&&i===2?'单位点':i+1}{v.spatial&&i>=4?' (可选)':''}</span>{picker('第 '+(i+1)+' 对原像',i)}<Icon name="right" size={14}/>{picker('第 '+(i+1)+' 对像',count+i)}
    </div>)}
    {swap&&<button type="button" onClick={swap}>交换两列</button>}
  </div>;
}

export function relationDraft(method:string,variant?:string,ids:readonly string[]=[]){
  const form=variant?shortForms.get(variant):undefined;
  const choices=expandedVariants(method);
  const selected=choices.find(v=>v.id===(form?.wide??variant))??choices[0];
  let source=0;
  const values=selected?.slots.map((_,i)=>form?.skip.includes(i)?'':ids[source++]??'')??[];
  return {method,variant:selected,ids:values,scalars:selected?.defaults??[],conjugate:false};
}
type Draft=ReturnType<typeof relationDraft>;

function compact(v:MapVariant,ids:string[],editing?:number){
  const match=optional[v.id]?.find(([, ...skip])=>skip.every(i=>i!==editing&&!ids[i]));
  if(!match)return {variant:v,ids,slot:editing};
  const [id,...skip]=match;
  return {variant:variants.get(id)!,ids:ids.filter((_,i)=>!skip.includes(i)),
    slot:editing===undefined?undefined:editing-skip.filter(i=>i<editing).length};
}
export function submittedDraft(draft:Draft):Draft{
  if(!draft.variant)return draft;
  const {variant,ids}=compact(draft.variant,draft.ids);
  return {...draft,variant,ids};
}
function choices(v:MapVariant,ids:string[],state:SessionState,i:number){
  const selected=compact(v,ids,i);
  return mapChoices(selected.variant,selected.ids,state.definitions,selected.slot!,state.results);
}

// Drafts belong to this window only. Returning to a method restores its
// last variant, while a newly visited variant may reuse matching roles.
export function switchDraft(saved:Map<string,Draft>,current:Draft,state:SessionState,method:string,variant?:string){
  saved.set(current.method,current);
  if(current.variant)saved.set(current.method+'/'+current.variant.id,current);
  const cached=saved.get(variant?method+'/'+variant:method);
  if(cached)return cached;
  const next=relationDraft(method,variant);
  if(current.method===method&&current.variant&&next.variant){
    const previous=current.variant;
    const v=next.variant;
    for(const [i,role] of v.slots.entries()){
      const id=current.ids[previous.slots.indexOf(role)];
      if(id&&choices(v,next.ids,state,i).some(d=>d.id===id))next.ids[i]=id;
    }
    next.scalars=v.fields.map((field,i)=>current.scalars[previous.fields.indexOf(field)]??v.defaults[i]);
  }
  return next;
}

// Exchanging the columns also exchanges the two carriers. A single
// carrier changes sides, except on a twisted cubic mapped to itself.
export function swapColumns(draft:Draft){
  const {method,ids,variant:v}=draft;
  if(!v?.pairs||method==='correlation'||v.id==='twoBases'||v.id==='unitBases')return;
  const offset=ids.length-2*v.pairs;
  const prefix=ids.slice(0,offset);
  if(prefix.length===2&&(method!=='twisted'||prefix[1]))prefix.reverse();
  return relationDraft(method,v.id,[...prefix,...ids.slice(offset+v.pairs),...ids.slice(offset,offset+v.pairs)]);
}

type Inputs={
  state:SessionState;draft:Draft;change:(draft:Draft)=>void;
  chooseVariant?:(id:string)=>void;
  input:(label:string,id:string,choices:Definition[],set:(id:string)=>void)=>ReactNode;
  renderMatrix?:(label:string,i:number,selector:ReactNode)=>ReactNode;
};
export function ProjectiveInputs({state,draft,change,input,renderMatrix,chooseVariant}:Inputs){
  const {method,ids,scalars,variant:v}=draft;
  if(!v)return null;
  const count=v.pairs??0,offset=v.slots.length-2*count;
  const matrix=allowsManualMatrix(v)?matrixSlot(v):-1;
  const options=(values:string[],i:number)=>choices(v,values,state,i);
  function picker(label:string,i:number){
    return input(label,ids[i],options(ids,i),id=>{
      // Changing a carrier or the first element can invalidate later slots.
      const next=ids.with(i,id);
      for(let j=i+1;j<next.length;j++){
        if(j!==matrix&&next[j]&&!options(next,j).some(d=>d.id===next[j]))next[j]='';
      }
      change({...draft,ids:next});
    });
  }
  const swapped=swapColumns(draft);
  const firstColumn=method==='plane'||method==='planeCorrelation'?ids.slice(offset,offset+count):[];
  const twoPointsTwoLines=firstColumn.length===4&&firstColumn.every(Boolean)&&
    state.definitions.filter(d=>d.kind==='point'&&firstColumn.includes(d.id)).length===2;
  const group=method==='line'?lineGroup(v.id):undefined;
  const sublabel=group==='twoBases'?'基点约定':'透视方式';
  return <>
    {group&&group!=='curves'&&chooseVariant&&<div className="map-field">{sublabel}
      <ToolSelect label={sublabel} value={v.id} change={chooseVariant} options={expandedVariants('line')
        .filter(item=>lineGroup(item.id)===group).map(item=>({value:item.id,label:item.id==='twoBases'?'两基点':item.label}))}/>
    </div>}
    {group==='curves'&&<div role="status">不同类型的载体将建立一维对应.</div>}
    {v.id==='reyePair'&&!ids[1]&&!ids[2]&&<div role="status">省略对应点时取一个代表变换.</div>}
    {v.conjugate&&<label className="map-conjugate">先取复共轭<input type="checkbox" checked={draft.conjugate}
      onChange={e=>change({...draft,conjugate:e.target.checked})}/></label>}
    {v.slots.slice(0,offset).map((_,index)=>{
      // Composition stores the left operand first, but picks are made
      // in application order. Keep the established command signature.
      const i=v.id==='polarities'?1-index:index,role=v.slots[i];
      const label=v.id==='curveConjugate'&&i===3&&!ids[4]?'不动元素':(v.id==='homologyPlane'||v.id==='elationPlane')&&i===2&&!ids[0]?
        v.id==='homologyPlane'?'轴线或轴面':'轴面':role;
      if(i===matrix&&renderMatrix)return <Fragment key={label}>{renderMatrix(label,i,picker(label,i))}</Fragment>;
      const hint=v.id==='elationPlane'&&i===0?' (轴线必选)':optional[v.id]?.some(([, ...skip])=>skip.includes(i))?' (可选)':'';
      return <div className="map-field" key={label}>{label}{hint}{picker(label,i)}</div>;
    })}
    {count>0&&<MapPairs variant={v} picker={(label,i)=>picker(label,offset+i)}
      method={method} swap={swapped?()=>change(swapped):undefined}/>}
    {twoPointsTwoLines&&<div role="status">两点两线无法唯一确定平面变换. 可改为三点一线或一点三线.</div>}
    {v.fields.map((label,i)=>method==='sign'?<div className="map-field" key={label}>{label}
      <ToolSelect label={label} value={scalars[i]} options={signOptions} change={value=>change({...draft,scalars:[value]})}/>
    </div>:<label key={label}>{label}
      <input aria-label={label} value={scalars[i]} spellCheck={false} onFocus={e=>e.currentTarget.select()}
        onChange={e=>change({...draft,scalars:scalars.with(i,e.target.value)})}/>
    </label>)}
  </>;
}
