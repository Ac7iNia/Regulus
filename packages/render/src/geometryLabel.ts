import {dragMotion,dragThresholdPx} from '@projective3d/interaction';
import {extendPick,referencePick,pointOutlineRadius} from './preselection';

type Offset=readonly [number,number];
type Label={element:HTMLSpanElement|HTMLButtonElement;text:string;offset?:Offset};
type Target={
  id:string;
  multiple?:boolean;
  toolActive?:boolean;
  locked?(id:string):boolean;
  toggleReference?(id:string):void;
  extend?(id:string):void;
  rename?(id:string,event:MouseEvent):void;
  select?(id:string):void;
};
type Actions={
  target():Target;
  preview():void;
  commit(offset:Offset):void;
  construct?(event:MouseEvent):void;
  hover?(event:PointerEvent):void;
  leave?():void;
};

export function pointOutline(radius:number,existing?:HTMLSpanElement){
  const outline=existing??document.createElement('span');
  if(!existing){
    outline.className='selected-point';
    outline.setAttribute('aria-hidden','true');
  }
  const size=2*pointOutlineRadius(radius)+'px';
  if(outline.style.width!==size)outline.style.width=size;
  return outline;
}

export function geometryLabel(interactive:boolean,axis=false){
  const element=document.createElement(interactive?'button':'span');
  element.className=axis?'geometry-label axis-label':'geometry-label';
  if(element instanceof HTMLButtonElement)element.type='button';
  else element.setAttribute('aria-hidden','true');
  return element;
}

export function setGeometryLabel(item:Label,text:string,content?:(text:string)=>Node|undefined){
  if(item.text===text)return;
  item.text=text;
  item.element.replaceChildren(content?.(text)??text);
  item.element.setAttribute('aria-label',item.element instanceof HTMLButtonElement?'选择对象 '+text:text);
}

export function setLabelHighlight(element:HTMLElement,selected:boolean,hovered:boolean){
  const state=selected?'selected':hovered?'hover':undefined;
  if(element.dataset.highlight===state)return;
  if(state)element.dataset.highlight=state;
  else delete element.dataset.highlight;
}

// One pointer can drag a label in a view. Only the final offset enters history.
export function labelDrag(){
  let drag:{item:Label;pointer:number;offset:Offset;motion:ReturnType<typeof dragMotion>;moved:boolean;
    actions:Actions;controller:AbortController}|null=null;
  function cancel(){
    if(!drag)return;
    const {item,pointer,offset,actions,controller}=drag;
    controller.abort();
    drag=null;
    item.offset=offset;
    if(item.element.hasPointerCapture(pointer))item.element.releasePointerCapture(pointer);
    actions.preview();
  }
  function bind(item:Label,actions:Actions){
    const {element}=item;
    if(!(element instanceof HTMLButtonElement))return;
    let suppress=false;
    element.addEventListener('pointerenter',e=>{
      if(!e.buttons&&e.pointerType!=='touch')actions.hover?.(e);
    });
    element.addEventListener('pointerleave',()=>actions.leave?.());
    element.addEventListener('pointerdown',e=>{
      if(e.button!==0||!e.isPrimary)return;
      e.stopPropagation();
      if(drag)return;
      suppress=false;
      const target=actions.target();
      if(extendPick(false,!!target.multiple,e)||target.toolActive||target.locked?.(target.id))return;
      const controller=new AbortController();
      drag={item,pointer:e.pointerId,motion:dragMotion(e),offset:item.offset??[0,0],moved:false,actions,controller};
      window.addEventListener('blur',cancel,{signal:controller.signal});
      window.addEventListener('keydown',event=>{
        if(event.key!=='Escape')return;
        suppress=true;cancel();
      },{signal:controller.signal,capture:true});
      element.setPointerCapture(e.pointerId);
    });
    element.addEventListener('pointermove',e=>{
      if(!e.buttons&&e.pointerType!=='touch')actions.hover?.(e);
      const d=drag;
      if(!d||d.item!==item||d.pointer!==e.pointerId)return;
      const {dx,dy,distance}=d.motion(e);
      if(!d.moved&&distance<dragThresholdPx)return;
      d.moved=true;suppress=true;
      item.offset=[d.offset[0]+dx,d.offset[1]+dy];
      actions.preview();
    });
    element.addEventListener('pointerup',e=>{
      const d=drag;
      if(!d||d.item!==item||d.pointer!==e.pointerId)return;
      d.controller.abort();
      drag=null;
      if(d.moved&&item.offset)actions.commit(item.offset);
    });
    element.addEventListener('lostpointercapture',()=>{if(drag?.item===item)cancel();});
    element.addEventListener('pointercancel',()=>{if(drag?.item===item)cancel();});
    element.addEventListener('click',event=>{
      event.stopPropagation();
      if(suppress&&event.detail){suppress=false;return;}
      const target=actions.target(),{id}=target;
      if(referencePick(!!target.toolActive,event))target.toggleReference?.(id);
      else if(target.toolActive)actions.construct?.(event);
      else if(extendPick(false,!!target.multiple,event)&&target.extend)target.extend(id);
      else if(event.detail===2&&target.rename)target.rename(id,event);
      else target.select?.(id);
    });
  }
  return {get item(){return drag?.item;},bind,cancel};
}
