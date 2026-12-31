import type {PublicationAffine,PublicationGroup,PublicationOrigin} from '@projective3d/contracts';
import type {Mark} from './publishFormula.ts';
import {prepareText,type PageComposition} from './publishPage.ts';
import {pathCommands,rectangle,transform,type PageBuilder} from './vectorModel.ts';
export {grid,placeInk} from './vectorInk.ts';

type Placement={x:number;y:number;k:number};
type Outline=typeof import('./vectorFonts.ts').outlineText;
export async function placeMarks(builder:PageBuilder,parent:PublicationGroup,origin:PublicationOrigin,marks:readonly Mark[],
  color:string,{x,y,k}:Placement,halo:boolean,fontSize:number,signal:AbortSignal,outline?:Outline,plane=false){
  const {path,paint,clip}=builder;
  const under=builder.group({...origin,part:'halo'}),over=builder.group(origin);
  for(const mark of marks){
    signal.throwIfAborted();
    if('text' in mark){
      outline??=(await import('./vectorFonts.ts')).outlineText;
      const glyphs=await outline(mark,origin.objectId??origin.part??'文字',signal);
      for(const {d,matrix:[a,b,c,d0,e,f],expand} of glyphs){
        const id=path(pathCommands(d));
        const transform:PublicationAffine=[k*a,k*b,k*c,k*d0,x+k*e,y+k*f];
        const glyph={transform,sizePt:mark.size*k};
        if(halo)paint(under,id,under.origin,{color:'white',width:k*(plane?3.5:mark.size*.14),opacity:plane?.9:1},[],glyph);
        paint(over,id,origin,{color},[],glyph);
        if(expand)paint(over,id,origin,{color,width:k*expand},[],glyph);
      }
    }else if(mark.accent){
      const [[u,v],[r,bottom]]=mark.points;
      const [a,b,c,d,e,f]=mark.accent.matrix;
      const mask=clip(path(rectangle(x+u*k,y+v*k,k*(r-u),k*(bottom-v))));
      for(const raw of mark.accent.paths){
        const id=path(transform(pathCommands(raw),[k*a,k*b,k*c,k*d,x+k*(u+e),y+k*(v+f)]));
        if(halo)paint(under,id,under.origin,{color:'white',width:k*fontSize*.14},[mask]);
        paint(over,id,origin,{color},[mask]);
      }
    }else{
      const id=path(mark.points.map(([u,v],i)=>[i?'L':'M',x+k*u,y+k*v]));
      if(halo)paint(under,id,under.origin,{color:'white',width:k*(mark.weight+.14*fontSize)});
      paint(over,id,origin,{color,width:k*mark.weight});
    }
  }
  if(under.items.length)parent.items.push(under);
  if(over.items.length)parent.items.push(over);
}

export async function placeText(builder:PageBuilder,composition:PageComposition|undefined,unit:number,signal:AbortSignal){
  const [width,height]=builder.page.sizePt;
  const prepared=await prepareText(composition,width/unit,height/unit);
  if(!prepared)return 1;
  for(const {x,y,box,id} of prepared.blocks){
    signal.throwIfAborted();
    const origin={objectId:id,part:'pageText'};
    const pos={x:unit*x,y:unit*y,k:unit*prepared.shrink};
    const parent=builder.page.root;
    if(box.background)builder.paint(parent,builder.path(rectangle(pos.x,pos.y,pos.k*box.width,pos.k*box.height)),
      origin,{color:box.background});
    await placeMarks(builder,parent,origin,box.marks,box.ink,pos,false,0,signal);
  }
  return prepared.shrink;
}
