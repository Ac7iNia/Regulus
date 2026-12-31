import {createContext,useContext,useLayoutEffect,useRef,useState,useSyncExternalStore,type Dispatch,type SetStateAction} from 'react';
import {traceKinds,type DrawingTraces} from './drawingTraces.ts';
import {usePalette} from './swatches';
import {normalizedColor} from './appearance';
import {strokeDashArray,type Appearance,type ObjectKind,type LineStyle} from '@projective3d/contracts';
import {defaultSizeFor,hasSizeStyle,lieElement} from '@projective3d/document';
import {Icon} from './Icon';
import {DisplayRange} from './DisplayRange';
import {objectColors} from '@projective3d/basic';
import {lineSpaceLayer} from './selectionIds';
import {supportsRange,type BatchControls,type BatchField} from './memberStyles';
// A transient preview is shared by every camera. Keep the actual selection
// (including off-screen reveals and multi-select) intact during a gesture.
export const StylePreviewContext=createContext<Dispatch<SetStateAction<HTMLElement|null>>>(()=>{});
export const TraceContext=createContext<DrawingTraces|undefined>(undefined);
function TraceControl({id,traces,disabled}:{id:string;traces:DrawingTraces;disabled:boolean}){
  const enabled=useSyncExternalStore(traces.watch,()=>traces.enabled(id));
  return <label className="layer-row">轨迹模式<input type="checkbox" aria-label="轨迹模式" disabled={disabled}
    checked={enabled} onChange={event=>traces.set(id,event.target.checked)}/></label>;
}
export function useStylePreview(){
  const update=useContext(StylePreviewContext);
  const ref=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const root=ref.current!;
    const isControl=(t:EventTarget|null)=>t instanceof Element&&!!t.closest('.color-entry,.color-swatches,[data-opacity],.material-presets button,.material-controls select,.material-controls input');
    const start=(e:Event)=>{if(isControl(e.target))update(root);};
    const stop=()=>update(active=>active===root?null:active);
    const blur=(e:FocusEvent)=>{if(isControl(e.target)&&!isControl(e.relatedTarget))stop();};
    const commit=(e:Event)=>{if(e.target instanceof HTMLInputElement&&e.target.type==='color')stop();};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'||e.key==='Enter')stop();};
    root.addEventListener('focusin',start);
    root.addEventListener('pointerdown',start);
    root.addEventListener('focusout',blur);
    root.addEventListener('input',start);
    root.addEventListener('change',commit);
    root.addEventListener('keydown',key);
    return ()=>{
      root.removeEventListener('focusin',start);
      root.removeEventListener('pointerdown',start);
      root.removeEventListener('focusout',blur);
      root.removeEventListener('input',start);
      root.removeEventListener('change',commit);
      root.removeEventListener('keydown',key);
      stop();
    };
  },[update]);
  return ref;
}
const lineTypes={solid:'实线',dotted:'点线',dashed:'短划线','dash-dot':'点划线'} as const;
export function LinePicker({name,value='solid',disabled,change}:{name:string;value?:LineStyle|null;disabled:boolean;change(value:LineStyle):void}){
  return <div className="field-label"><span>{name}</span>
    <div className="line-picker" role="group" aria-label={name}>
      {(Object.keys(lineTypes) as LineStyle[]).map(type=><button type="button" key={type} aria-label={lineTypes[type]}
        aria-pressed={type===value} title={lineTypes[type]} disabled={disabled} onClick={()=>change(type)}>
        <svg viewBox="0 0 36 16" aria-hidden="true"><path d="M2 8H34" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeDasharray={strokeDashArray(type)}/></svg>
      </button>)}
    </div>
  </div>;
}
export const globalStyleReset:Partial<Appearance>={pointShape:undefined,planeFade:undefined,planeBorder:undefined,planeGrid:undefined,labelFontSize:undefined,color:undefined,size:undefined,opacity:undefined,shading:undefined,lineStyle:undefined,wireStyle:undefined,wireDensity:undefined,occlude:undefined,wireframe:undefined,bounds:undefined,localRange:undefined};
export function RangeField({name,label,value,min,max,step=0.1,mixed,disabled,apply,unit}:{name:string;label?:string;value:number;
  min:number;max:number;step?:number;mixed?:boolean;disabled:boolean;unit:'%'|'×'|'°';apply(value:number,key?:symbol):void}){
  const gesture=useRef<symbol|undefined>(undefined);
  const start=()=>{gesture.current??=Symbol();};
  const end=()=>{gesture.current=undefined;};
  const output=unit==='%'?Math.round(value*100)+'%':value+unit;
  return <label className="field-label">{label??name}
    <input type="range" min={min} max={max} step={step} disabled={disabled} value={value}
      data-opacity={unit==='%'?'':undefined} aria-label={name} aria-valuetext={mixed?'多个值':output}
      onPointerDown={start} onPointerUp={end} onPointerCancel={end} onBlur={end}
      onKeyDown={start} onKeyUp={end} onChange={e=>apply(Number(e.target.value),gesture.current)}/>
    <output>{mixed?'混合':output}</output>
  </label>;
}

