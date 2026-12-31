import {useLayoutEffect,useRef,useState,type KeyboardEvent,type PointerEvent,type RefObject} from 'react';
import {adjustWindow,fitWindow,type WindowRect} from './workspaceLayout';
import {Icon} from './Icon';

export type ProgramMode='closed'|'embedded'|'floating';

// An optional floating editor shares the workspace's bounds and drag behavior
// without adding a required pane to existing saved layouts.
export function useProgramWindow(host:RefObject<HTMLElement|null>,floating:boolean){
  const [room,setRoom]=useState({width:760,height:480});
  const [preferred,place]=useState<WindowRect>({left:76,top:50,width:550,height:355});
  const [maximized,maximize]=useState(false);
  const drag=useRef<{pointer:number;x:number;y:number;start:WindowRect;resize:boolean}|null>(null);
  const rect=maximized?{...room,left:0,top:0}:fitWindow('algebra',preferred,room);
  useLayoutEffect(()=>{
    const element=host.current;
    if(!floating||!element)return;
    const sync=()=>setRoom({width:element.clientWidth,height:element.clientHeight});
    sync();
    const observer=new ResizeObserver(sync);
    observer.observe(element);
    return()=>{observer.disconnect();drag.current=null;};
  },[floating,host]);
  function start(e:PointerEvent<HTMLElement>,resize:boolean){
    if(maximized||e.button!==0||!e.isPrimary||!resize&&(e.target as HTMLElement).closest('button'))return;
    e.preventDefault();e.stopPropagation();e.currentTarget.focus({preventScroll:true});
    drag.current={pointer:e.pointerId,x:e.clientX,y:e.clientY,start:rect,resize};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent<HTMLElement>){
    const d=drag.current;
    if(!d||d.pointer!==e.pointerId)return;
    place(adjustWindow('algebra',d.start,room,d.resize,e.clientX-d.x,e.clientY-d.y));
  }
  function cancel(){
    if(drag.current)place(drag.current.start);
    drag.current=null;
  }
  function arrows(e:KeyboardEvent<HTMLElement>,resize:boolean){
    if(e.key==='Escape'&&drag.current){cancel();return;}
    if(maximized||e.target!==e.currentTarget||!e.key.startsWith('Arrow'))return;
    e.preventDefault();e.stopPropagation();
    const step=e.shiftKey?1:12;
    place(adjustWindow('algebra',rect,room,resize,e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,
      e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0));
  }
  const controls=(resize:boolean)=>({
    onPointerDown:(e:PointerEvent<HTMLElement>)=>start(e,resize),onPointerMove:move,
    onPointerUp:()=>{drag.current=null;},onLostPointerCapture:()=>{drag.current=null;},
    onPointerCancel:cancel,onKeyDown:(e:KeyboardEvent<HTMLElement>)=>arrows(e,resize)
  });
  const title=maximized?'还原':'最大化';
  return {rect,maximized,
    bar:{...controls(false),onDoubleClick:(e:React.MouseEvent)=>{if(!(e.target as HTMLElement).closest('button'))maximize(!maximized);}},
    toggle:<button type="button" className="window-max" aria-label={title+'编程区'} title={title} onClick={()=>maximize(!maximized)}>
      <Icon name={maximized?'restoreWindow':'maximize'} size={15}/>
    </button>,
    resize:!maximized&&<button type="button" aria-label="调整编程区大小" title="调整大小" className="pane-resize" {...controls(true)}>
      <Icon name="resize" size={15}/>
    </button>
  };
}
