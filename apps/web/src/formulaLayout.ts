import {formulaTemplate} from './formulaMath.ts';
import type {Box,Mark} from './publishFormula.ts';

const units=64;
const cache=new WeakMap<HTMLTemplateElement,Box>();

// Read the actual MathLive layout once at a fixed large size. A zero-height
// inline-block sits on the local baseline, including in a fraction or script.
// The source text itself is never used as HTML or SVG.
function measure(template:HTMLTemplateElement):Box|undefined{
  const host=document.createElement('div');
  host.setAttribute('aria-hidden','true');
  host.style.cssText='position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;white-space:nowrap;width:max-content;font:'+units+'px/1.2 KaTeX_Main,serif';
  const marker=()=>{
    const span=document.createElement('span');
    span.style.cssText='display:inline-block;width:0;height:0;vertical-align:baseline';
    return span;
  };
  const baseline=marker();
  host.append(baseline,template.content.cloneNode(true));
  const content=host.querySelector<HTMLElement>('.ML__latex')!;
  const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);
  const glyphs:{origin:HTMLElement;text:string}[]=[];
  for(let text=walker.nextNode();text;text=walker.nextNode()){
    const value=text.nodeValue?.replaceAll('\u200b','');
    if(!value||text.parentElement?.closest('svg'))continue;
    const origin=marker();
    text.parentNode!.insertBefore(origin,text);
    glyphs.push({origin,text:value});
  }
  document.body.append(host);
  try{
    const {left,top}=baseline.getBoundingClientRect(),rect=content.getBoundingClientRect();
    const marks:Mark[]=[];
    for(const {origin,text} of glyphs){
      const style=getComputedStyle(origin.parentElement!);
      const size=parseFloat(style.fontSize);
      const p=origin.getBoundingClientRect();
      const family=style.fontFamily.match(/^"?KaTeX_\w+/)?.[0].replace('"','')??'serif';
      marks.push({text,x:p.left-left,y:p.top-top,size,family,italic:style.fontStyle==='italic',bold:Number(style.fontWeight)>=600});
    }
    for(const line of content.querySelectorAll('.ML__frac-line,.ML__sqrt-line,.overline-line,.underline-line')){
      const r=line.getBoundingClientRect();
      const weight=r.height;
      const pseudo=line.classList.contains('ML__frac-line')?'::after':'::before';
      const y=r.top-top+weight/2+(parseFloat(getComputedStyle(line,pseudo).marginTop)||0);
      if(weight>0&&r.width>0)marks.push({points:[[r.left-left,y],[r.right-left,y]],weight});
    }
    // Stretchy arrows are clipped pieces of MathLive's own SVG paths.
    for(const svg of content.querySelectorAll('svg')){
      const r=svg.parentElement!.getBoundingClientRect(),m=svg.getScreenCTM();
      const paths=Array.from(svg.querySelectorAll('path'),p=>p.getAttribute('d')??'').filter(Boolean);
      if(!paths.length||!m||!r.width||!r.height)continue;
      const matrix=[m.a,m.b,m.c,m.d,m.e-r.left,m.f-r.top];
      marks.push({points:[[r.left-left,r.top-top],[r.right-left,r.bottom-top]],weight:0,accent:{paths,matrix}});
    }
    if(rect.width>0&&marks.length)return {width:rect.width,above:top-rect.top,below:rect.bottom-top,marks};
  }finally{host.remove();}
}

export function scaleBox(box:Box,k:number):Box{
  return {width:box.width*k,above:box.above*k,below:box.below*k,marks:box.marks.map(m=>'text' in m?
    {...m,size:m.size*k,x:m.x*k,y:m.y*k}:{...m,weight:m.weight*k,points:m.points.map(([x,y])=>[x*k,y*k]),
      accent:m.accent&&{...m.accent,matrix:m.accent.matrix.map(n=>n*k)}})};
}

export function typesetFormula(latex:string|undefined,size:number,display=false){
  const template=formulaTemplate(latex,display);
  if(!template)return;
  const box=cache.get(template)??measure(template);
  if(!box)return;
  cache.set(template,box);
  return scaleBox(box,size/units);
}
