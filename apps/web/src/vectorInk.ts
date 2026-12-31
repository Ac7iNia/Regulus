import type {PublicationCommand,PublicationGroup,PublicationOrigin} from '@projective3d/contracts';
import type {PublicationFrame} from '@projective3d/render';
import {transform,type PageBuilder,type Style} from './vectorModel.ts';
import {fitGraph} from './vectorFitGraph.ts';

type Placement={x:number;y:number;k:number};

export function grid(builder:PageBuilder,parent:PublicationGroup,origin:PublicationOrigin,style:Style,clips:number[],
  width:number,height:number,x:number,y:number,spacing:number){
  if(!(spacing>0)||!Number.isFinite(spacing)||(width+height)/spacing>8000)throw new Error('网格过密, 请关闭网格或调整缩放');
  const lines:PublicationCommand[]=[];
  for(let i=-1;i<=Math.ceil(width/spacing);i++){
    const u=x%spacing+i*spacing;
    lines.push(['M',u,0],['L',u,height]);
  }
  for(let i=-1;i<=Math.ceil(height/spacing);i++){
    const v=y%spacing+i*spacing;
    lines.push(['M',0,v],['L',width,v]);
  }
  const item=builder.paint(parent,builder.path(lines),origin,style,clips);
  if(item.kind==='path')item.grid={x,y,spacing};
}

export function placeInk(builder:PageBuilder,parent:PublicationGroup,ink:NonNullable<PublicationFrame['ink']>,
  {x,y,k}:Placement,styleUnit:number){
  const owned:ArrayBuffer[]=[];
  // Include the drawing's rectangular crop as a fixed obstacle. A more
  // general inherited mask keeps the original polylines.
  const {clips:clipResources,paths:resources}=builder.page.resources;
  const frames:[number,number][][]=[];
  for(const id of parent.clipIds){
    const {pathId,transform:matrix}=clipResources[id];
    if(resources[pathId].commands.length!==5)continue;
    const cmds=transform(resources[pathId].commands,matrix);
    if(cmds.map(c=>c[0]).join('')==='MLLLZ')
      frames.push(cmds.slice(0,-1).map(c=>[(c[1]!-x)/k,(c[2]!-y)/k]));
  }
  const fitted=frames.length===parent.clipIds.length?fitGraph(ink,.04*72/((builder.page.dpi??600)*k),frames):undefined;
  const coordinate=(v:number,i:number)=>v*k+(i%2?y:x);
  function geometry(polygons:[number,number][][],stroke=false){
    const commands:PublicationCommand[]=[];
    if(!polygons.length)throw new Error('导出轮廓无效');
    for(const poly of polygons){
      if(poly.length<(stroke?2:3))throw new Error('导出轮廓无效');
      const result=fitted?.(poly,stroke);
      if(result){
        builder.checkLength(commands.length+result.length);
        for(const cmd of transform(result,[k,0,0,k,x,y]))commands.push(cmd);
        continue;
      }
      builder.checkLength(commands.length+poly.length+Number(!stroke));
      for(let i=0;i<poly.length;i++)commands.push([i?'L':'M',x+poly[i][0]*k,y+poly[i][1]*k]);
      if(!stroke)commands.push(['Z']);
    }
    return commands;
  }
  const masks=new WeakMap<[number,number][][],number>();
  function mask(polygons:[number,number][][]){
    let id=masks.get(polygons);
    if(id===undefined){
      id=builder.clip(builder.path(geometry(polygons),'evenodd'));
      masks.set(polygons,id);
    }
    return id;
  }
  for(const {originId,paths,layer,color,linearRGB,opacity,stroke,dash,dashOffset=0,wire,clips,mesh,gradient} of ink){
    const origin={objectId:originId,layer,part:stroke?'stroke':'fill'};
    const ids=clips?[mask(clips)]:[];
    const id=builder.path(geometry(paths,stroke!==undefined));
    if(wire){
      const spacing=Math.max(4,22/wire)*styleUnit;
      grid(builder,parent,origin,{color,opacity,width:styleUnit},[...ids,builder.clip(id)],...builder.page.sizePt,
        x+spacing/2,y+spacing/2,spacing);
    }else{
      const style={color,linearRGB,opacity,width:stroke===undefined?undefined:stroke*styleUnit,
        dash:dash?.split(/\s+/).map(v=>Number(v)*styleUnit),phase:dashOffset*styleUnit};
      const placed=mesh&&{...mesh,xy:mesh.xy.map(coordinate),
        patches:mesh.patches&&{...mesh.patches,xy:mesh.patches.xy.map(coordinate)}};
      // Only these two mapped coordinates belong to this layout. Colours
      // and indices can still alias the viewport or projection cache.
      if(placed){
        owned.push(placed.xy.buffer);
        if(placed.patches)owned.push(placed.patches.xy.buffer);
      }
      const item=builder.paint(parent,id,origin,style,ids,undefined,!stroke&&layer!==undefined,placed);
      if(gradient&&(item.kind==='surface'||item.kind==='path'&&stroke&&gradient.type==='linear')){
        const [a,b,c,d]=gradient.coords;
        item.gradient={...gradient,coords:gradient.type==='linear'?[x+k*a,y+k*b,x+k*c,y+k*d]:[x+k*a,y+k*b,k*c,0]};
      }
    }
  }
  return owned;
}
