import {useRef,useState} from 'react';
import type {Appearance,ConstructionDefinition,ConstructionResult,DisplayClip,DisplayVector3,ObjectKind} from '@projective3d/contracts';
import type {RangePatch} from './memberStyles';
import {localRange,rangePosition,usesFrameCenter} from '@projective3d/document';

type PointOptions={definitions?:readonly ConstructionDefinition[];results?:ReadonlyMap<string,ConstructionResult>};
type Props=PointOptions&{frameCenter?:DisplayVector3;kind:ObjectKind;tool:string;value:Appearance;defaults:Appearance;disabled:boolean;onChange(patch:Partial<Appearance>,gesture?:symbol):void};

// Preview every valid number under one undo key. A partial decimal or a
// bare minus sign stays local. Cancel restores the original frame binding too.
function NumberField({name,value,min,max,disabled,apply,restore,placeholder='混合'}:{
  name:string;value:number|undefined;min:number;max:number;disabled:boolean;apply(value:number,key:symbol):void;
  restore(key:symbol):void;placeholder?:string
}){
  const gesture=useRef<{key:symbol;restore(key:symbol):void}|undefined>(undefined);
  const [edit,setEdit]=useState<string>();
  const valid=(s:string)=>!!s.trim()&&Number.isFinite(+s)&&+s>=min&&+s<=max;
  const finish=(cancel=false)=>{
    const current=gesture.current;
    if(cancel&&current&&!disabled)current.restore(current.key);
    gesture.current=undefined;
    setEdit(undefined);
  };
  const invalid=edit!==undefined&&!valid(edit);
  return <input data-range-edit="" aria-label={name} title={name} aria-invalid={invalid}
    type="number" min={min} max={max} step="any" disabled={disabled} placeholder={value===undefined?placeholder:undefined} value={edit??value??''}
    onFocus={e=>e.currentTarget.select()} onChange={e=>{
      const s=e.currentTarget.value;
      setEdit(s);
      if(disabled||!valid(s)||+s===value)return;
      gesture.current??={key:Symbol(),restore};
      apply(+s,gesture.current.key);
    }}
    onBlur={()=>finish(invalid)} onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish(true);}
      if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(!invalid)finish();}
    }}/>;
}

type RangeSource={id:string;kind:ObjectKind;tool:string;value?:Appearance;defaults?:Appearance};
type RangeEdit={shape:DisplayClip['shape']|'unlimited'}|{radius:number}|{axis:number;coordinate:number}|{centerPoint?:string;position?:DisplayVector3};

function rangeModel({id,kind,tool,value={},defaults={}}:RangeSource,frameCenter?:DisplayVector3,last?:DisplayClip){
  const center=usesFrameCenter(kind)?frameCenter:undefined;
  const region=localRange(kind,tool,value,defaults,undefined,center);
  const stored=value.localRange??(value.bounds===undefined?defaults.localRange:undefined);
  const follow=usesFrameCenter(kind)&&(stored==='unlimited'&&last?last.followFrame:stored&&stored!=='unlimited'?stored.followFrame:true);
  const preset=localRange(kind,tool,{},defaults,undefined,center);
  const previous:DisplayClip=region!=='unlimited'?region:last??(preset!=='unlimited'?preset:
    {shape:'box',center:center??[0,0,0],radius:kind==='quadric'?6:10});
  function edit(change:RangeEdit):RangePatch{
    if('shape' in change&&change.shape==='unlimited')return {bounds:undefined,localRange:'unlimited'};
    const shape='shape' in change&&change.shape!=='unlimited'?change.shape:previous.shape;
    const radius='radius' in change?change.radius:previous.radius;
    const coords:[number,number,number]=[...previous.center];
    if('centerPoint' in change){
      const center=change.position?.every(x=>Math.abs(x)<=1e5)?change.position:coords;
      return {bounds:undefined,localRange:{shape,radius,center,...change.centerPoint&&{centerPoint:change.centerPoint}}};
    }
    if(previous.centerPoint&&!('axis' in change))return {bounds:undefined,localRange:{...previous,shape,radius}};
    if('axis' in change)coords[change.axis]=change.coordinate;
    return {bounds:undefined,localRange:follow&&!('axis' in change)
      ?{shape,radius,center:[0,0,0],followFrame:true}:{shape,radius,center:coords}};
  }
  return {id,region,edit,follow,original:{bounds:value.bounds,localRange:value.localRange}};
}

