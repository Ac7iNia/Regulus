import {cameraLimits,initialViewOptions,type CameraState,type ConstructionDefinition,
  type DisplayVector3,type DrawingView,type ViewOptions} from '@projective3d/contracts';
import {cameraHalfSpan} from '@projective3d/render/camera';
import type {GgbTag} from './geogebraFile.ts';
import {ggbDisplayNumber,ggbSwitch} from './ggbStyle.ts';
import type {FileView} from './workspaceViews.ts';

// Keep source labels out of the saved drawing. IDs are known only after
// successful staging and any source-name remapping.
export interface GgbView extends DrawingView {
  hidden:string[];
  xy?:{camera:CameraState;hidden:string[]};
}

const child=(tag:GgbTag|undefined,name:string)=>tag?.children.find(t=>t.name===name);
const {min,max,coordinate}=cameraLimits;
const number=(value:string|undefined)=>ggbDisplayNumber(value,-coordinate,coordinate);
const home=Math.hypot(6.4,-8.5,5.4); // viewportCamera's unzoomed orthographic distance
const rad=Math.PI/180;

// Non-zoomable views may serialize coordinate limits instead of a pixel scale.
// Only numeric limits can be recovered without evaluating dynamic expressions.
function limits(view:GgbTag,space:boolean){
  const coords=child(view,'coordSystem')?.attrs;
  if(!coords||coords.scale!==undefined||coords.xscale!==undefined)return;
  const target:[number,number,number]=[0,0,0],widths:number[]=[];
  const axes=space?['x','y','z']:['x','y'];
  for(const [i,axis] of axes.entries()){
    const a=number(coords[axis+'Min']),b=number(coords[axis+'Max']);
    if(a===undefined||b===undefined||b<=a)return;
    target[i]=(a+b)/2;
    widths.push(b-a);
  }
  return {target,widths};
}

function camera(view:GgbTag,screen:GgbTag|undefined,space:boolean,perspective:boolean,
  bounds=limits(view,space)):CameraState|undefined{
  const size=child(view,'size')?.attrs,coords=child(view,'coordSystem')?.attrs;
  if(!coords)return;
  const width=ggbDisplayNumber(size?.width??screen?.attrs.width,1,1e5)??1024;
  const height=ggbDisplayNumber(size?.height??screen?.attrs.height,1,1e5)??768;
  const scale=bounds?space?Math.min(width,height)/Math.hypot(...bounds.widths)
    :Math.min(width/bounds.widths[0],height/bounds.widths[1]):ggbDisplayNumber(coords.scale??coords.xscale,min,max);
  if(!scale)return;
  const x=number(coords.xZero??'0'),y=number(coords.yZero??'0'),z=number(coords.zZero??'0');
  if(x===undefined||y===undefined||z===undefined)return;
  const sy=ggbDisplayNumber(coords.yscale,min,max)??scale;
  // 3D pre-translates the scene in world units. 2D stores screen pixels
  // for the origin, with positive screen Y pointing down.
  const target:DisplayVector3=bounds?.target??(space?[0-x,0-y,0-z]:[(width/2-x)/scale,(y-height/2)/sy,0]);
  const a=(number(coords.zAngle)??-60)*rad,b=(ggbDisplayNumber(coords.xAngle,-90,90)??20)*rad;
  const horizontal=Math.cos(b),side=Math.cos(a)*horizontal,front=Math.sin(a)*horizontal,top=Math.sin(b);
  // Invert the scene's rotations on the positive eye axis. At the poles,
  // use a stable azimuth for the native orbit controls.
  const eye:DisplayVector3=!space?[0,-1e-6,1]:ggbSwitch(child(view,'yAxisVertical')?.attrs.val)
    ?[side,top,-front]:[side,front,top];
  const projection=child(view,'projection')?.attrs;
  const focal=ggbDisplayNumber(projection?.distance??projection?.eyeDistance,1,1e6)??2500;
  const distance=perspective?focal/scale:home;
  const zoom=2*cameraHalfSpan(width,height)*distance*scale/height;
  const position:DisplayVector3=[target[0]+distance*eye[0],target[1]+distance*eye[1],target[2]+distance*eye[2]];
  const actual=Math.hypot(...position.map((v,i)=>v-target[i]));
  if(![...position,...target].every(v=>Number.isFinite(v)&&Math.abs(v)<=coordinate)||
    actual<min||actual>max||zoom<min||zoom>max)return;
  return {position,target,zoom};
}

