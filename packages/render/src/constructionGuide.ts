import type {DisplayVector3 as Vec,DisplaySnapshot} from '@projective3d/contracts';
import {pointGuide} from './pointGuide.ts';
import {pointRadius} from './screen-size.ts';
import {referenceGrid} from './referenceGrid.ts';

export type GuideStroke={a:Vec;b:Vec;extent?:'line'|'ray';arrow?:boolean};
export type ConstructionGuide={
  color?:string;
  livePoint?:{position:Vec;vertical:boolean};
  cursor:Vec;kind:'point'|'path'|'free'|'grid'|'height'|'intersection'|'midpoint'|'foot'|'center'|'object'|'focus'|'vertex'|'cayley'|'directrix'|'generator';
  caption?:string;
  strokes:GuideStroke[];dots:Vec[];helpers?:GuideStroke[];
  sphere?:{center:Vec;radius:number};
  quadric?:readonly number[];
  angle?:{corner:Vec;u:Vec;v:Vec};
};
type Sight={eye:Vec}|{direction:Vec};
type XY=readonly [number,number];
type Project=(p:Vec)=>XY|undefined;

export type SnapProbe={
  ray?:{origin:Vec;direction:Vec};
  shapes:Pick<DisplaySnapshot,'points'|'segments'|'faces'|'circles'|'maps'|'surfaces'|'spheres'>;
  passThrough:ReadonlySet<string>;
  visible?:(p:Vec)=>boolean;
  distance:(p:Vec,end?:Vec)=>number;
};
// The world position is already certified. Pixels only rank nearby
// candidates. A directrix is an entire line, not a point at its origin.
export function snapDistance(project:Project,mouse:XY,visible?:(p:Vec)=>boolean):SnapProbe['distance']{
  return (p,end)=>{
    const a=project(p);
    if(!a)return Infinity;
    const x=a[0]-mouse[0],y=a[1]-mouse[1];
    if(end){
      const b=project(end);
      if(!b)return Infinity;
      const u=b[0]-a[0],v=b[1]-a[1],length=Math.hypot(u,v);
      return length>.01?Math.abs(x*v-y*u)/length:Infinity;
    }
    const d=Math.hypot(x,y);
    return d<=9&&visible&&!visible(p)?Infinity:d;
  };
}

export type GridSnap='none'|'minor'|'major';
// A 1-2-5 scale keeps the visible grid usable from close-ups to wide views.
export function gridStep(unitsPerPixel:number){
  if(!Number.isFinite(unitsPerPixel)||unitsPerPixel<=0)return 1;
  const target=32*unitsPerPixel;
  const decade=10**Math.floor(Math.log10(target));
  return Number((decade*(target/decade<1.5?1:target/decade<3.5?2:target/decade<7.5?5:10)).toPrecision(2));
}
// The visible major lines are five minor intervals apart. Quantise only
// the moving coordinates, leaving the other stage (and any Alt override) intact.
export function gridCoordinate(v:number,units:number){
  if(!(units>0&&Number.isFinite(units)))return v;
  const n=Math.round(v/units);
  if(!Number.isSafeInteger(n))return v;
  return n===0?0:Number((n*units).toPrecision(14));
}
export function gridPosition(p:Vec,step:number,mode:GridSnap,stage:'horizontal'|'vertical'):Vec|undefined{
  if(mode==='none'||!(step>0&&Number.isFinite(step)))return;
  const size=mode==='major'?step*referenceGrid.major:step;
  return stage==='horizontal'?[gridCoordinate(p[0],size),gridCoordinate(p[1],size),p[2]]
    :[p[0],p[1],gridCoordinate(p[2],size)];
}
export function sheetGridHit([x,y]:XY,units:number,mode:GridSnap):XY|undefined{
  const snapped=gridPosition([x,y,0],units,mode,'horizontal');
  if(snapped)return [snapped[0],snapped[1]];
}

// Clip in CSS pixels. Only draw when both endpoints are in front of the
// camera and in the receiving sheet. Never join across a projection pole.
export function guideStroke({a,b,extent}:GuideStroke,project:Project,w:number,h:number){
  const from=project(a),to=project(b);
  if(!from||!to||![...from,...to].every(Number.isFinite))return;
  const direction=[to[0]-from[0],to[1]-from[1]];
  if(Math.hypot(...direction)<.25)return;
  let low=extent==='line'?-Infinity:0,high=extent?Infinity:1;
  for(let i=0;i<2;i++){
    const length=i?h:w,d=direction[i],x=from[i];
    if(!d){if(x<0||x>length)return;continue;}
    const left=-x/d,right=(length-x)/d;
    low=Math.max(low,Math.min(left,right));high=Math.min(high,Math.max(left,right));
    if(low>=high)return;
  }
  const end=(t:number)=>t===0?from:t===1?to:[from[0]+t*direction[0],from[1]+t*direction[1]] as const;
  const result=[end(low),end(high)] as const;
  if(result.every(p=>p.every(Number.isFinite)))return result;
}

