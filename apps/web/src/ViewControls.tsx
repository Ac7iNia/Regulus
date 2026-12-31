import type {ReactNode} from 'react';
import type {ViewOptions} from '@projective3d/contracts';
import type {GridSnap} from '@projective3d/render';
import {GridSnapSelect} from './GridSnapSelect';
import {hoverSelect} from './wheelSelect';
import {Icon} from './Icon';

type Projection=NonNullable<ViewOptions['projection']>;
export function DrawingStart({tools,visible=true,...projection}:React.ComponentProps<typeof ProjectionPicker>&{
  tools:ReactNode;visible?:boolean;
}){
  return <><i className="divider"/>{visible&&<ProjectionPicker {...projection}/>}{tools}</>;
}

export function ProjectionPicker({value,label='切换投影',disabled,change}:{
  value:Projection;label?:string;disabled?:boolean;change(projection:Projection):void;
}){
  return <label className="projection-picker" data-disabled={disabled||undefined} title="切换投影">
    <select ref={hoverSelect} aria-label={label} disabled={disabled} value={value}
      onChange={e=>change(e.target.value as Projection)}>
      <option value="perspective">透视</option><option value="orthographic">正交</option>
    </select>
  </label>;
}

export function AxisGridControls({axes,grid,gridLabel='网格',gridClassName,disabled,toggleAxes,toggleGrid,snap,setSnap}:{
  axes:boolean;grid:boolean;gridLabel?:string;gridClassName?:string;disabled?:boolean;
  toggleAxes():void;toggleGrid():void;snap?:GridSnap;setSnap(mode:GridSnap):void;
}){
  const controls=<>
    <button className="icon-button" disabled={disabled} title={(grid?'隐藏':'显示')+gridLabel}
      aria-label={'切换'+gridLabel} aria-pressed={grid} onClick={toggleGrid}><Icon name="grid" size={16}/></button>
    {snap!==undefined&&<GridSnapSelect mode={snap} change={setSnap}/>}
  </>;
  return <>
    <button className="icon-button" disabled={disabled} title={(axes?'隐藏':'显示')+'坐标轴'}
      aria-label="切换坐标轴" aria-pressed={axes} onClick={toggleAxes}><Icon name="axes" size={16}/></button>
    {gridClassName?<div className={gridClassName}>{controls}</div>:controls}
  </>;
}

export function ViewActions({children,disabled,zoom,step=1.25,reset,resetTitle='重置视角',resetLabel=resetTitle}:{
  children?:ReactNode;disabled?:boolean;zoom(factor:number):void;step?:number;
  reset():void;resetTitle?:string;resetLabel?:string;
}){
  return <div className="view-actions">
    {children}
    <div className="zoom-stack">
      <button className="icon-button" aria-label="放大" title="放大" disabled={disabled} onClick={()=>zoom(step)}><Icon name="plus" size={16}/></button>
      <button className="icon-button" aria-label="缩小" title="缩小" disabled={disabled} onClick={()=>zoom(1/step)}><Icon name="minus" size={16}/></button>
    </div>
    <button className="icon-button" title={resetTitle} aria-label={resetLabel} disabled={disabled} onClick={reset}><Icon name="reset" size={15}/></button>
  </div>;
}
