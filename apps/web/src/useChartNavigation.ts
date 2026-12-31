import {useLayoutEffect,useRef,type RefObject} from 'react';
import {chartNavigation} from '@projective3d/render/navigation';
import type {ParamView} from './linePlacement';
import type {Dot} from './lineSpaceMath';

export function useChartNavigation(ref:RefObject<SVGSVGElement|null>,flat:boolean,
  projection:ParamView,extent:number,size:{w:number;h:number},unit:number,scale:number,
  block:(e:PointerEvent)=>boolean,rotate:(angles:[number,number])=>void,
  view:(pose:{scale:number;target:Dot;x:number;y:number})=>void){
  const current=useRef(block);
  const nav=useRef<ReturnType<typeof chartNavigation>|null>(null);
  useLayoutEffect(()=>{current.current=block;});
  useLayoutEffect(()=>{
    if(flat)return;
    const binding=chartNavigation(ref.current!,e=>!!(e.target as Element).closest('button')||current.current(e),
      (yaw,pitch,scale,target)=>{
        rotate([yaw,pitch]);
        view({x:0,y:0,scale,target});
      });
    nav.current=binding;
    return ()=>{nav.current=null;binding.dispose();};
  },[flat,ref,rotate,view]);
  useLayoutEffect(()=>{
    nav.current?.set({...projection,pixels:projection.pixels/unit,width:size.w,height:size.h,x:0,y:0,extent},scale);
  },[flat,projection,unit,size,scale,extent]);
}
