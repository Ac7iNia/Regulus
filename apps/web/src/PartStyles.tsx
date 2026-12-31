import {PropertyDetails} from './PropertyBookmarks';
import {useMemo,useState,type ReactNode} from 'react';
import type {Appearance,ConstructionDefinition as Definition,DefaultStyles,DisplayVector3} from '@projective3d/contracts';
import {compositeParts,inheritedStyleFor,partStyleFor,type CompositeRole} from '@projective3d/document';
import {RangeControls} from './DisplayRange';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {MixedCheckbox,StyleControls} from './StyleControls';
import {commonStyle,familyTitles,findMembers,styleFamily,supportsRange,type ApplySelectionStyle,type Family} from './memberStyles';
import {hasDrawing} from './selectionIds';
import './memberStyles.css';

type Apply=(patch:Partial<Appearance>,key?:symbol)=>void;
export type PartActions={
  apply(ownerId:string,role:CompositeRole,patch:Partial<Appearance>,keep:boolean,key?:symbol):void;
  save(ids:readonly string[],name?:string):void;
  select(ids:readonly string[]):void;
};
type StyleData={defaults?:DefaultStyles;disabled:boolean;byId:ReadonlyMap<string,Definition>};

function BatchEditor({members,defaults,byId,disabled,change,groupDefault,children,selectionRange}:StyleData&{
  members:readonly Definition[];change:Apply;groupDefault?:Appearance;children?:ReactNode;selectionRange?:ReactNode;
}){
  const selection=selectionRange!==undefined;
  const common=useMemo(()=>members.length?commonStyle(members,defaults,byId,selection):undefined,[members,defaults,byId,selection]);
  if(!common)return null;
  const physical=members.filter(m=>hasDrawing(m.kind));
  const some=physical.some(m=>m.appearance?.visible!==false);
  const all=physical.every(m=>m.appearance?.visible!==false);
  const display=groupDefault?{fields:common.fields,mixed:new Set<never>()}:common;
  return <>
    {physical.length>0&&<label className="layer-row">显示成员<MixedCheckbox name="显示成员" checked={all} mixed={some&&!all} disabled={disabled}
      apply={visible=>change({visible})}/></label>}
    {children}
    <StyleControls selectionRange={selectionRange} kind={members[0].kind} value={groupDefault??common.value} batch={display} disabled={disabled}
      onChange={change} resetLabel={groupDefault?'重置组默认值':'重置所选样式'}
      onReset={()=>change(Object.fromEntries(common.fields.map(field=>[field,undefined])))}/>
  </>;
}

