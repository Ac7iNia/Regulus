import {regionClipLimit,type Appearance,type ConstructionDefinition,type ConstructionResult,type GeometryValue,type RegionClip} from '@projective3d/contracts';
import {buildDefinition} from '@projective3d/basic';
import {regionClipAvailable} from '@projective3d/document';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {ModeSwitch} from './PropertyPrimitives';
import {ClipConstruction,ClipPreview,type SectionEditor} from './SurfaceSectionControls';
import './surfaceClip.css';

const sources=[['plane','平面'],['sphere','球'],['tetrahedron','四面体']] as const;
const sides={positive:'正侧',negative:'负侧',inside:'内部',outside:'外部'};
const choices=(...ids:RegionClip['region'][])=>ids.map(id=>({id,text:sides[id],title:'保留'+sides[id]}));
const planeSides=choices('positive','negative'),sphereSides=choices('inside','outside');

type Update=(patch:Partial<Appearance>)=>void;

// Old files can carry an independent coordinate plane in addition to their
// object references. Keep it editable without silently creating a new object.
function SavedPlane({cut,disabled,onChange}:{
  cut:NonNullable<Appearance['cut']>;disabled:boolean;onChange:Update;
}){
  return <div className="clip-item clip-item-head" role="group" aria-label="坐标平面裁剪">
    <ObjectGlyph kind="plane" color="var(--accent)"/>
    <select aria-label="坐标平面方向" disabled={disabled} value={cut.side*(1+cut.axis)}
      onChange={e=>{
        const v=Number(e.target.value);
        onChange({cut:{...cut,axis:(Math.abs(v)-1) as 0|1|2,side:v>0?1:-1}});
      }}>
      {[1,-1,2,-2,3,-3].map(k=><option key={k} value={k}>{'xyz'[Math.abs(k)-1]+(k>0?' ≥':' ≤')}</option>)}
    </select>
    <input aria-label="坐标平面位置" type="number" step=".1" min="-100" max="100" disabled={disabled}
      value={cut.offset} onChange={e=>{
        const offset=e.target.valueAsNumber;
        if(Math.abs(offset)<=100)onChange({cut:{...cut,offset}});
      }}/>
    <button type="button" className="clip-remove" disabled={disabled} aria-label="移除坐标平面裁剪" title="移除坐标平面裁剪"
      onClick={()=>onChange({cut:undefined})}><Icon name="close" size={16}/></button>
  </div>;
}