const axes:Vec[]=[[1,0,0],[0,1,0],[0,0,1]];
const ringSamples=Array.from({length:128},(_,i)=>[Math.cos(i*Math.PI/64),Math.sin(i*Math.PI/64)]);
// Each camera has its own apparent contour. In perspective this is the
// contact circle of the tangent cone, offset towards the eye by r²/d.
export function sphereRings({center:c,radius:r}:NonNullable<ConstructionGuide['sphere']>,sight?:Sight){
  const rings=axes.map((u,i)=>({center:c,radius:r,u,v:axes[(i+1)%3]}));
  if(!sight)return rings;
  const delta='eye' in sight?sight.eye.map((x,i)=>x-c[i]):sight.direction;
  const d=Math.hypot(...delta),ratio='eye' in sight?r/d:0;
  if(!(d>0&&ratio<1&&Number.isFinite(d)))return rings;
  const [x,y,z]=delta.map(t=>t/d);
  if(ratio===0&&Math.max(Math.abs(x),Math.abs(y),Math.abs(z))===1)return rings;
  const center:Vec=[c[0]+r*ratio*x,c[1]+r*ratio*y,c[2]+r*ratio*z];
  const a=Math.hypot(x,y);
  const u:Vec=a?[-y/a,x/a,0]:[1,0,0];
  const v:Vec=[-z*u[1],z*u[0],x*u[1]-y*u[0]];
  rings.push({center,radius:r*Math.sqrt(1-ratio*ratio),u,v});
  return rings;
}

export function guidePaths(guide:ConstructionGuide,project:Project,width:number,height:number,sight?:Sight){
  let lines='',marks='';
  let last:XY|undefined;
  function stroke(edge:GuideStroke){
    const ends=guideStroke(edge,project,width,height);
    if(!ends){last=undefined;return;}
    const [[x,y],[u,v]]=ends;
    if(last?.[0]!==x||last[1]!==y)lines+='M'+ends[0];
    lines+='L'+ends[1];last=ends[1];
    if(edge.arrow){
      const tip=project(edge.b),length=Math.hypot(u-x,v-y);
      if(!tip||tip[0]<0||tip[0]>width||tip[1]<0||tip[1]>height||length<12)return;
      const dx=(u-x)/length,dy=(v-y)/length;
      marks+='M'+[u-9*dx-4*dy,v-9*dy+4*dx]+'L'+[u,v]+'L'+[u-9*dx+4*dy,v-9*dy-4*dx];
    }
  }
  for(const edge of guide.strokes)stroke(edge);
  if(guide.sphere)for(const {center:c,radius:r,u,v} of sphereRings(guide.sphere,sight)){
    const first:Vec=[c[0]+r*u[0],c[1]+r*u[1],c[2]+r*u[2]];
    let a=first;
    for(let i=1;i<ringSamples.length;i++){
      const [x,y]=ringSamples[i];
      const b:Vec=[c[0]+r*(x*u[0]+y*v[0]),c[1]+r*(x*u[1]+y*v[1]),c[2]+r*(x*u[2]+y*v[2])];
      stroke({a,b});a=b;
    }
    stroke({a,b:first});
  }
  const visible=(p:XY|undefined):p is XY=>!!p&&p[0]>=0&&p[0]<=width&&p[1]>=0&&p[1]<=height;
  const ring=([x,y]:XY,r:number)=>'M'+(x-r)+','+y+'a'+r+','+r+' 0 1,0 '+2*r+',0a'+r+','+r+' 0 1,0 '+(-2*r)+',0';
  if(guide.angle){
    // Follow the projected directions, with a fixed screen size in every
    // view. Omit the elbow if either leg is seen end-on.
    const {corner,u,v}=guide.angle,p=project(corner);
    if(visible(p)){
      const leg=(d:Vec):XY|undefined=>{
        const q=project([corner[0]+d[0],corner[1]+d[1],corner[2]+d[2]]);
        if(!q)return;
        const x=q[0]-p[0],y=q[1]-p[1],length=Math.hypot(x,y);
        if(length>.25&&Number.isFinite(length))return [x*10/length,y*10/length];
      };
      const a=leg(u),b=leg(v);
      if(a&&b&&Math.abs(a[0]*b[1]-a[1]*b[0])>14){
        marks+='M'+[p[0]+a[0],p[1]+a[1]]+'l'+b+'l'+[-a[0],-a[1]];
      }
    }
  }
  for(const p of guide.dots){
    const q=project(p);
    if(visible(q))marks+=ring(q,4);
  }
  const q=project(guide.cursor);
  if(guide.kind!=='object'&&visible(q)){
    const [x,y]=q;
    if(guide.kind==='foot')marks+='M'+(x-7)+','+(y+4)+'h14m-7,-12v12h5v-5h-5';
    else if(guide.kind==='center')marks+=ring(q,6)+ring(q,1.3);
    else if(guide.kind==='focus')marks+=ring(q,6)+'M'+(x-3)+','+y+'h6m-3,-3v6';
    else if(guide.kind==='vertex')marks+='M'+(x-7)+','+(y-4)+'l7,8l7,-8'+ring(q,1.7);
    else if(guide.kind==='cayley')marks+='M'+x+','+(y-8)+'l8,8l-8,8l-8,-8z'+ring(q,2.5);
    else if(guide.kind==='directrix'||guide.kind==='generator')marks+=ring(q,3);
    else if(guide.kind==='intersection')marks+='M'+(x-6)+','+(y-6)+'l12,12m0,-12l-12,12';
    else if(guide.kind==='midpoint')marks+='M'+x+','+(y-7)+'l7,12h-14z';
    else if(guide.kind==='grid')marks+='M'+(x-6)+','+(y-6)+'h12v12h-12z';
    else if(guide.kind==='path')marks+='M'+x+','+(y-7)+'l7,7l-7,7l-7,-7z';
    else if(guide.kind==='point')marks+=ring(q,10);
    else marks+=ring(q,5);
  }
  return {lines,marks};
}

