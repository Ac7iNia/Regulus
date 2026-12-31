import {withFormulaFonts} from './formulaFonts.ts';
import type {Mark} from './publishFormula.ts';

// Drawing names are arbitrary user text. Keep XML valid even for lone UTF-16
// surrogates and control characters read from third-party drawing files.
export function svgText(value:string){
  return value.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'�')
    .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'","&apos;");
}

export function svgColor(color:string){
  if(/^(?:#[\da-f]{3}|#[\da-f]{6}|white|black|none)$/i.test(color))return color;
  const rgb=/^rgb\([ \t]*([0-9]{1,3})[ \t]*,[ \t]*([0-9]{1,3})[ \t]*,[ \t]*([0-9]{1,3})[ \t]*\)$/i.exec(color);
  if(!rgb||rgb.slice(1).some(channel=>Number(channel)>255))throw new Error('导出颜色无效');
  return color;
}
export function accentSvg(rule:Extract<Mark,{points:number[][]}>,x:number,y:number,color:string){
  const [[a,b],[c,d]]=rule.points;
  const {paths,matrix}=rule.accent!;
  return '<svg x="'+(x+a)+'" y="'+(y+b)+'" width="'+(c-a)+'" height="'+(d-b)+'" overflow="hidden">'+
    '<g fill="'+svgColor(color)+'" transform="matrix('+matrix.join(' ')+')">'+
    paths.map(path=>'<path d="'+svgText(path)+'"/>').join('')+'</g></svg>';
}
export function svgFile(width:number,height:number,body:string){
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0))throw new Error('导出尺寸无效');
  return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+
    '" viewBox="0 0 '+width+' '+height+'">',withFormulaFonts(body),'</svg>'],{type:'image/svg+xml;charset=utf-8'});
}
export function downloadSvg(blob:Blob,name:string){
  const url=URL.createObjectURL(blob);
  try{
    const link=document.createElement('a');
    link.href=url;link.download=name;link.click();
  }finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
