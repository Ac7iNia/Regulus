import {fraction,plus,type Rational} from '@projective3d/library';
import type {Dot} from './lineSpaceMath.ts';
import {sum,weights,pointAt} from './lineAtlas.ts';

export const specialModels={
  fiber:{title:'轴点与平面束',axes:['s','m','t'],labels:['轴上交点','过轴平面','束内位置']},
  section:{title:'轴点与截平面',axes:['u','v','s'],labels:['截点横坐标','截点纵坐标','轴上交点']},
  projection:{title:'半和与半差',axes:['a','b','t'],labels:['半和 (s+m)/2','半差 (s-m)/2','束内位置']}
} as const;
export type SpecialModel=keyof typeof specialModels;
export const generalModels={
  standard:{title:'标准坐标',axes:['x','y','t'],labels:['第一参数','第二参数','高度']},
  symmetric:{title:'对称矩阵',axes:['p','r','q'],labels:['t+x','y','t-x']}
} as const;
export const displayModels={...specialModels,...generalModels};
export type DisplayModel=keyof typeof displayModels;

// All chart geometry, including the hit proxies, must use the same linear map.
export function displayPoint(p:Dot,model?:DisplayModel):Dot{
  const {x,y,z}=p;
  if(model==='section')return {x:y,y:z,z:x};
  if(model==='projection')return {x:(x+y)/2,y:(x-y)/2,z};
  if(model==='symmetric')return {x:z+x,y,z:z-x};
  return p;
}
export function chartPoint(p:Dot,model?:DisplayModel):Dot{
  const {x,y,z}=p;
  if(model==='section')return {x:z,y:x,z:y};
  if(model==='projection')return {x:x+y,y:x-y,z};
  if(model==='symmetric')return {x:(x-z)/2,y,z:(x+z)/2};
  return p;
}
const shifts=['1','-1','1/2','-1/2','2','-2','1/3','-1/3'];
export const chartShift=(slot:number):string|undefined=>shifts[slot-8];
export function chartBasis(slot:number){
  if(chartShift(slot))return ['A₀','A′','B₀','B′'];
  return [...(slot&1?['A₁','A₀']:['A₀','A₁']),...(slot&2?['B₁','B₀']:['B₀','B₁'])];
}

// Typed coordinates stay rational through the inverse display map. Only
// cursor input is quantized, by the existing ComplexMember gesture path.
function readValue(text:string):Rational{
  const s=text.trim();
  if(s.length>96||!/^[-+]?(?:\d+\/\d+|\d*\.?\d+)$/.test(s))throw new Error('invalid parameter');
  const [n,d]=s.split('/');
  if(d!==undefined)return fraction(BigInt(n),BigInt(d));
  const places=n.includes('.')?n.length-n.indexOf('.')-1:0;
  return fraction(BigInt(n.replace('.','')),10n**BigInt(places));
}
const format=([n,d]:Rational)=>d===1n?String(n):n+'/'+d;
export function exactParameters(model:SpecialModel,values:string[]){
  if(values.length!==3)return;
  try{
    const v=values.map(readValue),[x,y,z]=v;
    const native=model==='section'?[z,x,y]:model==='projection'?[plus(x,y),plus(x,[-y[0],y[1]]),z]:v;
    return {display:v.map(format),member:native.map(format)};
  }catch{return;}
}

// Transient guides only. Vary exactly the unfixed display coordinates while
// hovering a construction, and never feed these samples back to the kernel.
export function sectionGuides(chart:readonly (readonly number[])[],model:SpecialModel,
  values:string[],fixed:readonly number[],extent:number){
  const parsed=exactParameters(model,values);
  if(!parsed)return [];
  const ranges=parsed.display.map((s,i)=>{
    const [n,d=1]=s.split('/').map(Number);
    if(fixed.includes(i))return [n/d];
    const count=fixed.length===1?4:10;
    return Array.from({length:count+1},(_,j)=>extent*(2*j/count-1));
  });
  return ranges[0].flatMap(x=>ranges[1].flatMap(y=>ranges[2].map(z=>{
    const point=chartPoint({x,y,z},model);
    return sum(chart,weights('special',pointAt(point)));
  }))).filter(p=>p.every(Number.isFinite));
}
