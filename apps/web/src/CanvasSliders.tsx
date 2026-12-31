import {useRef,useState,type CSSProperties,type PointerEvent} from 'react';
import {dragMotion} from '@projective3d/interaction';
import type {Appearance,ConstructionDefinition} from '@projective3d/contracts';
import type {ObstacleRect} from '@projective3d/render';
import type {SessionState} from '@projective3d/document';
import {SliderTrack,type TickHandler} from './SliderPlayer';
import {SLIDER_DEFAULT_LEFT,TOOLBAR_CLEARANCE_GAP,toolbarAvoidLeft} from './ToolRail';
import {isSlider,piText} from './objectBranches';
import {Formula} from './Formula';
import './canvasSliders.css';

export function sliderSafeArea(
  panel:{width:number;height:number},
  toolbar:ObstacleRect,
  options:{viewHead?:number;promptClearance?:number;gap?:number;fallbackLeft?:number;bottomMargin?:number}={}
):ObstacleRect{
  const viewHead=options.viewHead??33;
  const promptClearance=options.promptClearance??0;
  const gap=options.gap??TOOLBAR_CLEARANCE_GAP;
  const fallbackLeft=options.fallbackLeft??SLIDER_DEFAULT_LEFT;
  const bottomMargin=options.bottomMargin??10;
  const left=toolbarAvoidLeft(toolbar,gap,fallbackLeft);
  const rightInset=Math.min(92,panel.width*0.18);
  const top=viewHead+10+promptClearance;
  const right=Math.max(left,panel.width-rightInset);
  const bottom=Math.max(top,panel.height-bottomMargin);
  return {left,top,right,bottom,width:right-left,height:bottom-top};
}

type Position=NonNullable<Appearance['sliderPosition']>;
type Item={d:ConstructionDefinition;ticks:number;text:string};
type Controls={
  disabled:boolean;
  select(id:string):void;
  place(id:string,position:Position):void;
  onTick:TickHandler;
};

// Older drawings have no explicit slider visibility and open unchanged.
// Resolve the mathematical value once per document update across all views.
export function canvasSliders({definitions,results}:Pick<SessionState,'definitions'|'results'>){
  const items:Item[]=[];
  for(const d of definitions){
    if(!isSlider(d)||!d.appearance?.visible)continue;
    const r=results.get(d.id);
    if(r?.status!=='valid'||!r.value.slider||!r.value.scalar)continue;
    const {exact,piFactor}=r.value.scalar;
    items.push({d,ticks:r.value.slider.ticks,text:exact??(piFactor?piText(piFactor):'')});
  }
  return items;
}

type Drag={id:number;x:number;y:number;view:DOMRect;card:DOMRect};

export function sliderPlacement(g:Drag,x:number,y:number,distance=Math.hypot(x-g.x,y-g.y)):Position|undefined{
  const dx=x-g.x,dy=y-g.y;
  if(distance<3)return;
  const fraction=(delta:number,travel:number)=>Math.max(0,Math.min(1,delta/Math.max(1,travel)));
  return [fraction(g.card.left-g.view.left+dx,g.view.width-g.card.width),
    fraction(g.card.top-g.view.top+dy,g.view.height-g.card.height)];
}

function positionStyle([x,y]:Position):CSSProperties{
  const left=x*100+'%',top=y*100+'%';
  return {position:'absolute',left,top,transform:'translate(-'+left+', -'+top+')'};
}

function CanvasSlider({item:{d,ticks,text},selected,disabled,select,place,onTick}:Controls&{item:Item;selected:boolean}){
  const drag=useRef<Drag&{motion:ReturnType<typeof dragMotion>}|null>(null);
  const [preview,show]=useState<Position>();
  const position=preview??d.appearance?.sliderPosition;
  function start(e:PointerEvent<HTMLButtonElement>){
    if(disabled||!e.isPrimary||e.button!==0)return;
    const handle=e.currentTarget,card=handle.parentElement!;
    drag.current={id:e.pointerId,motion:dragMotion(e),x:e.clientX,y:e.clientY,
      view:card.offsetParent!.getBoundingClientRect(),card:card.getBoundingClientRect()};
    handle.setPointerCapture(e.pointerId);
  }
  function cancel(){drag.current=null;show(undefined);}
  function update(e:PointerEvent<HTMLButtonElement>){
    const g=drag.current;
    if(!g||g.id!==e.pointerId||disabled)return;
    const {x,y,distance}=g.motion(e);
    const next=sliderPlacement(g,x,y,distance);
    if(e.type==='pointermove'){show(next);return;}
    cancel();
    // Moving a card is a single appearance edit. No document updates during drag.
    if(next)place(d.id,next);
  }
  return <div className="canvas-slider-slot">
    <div className="canvas-slider" data-selected={selected||undefined} data-moving={!!preview||undefined}
      style={position&&positionStyle(position)}>
      <button type="button" data-rename-object={d.id} aria-label={'移动滑动条 '+d.name} title={d.name+' = '+text+' | 拖动名称调整位置'}
        aria-pressed={selected} disabled={disabled} onClick={()=>select(d.id)}
        onPointerDown={start} onPointerMove={update} onPointerUp={update}
        onPointerCancel={cancel} onLostPointerCapture={cancel}
        onKeyDown={e=>{if(e.key==='Escape'&&drag.current){e.stopPropagation();cancel();}}}>
        <i aria-hidden="true"/><span><Formula>{d.name+' = '+text}</Formula></span>
      </button>
      <SliderTrack d={d} ticks={ticks} label={'在视图中调整 '+d.name} valueText={text} disabled={disabled} onTick={onTick}/>
    </div>
  </div>;
}

export function CanvasSliders({items,selection,...controls}:Controls&{items:readonly Item[];selection:readonly string[]}){
  if(!items.length)return null;
  return <div className="canvas-sliders" role="group" aria-label="画布滑动条">
    {items.map(item=><CanvasSlider key={item.d.id} item={item} selected={selection.includes(item.d.id)} {...controls}/>)}
  </div>;
}
