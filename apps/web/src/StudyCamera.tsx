import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import type {SavedViews} from './workspaceViews';
import type {WorkspaceScene} from './workspaceScene';
import {Icon} from './Icon';
import {Formula} from './Formula';
import {placeToolPopup} from './toolPopup';
import {referenceFor,sight} from './studyGeometry';
import './studyCamera.css';

export type Bookmarks=NonNullable<SavedViews['bookmarks']>;
type Props={
  scene:WorkspaceScene;id:string;disabled:boolean;
  state:SessionState;selected?:ConstructionDefinition;
  base?:string;visible:boolean;setBase(id?:string):void;
  properties?():void;
  bookmarks:Bookmarks;change(list:Bookmarks):void;
  projection:'orthographic'|'perspective';restore(view:Bookmarks[number]):void;
};
export function StudyCamera({id,scene,state,selected,base,visible,setBase,bookmarks,change,restore,projection,disabled,properties}:Props){
  const button=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
  const [open,show]=useState(false),[name,write]=useState('');
  const display=(key?:string)=>{
    const result=key&&state.results.get(key);
    return result&&result.status==='valid'?result.display:undefined;
  };
  const plane=base&&state.definitions.find(d=>d.id===base);
  const selectedPoints=display(selected?.id),basis=display(base);
  const canBase=selected&&!!referenceFor(selected,selectedPoints);
  const center=selected?.kind==='point'&&selectedPoints?.[0];
  const canLook=selected&&sight(selected,selectedPoints,[0,0,0]);
  useLayoutEffect(()=>{
    if(!base)return;
    const frame=plane&&referenceFor(plane,basis);
    if(!frame){if(!state.pending)setBase(undefined);return;}
    scene.workPlane(id,{...frame,visible});
    return ()=>scene.workPlane(id);
  },[scene,id,base,plane,basis,visible,state.pending]);
  const stop=()=>scene.inspect(id,false);
  function close(){stop();show(false);button.current?.focus({preventScroll:true});}
  useLayoutEffect(()=>{
    if(!open)return;
    if(disabled){show(false);return;}
    function outside(e:Event){
      const node=e.target as Node;
      if(!button.current?.contains(node)&&!popup.current?.contains(node))show(false);
    }
    function key(e:KeyboardEvent){
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();close();}
    }
    window.addEventListener('keydown',key,true);window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside);window.addEventListener('blur',stop);
    window.addEventListener('resize',close);
    return ()=>{
      window.removeEventListener('keydown',key,true);window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside);window.removeEventListener('blur',stop);
      window.removeEventListener('resize',close);stop();
    };
  },[open,id,scene,disabled]);
  useLayoutEffect(()=>{
    if(open&&button.current&&popup.current)placeToolPopup(button.current,popup.current,'rail');
  },[open,bookmarks.length,base]);
  const title=plane?'视角与基准面, 当前基准面 '+plane.name:'视角与基准面';
  function look(){
    const view=scene.get(id),camera=view?.cameraState();
    if(!selected||!view||!camera)return;
    const aim=sight(selected,selectedPoints,camera.target);
    if(aim)view.lookAlong(aim.direction,aim.target);
    close();
  }
  function save(label:string){
    const camera=scene.get(id)?.cameraState();
    if(!camera||!label)return;
    const next={name:label,camera,projection};
    change(bookmarks.some(b=>b.name===label)?bookmarks.map(b=>b.name===label?next:b):[...bookmarks,next]);
    write('');
  }
  const label=name.trim(),exists=bookmarks.some(b=>b.name===label);
  const inspect=()=>scene.inspect(id,true,selected?.id);
  return <>
    <button ref={button} className="icon-button study-trigger" title={title} aria-label="视角与基准面"
      disabled={disabled} aria-expanded={open} aria-pressed={!!base} onClick={()=>show(!open)}><Icon name="camera" size={16}/></button>
    {open&&createPortal(<div className="popup study-camera" role="group" aria-label="当前机位" ref={popup}
      onKeyDown={e=>e.stopPropagation()}>
      {properties&&<button className="menu-item" onClick={()=>{close();properties();}}><Icon name="camera" size={16}/>摄像机属性</button>}
      <button className="menu-item" disabled={!canLook} title="选中平面, 三角形, 多边形或直线, 再次执行反向观察" onClick={look}>
        <Icon name="lookAt" size={16}/>{selected&&['line','segment','ray'].includes(selected.kind)?'沿所选直线观察':'正视所选平面'}</button>
      <button className="menu-item" disabled={!center} onClick={()=>{if(center)scene.get(id)?.orbitAt(center);close();}}>
        <Icon name="focus" size={16}/>以所选点为旋转中心</button>
      <button className="menu-item" disabled={!canBase||base!==undefined&&selected?.id===base}
        title="在临时网格上单击定位自由点" onClick={()=>{setBase(selected?.id);close();}}>
        <Icon name="face" size={16}/>设为临时基准面</button>
      {plane&&<button className="menu-item" onClick={()=>{setBase(undefined);close();}}>
        <Icon name="close" size={16}/>取消基准面 <Formula>{plane.name}</Formula></button>}
      <button className="menu-item" onPointerDown={e=>{
        if(e.button===0){e.currentTarget.setPointerCapture(e.pointerId);inspect();}
      }} onLostPointerCapture={stop} onPointerUp={stop} onPointerCancel={stop} onBlur={stop}
        onKeyDown={e=>{if(!e.repeat&&(e.key===' '||e.key==='Enter')){e.preventDefault();inspect();}}}
        onKeyUp={e=>{if(e.key===' '||e.key==='Enter')stop();}}>
        <Icon name="xray" size={16}/>按住透视检查</button>
      <hr/>
      <form onSubmit={e=>{e.preventDefault();save(label);}}>
        <input aria-label="视角名称" placeholder="视角名称" value={name} maxLength={80} onChange={e=>write(e.currentTarget.value)}/>
        <button type="submit" disabled={!label||!exists&&bookmarks.length>=128}>{exists?'更新':'保存'}</button>
      </form>
      {bookmarks.map(b=><div key={b.name} className="study-bookmark">
        <button title={'切换到 '+b.name} className="menu-item" onClick={()=>{restore(b);close();}}><Icon name="camera" size={15}/><span>{b.name}</span></button>
        <button title={'用当前机位更新 '+b.name} className="icon-button" onClick={()=>save(b.name)}><Icon name="refresh" size={14}/></button>
        <button title={'删除视角 '+b.name} className="icon-button" onClick={()=>change(bookmarks.filter(v=>v!==b))}><Icon name="trash" size={14}/></button>
      </div>)}
    </div>,document.body)}
  </>;
}
