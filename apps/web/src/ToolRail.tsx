import {useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode} from 'react';
import type {ObstacleRect} from '@projective3d/render';
import {Icon} from './Icon';
import {toolColumns,toolMetrics} from './toolColumns';
import {useActiveTool} from './useActiveTool';

export const TOOLBAR_CLEARANCE_GAP=8;
export const SLIDER_DEFAULT_LEFT=10;

export function emptyObstacleRect():ObstacleRect{
  return {left:0,top:0,right:0,bottom:0,width:0,height:0};
}

export function intersectRect(a:ObstacleRect,b:ObstacleRect):ObstacleRect|null{
  const left=Math.max(a.left,b.left),top=Math.max(a.top,b.top);
  const right=Math.min(a.right,b.right),bottom=Math.min(a.bottom,b.bottom);
  const width=right-left,height=bottom-top;
  if(width<=0||height<=0)return null;
  return {left,top,right,bottom,width,height};
}

export function unionVisibleRects(items:readonly ObstacleRect[],clip?:ObstacleRect):ObstacleRect{
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const raw of items){
    if(raw.width<=0||raw.height<=0)continue;
    const rect=clip?intersectRect(raw,clip):raw;
    if(!rect)continue;
    if(rect.left<left)left=rect.left;
    if(rect.top<top)top=rect.top;
    if(rect.right>right)right=rect.right;
    if(rect.bottom>bottom)bottom=rect.bottom;
  }
  if(!Number.isFinite(left))return emptyObstacleRect();
  return {left,top,right,bottom,width:right-left,height:bottom-top};
}

export function relativeObstacleRect(bounds:ObstacleRect,host:ObstacleRect):ObstacleRect{
  if(bounds.width<=0||bounds.height<=0||host.width<=0||host.height<=0)return emptyObstacleRect();
  const clipped=intersectRect(bounds,host);
  if(!clipped)return emptyObstacleRect();
  const left=clipped.left-host.left,top=clipped.top-host.top;
  const right=clipped.right-host.left,bottom=clipped.bottom-host.top;
  return {left,top,right,bottom,width:right-left,height:bottom-top};
}

export function toolbarAvoidLeft(bounds:ObstacleRect,gap=TOOLBAR_CLEARANCE_GAP,fallback=SLIDER_DEFAULT_LEFT):number{
  return bounds.width>0&&bounds.height>0?Math.ceil(bounds.right)+gap:fallback;
}

function toRect(r:DOMRectReadOnly):ObstacleRect{
  return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};
}

function sameRect(a:ObstacleRect|undefined,b:ObstacleRect):boolean{
  return !!a&&Math.abs(a.left-b.left)<.5&&Math.abs(a.top-b.top)<.5&&
    Math.abs(a.right-b.right)<.5&&Math.abs(a.bottom-b.bottom)<.5;
}

type Props={
  move:ReactNode;
  rows:{divider:boolean;button:ReactNode}[];
  active:string|null;
  onMove?():void;
  onBounds?(rect:ObstacleRect):void;
};

