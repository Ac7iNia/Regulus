import {referenceSpans,type DisplayText} from './textReferences.ts';
import {formulaBox,type MathNode,type Mark,type Box} from './publishFormula.ts';
import {scaleBox,typesetFormula} from './formulaLayout.ts';
import {loadFormulaFonts,withFormulaFonts} from './formulaFonts.ts';
import {accentSvg,svgColor,svgText} from './publishSvg.ts';

type Span={content:string;bold?:boolean;italic?:boolean;math?:boolean;code?:boolean;refId?:string;refIds?:readonly string[]};
type Paragraph={spans:Span[];level?:number;display?:boolean};
const families={
  serif:'Georgia,Times New Roman,SimSun,Songti SC,serif',
  sans:'Segoe UI,Microsoft YaHei UI,PingFang SC,sans-serif',
  mono:'Consolas,monospace',math:'KaTeX_Main,serif'
};
type Font=keyof typeof families;
type Measure=(text:string,size:number,font:Font,bold:boolean,italic:boolean)=>number;
type Parse=(latex:string,size:number,display:boolean)=>MathNode|Box|undefined;

// Read a small presentation-only Markdown vocabulary. No source HTML, URL,
// CSS or MathML node is copied into an SVG or inserted into the document.
function inline(source:string,style:Partial<Span>={},depth=0):Span[]{
  if(depth>=3)return [{...style,content:source}];
  const spans:Span[]=[];
  const pattern=/\\([$*_\x60\\])|\$([^$\n]+)\$|\\\((.+?)\\\)|\x60([^\x60]+)\x60|(\*\*|__|\*)(.+?)\5/gu;
  let start=0;
  for(const match of source.matchAll(pattern)){
    if(match.index>start)spans.push({...style,content:source.slice(start,match.index)});
    const [,escape,math,mathParen,code,emphasis,body]=match;
    if(escape)spans.push({...style,content:escape});
    else if(math||mathParen)spans.push({...style,content:math??mathParen,math:true});
    else if(code)spans.push({...style,content:code,code:true});
    else spans.push(...inline(body,{...style,...(emphasis.length===2?{bold:true}:{italic:true})},depth+1));
    start=match.index+match[0].length;
  }
  if(start<source.length)spans.push({...style,content:source.slice(start)});
  return spans;
}
export function paragraphs(markdown:string){
  const blocks:Paragraph[]=[];
  const source=markdown.replace(/\r\n?/g,'\n').trim();
  function lines(text:string){
    if(!text)return;
    for(const line of text.split('\n')){
      const heading=/^(#{1,6})\s+(.+)$/.exec(line);
      if(heading)blocks.push({spans:inline(heading[2],{bold:true}),level:heading[1].length});
      else blocks.push({spans:inline(line.replace(/^(\s*)[-*+]\s+/,'$1• '))});
    }
  }
  let start=0;
  for(const m of source.matchAll(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g)){
    lines(source.slice(start,m.index).replace(/\n$/,''));
    blocks.push({display:true,spans:[{math:true,content:(m[1]??m[2]).trim()}]});
    start=m.index+m[0].length;
    if(source[start]==='\n')start++;
  }
  lines(source.slice(start));
  return blocks;
}
type Run={marks:Mark[];font:Font;bold:boolean;width:number;above:number;below:number;refId?:string;refIds?:readonly string[]};
type Line={runs:Run[];y:number;width:number;center:boolean};
export type ReferenceBox={readonly id:string;readonly x:number;readonly y:number;readonly width:number;readonly height:number};
export function layoutText(note:DisplayText,width:number,measure:Measure,parse:Parse){
  const padding=note.background?note.size*.4:0;
  const available=Math.max(1,width-2*padding);
  const lines:Line[]=[];
  let height=padding;
  for(const {spans,level,display} of paragraphs(note.markdown)){
    const size=note.size*(level?[1.7,1.4,1.2,1.1,1,1][level-1]:display?1.1:1);
    if(!spans.length){height+=size*.6;continue;}
    let runs:Run[]=[],lineWidth=0;
    function flush(){
      if(!runs.length)return;
      let above=size*.8,below=size*.2;
      for(const run of runs){above=Math.max(above,run.above);below=Math.max(below,run.below);}
      const advance=Math.max(size*note.lineHeight,above+below+size*.16);
      lines.push({runs,y:height+(advance-above-below)/2+above,width:lineWidth,center:!!display});
      height+=advance;runs=[];lineWidth=0;
    }
    function place(run:Run){
      if(lineWidth+run.width>available)flush();
      if(run.width>available){
        // Scale only a single overlong formula, preserving its proportions.
        const k=available/run.width;
        run={...run,...scaleBox(run,k),width:available};
      }
      runs.push(run);lineWidth+=run.width;
    }
    for(const span of spans.flatMap(s=>referenceSpans(s,note.fragments,note.refIds))){
      const font:Font=span.math?'math':span.code?'mono':note.family;
      const bold=note.bold||!!span.bold,italic=note.italic||!!span.italic;
      if(span.math){
        const box=formulaBox(span.content,parse(span.content,size,!!display),(text,px,slant)=>measure(text,px,font,bold,slant),size,true);
        place({...box,font,bold,...(span.refId&&{refId:span.refId}),...(span.refIds&&{refIds:span.refIds})});continue;
      }
      const textRun=(text:string,w:number):Run=>({font,bold,width:w,above:size*.8,below:size*.2,marks:[{text,x:0,y:0,size,italic}]});
      for(const word of span.content.match(/[A-Za-z0-9_]+(?:[.,'-][A-Za-z0-9_]+)*|\s+|.[，。！？：；、）】》]*/gu)??[]){
        const w=measure(word,size,font,bold,italic);
        if(!word.trim()&&(!lineWidth||lineWidth+w>available))continue;
        if(w>available&&word.length>1){
          for(const ch of word)place(textRun(ch,measure(ch,size,font,bold,italic)));
        }else place(textRun(word,w));
      }
    }
    flush();
  }
  height=Math.max(1,Math.ceil(height+padding));
  const ink=svgColor(note.color);
  const marks:Mark[]=[];
  const refBoxes:ReferenceBox[]=[];
  for(const line of lines){
    const spare=available-line.width;
    let x=padding+(line.center||note.align==='center'?spare/2:note.align==='right'?spare:0);
    for(const run of line.runs){
      for(const mark of run.marks){
        marks.push('text' in mark?{...mark,x:x+mark.x,y:line.y+mark.y,
          family:mark.family??families[run.font],bold:run.bold||mark.bold}:
          {...mark,points:mark.points.map(([u,v])=>[x+u,line.y+v])});
      }
      const ids=run.refIds??(run.refId?[run.refId]:undefined);
      if(ids?.length&&run.width>0){
        const top=Math.max(0,line.y-run.above);
        const boxHeight=Math.max(1,run.above+run.below);
        const slice=run.width/ids.length;
        ids.forEach((id,i)=>refBoxes.push({id,x:x+i*slice,y:top,width:slice,height:boxHeight}));
      }
      x+=run.width;
    }
  }
  const background=note.background&&svgColor(note.background);
  return {width,height,marks,ink,background,refBoxes,get svg(){
    const paper=background?'<rect width="'+width+'" height="'+height+'" fill="'+background+'"/>':'';
    const body=marks.map(mark=>{
      if('text' in mark){
        const style=(mark.bold?' font-weight="bold"':'')+(mark.italic?' font-style="italic"':'');
        return '<text x="'+mark.x+'" y="'+mark.y+'" font-family="'+svgText(mark.family!)+'" font-size="'+mark.size+'"'+style+'>'+svgText(mark.text)+'</text>';
      }
      if(mark.accent)return accentSvg(mark,0,0,ink);
      return '<polyline fill="none" stroke="'+ink+'" stroke-width="'+mark.weight+'" points="'+
        mark.points.map(([u,v])=>u+','+v).join(' ')+'"/>';
    }).join('');
    return paper+'<g fill="'+ink+'" stroke-linejoin="round" stroke-linecap="round" xml:space="preserve">'+body+'</g>';
  }};
}
export type TextLayout=ReturnType<typeof layoutText>;
export async function typesetter(){
  await loadFormulaFonts();
  await document.fonts.ready;
  const context=document.createElement('canvas').getContext('2d');
  if(!context)throw new Error('无法测量文字');
  const cache=new Map<string,number>();
  const measure:Measure=(text,size,font,bold,italic)=>{
    const style=(bold?'bold ':'')+(italic?'italic ':'')+size+'px '+families[font];
    const key=style+' '+text,known=cache.get(key);
    if(known!==undefined)return known;
    context.font=style;
    const width=context.measureText(text).width;
    cache.set(key,width);return width;
  };
  return (note:DisplayText,width:number)=>layoutText(note,width,measure,typesetFormula);
}

export function svgUri({width,height,svg}:TextLayout){
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'">'+withFormulaFonts(svg)+'</svg>');
}
