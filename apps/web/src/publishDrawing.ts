import type {Mark} from './publishFormula';
import type {PublicationFrame} from '@projective3d/render';
import {accentSvg,svgColor,svgFile,svgText} from './publishSvg.ts';
import {encodePng,type DrawingWindow,type ExportImage} from './publicationSettings.ts';
import {pageSvg,type PreparedPage} from './publishPage.ts';

type Labels=readonly {color:string;marks:readonly Mark[]}[];
function number(value:number){
  if(!Number.isFinite(value))throw new Error('导出坐标无效');
  return String(value);
}
function vectorLabel(mark:Mark,color:string,halo:boolean,fontSize:number){
  if('text' in mark){
    if(!(mark.size>0))throw new Error('导出字号无效');
    const line=halo?' stroke="white" stroke-width="'+number(mark.size*.14)+'" paint-order="stroke"':'';
    return '<text x="'+number(mark.x)+'" y="'+number(mark.y)+'" fill="'+color+'" font-size="'+number(mark.size)+
      '"'+(mark.family?' font-family="'+svgText(mark.family)+'"':'')+(mark.bold?' font-weight="bold"':'')+
      (mark.italic?' font-style="italic"':'')+line+'>'+svgText(mark.text)+'</text>';
  }
  if(mark.accent)return accentSvg(mark,0,0,color);
  if(mark.points.length<2||!(mark.weight>0))throw new Error('导出笔画无效');
  const points=mark.points.map(([x,y])=>number(x)+','+number(y)).join(' ');
  const rule=(stroke:string,weight:number)=>'<polyline points="'+points+'" fill="none" stroke="'+stroke+
    '" stroke-width="'+number(weight)+'"/>';
  return (halo?rule('white',mark.weight+fontSize*.14):'')+rule(color,mark.weight);
}
export function embeddedPng(canvas:HTMLCanvasElement){
  return encodePng(canvas).then(blob=>new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=reader.onabort=()=>reject(new Error('无法嵌入绘图位图'));
    reader.readAsDataURL(blob);
  }));
}

type Layer=string|{ink:NonNullable<PublicationFrame['ink']>;transparent:boolean};
function linework({ink,transparent}:Exclude<Layer,string>,scale:number){
  const background=transparent?'':'<rect width="100%" height="100%" fill="white"/>';
  const paths=ink.map(({color,paths,stroke,opacity=1,dash,wire},id)=>{
    if(!paths.length||paths.some(poly=>poly.length<(stroke?2:3)))throw new Error('导出轮廓无效');
    const d=paths.map(poly=>'M'+poly.map(([x,y])=>number(x)+','+number(y)).join('L')+(stroke?'':'Z')).join('');
    const tint=svgColor(color),alpha=number(opacity);
    if(stroke)return '<path fill="none" stroke="'+tint+'" stroke-width="'+number(stroke)+'" stroke-opacity="'+alpha+
      '" stroke-linecap="round" stroke-linejoin="round"'+(dash?' stroke-dasharray="'+dash.split(' ').map(v=>number(+v)).join(' ')+'"':'')+' d="'+d+'"/>';
    if(wire){
      const step=number(Math.max(4,22/wire)),half=number(+step/2);
      return '<defs><pattern id="net'+id+'" width="'+step+'" height="'+step+'" patternUnits="userSpaceOnUse"><path fill="none" stroke="'+tint+
        '" stroke-width="1" d="M0 '+half+'H'+step+'M'+half+' 0V'+step+'"/></pattern></defs>'+
        '<path fill="url(#net'+id+')" fill-opacity="'+alpha+'" d="'+d+'"/>';
    }
    return '<path fill="'+tint+'"'+(opacity<1?' fill-opacity="'+alpha+'"':'')+' d="'+d+'"/>';
  });
  return background+'<g transform="scale('+number(scale)+')">'+paths.join('')+'</g>';
}

// Never mix vector strokes into a depth-tested raster. Label marks share
// the exact offsets, font metrics and projected anchors of PNG output.
export function drawingSvg(width:number,height:number,scale:number,layer:Layer,labels:Labels,
  fontSize:number,halo:boolean,page?:PreparedPage,transparent=false,drawing?:DrawingWindow,background='white'):ExportImage{
  if(!Number.isSafeInteger(scale)||scale<1||!Number.isFinite(fontSize)||fontSize<=0)throw new Error('导出倍率或字号无效');
  // Check the PNG signature and the mandatory first IHDR chunk, not just
  // the declared data URL media type.
  if(typeof layer==='string'&&((layer.length-'data:image/png;base64,'.length)%4!==0||
    !/^data:image\/png;base64,iVBORw0KGgoAAAANSUhEU[a-zA-Z0-9+/]+={0,2}$/.test(layer)))throw new Error('需要嵌入 PNG 图像');
  const w=drawing?drawing.crop.width*scale:width,h=drawing?drawing.crop.height*scale:height;
  const base=typeof layer==='string'?'<image width="'+number(w)+'" height="'+number(h)+'" href="'+layer+'"/>':linework(layer,scale);
  const text=labels.map(label=>{
    const color=svgColor(label.color);
    return label.marks.map(mark=>vectorLabel(mark,color,halo,fontSize)).join('');
  }).join('');
  const overlay=text?'<g transform="scale('+number(scale)+')" font-family="KaTeX_Main,serif" '+
    'stroke-linecap="round" stroke-linejoin="round" xml:space="preserve">'+text+'</g>':'';
  const layers=typeof layer==='string'?text?'位图 + 矢量标签':'嵌入位图':'矢量线稿';
  let scene=base+overlay;
  if(drawing){
    // Clip first to the source camera, then to the output rectangle. Both
    // clips travel with the figure when it is placed beside page text.
    const {x,y,zoom}=drawing;
    const fill=transparent?'':'<rect width="100%" height="100%" fill="'+svgColor(background)+'"/>';
    scene='<svg width="'+number(width)+'" height="'+number(height)+'" overflow="hidden">'+fill+
      '<g transform="translate('+number(x*scale)+' '+number(y*scale)+') scale('+number(zoom)+')">'+
      '<svg width="'+number(w)+'" height="'+number(h)+'" overflow="hidden">'+scene+'</svg></g></svg>';
  }
  const body=page?pageSvg(page,width,height,scale,transparent,scene):scene;
  return {blob:svgFile(width,height,body),width,height,layers:layers+(page?' + 矢量文本':'')};
}
