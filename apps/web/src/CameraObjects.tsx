import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {cameraLimits,type CameraEnvironment,type CameraState} from '@projective3d/contracts';
import {RenameObject} from './ObjectFields';
import {EditorHeader} from './ViewHeader';
import {CameraPreviewSelect} from './CameraPreview';
import {wheelSelect} from './wheelSelect';
import {PropertyDetails,PropertyBookmarks,basicTab,styleTab,materialTab} from './PropertyBookmarks';
import {Icon} from './Icon';
import type {WorkspaceScene} from './workspaceScene';
import type {CameraWindow} from './workspaceCameras';
import './cameraObjects.css';

type Common={
  scene:WorkspaceScene;cameras:readonly CameraWindow[];disabled:boolean;
  change:(id:string,patch:Partial<CameraWindow>)=>void;
  reveal:(id:string)=>void;
};
type TreeProps=Common&{
  query?:string;selected?:string;select:(id?:string)=>void;
};

// Read live camera poses once per control frame. No React updates to the
// drawing graph, and no GPU resource for a closed camera.
export function useCameraGuides(scene:WorkspaceScene,cameras:readonly CameraWindow[],selected:string|undefined,
  select:(id:string)=>void,enabled:boolean){
  const current=useRef({cameras,selected,select,enabled});
  useLayoutEffect(()=>{current.current={cameras,selected,select,enabled};});
  useEffect(()=>{
    let frame:number|undefined;
    const schedule=()=>{
      if(frame!==undefined)return;
      frame=requestAnimationFrame(()=>{
        frame=undefined;
        const {cameras,selected,select,enabled}=current.current;
        const all=cameras.flatMap(c=>{
          if(c.hidden)return [];
          const view=scene.get(c.id),camera=view?.cameraState()??c.camera;
          const info=view?.publicationInfo();
          return camera?[{id:c.id,title:c.title,camera,projection:c.projection,selected:c.id===selected,
            aspect:info&&info.width>1&&info.height>1?info.width/info.height:undefined}]:[];
        });
        for(const c of cameras)scene.get(c.id)?.setCameraGuides?.(all.filter(g=>g.id!==c.id),id=>{
          if(enabled)select(id);
        });
      });
    };
    const unsubscribe=scene.onCameraChange(schedule);
    schedule();
    return ()=>{unsubscribe();if(frame!==undefined)cancelAnimationFrame(frame);};
  },[scene]);
  useEffect(()=>{scene.cameraChanged();},[scene,cameras,selected,enabled]);
}

export function CameraTree({cameras,query,selected,select,disabled,reveal,change}:TreeProps){
  const ref=useRef<HTMLDetailsElement>(null);
  const [editing,edit]=useState<string>();
  useLayoutEffect(()=>{
    if(ref.current&&(selected||query)){
      ref.current.open=true;
      ref.current.querySelector('.selected')?.scrollIntoView({block:'nearest'});
    }
  },[query,selected]);
  const visible=cameras.filter(c=>!query||('摄像机 '+c.title).toLocaleLowerCase().includes(query));
  const configured=cameras.length===1&&Object.entries(cameras[0].environment??{}).some(([k,v])=>k!=='preview'||v!=='geometry');
  if(!visible.length||cameras.length===1&&!selected&&!configured&&!query)return null;
  return <details className="tree-folder camera-folder" ref={ref} open>
    <summary><Icon name="right" size={14}/><Icon name="camera" size={15}/>摄像机</summary>
    {visible.map(c=><div data-camera-id={c.id} key={c.id} className={'object-row'+(selected===c.id?' selected':'')} data-muted={c.hidden||undefined}>
      {editing===c.id?<RenameObject definition={{id:c.id,name:c.title}} disabled={disabled} close={()=>edit(undefined)}
        onRename={(id,title)=>{
          if(title.length>80||cameras.some(other=>other.id!==id&&other.title===title))
            throw new Error('名称须唯一且在 1 到 80 个字符内');
          change(id,{title});
        }}/>:<button className="card-toggle" type="button" disabled={disabled} title={c.title} aria-pressed={selected===c.id}
        aria-label={'选择摄像机 '+c.title} onClick={e=>{if(e.detail!==2)select(selected===c.id?undefined:c.id);}}
        onDoubleClick={e=>{
          if(c.id!=='view'&&(e.target as Element).closest('.object-name'))edit(c.id);
          else reveal(c.id);
        }}>
        <Icon name="camera" size={15}/><span className="object-name">{c.title}</span>
      </button>}
      <button className={'camera-reveal icon-button'+(c.closed?' closed':'')} type="button" disabled={disabled}
        title={c.closed?'打开视图':'切换到视图'} aria-label={(c.closed?'打开视图 ':'切换到视图 ')+c.title} onClick={()=>reveal(c.id)}>
        <Icon name={c.closed?'openWindow':'focus'} size={14}/>
      </button>
      <button className="visibility-button" aria-pressed={!c.hidden} type="button" disabled={disabled}
        aria-label={(c.hidden?'显示摄像机 ':'隐藏摄像机 ')+c.title} title="在其他视图中显示摄像机" onClick={()=>change(c.id,{hidden:!c.hidden})}>
        <Icon name={c.hidden?'hidden':'view'} size={15}/>
      </button>
    </div>)}
  </details>;
}

