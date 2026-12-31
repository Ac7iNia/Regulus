import type {PublicationCommand,PublicationGroup,PublicationOrigin} from '@projective3d/contracts';
import type {Mark} from './publishFormula.ts';
import {srgbHex,transform,type PageBuilder} from './vectorModel.ts';
import {placeMarks} from './vectorLayout.ts';
import {labelKey,type LabelIdentity,type LabelShifts} from './publicationLabelPlacement.ts';
export {labelKey,type LabelShifts};

type Box=[number,number,number,number];
export type LabelPreview={
  clip:Box;
  labels:{key:string;name:string;bounds:Box;paths:{
    d:string;color:string;width?:number;opacity:number;clip?:string;
  }[]}[];
};
export type LabelLayout={shifts?:LabelShifts;editor?:LabelPreview};
const pathText=(commands:PublicationCommand[])=>commands.map(([c,...args])=>c+args.join(' ')).join('');

// Use the same measured formula, halo, accent clips and unit conversion for
// both the drag layer and final output. The offset is in physical page points.
export function labelPainter(builder:PageBuilder,layout:LabelLayout|undefined,clip:Box){
  const editor=layout?.editor;
  if(editor)editor.clip=clip;
  return async (identity:LabelIdentity,parent:PublicationGroup,origin:PublicationOrigin,marks:readonly Mark[],
    color:string,pos:{x:number;y:number;k:number},halo:boolean,size:number,signal:AbortSignal,legacy=false)=>{
    const {objectId,text}=identity;
    const draw=(into:PublicationGroup,at=pos)=>placeMarks(builder,into,origin,marks,color,at,halo,size,signal,undefined,legacy);
    if(!layout||!text||!objectId)return draw(parent);
    const key=labelKey(identity);
    if(!editor){
      const offset=layout.shifts?.[key];
      return draw(parent,offset?{...pos,x:pos.x+offset[0],y:pos.y+offset[1]}:pos);
    }
    const group=builder.group({part:'label'});
    await draw(group);
    const {paths,styles,clips}=builder.page.resources;
    const bounds:Box=[Infinity,Infinity,-Infinity,-Infinity];
    const outlines:LabelPreview['labels'][number]['paths']=[];
    for(const layer of group.items)if(layer.kind==='group')for(const item of layer.items){
      if(item.kind==='group')continue;
      const [l,t,r,b]=item.boundsPt;
      bounds[0]=Math.min(l,bounds[0]);bounds[1]=Math.min(t,bounds[1]);
      bounds[2]=Math.max(r,bounds[2]);bounds[3]=Math.max(b,bounds[3]);
      const commands=paths[item.pathId].commands,style=styles[item.styleId],mask=clips[item.clipIds[0]];
      outlines.push({d:pathText(item.kind==='glyph'?transform(commands,item.transform):commands),
        color:srgbHex(style.linearRGB),width:style.stroke?.width,opacity:style.opacity,
        clip:mask&&pathText(transform(paths[mask.pathId].commands,mask.transform))});
    }
    if(outlines.length)editor.labels.push({key,name:text,bounds,paths:outlines});
  };
}