// Use the containing view's height, including during custom splits. The
// unoccupied part of a short second column remains available for drawing.
export function ToolRail({move,rows,active,onMove,onBounds}:Props){
  const rail=useRef<HTMLDivElement>(null),notify=useRef(onMove),report=useRef(onBounds);
  const measureBounds=useRef<()=>void>(undefined);
  notify.current=onMove;
  report.current=onBounds;
  const [height,measure]=useState(0);
  const [scroll,setScroll]=useState({up:false,down:false});
  const marks=rows.map(r=>r.divider);
  const {split,scroll:overflow}=toolColumns(marks,height);
  // A very short rail can't reserve both the move button and one full
  // scrollable row. Scroll move with the other tools in that case.
  const columns=split<rows.length?2:1,inlineMove=overflow&&height<toolMetrics.head+toolMetrics.button;
  const arrows=overflow&&height>=110;
  useActiveTool(rail,active,split);
  function checkScroll(){
    const el=rail.current;
    if(!el)return;
    const up=el.scrollTop>1,down=el.scrollTop+el.clientHeight<el.scrollHeight-1;
    setScroll(prev=>prev.up===up&&prev.down===down?prev:{up,down});
  }
  useLayoutEffect(()=>{
    const el=rail.current!,shell=el.parentElement!;
    const container=shell.closest<HTMLElement>('.viewport-content, .plane-sheet');
    const surface=container?.querySelector<HTMLElement>('.viewport, .sheet-surface')??null;
    let last=shell.clientHeight;
    let lastReported:ObstacleRect|undefined;
    let lastAvoidLeft='';
    measure(last);
    const updateBounds=()=>{
      const directRects:ObstacleRect[]=[];
      for(const child of Array.from(shell.children)){
        if(!(child instanceof HTMLElement))continue;
        if(child.classList.contains('move-tool')||
          child.classList.contains('rail-arrow')&&!(child as HTMLButtonElement).disabled){
          directRects.push(toRect(child.getBoundingClientRect()));
        }
      }
      const railClip=toRect(el.getBoundingClientRect());
      const railRects=Array.from(el.querySelectorAll<HTMLElement>('.move-tool, .tool-group'))
        .map(item=>toRect(item.getBoundingClientRect()));
      const railUnion=unionVisibleRects(railRects,railClip);
      const union=unionVisibleRects(railUnion.width>0&&railUnion.height>0?[...directRects,railUnion]:directRects);
      if(container){
        const panelBounds=relativeObstacleRect(union,toRect(container.getBoundingClientRect()));
        const avoid=toolbarAvoidLeft(panelBounds)+'px';
        if(avoid!==lastAvoidLeft){
          lastAvoidLeft=avoid;
          container.style.setProperty('--toolbar-avoid-left',avoid);
        }
        container.style.setProperty('--toolbar-left',Math.floor(panelBounds.left)+'px');
        container.style.setProperty('--toolbar-top',Math.floor(panelBounds.top)+'px');
        container.style.setProperty('--toolbar-right',Math.ceil(panelBounds.right)+'px');
        container.style.setProperty('--toolbar-bottom',Math.ceil(panelBounds.bottom)+'px');
      }
      const target=surface??container;
      const obstacle=target?relativeObstacleRect(union,toRect(target.getBoundingClientRect())):emptyObstacleRect();
      if(!sameRect(lastReported,obstacle)){
        lastReported=obstacle;
        report.current?.(obstacle);
      }
    };
    measureBounds.current=updateBounds;
    const observer=new ResizeObserver(()=>{
      if(last!==shell.clientHeight){
        last=shell.clientHeight;measure(last);notify.current?.();
      }
      checkScroll();
      updateBounds();
    });
    observer.observe(shell);
    observer.observe(el);
    if(container)observer.observe(container);
    if(surface&&surface!==container)observer.observe(surface);
    const mutationObserver=new MutationObserver(updateBounds);
    mutationObserver.observe(el,{childList:true,subtree:true});
    mutationObserver.observe(shell,{childList:true,attributes:true,attributeFilter:['data-columns','data-paged']});
    window.addEventListener('resize',updateBounds);
    updateBounds();
    return()=>{
      measureBounds.current=undefined;
      observer.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener('resize',updateBounds);
      if(container){
        container.style.removeProperty('--toolbar-avoid-left');
        container.style.removeProperty('--toolbar-left');
        container.style.removeProperty('--toolbar-top');
        container.style.removeProperty('--toolbar-right');
        container.style.removeProperty('--toolbar-bottom');
      }
      report.current?.(emptyObstacleRect());
    };
  },[]);
  useLayoutEffect(()=>{checkScroll();measureBounds.current?.();},[split,marks.join(''),arrows,columns,rows.length,scroll.up,scroll.down]);
  function scrollPage(direction:number){
    const el=rail.current!;
    el.scrollBy({top:direction*Math.min(220,el.clientHeight)});
  }
  return <div className="tool-overlay" data-columns={columns} role="toolbar" aria-orientation="vertical"
    data-paged={overflow||undefined} style={{'--tool-height':toolMetrics.button+'px','--tool-gap':toolMetrics.gap+'px',
      '--tool-divider':toolMetrics.divider+'px','--tool-head':toolMetrics.head+'px'} as CSSProperties}>
    {!inlineMove&&move}
    {arrows&&<button className="rail-arrow start" disabled={!scroll.up} aria-label="向上浏览工具"
      onClick={()=>scrollPage(-1)}><Icon name="up" size={15}/></button>}
    <div ref={rail} className="tool-rail" onScroll={()=>{checkScroll();measureBounds.current?.();onMove?.();}}>
      <div className="tool-stack">{inlineMove&&move}{rows.slice(0,split).map(row=>row.button)}</div>
      {columns===2&&<div className="tool-stack">{rows.slice(split).map(row=>row.button)}</div>}
    </div>
    {arrows&&<button className="rail-arrow end" disabled={!scroll.down} aria-label="向下浏览工具"
      onClick={()=>scrollPage(1)}><Icon name="down" size={15}/></button>}
  </div>;
}