export function MixedCheckbox({name,checked,mixed,disabled,apply}:{name:string;checked:boolean;mixed?:boolean;disabled:boolean;apply(value:boolean):void}){
  return <input type="checkbox" aria-label={name} disabled={disabled} checked={checked&&!mixed}
    ref={el=>{if(el)el.indeterminate=!!mixed;}} onChange={e=>apply(e.target.checked)}/>;
}

// Keep the preset search and the controls on a card in sync.
export function styleFields(kind:ObjectKind){
  const point=kind==='point'||kind==='pointSet',layer=lineSpaceLayer(kind);
  return {point,layer,
    size:hasSizeStyle(kind),
    lineStyle:layer||['metric','movingFrame','vector','line','segment','circle','curve','tetrahedron','pentahedron','lieSphere','sphereFamily'].includes(kind),
    surface:['plane','sphere','lieSphere','quadric','surface','triangle','polygon','tetrahedron','pentahedron','lineFamily'].includes(kind),
    range:supportsRange(kind)
  };
}

export function StyleControls({selectionRange,lieSphere,traceId,frameCenter,kind,tool='',value={},defaults={},disabled=false,onChange,onReset,batch,resetLabel,lineSurface=true,automaticColor=false,hideRange=false,hideReset=false}:{selectionRange?:import('react').ReactNode;lieSphere?:readonly number[];traceId?:string;frameCenter?:import('@projective3d/contracts').DisplayVector3;kind:ObjectKind;tool?:string;value?:Appearance;defaults?:Appearance;disabled?:boolean;onChange(patch:Partial<Appearance>,gesture?:symbol):void;onReset?():void;batch?:BatchControls;resetLabel?:string;lineSurface?:boolean;automaticColor?:boolean;hideRange?:boolean;hideReset?:boolean}){
  const traces=useContext(TraceContext);
  const allows=(key:BatchField)=>!batch||batch.fields.includes(key);
  const mixed=(key:BatchField)=>!!batch?.mixed.has(key);
  const pick=<K extends keyof Appearance>(key:K)=>value[key]??defaults[key];
  const carrier=kind==='lieSphere'&&lieSphere?lieElement(lieSphere):undefined;
  const plane=kind==='plane'||carrier?.kind==='plane';
  const fields=styleFields(kind),{layer}=fields;
  const point=fields.point||carrier?.kind==='infinity'||carrier?.kind==='sphere'&&carrier.radius===0;
  const surface=fields.surface&&!point;
  const size=pick('size')??defaultSizeFor(kind);
  const color=pick('color')??objectColors[kind];
  const opacity=pick('opacity')??(layer ? .5 : kind==='plane'||kind==='tetrahedron'||kind==='pentahedron' ? .28 : kind==='triangle'||kind==='polygon' ? .12 : 1);
  const preview=useStylePreview();
  const {colors}=usePalette();
  const wire=pick('wireframe')??false,density=pick('wireDensity')??1;
  const wireStyle=pick('wireStyle')??(kind==='lineFamily'?pick('lineStyle'):undefined);
  return <div className="style-controls" ref={preview}>
    <ColorField key={kind} color={color} mixed={mixed('color')} automatic={automaticColor} disabled={disabled} apply={(color,key)=>onChange({color},key)}/>
    <div className="color-swatches" role="group" aria-label="常用颜色">
      {colors.map((hex,index)=>
        <button type="button" key={index} aria-label={'使用颜色 '+hex} aria-pressed={!automaticColor&&!mixed('color')&&hex===normalizedColor(color)} disabled={disabled} style={{backgroundColor:hex}} onClick={()=>onChange({color:hex})}>
          {!automaticColor&&!mixed('color')&&hex===normalizedColor(color)&&<Icon name="check" size={14}/>}
        </button>)}
    </div>
    {traceId&&traces&&traceKinds.includes(kind)&&<TraceControl id={traceId} traces={traces} disabled={disabled}/>}
    {allows('size')&&fields.size&&
      <RangeField name="绘图大小" label={point?'点大小':'线宽'} min={.4} max={3} value={size} mixed={mixed('size')} disabled={disabled} unit="×" apply={(size,key)=>onChange({size},key)}/>}
    {fields.point&&allows('pointShape')&&<label className="field-label">点形状
      <select aria-label="点形状" disabled={disabled} value={mixed('pointShape')?'':pick('pointShape')??'disk'}
        onChange={e=>onChange({pointShape:e.target.value as Appearance['pointShape']})}>
        {mixed('pointShape')&&<option value="" disabled>混合</option>}
        <option value="disk">实心圆</option><option value="hollow">空心圆</option><option value="octahedron">正八面体</option>
      </select>
    </label>}
    {allows('lineStyle')&&fields.lineStyle&&!point&&
      <LinePicker name="线型" value={mixed('lineStyle')?null:pick('lineStyle')} disabled={disabled} change={lineStyle=>onChange({lineStyle})}/>}
    {(layer?lineSurface:surface)&&allows('opacity')&&<>
      {(!layer||!wire)&&<RangeField name="不透明度" min={0} max={1} step={.01} value={opacity} mixed={mixed('opacity')} disabled={disabled} unit="%" apply={(opacity,key)=>onChange({opacity},key)}/>}
      {surface&&allows('shading')&&(!layer||!wire)&&<label className="field-label">作图着色<select aria-label="着色方式" value={mixed('shading')?'':pick('shading')??'diffuse'} disabled={disabled} onChange={e=>onChange({shading:e.target.value as Appearance['shading']})}>{mixed('shading')&&<option value="" disabled>混合</option>}<option value="diffuse">柔和漫反射</option><option value="flat">纯色</option><option value="normal">法向配色</option><option value="bands">分层明暗</option><option value="height">高度渐变</option></select></label>}
      <label className="layer-row">线框<MixedCheckbox name="线框" checked={wire} mixed={mixed('wireframe')} disabled={disabled} apply={wireframe=>onChange({wireframe})}/></label>
      {surface&&allows('occlude')&&!mixed('wireframe')&&!wire&&<label className="layer-row">透明时遮挡后方<MixedCheckbox name="透明时遮挡后方" checked={pick('occlude')??false} mixed={mixed('occlude')} disabled={disabled} apply={occlude=>onChange({occlude})}/></label>}
      {plane&&allows('planeFade')&&([['planeFade','边缘淡出'],['planeBorder','边框'],['planeGrid','平面网格']] as const).map(([key,title])=>
        <label className="layer-row" key={key}>{title}<MixedCheckbox name={title} disabled={disabled} mixed={mixed(key)} checked={pick(key)??false}
          apply={checked=>onChange({[key]:checked})}/></label>)}
      {surface&&allows('wireStyle')&&!mixed('wireframe')&&(wire||plane&&pick('planeGrid'))&&<>
        <LinePicker name="线框线型" value={mixed('wireStyle')?null:wireStyle} disabled={disabled} change={wireStyle=>onChange({wireStyle})}/>
        <RangeField name="线框密度" min={.25} max={4} step={.25} value={density} mixed={mixed('wireDensity')} disabled={disabled} unit="×" apply={(wireDensity,key)=>onChange({wireDensity},key)}/>
      </>}
    </>}
    {selectionRange}
    {!batch&&!hideRange&&fields.range&&
      <DisplayRange frameCenter={frameCenter} key={'range-'+kind} kind={kind} tool={tool} value={value} defaults={defaults} disabled={disabled} onChange={onChange}/>}
    {!hideReset&&onReset&&<button type="button" className="apply-button" disabled={disabled} onClick={onReset}><Icon name="refresh" size={15}/>{resetLabel??'使用全局样式'}</button>}
  </div>;
}

