import type {PlaneGpuFrame,PlaneGpuPrimitive} from './planeGpu.ts';
import {graphiteInk} from './drawingInk.ts';
import type {LineStyle} from '@projective3d/contracts';

export type XY=readonly [number,number];
export type Wire=Extract<PlaneGpuPrimitive,{kind:'fill'}>['wire'];
type Paint={color:string;alpha:number};
type Strip=Paint&{path:readonly XY[];width:number;style?:LineStyle};
type Face=Paint&{path:readonly XY[];wire?:Wire};
type Marker=Paint&{x:number;y:number;r:number;hollow:boolean};
export type Layer={fills:Face[];lines:Strip[];dots:Marker[];facets:Face[];edges:number;count:number};
function check(test:boolean){
  if(!test)throw new Error('无法完整绘制平面图元');
}
const finite=(x:number)=>Math.abs(x)<1e7;
const same=(a:XY,b:XY)=>a[0]===b[0]&&a[1]===b[1];
// Only the absolute commands emitted by the shared plane projection are
// accepted. Silently discarding an unfamiliar command would hide SVG ink.
export function planePath(d:string){
  const paths:XY[][]=[];
  const number=/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
  let i=0,line:XY[]=[];
  function skip(){
    while(i<d.length&&(d[i]===','||d.charCodeAt(i)<=32))i++;
  }
  function coord(){
    skip();number.lastIndex=i;
    const m=number.exec(d);
    if(!m)throw new Error('平面坐标无效');
    i=number.lastIndex;
    const x=Number(m[0]);check(finite(x));return x;
  }
  while(i<d.length){
    skip();if(i===d.length)break;
    const cmd=d[i++];
    if(cmd==='M'){line=[[coord(),coord()]];paths.push(line);continue;}
    const a=line.at(-1);
    if(!a)throw new Error('平面路径缺少起点');
    if(cmd==='L')line.push([coord(),coord()]);
    else if(cmd==='H')line.push([coord(),a[1]]);
    else if(cmd==='V')line.push([a[0],coord()]);
    else if(cmd==='Z')line.push(line[0]);
    else throw new Error('未知平面路径指令');
  }
  return paths;
}

function circle(x:number,y:number,r:number){
  // Chord sagitta below 0.1 CSS px. Preserve the positive SVG dash direction.
  const n=Math.max(24,Math.ceil(Math.PI*Math.sqrt(5*r)));
  const points:XY[]=[];
  for(let i=0;i<n;i++){
    const t=2*Math.PI*i/n;
    points.push([x+r*Math.cos(t),y+r*Math.sin(t)]);
  }
  points.push(points[0]);
  return points;
}

export function planeProjection(){
  let cache=new Map<string,XY[][]>();
  return ({dark,items}:PlaneGpuFrame):Layer=>{
    const next=new Map<string,XY[][]>();
    function paths(d:string){
      const result=next.get(d)??cache.get(d)??planePath(d);
      next.set(d,result);return result;
    }
    const layer:Layer={fills:[],lines:[],dots:[],facets:[],edges:0,count:0};
    function ink(color:string,apply=true){
      check(/^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color));
      return apply&&dark?graphiteInk(color):color;
    }
    for(const p of items){
      const alpha=p.opacity??1;
      check(alpha>=0&&alpha<=1);
      if(p.kind==='fill'||p.kind==='polygon'){
        const wire=p.wire,color=ink(p.color,!!wire);
        if(wire)check(finite(wire.x)&&finite(wire.y)&&finite(wire.spacing)&&wire.spacing>0);
        // Faces and clipped map triangles are convex. Disjoint triangle
        // subpaths keep separate fans, including after clipping.
        for(const points of p.kind==='fill'?paths(p.d):[p.points]){
          if(points.length<3)continue;
          const path=same(points[0],points.at(-1)!)?points.slice(0,-1):points;
          if(path.length<3)continue;
          if(p.kind==='polygon')for(const [x,y] of path)check(finite(x)&&finite(y));
          layer.fills.push({color,alpha,path,wire});
        }
      }else if(p.kind==='path'||p.kind==='circle'){
        check(finite(p.width)&&p.width>0);
        if(p.kind==='circle')check(finite(p.x)&&finite(p.y)&&finite(p.r)&&p.r>0);
        const color=ink(p.color);
        for(const path of p.kind==='path'?paths(p.d):[circle(p.x,p.y,p.r)]){
          if(path.length<2)continue;
          layer.lines.push({path,color,alpha,width:p.width,style:p.lineStyle});
          layer.edges+=path.length-1;
        }
      }else if(p.kind==='point'){
        const {x,y,r}=p;
        check(finite(x)&&finite(y)&&finite(r)&&r>0);
        if(p.shape==='octahedron'){
          check(!!p.facets?.length);
          for(const {color,path} of p.facets!){
            check(path.length===3&&path.every(([x,y])=>finite(x)&&finite(y)));
            layer.facets.push({color:ink(color),alpha,path});
          }
        }else{
          const hollow=p.shape==='hollow';
          layer.dots.push({color:ink(p.color),x,y,r,alpha,hollow});
          layer.count+=hollow?1:2;
        }
      }else throw new Error('未知平面图元');
    }
    cache=next;
    return layer;
  };
}