export function SurfaceClip({target,value,definitions,names,results,disabled,onChange,section}:{
  target:ConstructionDefinition;value?:GeometryValue;section?:SectionEditor;
  definitions:readonly ConstructionDefinition[];names:ReadonlyMap<string,string>;results:ReadonlyMap<string,ConstructionResult>;
  disabled:boolean;onChange:Update;
}){
  const {regionClips:rules=[],cut}=target.appearance??{};
  const count=value?.regionDomain?.length??0;
  const available=rules.length+count<regionClipLimit;
  const draft=section?.stage.draft?.target===target.id?section.stage.draft:undefined;
  const envelope=count>0&&value?.isogonalSurface?.infinity;
  const locked=disabled||!!draft;
  if(!available&&!rules.length&&!cut&&!envelope&&!draft)return null;
  const label=(d:ConstructionDefinition)=>names.get(d.id)??d.name;
  const groups=!available||draft?[]:sources.map(([kind,title])=>({title,items:definitions.filter(d=>
    d.kind===kind&&!d.internal&&!rules.some(rule=>rule.id===d.id))})).filter(g=>g.items.length);
  const clips=rules.map(rule=>{
    const source=definitions.find(d=>d.id===rule.id);
    return {rule,source,name:source?label(source):'缺失对象',valid:regionClipAvailable(rule,results)};
  });
  const unavailable=clips.filter(c=>!c.valid);
  function add(id:string,shape?:string){
    if(!available||locked)return;
    if(shape==='plane'||shape==='sphere'){
      if(section?.disabled)return;
      section?.stage.set({target:target.id,shape,axis:2,side:shape==='sphere'?-1:1,radius:1,center:[0,0,0],moveCenter:false});
      return;
    }
    const source=groups.flatMap(g=>g.items).find(d=>d.id===id);
    if(source)onChange({regionClips:[...rules,{id,region:source.kind==='plane'?'positive':'inside'}]});
  }
  function remove(id:string){
    const next=rules.filter(c=>c.id!==id);
    onChange({regionClips:next.length?next:undefined});
  }
  const extract=!value?.simsonEnvelope?.sourceDomain;
  return <div className="prop-card surface-clip" role="group" aria-label="几何裁剪">
    <div className="clip-heading">
      <strong>几何裁剪</strong>
      {!draft&&available&&<label className="clip-add">
        <Icon name="plus" size={14}/>
        <select aria-label="添加裁剪对象" disabled={disabled||!groups.length&&!section} value=""
          onChange={e=>add(e.target.value,e.target.selectedOptions?.[0]?.dataset.draft)}>
          <option value="" disabled>{!groups.length&&!section?'无可用对象':'添加对象'}</option>
          {groups.map(({title,items})=><optgroup key={title} label={title}>
            {items.map(d=><option key={d.id} value={d.id}>{label(d)}</option>)}
          </optgroup>)}
          {section&&<optgroup label="在画布上创建" disabled={section.disabled}>
            <option data-draft="plane" value="draft-plane">新建裁剪平面</option>
            <option data-draft="sphere" value="draft-sphere">新建裁剪球</option>
          </optgroup>}
        </select>
      </label>}
      {!draft&&!available&&rules.length>1&&<button type="button" className="clip-clear" disabled={disabled}
        onClick={()=>onChange({regionClips:undefined,cut:undefined})}>清空裁剪</button>}
    </div>
    {cut&&<SavedPlane cut={cut} disabled={locked} onChange={onChange}/>}
    {clips.map(({rule,source,name,valid})=>{
      const kind=source?.kind;
      const options=kind==='plane'?planeSides:kind==='sphere'?sphereSides:undefined;
      const removeLabel='移除 '+name+' 的裁剪';
      return <div className="clip-item" key={rule.id} role="group" aria-label={name+' 的裁剪'}>
        <div className="clip-item-head">
          {kind&&<ObjectGlyph kind={kind} color="var(--accent)"/>}
          <span className="object-name" title={name}>{source?<Formula>{name}</Formula>:name}</span>
          {options?<ModeSwitch label={name+' 的保留区域'} value={rule.region}
            options={locked?options.map(o=>({...o,disabled:true})):options}
            onChange={region=>{if(region!==rule.region)onChange({regionClips:rules.map(c=>c===rule?{...c,region}:c)});}}/>:
            <span className="clip-fixed">保留{sides[rule.region]}</span>}
          <button type="button" className="clip-remove" disabled={locked} aria-label={removeLabel} title={removeLabel}
            onClick={()=>remove(rule.id)}><Icon name="close" size={16}/></button>
        </div>
        {section&&source&&<ClipConstruction editor={section} target={target.id} rule={rule} name={name}
          hidden={!!draft} extract={kind!=='tetrahedron'&&extract} disabled={disabled||section.disabled||!valid||count>=regionClipLimit}/>}
      </div>;
    })}
    {!!unavailable.length&&<div className="object-note-error" role="status">
      裁剪对象 {unavailable.map(c=>c.name).join(', ')} 不可用, 曲面暂停显示
    </div>}
    {section&&draft&&<ClipPreview editor={section} draft={draft} available={available} extract={extract}/>}
    {envelope&&section&&!draft&&<button type="button" className="subtle" disabled={disabled||section.disabled} onClick={()=>section.apply(defs=>{
      const [created]=buildDefinition('SimsonEnvelopeRegion',[target],[],defs);
      return {definitions:[...defs,created],selection:created.id};
    })}>按生成域求包络</button>}
  </div>;
}
