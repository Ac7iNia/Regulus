import {useEffect,useRef,useState,type ReactNode} from 'react';
import type {PowerPreference,ViewOptions,ViewportStatus} from '@projective3d/contracts';
import {createViewport,type Viewport,type ViewportInteraction} from '@projective3d/render';
import {CanvasControls,orientCompass,type CameraStudy} from './CanvasControls';
import {cameraInteraction,cameraOptions,type CameraWindow} from './workspaceCameras';
import type {WorkspaceScene} from './workspaceScene';

export type CameraController={interaction(id:string):ViewportInteraction;power:PowerPreference};
type Props={
  frameId?:string;
  controller:CameraController;scene:WorkspaceScene;camera:CameraWindow;
  options:ViewOptions;onOptions(options:ViewOptions):void;
  onProjection(projection:ViewOptions['projection']):void;
  onEnvironment(environment:ViewOptions['environment']):void;
  dragging:boolean;study?:CameraStudy;tools:ReactNode;visibility:ReactNode;selection:ReactNode;children:ReactNode;
};
export function WorkspaceCamera({frameId,controller,scene,camera,options,onOptions,onProjection,onEnvironment,dragging,tools,study,selection,visibility,children}:Props){
  const host=useRef<HTMLDivElement>(null),viewport=useRef<Viewport|null>(null),compass=useRef<HTMLDivElement>(null);
  const [status,setStatus]=useState<ViewportStatus>({state:'initializing'});
  const {projection,environment}=camera;
  const ownOptions=cameraOptions(options,projection,environment??{});
  const saved=useRef(camera.camera);
  useEffect(()=>{
    let live=true;
    setStatus({state:'initializing'});
    const input=controller.interaction(camera.id);
    const interaction=cameraInteraction(input,matrix=>orientCompass(compass.current,matrix),input.cameraChanged);
    const view=createViewport(host.current!,scene.viewSnapshot(camera.id),next=>{if(live)setStatus(next);},interaction,controller.power);
    viewport.current=view;
    view.setOptions(ownOptions);
    if(saved.current)view.restoreCamera(saved.current);
    const disconnect=scene.connect(camera.id,view);
    return()=>{
      live=false;
      saved.current=view.cameraState()??saved.current;
      disconnect();view.dispose();viewport.current=null;
    };
  },[controller,scene,camera.id]);
  useEffect(()=>{viewport.current?.setOptions(ownOptions);},[options,projection,environment]);
  return <>
    <div className="viewport" ref={host}/>
    <CanvasControls frameId={frameId} viewport={viewport} view={ownOptions} onView={next=>{
      if(next.projection!==projection)onProjection(next.projection);
      else if(next.environment!==ownOptions.environment)onEnvironment(next.environment);
      else onOptions({...next,projection:options.projection,environment:options.environment});
    }} compass={compass} tools={tools} study={study} selection={selection} visibility={visibility} disabled={status.state!=='ready'||dragging} collapsed={false} expand={()=>{}}/>
    {children}
    {status.state!=='ready'&&<div className="view-message" role={status.state==='error'?'alert':'status'}>
      {status.state==='error'?status.message:'正在初始化'}</div>}
  </>;
}
