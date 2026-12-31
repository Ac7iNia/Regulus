import {Vector3,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import type {DisplaySegment,ViewOptions} from '@projective3d/contracts';

export interface IdealMarker {
  edge:DisplaySegment;
  pointId?:string;
  name:string;
  labelVisible:boolean;
  labelFontSize?:number;
  title:string;
}
type Camera=OrthographicCamera|PerspectiveCamera;
type Position={x:number;y:number};
export type Obstacle=Position&{halfWidth:number;halfHeight:number};
export function markerHeight(fontSize:number){
  return Math.max(30,Math.ceil(fontSize*1.25)+4);
}

// Reserve padding, borders, infinity glyph and the gap even for an italic name.
// Only unusually long names are elided, with the full name in the tooltip.
export function markerWidth(textPixels:number,width:number){
  return Math.min(Math.ceil(40+textPixels),Math.max(40,Math.floor(width*.42)));
}

// Clip the visible extent first. Only the resulting 2D carrier is prolonged
// to the screen margin. Neither intersection represents the point's position.
export function markerEnds(edge:DisplaySegment,camera:Camera,width:number,height:number,bound:number,leftInset=0,halfWidth=30):Position[] {
  if(width<120||height<200||width<=2*halfWidth+16+leftInset)return [];
  const a=new Vector3(...edge.endpoints[0]),b=new Vector3(...edge.endpoints[1]);
  let lo=edge.extent==='line'?-Infinity:0,hi=edge.extent==='line'||edge.extent==='ray'?Infinity:1;
  function clip(origin:number,step:number,min:number,max:number){
    if(step===0)return origin>=min&&origin<=max;
    const s=(min-origin)/step,t=(max-origin)/step;
    lo=Math.max(lo,Math.min(s,t));hi=Math.min(hi,Math.max(s,t));
    return lo<hi;
  }
  if(Number.isFinite(bound)){
    for(const axis of ['x','y','z'] as const)if(!clip(a[axis],b[axis]-a[axis],-bound,bound))return [];
  }
  a.applyMatrix4(camera.matrixWorldInverse);
  b.applyMatrix4(camera.matrixWorldInverse).sub(a);
  if(!clip(a.z,b.z,-camera.far,-camera.near))return [];
  // For unbounded lines parallel to the image plane any two finite samples suffice.
  const start=Number.isFinite(lo)?lo:0,end=Number.isFinite(hi)?hi:start+1;
  const p=a.clone().addScaledVector(b,start).applyMatrix4(camera.projectionMatrix);
  const q=a.addScaledVector(b,end).applyMatrix4(camera.projectionMatrix);
  const x=(1+p.x)*width/2,y=(1-p.y)*height/2,dx=(q.x-p.x)*width/2,dy=(p.y-q.y)*height/2;
  if(!Number.isFinite(x+y+dx+dy)||Math.hypot(dx,dy)<1e-6)return [];
  lo=Number.isFinite(lo)?0:-Infinity;hi=Number.isFinite(hi)?1:Infinity;
  if(!clip(x,dx,0,width)||!clip(y,dy,0,height))return [];
  lo=-Infinity;hi=Infinity;
  if(!clip(x,dx,halfWidth+8+leftInset,width-halfWidth-8)||!clip(y,dy,78,height-76))return [];
  const ends=[hi,lo].map(t=>({x:x+t*dx,y:y+t*dy}));
  if(edge.extent!=='ray'&&(dx<0||dx===0&&dy<0))ends.reverse();
  return ends;
}

const markerKey=(m:IdealMarker)=>m.pointId??m.edge.id;

export function placeMarkers(markers:readonly IdealMarker[],camera:Camera,width:number,height:number,bound:number,
  obstacles:readonly Obstacle[]=[],previous?:ReadonlyMap<string,Position>,leftInset=0,widths?:readonly number[],heights?:readonly number[]){
  const placed:Obstacle[]=[];
  return markers.map((marker,index)=>{
    const halfWidth=(widths?.[index]??60)/2,halfHeight=(heights?.[index]??30)/2;
    const ends=markerEnds(marker.edge,camera,width,height,bound,leftInset,halfWidth);
    // Selection changes priority. Keep an unchanged screen endpoint even when
    // the creation affordance becomes a point with a new ID.
    const last=previous?.get(markerKey(marker))??previous?.get(marker.edge.id);
    if(last&&ends.length===2&&Math.hypot(ends[1].x-last.x,ends[1].y-last.y)<Math.hypot(ends[0].x-last.x,ends[0].y-last.y))ends.reverse();
    const result=ends.find(p=>
      !(p.x>width-110&&(p.y<Math.min(196,height*.43)||p.y>height-76))&&
      !placed.some(q=>Math.abs(p.x-q.x)<halfWidth+q.halfWidth+4&&Math.abs(p.y-q.y)<halfHeight+q.halfHeight+4)&&
      !obstacles.some(q=>Math.abs(p.x-q.x)<halfWidth+q.halfWidth+2&&Math.abs(p.y-q.y)<halfHeight+q.halfHeight+2));
    if(result)placed.push({...result,halfWidth,halfHeight});
    return result;
  });
}

export function idealMarkerLayer(overlay:HTMLElement){
  const buttons=new Map<string,HTMLButtonElement>();
  // Measure only after a name changes. A camera drag never reads DOM layout.
  const measure=document.createElement('canvas').getContext('2d');
  const textSizes=new WeakMap<HTMLButtonElement,{fontSize:number;width:number}>();
  const pressed=new WeakSet<HTMLButtonElement>();
  let markers:readonly IdealMarker[]=[];
  const previous=new Map<string,Position>();
  function set(next:readonly IdealMarker[],pick:(marker:IdealMarker)=>void){
    markers=next;
    if(!next.length)previous.clear();
    const wanted=new Set(next.map(markerKey));
    for(const [id,button] of buttons)if(!wanted.has(id)){button.remove();buttons.delete(id);}
    for(const m of next){
      const id=markerKey(m);
      let button=buttons.get(id);
      if(!button){
        button=document.createElement('button');button.type='button';button.hidden=true;
        button.onpointerdown=e=>{
          if(e.isPrimary&&e.button===0){
            const target=e.currentTarget as HTMLButtonElement;
            target.setPointerCapture(e.pointerId);pressed.add(target);
          }
        };
        button.onlostpointercapture=e=>{pressed.delete(e.currentTarget as HTMLButtonElement);};
        button.append('∞',document.createElement('span'));
        overlay.append(button);buttons.set(id,button);
      }
      button.className='ideal-marker'+(m.pointId?'':' create-ideal');
      button.title=m.title;button.setAttribute('aria-label',m.title);
      if(button.lastElementChild!.textContent!==m.name){
        button.lastElementChild!.textContent=m.name;
        textSizes.delete(button);
      }
      button.onclick=()=>pick(m);
    }
  }
  function update(camera:Camera,width:number,height:number,options:Pick<ViewOptions,'labels'|'region'|'regionSize'|'labelFontSize'>,isSelected:(id:string)=>boolean,obstacles:readonly Obstacle[]){
    if(!markers.length)return;
    // Keep the left endpoint beyond the camera tool buttons, on the projected carrier.
    const showName=(m:IdealMarker)=>!m.pointId||options.labels&&m.labelVisible;
    const heights:number[]=[];
    const widths=markers.map(m=>{
      if(!showName(m)){heights.push(30);return markerWidth(0,width);}
      const button=buttons.get(markerKey(m))!,fontSize=m.labelFontSize??options.labelFontSize??16;
      let size=textSizes.get(button);
      if(!size||size.fontSize!==fontSize){
        if(measure)measure.font='italic '+fontSize+'px Georgia,serif';
        size={fontSize,width:measure?.measureText(m.name).width??fontSize*.6*m.name.length};
        textSizes.set(button,size);
      }
      heights.push(markerHeight(fontSize));
      return markerWidth(size.width,width);
    });
    const positions=placeMarkers(markers,camera,width,height,options.region==='unlimited'?Infinity:options.regionSize??4,obstacles,previous,44,widths,heights);
    previous.clear();
    markers.forEach((m,i)=>{
      const p=positions[i],button=buttons.get(markerKey(m))!;
      if(pressed.has(button))return;
      button.hidden=!p;
      if(!p)return;
      previous.set(markerKey(m),p);
      if(!previous.has(m.edge.id))previous.set(m.edge.id,p);
      button.classList.toggle('selected',!!m.pointId&&isSelected(m.pointId));
      button.lastElementChild!.toggleAttribute('hidden',!showName(m));
      (button.lastElementChild as HTMLElement).style.fontSize=(m.labelFontSize??options.labelFontSize??16)+'px';
      button.style.width=widths[i]+'px';
      button.style.height=heights[i]+'px';
      button.style.translate=`${p.x-widths[i]/2}px ${p.y-heights[i]/2}px`;
    });
  }
  return {set,update,get active(){return markers.length>0;}};
}