function CameraInput({value,label,commit,disabled}:{value:string;label:string;commit:(s:string)=>boolean;disabled:boolean}){
  const [draft,write]=useState<string>();
  return <input aria-label={label} value={draft??value} disabled={disabled} spellCheck={false}
    onFocus={e=>e.currentTarget.select()} onChange={e=>write(e.target.value)}
    onKeyDown={e=>{
      if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur();}
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();write(undefined);}
    }} onBlur={()=>{if(draft!==undefined&&draft!==value)commit(draft.trim());write(undefined);}}/>;
}

function PoseFields({item,scene,disabled,update}:{item:CameraWindow;scene:WorkspaceScene;disabled:boolean;update:(pose:CameraState)=>void}){
  const live=()=>scene.get(item.id)?.cameraState()??item.camera;
  const [pose,refresh]=useState(live);
  const [error,warn]=useState('');
  useEffect(()=>{
    const read=()=>refresh(live());
    read();
    return scene.onCameraChange(read);
  },[scene,item]);
  if(!pose)return null;
  const field=(key:keyof CameraState,label:string,i=0)=>{
    const v=key==='zoom'?pose.zoom:pose[key][i];
    return <CameraInput key={label} label={label} value={String(+v.toPrecision(7))} disabled={disabled} commit={s=>{
      const value=Number(s),now=live()??pose;
      const next={...now};
      if(key==='zoom')next.zoom=value;
      else {
        const coordinates:[number,number,number]=[...now[key]];
        coordinates[i]=value;next[key]=coordinates;
      }
      const length=Math.hypot(...next.position.map((x,j)=>x-next.target[j]));
      if(!s||!Number.isFinite(value)||Math.abs(value)>cameraLimits.coordinate||length<cameraLimits.min||length>cameraLimits.max||next.zoom<cameraLimits.min||next.zoom>cameraLimits.max){
        warn('请检查机位距离, 坐标或缩放值');return false;
      }
      warn('');update(next);return true;
    }}/>;
  };
  return <>
    {(['position','target'] as const).map((key,index)=>{
      const label=index?'目标':'位置';
      return <div className="camera-vec" key={key}><span>{label}</span>{['x','y','z'].map((axis,i)=>field(key,label+' '+axis,i))}</div>;
    })}
    <label className="field-label">缩放{field('zoom','摄像机缩放')}</label>
    {error&&<div role="alert">{error}</div>}
  </>;
}

