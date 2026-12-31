import type {Appearance,LineStyle} from '@projective3d/contracts';
import type {GgbTag} from './geogebraFile.ts';

// These numbers affect display only. Never use a sampled style expression
// as a construction input, and never pass arbitrary XML attributes through.
export function ggbDisplayNumber(value:string|undefined,low:number,high:number){
  if(!value||value.length>64||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(value))return;
  const n=Number(value);
  if(Number.isFinite(n)&&n>=low&&n<=high)return n;
}

export function ggbSwitch(value:string|undefined){
  if(value==='true'||value==='1')return true;
  if(value==='false'||value==='0')return false;
}

const strokes=new Set(['直线','射线','线段','向量','圆','圆锥曲线','隐式曲线','参数曲线','曲线']);
const surfaces=new Set(['平面','三角形','多边形','四面体','球','二次曲面','隐式曲面','参数曲面','曲面']);
const patterns=new Map<string,LineStyle>([['0','solid'],['10','dashed'],['15','dashed'],['20','dotted'],['30','dash-dot']]);
const shape=new Map<string,Appearance['pointShape']>([['0','disk'],['2','hollow'],['4','octahedron'],['10','disk']]);
// Match the CSS pixel radii in render/screen-size without importing Three into the worker.
const pointRadius=5.8,strokeDiameter=2.7;
const sizeFactor=(size:number)=>Math.min(3,Math.max(.4,size));

function sliderLocation(slider:Record<string,string>|undefined,screen?:Record<string,string>){
  if(!slider||!screen||!ggbSwitch(slider.absoluteScreenLocation))return;
  const width=ggbDisplayNumber(screen.width,1,1e5),height=ggbDisplayNumber(screen.height,1,1e5);
  const x=ggbDisplayNumber(slider.x,0,1e5),y=ggbDisplayNumber(slider.y,0,1e5);
  if(width&&height&&x!==undefined&&y!==undefined)return [Math.min(1,x/width),Math.min(1,y/height)] as const;
}

export function readGgbStyle(element:GgbTag|undefined,kind:string,screen?:Record<string,string>):Appearance|undefined{
  if(!element)return;
  const attrs=(name:string)=>element.children.find(t=>t.name===name)?.attrs;
  const show=attrs('show'),color=attrs('objColor'),offset=attrs('labelOffset');
  const visible=ggbSwitch(show?.object),labelVisible=ggbSwitch(show?.label);
  const x=ggbDisplayNumber(offset?.x,-1e5,1e5),y=ggbDisplayNumber(offset?.y,-1e5,1e5);
  const channels=['r','g','b'].map(c=>ggbDisplayNumber(color?.[c],0,255));
  const rgb=channels.every((n):n is number=>Number.isInteger(n))
    ?'#'+channels.map(n=>n.toString(16).padStart(2,'0')).join(''):undefined;
  const opacity=surfaces.has(kind)?ggbDisplayNumber(color?.alpha,0,1):undefined;
  const point=kind==='点',stroke=strokes.has(kind)?attrs('lineStyle'):undefined;
  const pointShape=point?shape.get(attrs('pointStyle')?.val??''):undefined;
  const lineStyle=patterns.get(stroke?.type??'');
  const size=ggbDisplayNumber(point?attrs('pointSize')?.val:stroke?.thickness,1,255);
  const sliderPosition=sliderLocation(attrs('slider'),screen);
  const appearance:Appearance={
    ...sliderPosition&&{sliderPosition},
    ...visible!==undefined&&{visible},...labelVisible!==undefined&&{labelVisible},
    ...x!==undefined&&y!==undefined&&{labelOffset:[x,y] as const},
    ...rgb&&{color:rgb},...opacity!==undefined&&{opacity},...pointShape&&{pointShape},...lineStyle&&{lineStyle},
    ...size!==undefined&&{size:sizeFactor(point?size/pointRadius:size/(2*strokeDiameter))}
  };
  return Object.keys(appearance).length?appearance:undefined;
}
