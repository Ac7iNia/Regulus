import {useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import type {DisplayPoint,DisplaySnapshot,DisplayVector3,DragMode,PowerPreference,ViewOptions,ViewportStatus} from '@projective3d/contracts';
import {createViewport,type ConstructionSample,type GridSnap,type Viewport,type ViewportInteraction} from '@projective3d/render';

import type {HoverTargets} from './CursorObjectBadge';
import {labelContent} from './formulaMath';
import type {LabelActions,LabelMove} from './LineMemberMark';
import type {WorkspaceScene} from './workspaceScene';
import type {SavedViews} from './workspaceViews';

type ChartDrag={
  ids:ReadonlySet<string>;
  begin(id:string,point:DisplayPoint):void;
  move(id:string,position:DisplayVector3,mode:DragMode):void;
  end(cancel:boolean):void;
};
type Props=LabelActions&{
  scene:WorkspaceScene;snapshot:DisplaySnapshot;settings:NonNullable<SavedViews['sphereSpace']>;
  sphereView:ViewOptions;dark?:boolean;power?:PowerPreference;disabled:boolean;previewStyle:boolean;
  selected:string|null;selection:readonly string[];locked:ReadonlySet<string>;focus:number;
  preserveSelectionOnDrag?(id:string):boolean;
  select(id:string|null):void;labelMove?:LabelMove;hoverTargets?:HoverTargets;
  chooseCandidates?:ViewportInteraction['chooseCandidates'];acceptsHit?:ViewportInteraction['acceptsHit'];
  active?:boolean;pointer?(sample:ConstructionSample,click:boolean,alt?:boolean):void;
  pick?(id:string):void;leave?():void;snap?:GridSnap;picks?:readonly string[];
  error?(message:string):void;drag?:ChartDrag;
};

// A chart coordinate is not a world point. Only inputs for which the active
// chart supplies an inverse may initiate edits. Derived markers keep their owner.
export function sphereDragSnapshot(snapshot:DisplaySnapshot,ids:ReadonlySet<string>|undefined,locked:ReadonlySet<string>){
  let changed=false;
  const points=snapshot.points.map(p=>{
    const draggable=!!ids?.has(p.id)&&!p.ownerId&&!locked.has(p.id);
    if(draggable===!!p.draggable)return p;
    changed=true;
    return {...p,draggable};
  });
  return changed?{...snapshot,points}:snapshot;
}

export function useSphereViewport(props:Props){
  const {scene,settings,sphereView,power,dark,previewStyle,selected,selection,focus,locked,snapshot,snap,picks}=props;
  const host=useRef<HTMLDivElement>(null),viewport=useRef<Viewport|null>(null);
  const [status,setStatus]=useState<ViewportStatus>({state:'initializing'});
  const latest=useRef(props),saved=useRef(settings.camera),lastFocus=useRef(focus);
  const vertical=useRef(new Set<string>());
  const mode=(id:string):DragMode=>vertical.current.has(id)?'vertical':'horizontal';
  const hover=useSyncExternalStore(scene.watchHover,scene.hover,()=>null);
  const dragIds=props.disabled?undefined:props.drag?.ids;
  const data=useMemo(()=>sphereDragSnapshot(snapshot,dragIds,locked),[snapshot,dragIds,locked]);
  const applied=useRef<{data:DisplaySnapshot;options:ViewOptions}>(undefined);
  useLayoutEffect(()=>{latest.current=props;});
  useLayoutEffect(()=>{
    for(const id of vertical.current)if(!props.drag?.ids.has(id))vertical.current.delete(id);
  },[props.drag?.ids]);
  useLayoutEffect(()=>{
    // createViewport owns its ResizeObserver, pointer capture and RAF. Keep
    // one renderer through chart switches and use only current callbacks.
    const current=()=>latest.current;
    const badge=(hit:Parameters<NonNullable<ViewportInteraction['onHoverTarget']>>[0])=>
      current().hoverTargets?.get('sphere-space')?.(hit);
    let live=true,gesture:ChartDrag|undefined;
    setStatus({state:'initializing'});
    const view=createViewport(host.current!,data,next=>{if(live)setStatus(next);},{
      mode,labelContent,axisName:i=>(current().settings.mode==='contact'?['u','v','r']:['x','y','z'])[i],
      get onHoverTarget(){return current().hoverTargets?badge:undefined;},cameraChanged:()=>badge(null),
      preserveSelectionOnDrag:id=>!!current().preserveSelectionOnDrag?.(id),
      select:id=>current().select(id),multiple:()=>!!current().multiple,
      extendSelection:id=>current().extend?.(id),toggleReference:id=>current().pick?.(id),
      locked:id=>current().disabled||current().locked.has(id)||!current().labelMove,
      rename:(id,e)=>current().rename?.(id,e),labelMove:(id,offset)=>current().labelMove?.(id,offset),
      chooseCandidates:props.chooseCandidates?(event,ids,confirm)=>current().chooseCandidates?.(event,ids,id=>{
        if(live)confirm(id);
      }):undefined,
      toolActive:()=>!!current().active&&!current().disabled,
      acceptsHit:(id,alt)=>current().acceptsHit?.(id,alt)??true,
      pointer(sample,click,alt){
        const p=current();
        if(!live||!p.active||p.disabled)return;
        if(sample.hit&&p.acceptsHit?.(sample.hit.id,!!alt)===false)return;
        if(p.pointer)p.pointer(sample,click,alt);
        else if(click&&sample.hit)p.pick?.(sample.hit.id);
      },
      leaveConstruction(){if(live)current().leave?.();},
      toggle(id){
        if(!vertical.current.delete(id))vertical.current.add(id);
        if(current().selected===id)view.setSelection(id,mode(id));
      },
      begin(id,point){
        const p=current();
        if(p.disabled||p.locked.has(id)||!p.drag?.ids.has(id))return;
        gesture=p.drag;gesture.begin(id,point);
      },
      move:(id,position,stage)=>gesture?.move(id,position,stage),
      end(cancel){const g=gesture;gesture=undefined;g?.end(cancel);},
      error:message=>current().error?.(message)
    },power);
    viewport.current=view;applied.current={data,options:sphereView};
    view.setOptions(sphereView);
    if(saved.current)view.restoreCamera(saved.current);
    const disconnect=scene.connect('sphere-space',view);
    return ()=>{
      live=false;
      saved.current=view.cameraState()??saved.current;
      disconnect();
      // The pointer interaction cancels any unfinished gesture on dispose.
      view.dispose();viewport.current=null;
    };
  },[scene,power]);
  useLayoutEffect(()=>{
    if(applied.current?.options!==sphereView)viewport.current?.setOptions(sphereView);
    if(applied.current?.data!==data)viewport.current?.setSnapshot(data);
    applied.current={data,options:sphereView};
  },[data,sphereView]);
  useLayoutEffect(()=>viewport.current?.setDarkCanvas(!!dark),[scene,power,dark]);
  useLayoutEffect(()=>viewport.current?.setGridSnap(snap??'none'),[scene,power,snap]);
  useLayoutEffect(()=>viewport.current?.setStylePreview(previewStyle),[scene,power,previewStyle]);
  useLayoutEffect(()=>viewport.current?.setPreselection(hover),[scene,power,hover]);
  useLayoutEffect(()=>viewport.current?.setSelection(selected,mode(selected??'')),[scene,power,selected]);
  useLayoutEffect(()=>viewport.current?.setConstructionSelection(picks?.length?[...selection,...picks]:selection),
    [scene,power,selection,picks]);
  useLayoutEffect(()=>{viewport.current?.setPreview(null);},[props.active,settings.mode,settings.base,settings.radius,settings.pole]);
  useLayoutEffect(()=>{
    if(focus!==lastFocus.current&&selected){
      // A chart may represent an entire family by a single point. The
      // renderer frames bounded geometry, but a point has no fit radius.
      const point=data.points.find(p=>(p.ownerId??p.id)===selected);
      if(point)viewport.current?.orbitAt(point.position);
      else viewport.current?.focusObject(selected);
    }
    lastFocus.current=focus;
  },[focus,selected,data]);
  return {host,viewport,status};
}
