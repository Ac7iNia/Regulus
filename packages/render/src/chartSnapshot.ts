import {insideClips} from '@projective3d/contracts';
import type {DisplayClip,DisplayMap,DisplaySurface,DisplayPoint,DisplaySnapshot,LineStyle} from '@projective3d/contracts';
import {pointRadius} from './screen-size.ts';

type Dot={x:number;y:number;z:number};
type Shape={vertices:Dot[];cells:number[][];strokes:number[][];dots:number[]};
type Layer={
  id:string;dimension:number;shape:Shape;analytic?:Pick<DisplaySurface,'bounds'|'coefficients'>;
  ink:Pick<DisplaySurface,'occlude'|'shading'|'wireStyle'>&{range?:DisplayClip;color:string;size:number;lineStyle?:LineStyle;opacity:number;wireframe:boolean};
};
type Member={id:string;dot:Dot;color:string;radius:number;label?:string;labelFontSize?:number;labelOffset?:readonly [number,number];
  draggable?:boolean;curveId?:string;surfaceId?:string};
const finite=(p?:Dot)=>!!p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z);
const position=({x,y,z}:Dot)=>[x,y,z] as const;
const normals:number[]=[];

// Identical diagonal to the two picking triangles. A clipped quad may
// collapse to a single triangle at either end, so keep both halves.
function geometry({vertices,cells,strokes}:Shape){
  const xyz=new Float64Array(3*vertices.length),triangles:number[]=[],lines:number[]=[];
  const valid=vertices.map((p,i)=>{
    if(!finite(p))return false;
    xyz.set(position(p),3*i);
    return true;
  });
  for(const [a,b,c,d] of cells){
    if(valid[a]&&valid[b]&&valid[c])triangles.push(a,b,c);
    if(valid[a]&&valid[c]&&valid[d])triangles.push(a,c,d);
  }
  for(const stroke of strokes){
    let prev=-1;
    for(const i of stroke){
      if(valid[prev]&&valid[i])lines.push(prev,i);
      prev=i;
    }
  }
  return {vertices:xyz,triangles,lines};
}

function sameLayer(a:Layer,b:Layer){
  const u=a.ink.range,v=b.ink.range;
  if(u!==v&&(!u||!v||u.shape!==v.shape||u.radius!==v.radius||u.center.some((x,i)=>x!==v.center[i])))return false;
  return a.ink.shading===b.ink.shading&&a.ink.occlude===b.ink.occlude&&a.ink.wireStyle===b.ink.wireStyle&&
    a.id===b.id&&a.analytic===b.analytic&&a.shape===b.shape&&a.dimension===b.dimension&&a.ink.color===b.ink.color&&
    a.ink.size===b.ink.size&&a.ink.lineStyle===b.ink.lineStyle&&a.ink.wireframe===b.ink.wireframe&&
    a.ink.opacity===b.ink.opacity;
}

// Orbit, pan and zoom never invalidate world buffers. Moving a single point
// also keeps the DisplayMap objects, including the renderer's local origins.
export function chartSnapshots(){
  const cache=new WeakMap<Shape,ReturnType<typeof geometry>>();
  let prior:readonly Layer[]=[],members:readonly Member[]=[];
  let maps:DisplayMap[]=[],surfaces:DisplaySurface[]=[],dots:DisplayPoint[]=[];
  let snapshot:DisplaySnapshot={revision:0,segments:[],faces:[],points:[],maps};
  return (layers:readonly Layer[],marks:readonly Member[])=>{
    if(prior.length!==layers.length||!layers.every((l,i)=>sameLayer(l,prior[i]))){
      prior=layers;
      maps=[];dots=[];surfaces=[];
      for(const {id,shape,dimension,ink,analytic} of layers){
        const clip=ink.range?[ink.range]:undefined;
        const {shading='diffuse',occlude}=ink;
        if(analytic&&!ink.wireframe){
          if(ink.opacity>0)surfaces.push({id,...analytic,color:ink.color,opacity:ink.opacity,clip,shading,occlude});
          continue;
        }
        const data=cache.get(shape)??geometry(shape);
        cache.set(shape,data);
        const surface=dimension===2&&!ink.wireframe;
        const {color,size,opacity,lineStyle}=ink;
        const indices=surface?data.triangles:data.lines;
        if(indices.length&&(!surface||opacity>0)){
          const base={id,color,clip,vertices:data.vertices,indices,normals};
          maps.push(surface?{...base,kind:'surface',opacity,shading,occlude}:
            {...base,kind:'curve',size:dimension===2?size/2.5:size,lineStyle:dimension===2?ink.wireStyle??lineStyle:lineStyle});
        }
        for(const index of shape.dots){
          const p=shape.vertices[index];
          if(finite(p)&&insideClips(position(p),clip))dots.push({id:'@sample/'+id+'/'+index,label:'',labelVisible:false,ownerId:id,position:position(p),color,
            size:(dimension===0?4.6:1.25)*size/pointRadius});
        }
      }
    }else if(members.length===marks.length&&marks.every(({id,dot,color,radius,label,labelOffset,labelFontSize,draggable,curveId,surfaceId},i)=>{
      const p=members[i];
      return p.id===id&&p.color===color&&p.radius===radius&&p.label===label&&p.labelOffset===labelOffset&&p.labelFontSize===labelFontSize&&
        p.draggable===draggable&&p.curveId===curveId&&p.surfaceId===surfaceId&&
        p.dot.x===dot.x&&p.dot.y===dot.y&&p.dot.z===dot.z;
    }))return snapshot;
    members=marks;
    const points=dots.slice();
    for(const {id,dot,color,radius,label,labelOffset,labelFontSize,draggable,curveId,surfaceId} of marks)if(finite(dot)){
      points.push({id,label:label??'',labelVisible:!!label,labelOffset,labelFontSize,position:position(dot),color,size:radius/pointRadius,
        draggable,curveId,surfaceId,attached:!!(curveId||surfaceId)});
    }
    snapshot={...snapshot,revision:snapshot.revision+1,maps,surfaces,points};
    return snapshot;
  };
}