// A sibling of the published canvas/SVG. The same paths are reused
// during pointer motion and never become ray targets or drawing primitives.
export function createGuideLayer(host:HTMLElement){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('aria-hidden','true');svg.setAttribute('data-guide','construction');
  svg.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;display:none';
  const lines=document.createElementNS(ns,'path'),marks=document.createElementNS(ns,'path');
  svg.setAttribute('fill','none');svg.setAttribute('stroke','#087f76');svg.setAttribute('stroke-linejoin','round');
  lines.setAttribute('stroke-width',String(pointGuide.strokeWidth));lines.setAttribute('stroke-dasharray','6 4');
  marks.setAttribute('stroke-width',String(pointGuide.markWidth));
  const helpers=document.createElementNS(ns,'path');
  helpers.setAttribute('stroke','#5792d1');helpers.setAttribute('stroke-dasharray','4 5');
  helpers.setAttribute('stroke-width','1.35');
  const label=document.createElementNS(ns,'text');
  label.style.cssText='font:500 13px system-ui;paint-order:stroke;stroke:var(--canvas,white);stroke-width:3px;fill:var(--canvas-cue,#087f76)';
  const cross=document.createElementNS(ns,'path'),drop=document.createElementNS(ns,'path');
  const point=document.createElementNS(ns,'circle'),foot=document.createElementNS(ns,'circle');
  for(const p of [cross,drop])p.setAttribute('stroke',pointGuide.ink);
  for(const c of [point,foot])c.setAttribute('stroke','none');
  point.setAttribute('data-preview-point','');
  point.setAttribute('r',String(pointRadius));foot.setAttribute('r',String(pointRadius*pointGuide.footScale));
  foot.setAttribute('fill',pointGuide.foot);
  svg.append(helpers,lines,cross,drop,foot,point,marks,label);host.append(svg);
  function circle(c:SVGCircleElement,xy?:XY){
    c.style.display=xy?'':'none';
    if(xy){c.setAttribute('cx',String(xy[0]));c.setAttribute('cy',String(xy[1]));}
  }
  return {
    draw(guide:ConstructionGuide|undefined,project:Project,w:number,h:number,sight?:Sight,unit=0){
      if(!guide){if(svg.style.display!=='none')svg.style.display='none';return;}
      const paths=guidePaths(guide,project,w,h,sight);
      svg.setAttribute('stroke',guide.color??'#087f76');
      const live=guide.livePoint,p=live?.position,q=p&&project(p);
      const base=p&&live.vertical&&pointGuide.projection(p,true),end=base?project(base):undefined;
      circle(point,q);circle(foot,end);
      point.setAttribute('fill',guide.color??pointGuide.preview);
      drop.setAttribute('d',q&&end?'M'+q+'L'+end:'');
      if(unit>0&&end)drop.setAttribute('stroke-dasharray',pointGuide.dash/unit+' '+pointGuide.gap/unit);
      let axes='';
      if(live&&q&&unit>0){
        const [x,y,z]=live.position,k=pointGuide.scale*unit;
        const at=([u,v,w]:Vec)=>project([x+k*u,y+k*v,z+k*w]);
        for(const {a,b} of live.vertical?pointGuide.vertical:pointGuide.horizontal){
          const u=at(a),v=at(b);
          if(u&&v)axes+='M'+u+'L'+v;
        }
      }
      cross.setAttribute('d',axes);
      lines.setAttribute('d',paths.lines);marks.setAttribute('d',paths.marks);
      const extra=guide.helpers?.map(edge=>{
        const ends=guideStroke(edge,project,w,h);
        return ends?'M'+ends[0]+'L'+ends[1]:'';
      }).join('')??'';
      helpers.setAttribute('d',extra);
      const anchor=guide.caption&&project(guide.cursor);
      const caption=anchor&&paths.marks?guide.caption!:'';
      if(label.textContent!==caption)label.textContent=caption;
      if(anchor&&caption){
        const left=anchor[0]>w-120;
        label.setAttribute('text-anchor',left?'end':'start');
        label.setAttribute('x',String(anchor[0]+(left?-13:13)));
        label.setAttribute('y',String(anchor[1]+(anchor[1]<28?22:-12)));
      }
      svg.style.display=q||extra||paths.lines||paths.marks?'block':'none';
    },
    dispose(){svg.remove();}
  };
}
