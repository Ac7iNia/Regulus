import {Formula} from './Formula';
import {Icon} from './Icon';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {Appearance,ConstructionDefinition} from '@projective3d/contracts';
import {StyleControls,globalStyleReset} from './StyleControls';
import {hasDrawing,lineSpaceLayer} from './selectionIds';
import './workspaceVisibility.css';

export function labelVisible(d:ConstructionDefinition,defaults?:Appearance){
  return d.appearance?.labelVisible??defaults?.labelVisible??d.kind==='point';
}

export function SelectionToolbar({includesTexts,frameCenter,lineSurface,lieSphere,definition:d,label,defaults,disabled,onChange,onDelete,detach,onFocus,onPlane,onSphere,locked,onLock,onIsolate,brushActive,onBrush }:{includesTexts?:boolean;lineSurface?:boolean;lieSphere?:readonly number[];frameCenter?:import('@projective3d/contracts').DisplayVector3;locked:boolean;onLock():void;onIsolate():void;onPlane?:()=>void;onSphere?:()=>void;label?:string;onFocus?:()=>void;detach?:{label:string;reason?:string;run():void};definition:ConstructionDefinition;defaults?:Appearance;disabled:boolean;onChange(patch:Partial<Appearance>,key?:symbol):void;onDelete():void;brushActive?:boolean;onBrush?:()=>void}){
  const labels=labelVisible(d,defaults),drawable=hasDrawing(d.kind);
  return <SelectionActions disabled={disabled} locked={locked} onLock={onLock} onIsolate={onIsolate}
    onDelete={onDelete} deleteName={includesTexts?'所选对象和页面文本':label??d.name} detach={detach}
    name={<span className="object-name" title="双击重命名" data-rename-object={d.id} onPointerDown={e=>e.stopPropagation()}><Formula>{label??d.name}</Formula></span>}
    labels={drawable?labels:undefined} toggleLabels={()=>onChange({labelVisible:!labels})}
    styles={drawable||lineSpaceLayer(d.kind)?()=><>
      <StyleControls lineSurface={lineSurface} lieSphere={lieSphere} traceId={d.id} frameCenter={frameCenter} key={d.id} kind={d.kind} tool={d.tool.name} value={d.appearance} defaults={defaults} disabled={disabled} onChange={onChange} onReset={()=>onChange(globalStyleReset)}/>
      {d.appearance?.labelOffset&&<button className="apply-button" disabled={disabled} onClick={()=>onChange({labelOffset:undefined})}><Icon name="refresh" size={15}/>复位标签</button>}
    </>:undefined}>
    {onBrush&&<button aria-label="样式刷" title={brushActive?'退出样式刷 (Esc)':'复制当前样式并点击目标对象应用'} aria-pressed={brushActive} disabled={disabled} onClick={onBrush}><Icon name="brush" size={16}/><span>样式刷</span></button>}
    {onPlane&&<button className="create-plane" aria-label="创建平面视图" title="创建平面视图" disabled={disabled} onClick={onPlane}><Icon name="planeView" size={17}/><span>创建平面视图</span></button>}
    {onSphere&&<button className="create-plane" aria-label="设为球面标架" title="创建球面标架" disabled={disabled} onClick={onSphere}><Icon name="globe" size={17}/><span>创建球面标架</span></button>}
    {onFocus&&<button aria-label="聚焦图形" title="聚焦图形 (F)" disabled={disabled} onClick={onFocus}><Icon name="focus" size={17}/></button>}
  </SelectionActions>;
}

export function SelectionActions({multiple,name,labels,toggleLabels,styles,disabled,locked,onLock,onIsolate,detach,onDelete,deleteName,children}:{
  deleteName?:string;
  multiple?:boolean;name?:ReactNode;labels?:boolean|'mixed';toggleLabels():void;styles?:()=>ReactNode;disabled:boolean;
  locked:boolean;onLock?():void;onIsolate?():void;detach?:{label:string;reason?:string;run():void};onDelete?():void;children?:ReactNode;
}){
  const [open,setOpen]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!open)return;
    const close=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{
      if(e.key!=='Escape'||e.target instanceof HTMLInputElement&&e.target.matches('[data-draft],[data-range-edit]'))return;
      e.stopPropagation();setOpen(false);
    };
    window.addEventListener('pointerdown',close);window.addEventListener('keydown',escape,true);
    return()=>{window.removeEventListener('pointerdown',close);window.removeEventListener('keydown',escape,true);};
  },[open]);
  return <div ref={root} className="selection-toolbar floating" aria-label={multiple?'多选对象工具栏':'选中对象工具栏'}>
    {name}
    {labels!==undefined&&<button aria-label="标签" title={labels?'隐藏标签':'显示标签'} aria-pressed={labels} disabled={disabled} onClick={toggleLabels}><Icon name="tag" size={16}/><span>标签</span></button>}
    {styles&&<button aria-label="样式" title="样式" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)}><Icon name="palette" size={16}/><span>样式</span></button>}
    {children}
    {(multiple?onLock:labels!==undefined)&&<button className="display-action" aria-pressed={locked} aria-label="锁定拖动" title={locked?'解除拖动锁定':'锁定对象和标签拖动'} disabled={disabled} onClick={onLock}><Icon name="lock" size={16}/></button>}
    {(multiple?onIsolate:labels!==undefined)&&<button className="display-action" aria-label="隔离显示" title="只显示所选对象" disabled={disabled} onClick={onIsolate}><Icon name="isolate" size={17}/></button>}
    {detach&&<button aria-label={detach.label} title={detach.reason??detach.label} disabled={disabled||!!detach.reason} onClick={detach.run}><Icon name="detach" size={17}/></button>}
    {(!multiple||onDelete)&&<button className="delete-object" aria-label={multiple?'删除所选对象':'删除'} aria-description={deleteName}
      title={multiple&&!deleteName?'删除所选对象及其依赖 (Delete)':'删除 '+(deleteName??'所选对象')+' 及依赖对象, 可撤销'} disabled={disabled} onClick={onDelete}><Icon name="trash" size={17}/></button>}
    {open&&styles&&<div className="selection-style-popover">{styles()}</div>}
  </div>;
}
