import {Vector3,type Camera} from 'three';
import type {CameraState} from '@projective3d/contracts';

export type CameraGuide={
  id:string;title:string;camera:CameraState;projection?:'perspective'|'orthographic';
  selected?:boolean;aspect?:number;
};

// The camera centre and axis are world-space. The small image gate is
// deliberately abbreviated so a distant camera still has a usable handle.
export function cameraGate(guide:CameraGuide){
  const {position,target,zoom}=guide.camera;
  const eye=new Vector3(...position),forward=new Vector3(...target).sub(eye);
  const distance=forward.length();
  forward.normalize();
  const right=forward.clone().cross(new Vector3(0,0,1));
  if(right.lengthSq()<1e-12)right.set(1,0,0);
  right.normalize();
  const up=right.clone().cross(forward);
  const aspect=Math.min(3,Math.max(.35,guide.aspect||1.5)),length=distance*.105;
  const h=length*Math.max(.14,Math.min(.8,Math.tan(21*Math.PI/180)*Math.max(1,1.09/aspect)/zoom));
  const point=(depth:number,x:number,y:number)=>eye.clone().addScaledVector(forward,depth*length)
    .addScaledVector(right,h*aspect*x).addScaledVector(up,h*y);
  const frame=(depth:number)=>[point(depth,-1,1),point(depth,1,1),point(depth,1,-1),point(depth,-1,-1)];
  const near=guide.projection==='orthographic'?frame(0):[eye,eye,eye,eye];
  return {eye,near,far:frame(1),up:[point(1,-.38,1),point(1,0,1.55),point(1,.38,1)],aim:new Vector3(...target)};
}

export function cameraLayer(host:HTMLElement){
  const ns='http://www.w3.org/2000/svg';
  const rows=new Map<string,ReturnType<typeof create>>();
  let select:((id:string)=>void)|undefined;
  let data:readonly CameraGuide[]=[];
  function create(id:string){
    const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path'),axis=document.createElementNS(ns,'path');
    svg.classList.add('camera-projection');svg.setAttribute('aria-hidden','true');
    svg.append(axis,path);
    const button=document.createElement('button');
    button.type='button';button.className='camera-marker';
    button.addEventListener('pointerdown',e=>e.stopPropagation());
    button.addEventListener('click',e=>{e.stopPropagation();select?.(id);});
    host.append(svg,button);
    return {svg,path,axis,button};
  }
  function set(next:readonly CameraGuide[],pick:(id:string)=>void){
    data=next;select=pick;
    for(const [id,{svg,button}] of rows)if(!next.some(c=>c.id===id)){
      svg.remove();button.remove();rows.delete(id);
    }
  }
  function draw(view:Camera,width:number,height:number){
    if(!data.length)return;
    const project=(p:Vector3)=>{
      const v=p.clone().project(view);
      if(!Number.isFinite(v.x+v.y+v.z)||v.z< -1||v.z>1)return;
      return {x:(1+v.x)*width/2,y:(1-v.y)*height/2};
    };
    const line=(points:Vector3[])=>{
      const seq=points.map(project);
      if(seq.some(p=>!p))return '';
      return seq.map((p,i)=>(i?'L':'M')+p!.x.toFixed(1)+' '+p!.y.toFixed(1)).join('');
    };
    let edge=0;
    for(const guide of data){
      let item=rows.get(guide.id);
      if(!item){item=create(guide.id);rows.set(guide.id,item);}
      const {svg,button,path,axis}=item;
      const {eye,far,near,up,aim}=cameraGate(guide);
      const pos=project(eye);
      const outside=!pos||pos.x<8||pos.y<8||pos.x>width-8||pos.y>height-8;
      const selected=!!guide.selected;
      const x=outside?54:Math.max(8,Math.min(width-118,pos.x+7));
      const y=outside?12+edge++*26:Math.max(4,Math.min(height-25,pos.y-24));
      button.style.transform='translate('+x+'px,'+y+'px)';
      button.setAttribute('aria-label','选择摄像机 '+guide.title);
      button.setAttribute('aria-pressed',String(selected));
      const title=guide.title+(outside?eye.distanceTo(view.position)<1e-6?' (机位重合)':' (画面外)':'');
      if(button.title!==title)button.title=title;
      if(button.textContent!==guide.title)button.textContent=guide.title;
      button.dataset.edge=String(outside);
      svg.setAttribute('data-selected',String(selected));
      path.setAttribute('d',outside?'':line([...far,far[0]])+line(up)+line([...near,near[0]])+far.map((p,i)=>line([near[i],p])).join(''));
      axis.setAttribute('d',!outside&&selected?line([eye,aim]):'');
    }
  }
  return {set,draw};
}
