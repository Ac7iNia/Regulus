// Use native non-passive listeners so a handled gesture cannot zoom the canvas.
// Keep the gesture accumulator attached while React updates the current value.
export function wheelSteps(control:HTMLElement,enabled:()=>boolean,change:(step:number)=>void){
  let previous=-Infinity,direction=0,distance=0;
  function turn(e:WheelEvent){
    if(!enabled()||
      e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||
      Math.abs(e.deltaY)<=Math.abs(e.deltaX))return;
    e.preventDefault();
    e.stopPropagation();
    const step=Math.sign(e.deltaY);
    // One notch at a time. Accumulate small trackpad deltas within a gesture.
    const fresh=e.timeStamp-previous>180||step!==direction;
    direction=step;previous=e.timeStamp;
    distance+=Math.abs(e.deltaY);
    if(!fresh&&e.deltaMode===0&&distance<40)return;
    distance=0;
    change(step);
  }
  control.addEventListener('wheel',turn,{passive:false});
  return ()=>control.removeEventListener('wheel',turn);
}

function bindSelect(control:HTMLSelectElement,hover:boolean){
  return wheelSteps(control,()=>!control.disabled&&!control.multiple&&control.options.length>1&&
    (hover||control.ownerDocument.activeElement===control),step=>{
    for(let i=control.selectedIndex+step;i>=0&&i<control.options.length;i+=step){
      const option=control.options[i];
      if(option.hidden||option.matches(':disabled')||option.matches('[data-click-only]'))continue;
      control.selectedIndex=i;
      control.dispatchEvent(new Event('change',{bubbles:true}));
      break;
    }
  });
}

// Scrollable panels keep the old focus requirement.
export function wheelSelect(control:HTMLSelectElement|null){
  if(control)return bindSelect(control,false);
}

export function hoverSelect(control:HTMLSelectElement|null){
  if(control)return bindSelect(control,true);
}
