import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createViewport,projectiveScene,type Viewport} from '@projective3d/render';
import {initialViewOptions,type CameraState,type DisplaySnapshot,type PowerPreference,type ViewOptions,type ViewportStatus} from '@projective3d/contracts';
import {EditorHeader} from './ViewHeader';
import {ViewActions} from './ViewControls';
import {Icon} from './Icon';
import {labelContent} from './formulaMath';

type Props={
  snapshot:DisplaySnapshot;options:ViewOptions;power:PowerPreference;dark:boolean;disabled:boolean;
  selection:readonly string[];selected:string|null;multiple:boolean;
  select(id:string|null):void;extend(id:string):void;
};
const home:CameraState={position:[3,-4,2.5],target:[0,0,0],zoom:3.65};
const unitBall={center:[0,0,0] as const,radius:1};

// This viewport only reads the compactified scene. It has no construction plane,
// drag writes or sampling callbacks into the main drawing camera.
export function ProjectiveBallWindow(props:Props){
  const {snapshot,power,dark,disabled,selection,selected,options}=props;
  const projected=useMemo(()=>projectiveScene(snapshot),[snapshot]);
  const host=useRef<HTMLDivElement>(null),viewport=useRef<Viewport|null>(null);
  const [grid,setGrid]=useState(true),[labels,setLabels]=useState(options.labels);
  const [status,update]=useState<ViewportStatus>();
  const config=useMemo<ViewOptions>(()=>({...initialViewOptions,projection:'orthographic',plane:false,axes:false,
    faces:true,labels,labelFontSize:options.labelFontSize,protectContrast:options.protectContrast,
    surfaceRim:options.surfaceRim,twoSidedColor:options.twoSidedColor,hiddenLines:options.hiddenLines}),
    [labels,options.labelFontSize,options.protectContrast,options.surfaceRim,options.twoSidedColor,options.hiddenLines]);
  const data=useRef({props,projected});
  useLayoutEffect(()=>{data.current={props,projected};});
  useEffect(()=>{
    let live=true;
    function pick(id:string|null,multi=false){
      const {props,projected}=data.current;
      if(!live||props.disabled)return;
      const source=id&&(projected.points.find(p=>p.id===id)?.ownerId??projected.maps?.find(m=>m.id===id)?.ownerId??id);
      if(source&&(multi||props.multiple))props.extend(source);
      else props.select(source);
    }
    const pane=createViewport(host.current!,data.current.projected,s=>{if(live)update(s);},{
      select:pick,toggle:id=>pick(id),multiple:()=>data.current.props.multiple,extendSelection:id=>pick(id,true),
      locked:()=>true,mode:()=>'horizontal',labelContent,begin(){},move(){},end(){},
      error:message=>{if(live)update({state:'error',message});}
    },power);
    viewport.current=pane;
    return ()=>{live=false;viewport.current=null;pane.dispose();};
  },[power]);
  useEffect(()=>{viewport.current?.setOptions(config);},[power,config]);
  useEffect(()=>{viewport.current?.restoreCamera(home);},[power]);
  useEffect(()=>{viewport.current?.setSphereGrid({visible:grid,ball:unitBall});},[power,grid]);
  useEffect(()=>{viewport.current?.setDarkCanvas(dark);},[power,dark]);
  useEffect(()=>{viewport.current?.setSnapshot(projected);},[power,projected]);
  useEffect(()=>{
    viewport.current?.setSelection(selected,'horizontal',false);
    viewport.current?.setConstructionSelection(selection.length>1?selection:[]);
  },[power,selection,selected]);
  return <>
    <EditorHeader className="view-corner" fallback="射影球">
      <div className="quick-view" role="group" aria-label="射影球显示">
        <button className="icon-button" aria-label="切换射影球网格" title="射影球网格" aria-pressed={grid}
          onClick={()=>setGrid(!grid)}><Icon name="grid" size={16}/></button>
        <button className="icon-button" aria-label="切换射影球标签" title="射影球标签" aria-pressed={labels}
          onClick={()=>setLabels(!labels)}><Icon name="tag" size={16}/></button>
      </div>
    </EditorHeader>
    <div className="viewport" ref={host} aria-label="射影球三维视图"/>
    {status?.state!=='ready'&&<div className="view-message">{status?.state==='error'?status.message:'正在绘制'}</div>}
    <ViewActions disabled={disabled||status?.state!=='ready'} zoom={factor=>viewport.current?.zoomBy(factor)}
      reset={()=>viewport.current?.restoreCamera(home)}/>
  </>;
}
