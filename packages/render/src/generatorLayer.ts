import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import {guideStroke} from './constructionGuide.ts';

type RealLine={id:string;a:Vec;b:Vec;imaginary?:false};
type ComplexLine={id:string;a:Vec;imaginary:true;carrierId:string;carrierName:string;branch:number};
export type GeneratorLine=RealLine|ComplexLine;

// Prefer the space below the point, clear of its label and the tool prompt.
// A point outside the frustum must not acquire a floating edge marker.
export function generatorPanelPosition(at:readonly number[]|undefined,width:number,height:number,multiple:boolean){
  if(!at||!at.every(Number.isFinite)||at[0]<0||at[1]<0||at[0]>width||at[1]>height)return;
  const w=multiple?112:56;
  const top=at[1]+44<height-80||at[1]<48?at[1]+14:at[1]-44;
  const left=Math.min(Math.max(width>=w+68?54:4,at[0]-w/2),Math.max(4,width-w-6));
  return {left,top:Math.max(4,Math.min(top,height-34)),width:Math.min(w,width-8)};
}

// Complex lines have no stroke to hit. Keep the two actions at their real
// intersection and preserve an explicit carrier choice for shared points.
function imaginaryButtons(host:HTMLElement){
  const group=document.createElement('div'),select=document.createElement('select');
  group.className='generator-choices';group.setAttribute('role','group');
  group.setAttribute('aria-label','虚母线');
  select.setAttribute('aria-label','选择虚母线所在曲面');
  group.append(select);
  const buttons=[1,2].map(i=>{
    const button=document.createElement('button');
    button.type='button';button.textContent=String(i);
    button.setAttribute('aria-label','选择虚母线 '+i);
    group.append(button);
    return button;
  });
  group.onpointerdown=e=>e.stopPropagation();
  let origin:Vec|undefined;
  function set(lines:readonly ComplexLine[],choose?:(id:string)=>void){
    origin=lines[0]?.a;
    if(!origin){
      if(!group.parentNode)return;
      group.remove();select.replaceChildren();select.onchange=null;
      buttons.forEach(button=>{button.onclick=null;});
      return;
    }
    const carriers=lines.filter(l=>l.branch===1);
    const previous=select.value;
    if(carriers.length!==select.length||carriers.some((l,i)=>
      l.carrierId!==select.options[i].value||l.carrierName!==select.options[i].textContent)){
      select.replaceChildren(...carriers.map(l=>new Option(l.carrierName,l.carrierId)));
      if(carriers.some(l=>l.carrierId===previous))select.value=previous;
    }
    select.hidden=carriers.length===1;
    function update(){
      select.title=select.selectedOptions[0]?.textContent??'';
      buttons.forEach((button,i)=>{
        const line=lines.find(l=>l.branch===i+1&&l.carrierId===select.value);
        button.disabled=!line;
        button.title=select.title+' | 虚母线 '+(i+1);
        button.onclick=e=>{e.stopPropagation();if(line)choose?.(line.id);};
      });
    }
    select.onchange=update;update();
    if(!group.parentNode){group.hidden=true;host.append(group);}
  }
  function draw(project:Parameters<typeof guideStroke>[1],width:number,height:number){
    if(!origin)return;
    const pos=generatorPanelPosition(project(origin),width,height,!select.hidden);
    group.hidden=!pos;
    if(pos){
      group.style.translate=pos.left+'px '+pos.top+'px';
      group.style.width=pos.width+'px';
    }
  }
  return {set,draw};
}

// Keep the choice of ruling outside the scene graph, file and publication render.
export function generatorLayer(host:HTMLElement){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden';
  svg.setAttribute('fill','none');
  const imaginary=imaginaryButtons(host);
  let choices:{line:RealLine;path:SVGPathElement;hit:SVGPathElement}[]=[];
  function set(lines:readonly GeneratorLine[],choose?:(id:string)=>void){
    svg.replaceChildren();svg.remove();
    imaginary.set(lines.filter((l):l is ComplexLine=>!!l.imaginary),choose);
    choices=lines.filter((l):l is RealLine=>!l.imaginary).map((line,i)=>{
      const path=document.createElementNS(ns,'path'),hit=document.createElementNS(ns,'path');
      path.setAttribute('stroke',i?'#dc7727':'#078fa3');
      path.setAttribute('stroke-dasharray','7 5');path.setAttribute('stroke-width','2.25');
      hit.setAttribute('stroke','transparent');hit.setAttribute('stroke-width','13');
      hit.style.pointerEvents='stroke';hit.style.cursor='pointer';
      hit.setAttribute('role','button');hit.setAttribute('tabindex','0');
      hit.setAttribute('aria-label','选择母线 '+(i+1));
      const focus=()=>path.setAttribute('stroke-width','3.75'),blur=()=>path.setAttribute('stroke-width','2.25');
      hit.onpointerenter=hit.onfocus=focus;hit.onpointerleave=hit.onblur=blur;
      hit.onpointerdown=e=>e.stopPropagation();
      hit.onclick=e=>{e.stopPropagation();choose?.(line.id);};
      hit.onkeydown=e=>{
        if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();choose?.(line.id);}
      };
      svg.append(path,hit);
      return {line,path,hit};
    });
    if(choices.length)host.prepend(svg);
  }
  function draw(project:Parameters<typeof guideStroke>[1],width:number,height:number){
    imaginary.draw(project,width,height);
    for(const {line,path,hit} of choices){
      const ends=guideStroke({...line,extent:'line'},project,width,height);
      const d=ends?'M'+ends[0]+'L'+ends[1]:'';
      path.setAttribute('d',d);hit.setAttribute('d',d);
      hit.setAttribute('tabindex',ends?'0':'-1');
    }
  }
  return {set,draw};
}
