import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {planeCoordinateModes,planeLocalInputs,readPlaneLocalFrame,type ConstructionDefinition,type GeometryValue,
  type PlaneLocalFrame,type PlaneLocalInspection,type PlaneLocalQuery} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import type {PlaneLocalTask} from './math.worker';
import {Icon} from './Icon';
import {placeToolPopup} from './toolPopup';
import {localPointDefinition,originalPlaneFrame,planeFields,planeModeNames} from './planeLocalPoints';
import './planeCoordinates.css';

type Props={
  id:string;state:SessionState;selected:string|null;names:ReadonlyMap<string,string>;
  mathWorker:RefObject<Worker|null>;disabled:boolean;frame?:PlaneLocalFrame;
  change(frame?:PlaneLocalFrame):void;create(point:ConstructionDefinition):void;
};
const pointLabels=['原点 O','第一方向点','第二方向点'];

// Use the owner's stable input order where available. A view without an
// ordered construction starts unbound, never with arbitrary camera axes.
function defaultFrame(carrier:ConstructionDefinition):PlaneLocalFrame{
  const [a,b,c]=['Plane','Triangle','Polygon'].includes(carrier.tool.name)&&
    !carrier.parameters.inputMembers?.some(Boolean)?carrier.inputs:[];
  return {mode:'affine',unit:'1',orientation:1,basis:carrier.kind==='triangle'?{triangle:carrier.id}:
    {points:[a??'',b??'',c??'']}};
}

function useReadout(worker:RefObject<Worker|null>,query:PlaneLocalQuery|undefined,revision:number){
  const [last,update]=useState<{query:PlaneLocalQuery;revision:number;result:PlaneLocalInspection}>();
  useEffect(()=>{
    if(!query||!worker.current)return;
    const port=new MessageChannel();
    let live=true;
    port.port1.onmessage=({data}:MessageEvent<PlaneLocalInspection&{revision:number}>)=>{
      if(live&&data.revision===revision)update({query,revision,result:data});
      port.port1.close();
    };
    // Coalesce partially typed literals. Closing the popup or changing
    // revision invalidates the reply, including when object IDs are reused.
    const timer=window.setTimeout(()=>{
      worker.current?.postMessage({inspectPlane:query,revision,port:port.port2} satisfies PlaneLocalTask,[port.port2]);
    },60);
    return ()=>{live=false;clearTimeout(timer);port.port1.close();port.port2.close();};
  },[worker,query,revision]);
  return last&&last.query===query&&last.revision===revision?last.result:undefined;
}

