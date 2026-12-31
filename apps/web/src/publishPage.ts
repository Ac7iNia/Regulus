import type {DisplayText} from './textReferences.ts';
import {typesetter,type TextLayout} from './pageTextLayout.ts';
import {withFormulaFonts} from './formulaFonts.ts';

export type PageComposition={texts:readonly DisplayText[];split:number;vertical:number};
export type PreparedPage={blocks:{id:string;x:number;y:number;box:TextLayout}[];svg:string;split:number;vertical:number;shrink:number;artPaper?:string};

// Use logical page pixels for typography. Doubling the output scale must not
// introduce new line breaks or change the relation between proof and figure.
export function preparePage(page:PageComposition,width:number,height:number,layout:(text:DisplayText,width:number)=>TextLayout):PreparedPage{
  const {split,vertical}=page;
  const texts=page.texts.filter(t=>t.visible!==false);
  const extent=Math.max(.1,...texts.map(t=>t.x+t.width));
  const ratio=split?(split-.01)/extent:1;
  const blocks=texts.map(t=>({id:t.id,x:width*t.x*ratio,y:height*t.y,box:layout(t,width*t.width*ratio)}));
  const shrink=Math.min(1,...blocks.map(({y,box})=>(height-y)/box.height));
  return {blocks,split,vertical,shrink,get svg(){
    return blocks.map(({x,y,box})=>'<g transform="translate('+x+' '+y+') scale('+shrink+')">'+box.svg+'</g>').join('');
  }};
}
export async function prepareText(page:PageComposition|undefined,width:number,height:number){
  if(!page?.texts.some(t=>t.visible!==false))return;
  return preparePage(page,width,height,await typesetter());
}
export function pageSvg({split,vertical,svg,artPaper}:PreparedPage,width:number,height:number,scale:number,transparent:boolean,drawing:string){
  const backdrop=artPaper&&/^#[a-f\d]{6}$/i.test(artPaper)?'<rect x="'+width*split+'" width="'+width*(1-split)+'" height="100%" fill="'+artPaper+'"/>':'';
  const background=transparent?'':'<rect width="100%" height="100%" fill="white"/>'+backdrop;
  const scene=split?background+'<g transform="translate('+width*split+' '+height*split*vertical+') scale('+(1-split)+')">'+drawing+'</g>':drawing;
  return scene+'<g transform="scale('+scale+')">'+svg+'</g>';
}

export async function paintPage(canvas:HTMLCanvasElement,page:PreparedPage,scale:number,transparent:boolean,signal:AbortSignal){
  const {width,height}=canvas,{split,vertical,svg}=page;
  const image=new Image();
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+
    '"><g transform="scale('+scale+')">'+withFormulaFonts(svg)+'</g></svg>');
  await image.decode();
  signal.throwIfAborted();
  const output=split?document.createElement('canvas'):canvas;
  if(split){output.width=width;output.height=height;}
  const ctx=output.getContext('2d');
  if(!ctx)throw new Error('无法合成页面文本');
  if(split){
    if(!transparent){ctx.fillStyle='white';ctx.fillRect(0,0,width,height);}
    if(!transparent&&page.artPaper){ctx.fillStyle=page.artPaper;ctx.fillRect(width*split,0,width*(1-split),height);}
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(canvas,width*split,height*split*vertical,width*(1-split),height*(1-split));
  }
  ctx.drawImage(image,0,0);
  return output;
}
