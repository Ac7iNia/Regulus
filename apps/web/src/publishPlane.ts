import {svgColor,svgFile,svgText} from './publishSvg.ts';
import {pageSvg,type PreparedPage} from './publishPage.ts';

// Copy only the drawing primitives the plane renderer emits. Reuse the final
// projected coordinates, current z-order and clipping, without exporting DOM
// event targets, selection styling, arbitrary CSS or resource references.
const allowed=new Set(['defs','pattern','rect','g','polygon','path','circle','text']);
const numeric=['x','y','cx','cy','r','width','height','stroke-width'] as const;
const decimal=/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
// The plane renderer emits absolute moves, straight edges, grid lines and
// closed polygons. Scan numbers in place, including exponent notation.
function checkGeometry(value:string,polygon:boolean){
  let offset=0,pairs=0,open=false;
  const space=()=>{
    const first=offset;
    while(offset<value.length&&/[ \n\r\t]/.test(value[offset]))offset++;
    return offset!==first;
  };
  const read=()=>{
    space();
    decimal.lastIndex=offset;
    const token=decimal.exec(value);
    if(!token||!Number.isFinite(Number(token[0])))throw new Error('平面视图路径无效');
    offset=decimal.lastIndex;
  };
  space();
  while(offset<value.length){
    const command=polygon?'L':value[offset++];
    if(!polygon){
      if(command==='M')open=true;
      else if(!open||!'LHVZ'.includes(command))throw new Error('平面视图路径无效');
      if(command==='Z'){open=false;space();continue;}
    }
    read();
    if(command==='L'||command==='M'){
      const separated=space();
      if(value[offset]===',')offset++;
      else if(!separated)throw new Error('平面视图路径无效');
      read();pairs++;
    }
    if(!space()&&polygon&&offset<value.length)throw new Error('平面视图路径无效');
  }
  if(polygon&&pairs<3)throw new Error('平面视图路径无效');
}
type Grid=Map<string,string>;
type Layers={axes:boolean;plane:boolean;labels:boolean};
type Attributes=Record<string,string>;
export type PlanePrimitive={tag:string;attrs:Attributes;children:PlanePrimitive[];text?:string;objectId?:string;
  label?:{marks:import('./publishFormula.ts').Mark[];x:number;y:number;color:string;size:number;text?:string;direction?:string}};