const skies=[['studio','影棚'],['daylight','日光'],['sunset','暮色'],['night','夜空']] as const;
export function CameraProperties({item,scene,cameras,disabled,change,reveal,remove,close}:Common&{
  item:CameraWindow;remove:()=>void;close:()=>void;
}){
  const [error,warn]=useState(''),[confirm,ask]=useState(false);
  const main=item.id==='view',env=item.environment??{};
  const update=(patch:Partial<CameraWindow>)=>change(item.id,patch);
  const light=(partial:CameraEnvironment)=>update({environment:{...env,...partial}});
  return <>
    <EditorHeader className="property-heading" fallback="属性">
      <Icon name="right" size={13}/><Icon name="camera" size={15}/>
      <span className="collection-heading" title={item.title}>{item.title}</span>
      {!main&&<div className="card-actions"><button type="button" disabled={disabled} aria-label="删除摄像机" title="删除摄像机"
        onClick={()=>ask(!confirm)}><Icon name="trash" size={15}/></button></div>}
    </EditorHeader>
    {confirm&&<div className="camera-delete">删除 {item.title}?
      <button type="button" onClick={()=>ask(false)}>取消</button><button type="button" disabled={disabled} onClick={remove}>确认删除</button></div>}
    <PropertyBookmarks identity={'camera-'+item.id} className="camera-properties" tabs={[basicTab,styleTab,materialTab]}>
      <section className="card-properties" id="properties-basic" aria-labelledby="tab-basic">
        <PropertyDetails name="section:basic" open className="property-group">
          <summary>基础信息</summary>
          <label className="field-label">名称<CameraInput disabled={disabled||main} label="摄像机名称" value={item.title} commit={title=>{
            if(!title||title.length>80||cameras.some(c=>c.id!==item.id&&c.title===title)){
              warn('名称须唯一且在 1 到 80 个字符内');return false;
            }
            warn('');update({title});return true;
          }}/></label>
          {error&&<div role="alert">{error}</div>}
          <div className="camera-buttons"><button disabled={disabled} onClick={()=>reveal(item.id)}>{item.closed?'打开视图':'切换到视图'}</button>
            {!main&&!item.closed&&<button disabled={disabled} onClick={close}>关闭视图</button>}</div>
          <label className="field-label">投影<select ref={wheelSelect} aria-label="摄像机投影" disabled={disabled} value={item.projection??'perspective'}
            onChange={e=>update({projection:e.target.value as CameraWindow['projection']})}>
            <option value="perspective">透视</option><option value="orthographic">正交</option>
          </select></label>
          <PoseFields item={item} scene={scene} disabled={disabled} update={camera=>update({camera})}/>
        </PropertyDetails>
      </section>
      <section className="card-properties" id="properties-style" aria-labelledby="tab-style">
        <PropertyDetails name="section:style" open className="property-group"><summary>样式</summary>
          <label className="field-label">在其他视图中显示摄像机<input type="checkbox" disabled={disabled} checked={!item.hidden}
            onChange={e=>update({hidden:!e.target.checked})}/></label>
        </PropertyDetails>
      </section>
      <section className="card-properties" id="properties-material" aria-labelledby="tab-material">
        <PropertyDetails name="section:material" open className="property-group"><summary>材质</summary>
          <CameraPreviewSelect environment={env} disabled={disabled} onChange={light}/>
          <fieldset disabled={disabled}>
            <legend>天空盒</legend>
            <div className="camera-skies">{skies.map(([id,label])=><button key={id} data-sky={id} aria-label={'天空盒 '+label}
              aria-pressed={(env.sky??'studio')===id} onClick={()=>light({sky:id})}><span/>{label}</button>)}</div>
            <label className="field-label">绑定光源<select value={env.light??'camera'} onChange={e=>light({light:e.target.value as CameraEnvironment['light']})}>
              <option value="camera">跟随摄像机</option><option value="world">固定在世界</option><option value="off">关闭</option>
            </select></label>
            {env.light!=='off'&&<>
              <label className="field-label">方向<input type="range" aria-label="光源方向" min="-180" max="180" value={env.rotation??0}
                onChange={e=>light({rotation:e.target.valueAsNumber})}/><output>{env.rotation??0}°</output></label>
              <label className="field-label">强度<input type="range" aria-label="光源强度" min="0" max="2" step=".01" value={env.intensity??1}
                onChange={e=>light({intensity:e.target.valueAsNumber})}/><output>{Math.round((env.intensity??1)*100)}%</output></label>
            </>}
            <button className="card-link" type="button" onClick={()=>update({environment:env.preview?{preview:env.preview}:undefined})}>重置环境</button>
          </fieldset>
        </PropertyDetails>
      </section>
    </PropertyBookmarks>
  </>;
}
