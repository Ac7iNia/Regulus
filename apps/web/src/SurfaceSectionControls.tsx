import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {ConstructionDefinition as Def,DisplaySnapshot,RegionClip,SurfaceFocus} from '@projective3d/contracts';
import {ObjectGlyph} from './ObjectGlyph';
import {Icon} from './Icon';
import {applySection,placed,position,sectionFrame,sectionObject,sectionPreview,type SectionDraft} from './sectionPreview';
import type {WorkspaceScene} from './workspaceScene';

type Current=SectionDraft&{target:string;moveCenter:boolean};
type Stage=ReturnType<typeof useSectionPreview>;
export function useSectionPreview(drawing:number,source:DisplaySnapshot){
  const [draft,set]=useState<Current>();
  useEffect(()=>set(undefined),[drawing]);
  const snapshot=useMemo(()=>draft?sectionPreview(source,draft.target,draft):source,[source,draft]);
  return {draft,set,snapshot};
}

type Transaction=(defs:readonly Def[])=>{definitions:Def[];selection:string};
export type SectionEditor={stage:Stage;disabled:boolean;apply(build:Transaction):void};

export function ClipConstruction({editor,target,rule,name,extract,disabled,hidden}:{
  editor:SectionEditor;target:string;rule:RegionClip;name:string;extract:boolean;disabled:boolean;hidden:boolean;
}){
  const [closed,boundary]=useState(true);
  const create=(action:'restrict'|'extract')=>
    editor.apply(defs=>sectionObject(defs,target,rule.id,rule.region,action,closed));
  return <details className="clip-construction" hidden={hidden}>
    <summary aria-label={'用 '+name+' 构造新对象'}><Icon name="right" size={13}/>构造新对象</summary>
    <div className="clip-construct-row">
      <button type="button" disabled={disabled} onClick={()=>create('restrict')}>
        <ObjectGlyph kind="surface" color="currentColor"/>新建限制曲面
      </button>
      <label><input type="checkbox" disabled={disabled} checked={closed}
        onChange={e=>boundary(e.target.checked)}/>包含边界</label>
    </div>
    {extract&&<div className="clip-construct-row">
      <button type="button" disabled={disabled} onClick={()=>create('extract')}>
        <ObjectGlyph kind="curve" color="currentColor"/>提取截线
      </button>
    </div>}
  </details>;
}

export function ClipPreview({editor:{stage,disabled,apply},draft,available,extract}:{
  editor:SectionEditor;draft:Current;available:boolean;extract:boolean;
}){
  const [slider,bind]=useState(false);
  const [direction,edit]=useState(draft.normal?.join(', ')??'1, 1, 1');
  const parse=(text:string):SectionDraft['normal']=>{
    const parts=text.trim().split(/\s*[,，]\s*|\s+/);
    if(parts.length!==3||parts.some(p=>!/^[-+]?(?:\d{1,4}(?:\.\d{0,6})?|\.\d{1,6})$/.test(p)))return;
    const [x,y,z]=parts.map(Number);
    if(x||y||z)return [x,y,z];
  };
  const invalid=!!draft.normal&&!parse(direction);
  const update=(patch:Partial<Current>)=>stage.set({...draft,...patch});
  function commit(action:'extract'|'keep'){
    apply(defs=>applySection(defs,draft.target,draft,action,slider));
    stage.set(undefined);
  }
  const sphere=draft.shape==='sphere';
  return <div className="clip-preview" role="group" aria-label="裁剪预览">
    <div className="clip-item-head">
      <ObjectGlyph kind={draft.shape} color="var(--accent)"/>
      <strong>{sphere?'球形裁剪':'平面裁剪'}</strong>
      <button type="button" className="clip-remove" aria-label="取消裁剪预览" title="取消裁剪预览"
        onClick={()=>stage.set(undefined)}><Icon name="close" size={16}/></button>
    </div>
    <label className="field-label">{sphere?'拖动':'方向'}
      <select aria-label="裁剪拖动方式" disabled={disabled} value={draft.normal?'normal':sphere&&!draft.moveCenter?'r':draft.axis}
        onChange={e=>update(e.target.value==='r'?{moveCenter:false}:e.target.value==='normal'?
          {normal:parse(direction)??[1,1,1]}:{axis:Number(e.target.value),moveCenter:sphere,normal:undefined})}>
        {sphere&&<option value="r">半径</option>}
        {['x','y','z'].map((x,i)=><option key={i} value={i}>{sphere?'球心 ':''}{x}</option>)}
        {!sphere&&<option value="normal">自定义法向</option>}
      </select>
    </label>
    {draft.normal&&<>
      <label className="field-label">法向量
        <input aria-label="裁剪法向量" disabled={disabled} value={direction} aria-invalid={invalid}
          onChange={e=>{const text=e.target.value;edit(text);const normal=parse(text);if(normal)update({normal});}}/>
      </label>
      {invalid&&<div role="alert" className="object-state invalid">请输入非零法向量, 如 1, -2, 0.5</div>}
    </>}
    <label className="field-label">{sphere?'半径':draft.normal?'n · X =':'位置'}
      <input type="number" aria-label="裁剪预览值" min={sphere?.01:-100} max="100" step=".01" value={position(draft)}
        disabled={disabled} onChange={e=>{const n=e.target.valueAsNumber;if(Number.isFinite(n))update(placed(draft,n));}}/>
    </label>
    {sphere&&draft.moveCenter&&<label className="field-label">球心 {'xyz'[draft.axis]}
      <input type="number" step=".01" value={draft.center[draft.axis]} min="-100" max="100" disabled={disabled}
        onChange={e=>{const n=e.target.valueAsNumber;if(Math.abs(n)<=100)update({center:placed({...draft,shape:'plane'},n).center});}}/>
    </label>}
    <label className="field-label">保留
      <select aria-label="裁剪预览保留区域" disabled={disabled} value={draft.side} onChange={e=>update({side:e.target.value==='1'?1:-1})}>
        <option value="1">{sphere?'内部':'正侧'}</option>
        <option value="-1">{sphere?'外部':'负侧'}</option>
      </select>
    </label>
    <label className="field-label">绑定{sphere?'半径':'位置'}滑动条
      <input type="checkbox" checked={slider} onChange={e=>bind(e.target.checked)} disabled={disabled}/>
    </label>
    <div className="clip-preview-actions">
      <button type="button" className="accent" disabled={disabled||invalid||!available} onClick={()=>commit('keep')}>应用裁剪</button>
      {extract&&<button type="button" className="subtle" disabled={disabled||invalid||!available} onClick={()=>commit('extract')}>提取截线</button>}
    </div>
  </div>;
}

