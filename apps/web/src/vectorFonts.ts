import {create,type Font} from 'fontkit';
import unicode from '../../../node_modules/@fontsource-variable/noto-sans-sc/unicode.json';
import serifUnicode from '../../../node_modules/@fontsource/noto-serif-sc/unicode.json';
import type {Mark} from './publishFormula.ts';
import type {PublicationAffine} from '@projective3d/contracts';
import {fontData} from './mathFontData';

// The font index is small. Load the Chinese subsets used on this page only.
// Both the font files and this module are separate from the main editor.
const files=import.meta.glob<string>('../../../node_modules/@fontsource-variable/noto-sans-sc/files/*.woff2',
  {query:'?url',import:'default',eager:true});
// Only the numbered subsets are needed, not the duplicate whole-language
// bundles. Static masters have real serifs at both body and heading weight.
const serifFiles=import.meta.glob<string>(
  '../../../node_modules/@fontsource/noto-serif-sc/files/noto-serif-sc-[0-9]*-{400,700}-normal.woff2',
  {query:'?url',import:'default',eager:true});
const cache=new Map<string,Promise<Font>>();
function load(url:string){
  let promise=cache.get(url);
  if(!promise){
    promise=fetch(url).then(async r=>{
      if(!r.ok)throw new Error('无法载入矢量字体');
      const face=create(new Uint8Array(await r.arrayBuffer()) as Buffer);
      if(!('glyphForCodePoint' in face))throw new Error('无法读取矢量字体');
      return face;
    }).catch(e=>{cache.delete(url);throw e;});
    if(cache.size>=24)cache.delete(cache.keys().next().value!);
    cache.set(url,promise);
  }
  return promise;
}
function mathFace(name:string,italic:boolean,bold:boolean){
  for(const suffix of [bold&&italic?'BoldItalic':italic?'Italic':bold?'Bold':'Regular',italic?'Italic':'Regular','Regular','Italic']){
    const url=Object.entries(fontData).find(([key])=>key.endsWith('/'+name+'-'+suffix+'.woff2'))?.[1];
    if(url)return url;
  }
}
function subsetLookup(index:Record<string,string>,assets:Record<string,string>,family:string,weight:string){
  const byName=new Map(Object.entries(assets).map(([path,url])=>[path.slice(path.lastIndexOf('/')+1),url]));
  const ranges=Object.entries(index).flatMap(([subset,points])=>{
    const url=byName.get(family+'-'+subset.replace(/[\[\]]/g,'')+'-'+weight+'-normal.woff2');
    return !url?[]:points.split(',').map(item=>{
      const [a,b=a]=item.trim().slice(2).split('-');
      return {a:parseInt(a,16),b:parseInt(b,16),url};
    });
  });
  const lookups=new Map<number,string[]>();
  return async(cp:number)=>{
    let urls=lookups.get(cp);
    if(!urls){
      urls=ranges.filter(r=>r.a<=cp&&cp<=r.b).map(r=>r.url);
      lookups.set(cp,urls);
    }
    for(const url of urls){
      const font=await load(url);
      if(font.hasGlyphForCodePoint(cp))return font;
    }
  };
}
const sans=subsetLookup(unicode,files,'noto-sans-sc','wght');
const serif=subsetLookup(serifUnicode,serifFiles,'noto-serif-sc','400');
const serifBold=subsetLookup(serifUnicode,serifFiles,'noto-serif-sc','700');
let context:CanvasRenderingContext2D|undefined;
function measure(style:string,ch:string){
  if(!context){
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=1;
    context=canvas.getContext('2d')??undefined;
    if(!context)throw new Error('无法测量矢量字体');
  }
  context.font=style;
  return context.measureText(ch).width;
}
export async function outlineText(mark:Extract<Mark,{text:string}>,source:string,signal:AbortSignal,advance=measure){
  signal.throwIfAborted();
  const {text,size,x,y,italic,bold=false,family='KaTeX_Main,serif'}=mark;
  const face=/^KaTeX_\w+/.exec(family)?.[0]??(/mono/i.test(family)?'KaTeX_Typewriter':family.includes('sans-serif')?'KaTeX_SansSerif':'KaTeX_Main');
  const url=mathFace(face,italic,bold)??mathFace('KaTeX_Main',italic,bold)!;
  const main=await load(url);
  const bodyFace=!family.startsWith('KaTeX_')&&/(?:^|,)\s*serif\s*$/i.test(family)?(bold?serifBold:serif):undefined;
  const style=(italic?'italic ':'')+(bold?'bold ':'')+size+'px '+family;
  const paths:{d:string;matrix:PublicationAffine;expand:number}[]=[];
  let pen=0;
  for(const ch of text){
    signal.throwIfAborted();
    const cp=ch.codePointAt(0)!;
    if(!/[\s\u200b-\u200f\u2060\ufeff]/u.test(ch)){
      const primary=main.hasGlyphForCodePoint(cp)?main:await bodyFace?.(cp);
      const font=primary??await sans(cp);
      if(!font)throw new Error('矢量字体缺少字符 '+ch+' (U+'+cp.toString(16).toUpperCase()+'), 来源 '+source);
      const glyph=font.glyphForCodePoint(cp),k=size/font.unitsPerEm;
      const matrix:PublicationAffine=[k,0,0,-k,x+pen,y];
      // Only the variable sans fallback uses a thin default master.
      if(font!==main&&italic)matrix[2]=-k*Math.tan(11*Math.PI/180);
      paths.push({d:glyph.path.toSVG(),matrix,expand:primary?0:size*(bold?.058:.029)});
    }
    pen+=advance(style,ch);
  }
  return paths;
}