function FrameEditor({id,state,selected,names,mathWorker,disabled,frame,change,create}:Props){
  const {definitions,results,pending,snapshot}=state;
  const carrier=definitions.find(d=>d.id===id)!;
  const [draft,edit]=useState(()=>frame??defaultFrame(carrier));
  const [entries,setEntries]=useState(['0','0','1']);
  const [readId,choose]=useState<string>();
  const {mode,basis,unit,orientation}=draft;
  const points=definitions.filter(d=>!d.internal&&d.kind==='point');
  const triangles=definitions.filter(d=>!d.internal&&d.kind==='triangle');
  const target=points.find(d=>d.id===(readId??selected));
  const original=target?.inputs[0]===id?originalPlaneFrame(target):undefined;
  const fields=planeFields(mode);
  const query=useMemo(():PlaneLocalQuery|undefined=>{
    if(disabled||pending||!readPlaneLocalFrame(draft))return;
    const lookup=(key:string)=>{
      const r=results.get(key);
      if(r?.status==='valid')return r.value;
    };
    const inputs=planeLocalInputs(id,draft.basis).map(lookup);
    if(!inputs.every((v):v is GeometryValue=>!!v))return;
    return {frame:draft,inputs,point:target&&lookup(target.id),values:entries.slice(0,planeFields(draft.mode).length)};
  },[id,draft,target,results,entries,disabled,pending]);
  const result=useReadout(mathWorker,query,snapshot.revision);
  const reason=disabled||pending?'计算中':!query?'请选择有序三点或三角形':result?.error;
  const canCreate=!!result&&!reason&&!result.inputError;
  const coordinates=result?.coordinates;
  function apply(next:PlaneLocalFrame){
    edit(next);
    if(readPlaneLocalFrame(next))change(next);
  }
  function options(items:ConstructionDefinition[],current:string){
    return <>
      {current&&!items.some(d=>d.id===current)&&<option value={current} disabled>不可用</option>}
      {items.map(d=><option value={d.id} key={d.id}>{names.get(d.id)??d.name}</option>)}
    </>;
  }
  const triangle='triangle' in basis?basis.triangle:'';
  const ordered=triangles.find(t=>t.id===triangle);
  return <>
    <div className="local-frame-title">
      <strong>平面坐标系</strong>
      <button type="button" aria-label="重置平面坐标系" onClick={()=>{
        edit(defaultFrame(carrier));change(undefined);setEntries(['0','0','1']);choose(undefined);
      }}><Icon name="refresh" size={14}/>重置</button>
    </div>
    <label>坐标类型<select aria-label="坐标类型" value={mode} onChange={e=>{
      const mode=planeCoordinateModes.find(m=>m===e.target.value)!;
      apply({...draft,mode,unit:unit.trim()||'1'});
    }}>{planeCoordinateModes.map(m=><option key={m} value={m}>{planeModeNames[m]}</option>)}</select></label>
    <label>有序三角形<select aria-label="有序三角形" value={triangle} onChange={e=>{
      const [a,b,c]=ordered?.tool.name==='Triangle'&&!ordered.parameters.inputMembers?.some(Boolean)?ordered.inputs:[];
      apply({...draft,basis:e.target.value?{triangle:e.target.value}:{points:[a??'',b??'',c??'']}});
    }}><option value="">指定三点</option>{options(triangles,triangle)}</select></label>
    {'points' in basis&&basis.points.map((key,i)=><label key={i}>{pointLabels[i]}
      <select aria-label={pointLabels[i]} value={key} onChange={e=>{
        const p:[string,string,string]=[...basis.points];
        p[i]=e.target.value;
        apply({...draft,basis:{points:p}});
      }}><option value="">选择点</option>{options(points,key)}</select>
    </label>)}
    {mode==='cartesian'&&<>
      <label>单位长度<input value={unit} aria-label="单位长度" maxLength={4096} onChange={e=>apply({...draft,unit:e.target.value})}/></label>
      <label>第二轴定向<select aria-label="第二轴定向" value={orientation}
        onChange={e=>apply({...draft,orientation:e.target.value==='1'?1:-1})}>
        <option value="1">朝第二方向点</option><option value="-1">背向第二方向点</option>
      </select></label>
    </>}
    {reason&&<div role="status">{pending||disabled?reason:'标架不可用 - '+reason}</div>}
    <hr/>
    <label>读取点<select aria-label="读取点" value={target?.id??''} onChange={e=>choose(e.target.value)}>
      <option value="">选择点</option>{options(points,target?.id??'')}</select></label>
    {target&&!reason&&<output aria-label="平面坐标读数">
      {coordinates?(result.approximate?'≈ ':'')+'('+coordinates.join(coordinates.length===3?':':', ')+')'+(result.ideal?' 无穷远':''):
        result?.pointError??(!query?.point?'点不可用':'计算中')}
    </output>}
    {original&&<button type="button" onClick={()=>apply(original)}>使用该点的定义标架</button>}
    <hr/>
    <form onSubmit={e=>{
      e.preventDefault();
      if(!canCreate)return;
      const point=localPointDefinition(carrier,draft,entries.slice(0,fields.length),definitions,state.frameId);
      change(draft);choose(undefined);create(point);
    }}>
      <div className="local-coordinate-inputs">{fields.map((key,i)=><label key={key}>{key}
        <input aria-label={'局部 '+key} required value={entries[i]} onFocus={e=>e.target.select()}
          onChange={e=>setEntries(entries.with(i,e.target.value))}/>
      </label>)}</div>
      {result?.inputError&&<div role="status">{result.inputError}</div>}
      <button type="submit" disabled={!canCreate}><Icon name="plus" size={15}/>创建局部点</button>
    </form>
  </>;
}

export function PlaneCoordinates(props:Props){
  const [open,toggle]=useState(false),panelId=useId();
  const trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!open)return;
    const button=trigger.current!,box=popup.current!;
    const place=()=>placeToolPopup(button,box,'header');
    place();
    const observer=new ResizeObserver(place);
    observer.observe(box);
    box.querySelector('select')?.focus({preventScroll:true});
    function outside(e:Event){
      if(!box.contains(e.target as Node)&&!button.contains(e.target as Node))toggle(false);
    }
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape')return;
      e.stopPropagation();e.preventDefault();toggle(false);button.focus({preventScroll:true});
    }
    window.addEventListener('keydown',escape,true);
    window.addEventListener('pointerdown',outside,true);
    window.addEventListener('focusin',outside);
    window.addEventListener('resize',place);
    return ()=>{
      observer.disconnect();
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('focusin',outside);
      window.removeEventListener('resize',place);
    };
  },[open]);
  return <>
    <button type="button" ref={trigger} className="icon-button" aria-label="平面坐标系" title="平面坐标系"
      aria-expanded={open} aria-controls={open?panelId:undefined} disabled={props.disabled} onClick={()=>toggle(!open)}>
      <Icon name="axes" size={16}/>
    </button>
    {open&&createPortal(<div ref={popup} id={panelId} className="popup plane-coordinates" role="group" aria-label="平面坐标系设置"
      onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
      <FrameEditor {...props}/>
    </div>,document.body)}
  </>;
}
