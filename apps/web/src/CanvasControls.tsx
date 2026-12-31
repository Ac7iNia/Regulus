import {ViewLabelToggle} from './ViewLabelToggle';
import {useEffect,useState} from 'react';
import {AxisGridControls,DrawingStart,ViewActions} from './ViewControls';
import {CameraPreviewSelect} from './CameraPreview';
import type {GridSnap} from '@projective3d/render';
import {ViewHeader} from './ViewHeader';
import type {RefObject,ReactNode} from 'react';
import type {ViewOptions} from '@projective3d/contracts';
import type {SphereGrid,Viewport} from '@projective3d/render';
import {Formula} from './Formula';
import {Icon} from './Icon';

// Update the three vectors alongside the WebGPU render, outside React.
export function orientCompass(element:HTMLDivElement|null,matrix:readonly number[]){
  if(!element)return;
  for(let i=0;i<3;i++){
    const el=element.children[i] as HTMLElement;
    const x=matrix[i*4],y=-matrix[i*4+1],z=matrix[i*4+2];
    el.style.setProperty('--x',x*30+'px');el.style.setProperty('--y',y*30+'px');
    el.style.setProperty('--angle',Math.atan2(y,x)+'rad');
    el.style.setProperty('--length',Math.hypot(x,y)*30+'px');
    el.style.zIndex=String(Math.round((z+1)*10));
  }
}

export type CameraStudy={button:ReactNode;grid?:{label:string;visible:boolean;sphere?:SphereGrid;toggle():void}};
interface Props{
  frameId?:string;
  compass:RefObject<HTMLDivElement|null>;viewport:RefObject<Viewport|null>;
  view:ViewOptions;onView:(value:ViewOptions)=>void;
  study?:CameraStudy;selection:ReactNode;tools:ReactNode;visibility:ReactNode;disabled:boolean;collapsed:boolean;expand:()=>void;
}
export function CanvasDisplay({view,onView,disabled,study,snap,setSnap,chart}:Pick<Props,'view'|'onView'|'disabled'|'study'>&{
  snap:GridSnap;setSnap(mode:GridSnap):void;chart?:boolean;
}){
  return <>
    {!chart&&<CameraPreviewSelect compact environment={view.environment} disabled={disabled}
      onChange={environment=>onView({...view,environment})}/>}
    <div className={chart?'line-grid-controls':'quick-view'}>
      <AxisGridControls disabled={disabled} axes={view.axes} grid={study?.grid?.visible??view.plane}
        gridLabel={study?.grid?.label??(chart?'网格':'xy 参考网格')} snap={snap} setSnap={setSnap}
        toggleAxes={()=>onView({...view,axes:!view.axes})}
        toggleGrid={study?.grid?.toggle??(()=>onView({...view,plane:!view.plane}))}/>
      <button className="icon-button" disabled={disabled} title={(view.faces?'隐藏':'显示')+'面'} aria-label="切换面"
        aria-pressed={view.faces} onClick={()=>onView({...view,faces:!view.faces})}><Icon name="faces" size={16}/></button>
      <button className="icon-button" disabled={disabled} title="遮挡部分显示为虚线" aria-label="遮挡部分显示为虚线"
        aria-pressed={!!view.hiddenLines} onClick={()=>onView({...view,hiddenLines:!view.hiddenLines})}><Icon name="hiddenLines" size={16}/></button>
      {!chart&&<button className="icon-button" disabled={disabled} title="线条交叉留白" aria-label="线条交叉留白"
        aria-pressed={!!view.lineGaps} onClick={()=>onView({...view,lineGaps:!view.lineGaps})}><Icon name="lineGaps" size={16}/></button>}
      <ViewLabelToggle disabled={disabled} visible={!!view.labels} toggle={()=>onView({...view,labels:!view.labels})}/>
    </div>
  </>;
}

export function CanvasControls({frameId,compass,viewport,view,onView,disabled,tools,study,selection,visibility,collapsed,expand}:Props){
  const [snap,setSnap]=useState<GridSnap>('none');
  useEffect(()=>{viewport.current?.setGridSnap(snap);},[viewport,snap,disabled]);
  const sphere=study?.grid?.sphere;
  useEffect(()=>{viewport.current?.setSphereGrid(sphere);},[viewport,sphere?.ball,sphere?.visible,disabled]);
  return <>
    <ViewHeader start={collapsed&&<button aria-label="展开侧栏" title="展开侧栏" className="icon-button" onClick={expand}><Icon name="expand"/></button>}>
      <DrawingStart tools={tools} disabled={disabled} value={view.projection??'perspective'} change={projection=>onView({...view,projection})}/>
      {!sphere&&visibility}
      {selection}
      <CanvasDisplay view={view} onView={onView} disabled={disabled} study={study} snap={snap} setSnap={setSnap}/>
    </ViewHeader>
    <div className="compass" hidden={!!frameId} ref={compass} role="group" aria-label="沿坐标轴观察">
      {['X','Y','Z'].map((axis,i)=><div key={axis} className={'arm axis-'+i}>
        <i/><button disabled={disabled} aria-label={'沿 '+axis+' 轴观察'} title={'沿 '+axis+' 轴观察, 再次点击反向'} onClick={()=>viewport.current?.alignAxis(i)}><Formula>{axis}</Formula></button>
      </div>)}
    </div>
    <ViewActions disabled={disabled} zoom={factor=>viewport.current?.zoomBy(factor)} reset={()=>viewport.current?.resetCamera()}>
      {sphere&&visibility}
      {study?.button}
    </ViewActions>
  </>;
}