const triangleParts={vertices:'顶点',edges:'边',faces:'面'};
const tetrahedronParts={vertices:'顶点',edges:'棱',faces:'面'};
export function PartStyles({owner,definitions,names,defaults,disabled,actions,locate,children}:{
  owner:Definition;definitions:readonly Definition[];names:ReadonlyMap<string,string>;defaults?:DefaultStyles;
  disabled:boolean;actions:PartActions;locate?:(id:string)=>void;children:ReactNode;
}){
  const [target,setTarget]=useState<CompositeRole|'whole'>('whole');
  const partNames=owner.kind==='triangle'||owner.kind==='polygon'?triangleParts:tetrahedronParts;
  const [keep,setKeep]=useState(false);
  const parts=useMemo(()=>compositeParts(owner,definitions),[owner,definitions]);
  const byId=useMemo(()=>new Map(definitions.map(d=>[d.id,d])),[definitions]);
  const part=parts.find(p=>p.role===target);
  const members=useMemo(()=>part?findMembers(part.ids,byId):[],[part,byId]);
  if(!parts.length)return children;
  return <>
    <div className="member-switch" role="group" aria-label="样式范围">
      <button type="button" aria-pressed={!part} onClick={()=>setTarget('whole')}>整体</button>
      {parts.map(p=><button type="button" key={p.role} aria-pressed={part===p}
        onClick={()=>setTarget(p.role)}>{partNames[p.role]}</button>)}
    </div>
    {!part?children:<div className="member-style" key={part.role}>
      <div className="part-members">
        <div className="member-chips">{members.map(d=>{
          const name=names.get(d.id)??d.name;
          return <button type="button" key={d.id} title={'定位 '+name} aria-label={'定位成员 '+name}
            disabled={disabled||!locate} onClick={()=>locate?.(d.id)} data-muted={d.appearance?.visible===false||undefined}>
            <Formula>{name}</Formula>
          </button>;
        })}</div>
        <button type="button" className="icon-button" aria-label={'选中全部'+partNames[part.role]}
          title={'选中全部'+partNames[part.role]} disabled={disabled} onClick={()=>actions.select(part.ids)}><Icon name="multiple" size={16}/></button>
        <button type="button" className="icon-button" aria-label={'将'+partNames[part.role]+'存为集合'} title="存为集合" disabled={disabled}
          onClick={()=>actions.save(part.ids,owner.name+' 的'+partNames[part.role])}><Icon name="layers" size={16}/></button>
      </div>
      <BatchEditor members={members} defaults={defaults} byId={byId} disabled={disabled}
        groupDefault={keep?partStyleFor(defaults,owner,part.role):undefined}
        change={(patch,key)=>actions.apply(owner.id,part.role,patch,keep,key)}>
        <label className="layer-row" title="仅修改组默认值, 已单独设置的样式保持不变">保留单独样式
          <input type="checkbox" disabled={disabled} checked={keep} onChange={e=>setKeep(e.target.checked)}/>
        </label>
      </BatchEditor>
    </div>}
  </>;
}

type SelectionProps=StyleData&{members:readonly Definition[];apply:ApplySelectionStyle;frameCenter?:DisplayVector3};
export function SelectionStyleControls({members,defaults,byId,disabled,apply,frameCenter}:SelectionProps){
  const ids=members.map(d=>d.id);
  const chart=members[0]?.kind==='lineFamily';
  const ranges=members.every(d=>supportsRange(d.kind)&&(d.kind==='lineFamily')===chart);
  return <BatchEditor key={JSON.stringify(ids)} members={members} defaults={defaults} byId={byId} disabled={disabled}
    change={(patch,key)=>apply(ids,patch,key)}
    selectionRange={ranges&&members.length>0&&<RangeControls disabled={disabled} frameCenter={frameCenter}
      sources={members.map(d=>({id:d.id,kind:d.kind,tool:d.tool.name,value:d.appearance,defaults:inheritedStyleFor(defaults,d,byId)}))}
      apply={(patches,key)=>apply(ids,patches,key)}/>}/>;
}

export function SelectionStyles({members,defaults,disabled,byId,apply,frameCenter}:SelectionProps){
  const [scope,change]=useState<Family>('all');
  const options=useMemo(()=>{
    const types=new Set(members.map(m=>styleFamily(m.kind)));
    return (Object.keys(familyTitles) as Family[]).filter(t=>t==='all'||types.has(t));
  },[members]);
  const active=options.includes(scope)?scope:'all';
  const targets=useMemo(()=>members.filter(d=>{
    const family=styleFamily(d.kind);
    return family&&(active==='all'||active===family);
  }),[members,active]);
  if(!targets.length)return null;
  return <section className="card-properties" id="properties-style" aria-labelledby="tab-style">
    <PropertyDetails name="section:style" className="property-group" open>
      <summary>批量样式</summary>
      {options.length>2&&<div className="member-switch" role="group" aria-label="样式范围">
        {options.map(o=><button type="button" key={o} aria-pressed={o===active} onClick={()=>change(o)}>{familyTitles[o]}</button>)}
      </div>}
      <SelectionStyleControls key={active} members={targets} defaults={defaults} byId={byId} disabled={disabled}
        apply={apply} frameCenter={frameCenter}/>
    </PropertyDetails>
  </section>;
}