function placement(d:Current,focus?:SurfaceFocus){
  const m=focus?.clip,view=focus?.viewport;
  if(!m||!view)return;
  const [w,h]=view;
  const frame=d.shape==='plane'?sectionFrame(d):undefined;
  const p=(frame?.origin??d.center).slice();
  if(d.shape==='sphere'&&!d.moveCenter)p[d.axis]+=d.radius;
  const component=(i:number)=>m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12];
  const q=component(3);
  if(!(q>0))return;
  const x=component(0)/q,y=component(1)/q;
  const tangent=(i:number)=>frame?m[i]*frame.step[0]+m[i+4]*frame.step[1]+m[i+8]*frame.step[2]:m[4*d.axis+i];
  const dx=w*(tangent(0)-x*tangent(3))/(2*q),dy=-h*(tangent(1)-y*tangent(3))/(2*q);
  const clamp=(s:number,max:number)=>Math.max(20,Math.min(max-20,s))+'px';
  const length=dx*dx+dy*dy;
  const projected=length>16;
  return {left:clamp(w*(1+x)*.5,w),top:clamp(h*(1-y)*.5,h),
    dx:projected?dx/length:0,dy:projected?dy/length:-.01};
}
export function SectionHandle({section,scene}:{section:Stage;scene:WorkspaceScene}){
  const {draft:d,set}=section;
  const button=useRef<HTMLButtonElement>(null),drag=useRef<{start:Current;x:number;y:number;dx:number;dy:number}>(null);
  useLayoutEffect(()=>{
    if(!d)return;
    let frame=0;
    const update=()=>{
      const p=placement(d,scene.projection('view'));
      if(p&&button.current){
        button.current.style.left=p.left;
        button.current.style.top=p.top;
        button.current.style.transform='translate(-50%,-50%) rotate('+(Math.atan2(p.dy,p.dx)-Math.PI/2)+'rad)';
      }
    };
    const stop=scene.onCameraChange(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update);});
    update();
    return ()=>{cancelAnimationFrame(frame);stop();};
  },[d,scene]);
  if(!d)return null;
  function shift(start:Current,delta:number){
    if(start.moveCenter)set({...start,center:placed({...start,shape:'plane'},start.center[start.axis]+delta).center});
    else set({...start,...placed(start,position(start)+delta)});
  }
  return <button type="button" ref={button} aria-label="拖动裁剪" title="拖动裁剪" style={{position:'absolute',zIndex:6,
    left:'50%',top:'50%',padding:3,borderRadius:'50%',color:'#fff',border:'1px solid #fff',background:'#12788d',
    touchAction:'none',cursor:'grab',display:'grid',placeItems:'center'}}
    onPointerDown={e=>{
      if(e.button!==0)return;
      e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);
      const {dx,dy}=placement(d,scene.projection('view'))??{dx:0,dy:-.01};
      drag.current={start:d,x:e.clientX,y:e.clientY,dx,dy};
    }}
    onPointerMove={e=>{
      if(!drag.current||!e.currentTarget.hasPointerCapture(e.pointerId))return;
      const {start,x,y,dx,dy}=drag.current;
      shift(start,(e.clientX-x)*dx+(e.clientY-y)*dy);
    }}
    onPointerCancel={()=>{if(drag.current)set(drag.current.start);drag.current=null;}}
    onLostPointerCapture={()=>{drag.current=null;}}
    onKeyDown={e=>{
      if(e.key==='Escape')set(undefined);
      else if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key))
        shift(d,e.key==='ArrowUp'||e.key==='ArrowRight'?.01:-.01);
      else return;
      e.preventDefault();e.stopPropagation();
    }}><Icon name="vertical" size={18}/></button>;
}
