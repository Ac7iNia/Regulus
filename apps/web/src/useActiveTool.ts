import {useLayoutEffect,type RefObject} from 'react';

// Reveal the choice when the tool or the pane changes. Normal wheel scrolling
// must remain free to move away from it, even when a scroll arrow appears.
export function useActiveTool(rail:RefObject<HTMLElement|null>,active:string|null,split:number){
  useLayoutEffect(()=>{
    const el=rail.current;
    if(!el||!active)return;
    let pending=0;
    function reveal(){
      const choice=el?.querySelector<HTMLElement>('button[aria-pressed=true]');
      if(!el||!choice||!el.clientHeight)return;
      const box=el.getBoundingClientRect(),row=choice.getBoundingClientRect();
      if(row.top<box.top)el.scrollTop+=Math.floor(row.top-box.top);
      else if(row.bottom>box.bottom)el.scrollTop+=Math.ceil(row.bottom-box.bottom);
    }
    const update=()=>{
      reveal();
      // Repeat after a concurrent pane resize has repositioned the columns.
      cancelAnimationFrame(pending);
      pending=requestAnimationFrame(reveal);
    };
    update();
    const pane=el.closest('.viewport-panel');
    const observer=new ResizeObserver(update);
    if(pane)observer.observe(pane);
    return()=>{cancelAnimationFrame(pending);observer.disconnect();};
  },[rail,active,split]);
}