type ColorProps={color:string;name?:string;label?:string;mixed?:boolean;automatic?:boolean;disabled:boolean;apply(color:string,key?:symbol):void};
export function ColorField({color,name,label,mixed,automatic,disabled,apply}:ColorProps){
  const [draft,setDraft]=useState<string>();
  // Keep the same native input mounted throughout a color picker session.
  const gesture=useRef<symbol|undefined>(undefined);
  const value=normalizedColor(color)??color;
  const parsed=draft===undefined?undefined:normalizedColor(draft);
  function commit(){
    setDraft(undefined);
    if(!disabled&&parsed&&(automatic||mixed||parsed!==value))apply(parsed);
  }
  return <div className="field-label color-field">
    <span>{label??'颜色'}</span>
    <span className="color-entry" data-mixed={mixed||undefined} data-automatic={automatic||undefined}>
      <input type="color" aria-label={name??'对象颜色'} value={value} disabled={disabled} onClick={()=>{gesture.current=Symbol();}}
        onChange={e=>{setDraft(undefined);apply(e.target.value,gesture.current);}}/>
      <input className="color-code" type="text" aria-label={name?name+'代码':'颜色代码'} spellCheck={false} disabled={disabled}
        title="十六进制颜色, 3 或 6 位" autoComplete="off" placeholder={mixed?'混合':automatic?'自动':undefined}
        value={draft??(mixed||automatic?'':value.toUpperCase())} aria-invalid={draft!==undefined&&!parsed}
        data-draft={draft!==undefined||undefined} onFocus={e=>e.currentTarget.select()}
        onChange={e=>setDraft(e.target.value)} onBlur={commit} onKeyDown={e=>{
          if(e.nativeEvent.isComposing||draft===undefined)return;
          if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setDraft(undefined);}
          else if(e.key==='Enter'){
            e.preventDefault();e.stopPropagation();
            if(parsed)commit();
            else e.currentTarget.select();
          }
        }}/>
    </span>
  </div>;
}