function visibility(tags:readonly GgbTag[]){
  const flat:string[]=[],space:string[]=[];
  for(const tag of tags){
    if(tag.name!=='element'||!tag.attrs.label)continue;
    const ev=ggbDisplayNumber(child(tag,'show')?.attrs.ev,0,63);
    if(ev===undefined||!Number.isInteger(ev))continue;
    // GeoGebra XMLBuilder: bit 0 hides in EV1, 4/8 explicitly enable/disable
    // 3D. With neither flag, spatial objects default to 3D and others follow EV1.
    if(ev&1)flat.push(tag.attrs.label);
    const spatial=/3d$|^(?:polyhedron|quadric|plane|implicitSurface|surfacecartesian)$/i.test(tag.attrs.type);
    if(ev&8||!(ev&4)&&ev&1&&!spatial)space.push(tag.attrs.label);
  }
  return {flat,space};
}

export function readGgbView(root:GgbTag,tags:readonly GgbTag[]=child(root,'construction')?.children??[]):GgbView|undefined{
  const gui=child(root,'gui'),screen=child(gui,'window');
  const views=child(child(child(gui,'perspectives'),'perspective'),'views')?.children;
  const shown=(id:string)=>ggbSwitch(views?.find(t=>t.name==='view'&&t.attrs.id===id)?.attrs.visible);
  const planar=root.children.find(t=>t.name==='euclidianView'&&(child(t,'viewNumber')?.attrs.viewNo??'1')==='1');
  const spatial=child(root,'euclidianView3D');
  const space=!!spatial&&(!planar||shown('512')!==false||shown('1')===false);
  const view=space?spatial:planar;
  if(!view)return;
  const settings=child(view,'evSettings')?.attrs;
  const axes=view.children.filter(t=>t.name==='axis').map(t=>ggbSwitch(t.attrs.show)).filter(v=>v!==undefined);
  const perspective=space&&child(view,'projection')?.attrs.type==='1';
  const bounds=limits(view,space);
  // Native global clipping is a cube centered at the world origin. A GGB
  // clipping reduction index alone is not a radius in world units.
  const clip=space&&ggbSwitch(child(view,'clipping')?.attrs.use)&&bounds&&
    bounds.target.every(n=>n===0)&&bounds.widths.every(w=>w===bounds.widths[0])?bounds.widths[0]/2:undefined;
  const options:ViewOptions={...initialViewOptions,
    projection:perspective?'perspective':'orthographic',
    axes:ggbSwitch(settings?.axes)??(axes.length?axes.some(Boolean):initialViewOptions.axes),
    plane:ggbSwitch(settings?.grid)??ggbSwitch(child(view,'grid')?.attrs.show)??initialViewOptions.plane,
    ...clip!==undefined&&clip>=1&&clip<=100&&{region:'bounded',regionSize:clip}};
  const main=camera(view,screen,space,perspective,bounds);
  const extra=space&&planar&&shown('1')===true?camera(planar,screen,false,false):undefined;
  const hidden=visibility(tags);
  return {options,grouped:true,...main&&{camera:main},hidden:space?hidden.space:hidden.flat,
    ...extra&&{xy:{camera:extra,hidden:hidden.flat}}};
}

export function resolveGgbView(source:GgbView|undefined,changes:readonly ConstructionDefinition[],
  steps:readonly (readonly {label:string;originalLabel?:string;internal?:boolean}[])[]):FileView|undefined{
  if(!source)return;
  const {hidden,xy,...main}=source;
  const ids=new Map(changes.filter(d=>!d.internal).map(d=>[d.name,d.id]));
  const renamed=new Map<string,string>();
  for(const row of steps)for(const node of row)if(!node.internal)renamed.set(node.originalLabel??node.label,node.label);
  const localHidden:{id:string;hidden:string[]}[]=[];
  function hide(id:string,labels:string[]){
    const hidden=labels.map(s=>ids.get(renamed.get(s)??s)).filter(key=>key!==undefined);
    if(hidden.length)localHidden.push({id,hidden:[...new Set(hidden)]});
  }
  hide('view',hidden);
  if(xy)hide('camera-2',xy.hidden);
  if(!localHidden.length&&!xy)return main;
  return {...main,workspace:{arrangement:'tabs',active:'view',planes:[],mainGuideHidden:true,
    cameras:xy?[{id:'camera-2',name:'平面视图',camera:xy.camera,projection:'orthographic',hidden:true}]:[],
    ...localHidden.length&&{localHidden}}};
}