export function DisplayRange({frameCenter,kind,tool,value,defaults,disabled,onChange,definitions,results}:Props){
  return <RangeControls sources={[{id:'',kind,tool,value,defaults}]} frameCenter={frameCenter} disabled={disabled}
    definitions={definitions} results={results}
    apply={(patches,key)=>onChange(patches.get('')!,key)}/>;
}

// Resolve each member separately. A size edit must not copy the first
// object's shape, manual center or frame binding onto the others.
export function RangeControls({sources,frameCenter,disabled,apply,definitions,results}:PointOptions&{
  sources:readonly RangeSource[];frameCenter?:DisplayVector3;disabled:boolean;
  apply(patches:ReadonlyMap<string,RangePatch>,key?:symbol):void
}){
  const [last,setLast]=useState(new Map<string,DisplayClip>());
  const rows=sources.map(source=>{
    const saved=last.get(source.id);
    const missing=saved?.centerPoint&&!definitions?.some(d=>d.id===saved.centerPoint&&d.kind==='point'&&!d.internal);
    return rangeModel(source,frameCenter,missing?undefined:saved);
  });
  const {kind}=sources[0],chart=kind==='lineFamily';
  const clips=rows.flatMap(r=>r.region==='unlimited'?[]:[r.region]);
  const first=clips[0];
  const points=first&&definitions&&results&&(kind==='line'||kind==='plane')
    ?definitions.filter(d=>d.kind==='point'&&!d.internal):[];
  const bound=clips.some(c=>c.centerPoint);
  const position=first?.centerPoint&&results?rangePosition(results,first.centerPoint):undefined;
  const shape=!first?'unlimited':clips.length===rows.length&&clips.every(c=>c.shape===first.shape)?first.shape:'';
  const common=(read:(c:DisplayClip)=>number)=>clips.length===rows.length&&clips.every(c=>read(c)===read(first))?read(first):undefined;
  const restore=(key:symbol)=>apply(new Map(rows.map(r=>[r.id,r.original])),key);
  const change=(edit:RangeEdit,key?:symbol)=>{
    if('shape' in edit&&edit.shape==='unlimited'){
      const saved=new Map(last);
      for(const {id,region,follow} of rows)if(region!=='unlimited')saved.set(id,follow?{...region,followFrame:true}:region);
      setLast(saved);
    }
    apply(new Map(rows.map(r=>[r.id,r.edit(edit)])),key);
  };
  return <>
    <label className="field-label">局部范围<select aria-label="局部显示范围" disabled={disabled} value={shape}
      onChange={e=>change({shape:e.target.value as DisplayClip['shape']|'unlimited'})}>
      {!shape&&<option value="" disabled>混合</option>}
      <option value="unlimited">无限制</option><option value="box">立方体</option><option value="sphere">球体</option>
    </select></label>
    {first&&<>
      <label className="field-label">{shape==='box'?'半边长':shape==='sphere'?'显示半径':'显示范围大小'}
        <NumberField name={chart?'直线族显示半径':kind==='line'?'直线显示半径':kind==='curve'||kind==='circle'?'曲线显示半径':'曲面显示半径'}
          disabled={disabled} value={common(c=>c.radius)} min={.01} max={1000} restore={restore}
          apply={(radius,key)=>change({radius},key)}/>
      </label>
      {!!points.length&&results&&<label className="field-label">显示中心点
        <select aria-label="显示中心点" disabled={disabled} value={first.centerPoint??''}
          onChange={e=>{
            const id=e.currentTarget.value;
            change({centerPoint:id||undefined,position:id?rangePosition(results,id):position});
          }}>
          <option value="">指定坐标</option>
          {points.map((d,i)=><option key={d.id} value={d.id} disabled={!rangePosition(results,d.id)}>{d.name||'未命名点 '+(i+1)}</option>)}
        </select>
      </label>}
      {bound&&results&&!position&&<span role="status">显示中心点不可用</span>}
      <div className="field-label local-center" role="group" aria-label={chart?'中心参数坐标':'中心世界坐标'}>
        <span>中心</span>
        {first.center.map((_,i)=><label key={i}>{chart?'u'+'₁₂₃'[i]:'xyz'[i]}<NumberField name={'显示中心 '+(chart?i+1:'xyz'[i])}
          disabled={disabled||bound} min={-1e5} max={1e5} value={bound?position?.[i]:common(c=>c.center[i])}
          placeholder={bound&&results?'-':undefined}
          restore={restore} apply={(coordinate,key)=>change({axis:i,coordinate},key)}/></label>)}
      </div>
    </>}
  </>;
}
