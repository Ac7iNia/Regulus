// Keep the DOM order stable until pointer-up. This preserves capture on
// touch screens and keeps an unfinished drag out of the saved preferences.
export function closestToolRow(centers:readonly number[],y:number){
  return centers.reduce((best,c,i)=>Math.abs(c-y)<Math.abs(centers[best]-y)?i:best,0);
}

export function dragToolRow(handle:HTMLButtonElement,start:PointerEvent,commit:(to:number)=>void){
  const menu=handle.closest<HTMLElement>('.tool-menu');
  if(!menu||menu.dataset.reordering||!start.isPrimary||start.button!==0)return;
  const rows=Array.from(menu.querySelectorAll<HTMLElement>(':scope > .tool-category[data-order]'));
  const from=rows.findIndex(row=>row.contains(handle));
  if(from<0||rows.length<2)return;
  start.preventDefault();
  handle.focus({preventScroll:true});
  handle.setPointerCapture(start.pointerId);
  const events=new AbortController();
  const options={signal:events.signal};
  const initial=menu.scrollTop;
  const centers=rows.map(row=>{
    const box=row.getBoundingClientRect();
    return box.top+box.height/2;
  });
  const row=rows[from];
  let y=start.clientY,destination=from,frame=0,dragging=false;
  menu.dataset.reordering='true';

  function preview(){
    const center=centers[from]+y-start.clientY+menu!.scrollTop-initial;
    destination=closestToolRow(centers,center);
    for(let i=0;i<rows.length;i++){
      const offset=i===from?Math.max(centers[0],Math.min(centers.at(-1)!,center))-centers[i]:
        i<from&&i>=destination?centers[i+1]-centers[i]:
        i>from&&i<=destination?centers[i-1]-centers[i]:0;
      rows[i].style.transform=offset?'translateY('+offset+'px)':'';
    }
  }
  function scroll(){
    frame=0;
    const {top,bottom}=menu!.getBoundingClientRect();
    const edge=Math.min(32,(bottom-top)/4);
    const speed=Math.max(-12,Math.min(12,Math.min(0,y-top-edge)/3+Math.max(0,y-bottom+edge)/3));
    if(!speed)return;
    const before=menu!.scrollTop;
    menu!.scrollTop+=Math.sign(speed)*Math.ceil(Math.abs(speed));
    if(menu!.scrollTop!==before){
      preview();
      frame=requestAnimationFrame(scroll);
    }
  }
  function finish(save=false){
    if(events.signal.aborted)return;
    events.abort();
    cancelAnimationFrame(frame);
    delete menu!.dataset.reordering;
    delete row.dataset.dragging;
    for(const item of rows)item.style.removeProperty('transform');
    if(handle.hasPointerCapture(start.pointerId))handle.releasePointerCapture(start.pointerId);
    if(save&&destination!==from)commit(destination);
  }
  function move(e:PointerEvent){
    if(e.pointerId!==start.pointerId)return;
    y=e.clientY;
    if(!dragging&&Math.abs(y-start.clientY)<3)return;
    dragging=true;
    row.dataset.dragging='true';
    preview();
    if(!frame)frame=requestAnimationFrame(scroll);
  }
  handle.addEventListener('pointermove',move,options);
  handle.addEventListener('pointerup',e=>{
    if(e.pointerId!==start.pointerId)return;
    move(e);
    finish(true);
  },options);
  const cancel=()=>finish();
  for(const name of ['pointercancel','lostpointercapture'])handle.addEventListener(name,cancel,options);
  window.addEventListener('blur',cancel,options);
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape'){
      event.preventDefault();event.stopPropagation();cancel();
    }
  },{...options,capture:true});
  return cancel;
}