export const planeLabels=new WeakMap<Element,NonNullable<PlanePrimitive['label']>&{text:string}>();
export function planePrimitives(element:Element,layers?:Layers,grid:Grid=new Map()):PlanePrimitive[]{
  return Array.from(element.children).flatMap(child=>{
    const layer=child.getAttribute('data-publication');
    if(layer==='axes'||layer==='plane'||layer==='labels'){
      if(layers?!layers[layer]:child.getAttribute('display')==='none')return [];
    }
    const primitive=draw(child,grid,layers);
    return primitive?[primitive]:[];
  });
}
function draw(element:Element,grid:Grid,layers?:Layers):PlanePrimitive|undefined{
  const tag=element.localName;
  const get=(key:string)=>element.getAttribute(key);
  if(!allowed.has(tag)||get('data-guide')!==null||get('stroke')==='transparent')return;
  const attrs:Attributes={};
  for(const key of numeric){
    if(tag==='text'&&key==='stroke-width')continue;
    const value=get(key);
    if(value===null)continue;
    const percent=tag==='rect'&&(key==='width'||key==='height')&&value==='100%';
    if(!percent&&(!value.trim()||!Number.isFinite(Number(value))||
      (key==='r'||key==='width'||key==='height'||key==='stroke-width')&&Number(value)<0))
      throw new Error('平面视图坐标无效');
    attrs[key]=percent?value:String(Number(value));
  }
  for(const key of ['d','points']){
    const value=get(key);
    if(value===null)continue;
    checkGeometry(value,key==='points');
    attrs[key]=value;
  }
  for(const key of ['fill','stroke']){
    if(tag==='text'&&key==='stroke')continue;
    const value=get(key);
    if(value===null)continue;
    const url=['rect','polygon','path'].includes(tag)&&key==='fill'&&/^url\(#(.+)\)$/.exec(value);
    const pattern=url&&grid.get(url[1]);
    attrs[key]=pattern?'url(#'+pattern+')':svgColor(value);
  }
  if(tag==='pattern'){
    const id=get('id');
    if(!id||grid.has(id))throw new Error('平面网格标识无效');
    const name=grid.size?'grid'+grid.size:'grid';
    grid.set(id,name);
    attrs.id=name;attrs.patternUnits='userSpaceOnUse';
  }
  if(tag==='path'||tag==='circle'||tag==='polygon'){
    if(get('stroke-linecap')==='round')attrs['stroke-linecap']=attrs['stroke-linejoin']='round';
    const dash=get('stroke-dasharray');
    if(dash!==null){
      const lengths=dash.trim().split(/\s+/).map(Number);
      if(![2,4].includes(lengths.length)||lengths.some(n=>!Number.isFinite(n)||n<0)||!lengths.some(n=>n>0))
        throw new Error('平面视图线型无效');
      attrs['stroke-dasharray']=lengths.join(' ');
    }
  }
  if(tag==='polygon'||tag==='path'){
    const opacity=get('fill-opacity');
    if(opacity!==null&&Number(opacity)>=0&&Number(opacity)<=1)attrs['fill-opacity']=String(Number(opacity));
  }
  if(tag==='text'){
    const family=get('font-family')??'',size=Number(get('font-size'));
    attrs['font-family']=/^KaTeX_\w+$/.test(family)?family:'serif';
    attrs['font-style']=get('font-style')==='normal'?'normal':'italic';
    if(get('font-weight')==='bold')attrs['font-weight']='bold';
    attrs['font-size']=String(size>0&&size<256?size:18);
    return {tag,attrs,children:[],text:element.textContent??''};
  }
  const label=planeLabels.get(element);
  return {tag,attrs,objectId:get('data-object')??undefined,children:label?[]:planePrimitives(element,layers,grid),
    label:label&&{...label,direction:get('data-direction')??undefined}};
}

// Compatibility writer for callers of the old SVG-only API.
function legacy({tag,attrs,children,text}:PlanePrimitive):string{
  let attributes=Object.entries(attrs).map(([k,v])=>' '+k+'="'+v+'"').join('');
  if(tag==='text')attributes+=' paint-order="stroke" stroke="white" stroke-opacity=".9" stroke-width="3.5" stroke-linejoin="round"';
  return '<'+tag+attributes+'>'+(text===undefined?children.map(legacy).join(''):svgText(text))+'</'+tag+'>';
}
// Rasterization uses the same allowlist as the vector page. Labels are
// composed separately, keeping the mixed SVG's lettering as vectors.
export function planeRasterSvg(element:Element,layers:Layers,width:number,height:number,
  crop:{left:number;top:number;width:number;height:number},scale:number,transparent:boolean){
  const nodes=planePrimitives(element,{...layers,labels:false});
  const background=transparent?'':'<rect width="100%" height="100%" fill="white"/>';
  // Preserve the source viewport for percentage-sized grid rectangles.
  const layer='<svg x="'+(-crop.left*scale)+'" y="'+(-crop.top*scale)+'" width="'+width*scale+
    '" height="'+height*scale+'" viewBox="0 0 '+width+' '+height+'">'+nodes.map(legacy).join('')+'</svg>';
  return svgFile(crop.width*scale,crop.height*scale,background+layer);
}
export function planeSvg(svg:SVGSVGElement,width:number,height:number,page?:PreparedPage){
  const drawing='<rect width="100%" height="100%" fill="white"/>'+planePrimitives(svg).map(legacy).join('');
  return svgFile(width,height,page?pageSvg(page,width,height,1,false,drawing):drawing);
}
