import {useLayoutEffect,useMemo,useState} from 'react';
import type {ConstructionDefinition,GeometryValue} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {selectionRelations,type SelectionRelation} from '@projective3d/library';
import {Formula} from './Formula';
import {Icon} from './Icon';
import './GeometryRelations.css';

type Ids=readonly string[];
type Pin=Pick<SelectionRelation,'id'|'label'>&{ids:Ids};
type Pins=ReadonlyMap<string,readonly Pin[]>;
type Definitions=ReadonlyMap<string,ConstructionDefinition>;
type Projects=readonly {id:string}[];
type Props={
  state:Pick<SessionState,'results'|'pending'|'error'>;selection:Ids;names:ReadonlyMap<string,string>;byId:Definitions;
  projects:Projects;activeProjectId:string;dragging:boolean;
};
const limit=3;
const sameOrder=(a:Ids,b:Ids)=>a.length===b.length&&a.every((id,i)=>id===b[i]);
function samePin(a:Pin,b:Pin){
  if(a.id!==b.id||a.ids.length!==b.ids.length)return false;
  return a.id==='signedVolume'||a.id==='crossRatio'?sameOrder(a.ids,b.ids):a.ids.every(id=>b.ids.includes(id));
}
export function toggleRelation(pins:Pins,project:string,pin:Pin):Pins{
  const current=pins.get(project)??[];
  const keep=current.filter(p=>!samePin(p,pin));
  if(keep.length===current.length){
    if(current.length>=limit)return pins;
    keep.push(pin);
  }
  const next=new Map(pins);
  if(keep.length)next.set(project,keep);
  else next.delete(project);
  return next;
}
export function pruneRelations(pins:Pins,projects:Projects,active:string,byId:Definitions):Pins{
  let next:Map<string,readonly Pin[]>|undefined;
  for(const [project,items] of pins){
    const keep=!projects.some(p=>p.id===project)?[]:
      project===active?items.filter(p=>p.ids.every(id=>byId.has(id))):items;
    if(keep.length===items.length)continue;
    next??=new Map(pins);
    if(keep.length)next.set(project,keep);
    else next.delete(project);
  }
  return next??pins;
}

// One selection and at most three watches. Only compare ordered mathematical
// values, so a camera edit or a reply for an unrelated object costs no algebra.
export function createRelationReader(evaluate=selectionRelations){
  const cache:{values:GeometryValue[];only?:string;rows:readonly SelectionRelation[]}[]=[];
  return (results:SessionState['results'],ids:Ids,only?:string):readonly SelectionRelation[]=>{
    if(!ids.length||ids.length>5)return [];
    const values:GeometryValue[]=[];
    for(const id of ids){
      const result=results.get(id);
      if(result?.status!=='valid')return [];
      values.push(result.value);
    }
    if(ids.length===1&&values[0].kind!=='tetrahedron')return [];
    const index=cache.findIndex(c=>c.only===only&&c.values.length===values.length&&c.values.every((v,i)=>v===values[i]));
    if(index>=0){
      const [hit]=cache.splice(index,1);
      cache.unshift(hit);
      return hit.rows;
    }
    const rows=evaluate(values,only);
    cache.unshift({values,only,rows});
    if(cache.length>limit+1)cache.pop();
    return rows;
  };
}

type Item={pin:Pin;row:SelectionRelation;pinned:boolean};
export function useGeometryRelations({state,selection,names,byId,projects,activeProjectId,dragging}:Props){
  const [pins,setPins]=useState<Pins>(()=>new Map());
  const read=useMemo(()=>createRelationReader(),[activeProjectId]);
  useLayoutEffect(()=>{
    if(pins.size){
      const next=pruneRelations(pins,projects,activeProjectId,byId);
      if(next!==pins)setPins(next);
    }
  },[projects,activeProjectId,byId,pins]);

  const watched=pins.get(activeProjectId)??[];
  const single=selection.length===1&&byId.get(selection[0])?.kind==='tetrahedron';
  const chosen=single||selection.length>=2&&selection.length<=5&&selection.every(id=>byId.has(id))?selection:[];
  if(!chosen.length&&!watched.length)return null;
  const current=state.error?[]:read(state.results,chosen);
  const items:Item[]=[];
  for(const pin of watched){
    if(!pin.ids.every(id=>byId.has(id)))continue;
    const match=sameOrder(chosen,pin.ids)&&current.find(r=>r.id===pin.id);
    const row=match||(!state.error&&read(state.results,pin.ids,pin.id)[0])||
      {id:pin.id,label:pin.label,state:'unknown' as const,reason:'缺少有效输入'};
    items.push({pin,row,pinned:true});
  }
  for(const row of current){
    const pin={id:row.id,label:row.label,ids:chosen};
    if(!watched.some(p=>samePin(p,pin)))items.push({pin,row,pinned:false});
  }
  if(!items.length)return null;

  const waiting=state.pending&&!dragging;
  const full=watched.length>=limit;
  return <aside className="geometry-relations" aria-label="几何关系" onPointerDown={e=>e.stopPropagation()}>
    {items.map(({pin,row,pinned})=>{
      const objects=pin.ids.map(id=>names.get(id)??byId.get(id)!.name).join(', ');
      const approximate=pin.ids.some(id=>{
        const r=state.results.get(id);
        return r?.status==='valid'&&r.value.approximate;
      });
      const status=waiting?'pending':row.state;
      const preview=dragging&&!state.error;
      const text=status==='pending'?'计算中':status==='yes'?'成立':status==='no'?row.id==='lineCoplanar'?'异面':'不成立':
        status==='unknown'?'未知':status==='degenerate'?'退化':row.value!;
      const exact=status==='yes'||status==='no'||status==='value';
      const hint=preview?'拖动预览':exact?'当前精确':'';
      const title=row.label+' ('+objects+') '+hint+text+(!waiting&&row.reason?' · '+row.reason:'');
      const action=(pinned?'取消钉选 ':'钉选 ')+row.label+' ('+objects+')';
      const disabled=!pinned&&(full||waiting||dragging);
      return <div className="geometry-relation" key={JSON.stringify([pin.id,pin.ids])}
        data-state={status} data-pinned={pinned||undefined} data-preview={preview||undefined} title={title}>
        <span className="relation-label">{row.label}</span>
        <span className="relation-members"><Formula>{objects}</Formula></span>
        <span className="relation-status" aria-label={title}>
          {preview&&<span>预览</span>}
          {approximate&&status==='unknown'&&<Formula>≈</Formula>}
          {status==='value'?<Formula>{text}</Formula>:text}
        </span>
        <button type="button" aria-pressed={pinned} aria-label={action} disabled={disabled}
          title={!pinned&&full?'最多钉选 3 条关系':action}
          onClick={()=>setPins(prev=>toggleRelation(prev,activeProjectId,pin))}>
          <Icon name="pin" size={14}/>
        </button>
      </div>;
    })}
  </aside>;
}
