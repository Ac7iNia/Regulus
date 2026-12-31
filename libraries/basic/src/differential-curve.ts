import type {DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {displayVertices,numeric,numericParameter,output} from '@projective3d/library';
import {add,cross,dot,norm,sub,unit} from './numeric-vector.ts';
import {geodesicJet} from './riemannian/flow-path.ts';
import {affineJets,directionalJet,polynomialJet} from './dg-curve-jet.ts';
import {implicitCurveJet} from './dg-curve-implicit.ts';
import {integrateScale} from './dg-curve-arc.ts';

export type CurveFrame={
  point:Vec;tangent:Vec;normal?:Vec;binormal?:Vec;curvature?:number;torsion?:number;parameter?:number;reason?:string;
};
export type CurveJet={point:Vec;d1:Vec;d2:Vec;d3:Vec};
export type Chart={
  lo:number;hi:number;
  map(t:number):Vec;
  jet(t:number):CurveJet;
  clear(a:number,b:number):boolean;
  angle?(p:Vec):number;
};

const vec=(x:readonly number[]):Vec=>[x[0],x[1],x[2]];
const axis=(i:number):Vec=>i===0?[1,0,0]:i===1?[0,1,0]:[0,0,1];
const notOnCurve='所选点与实曲线的位置不符, 请使用曲线上点或指定参数';
function finitePoint(value:GeometryValue,kernel:KernelPort){
  if(value.kind!=='point')throw new Error('请选择曲线上的有限实点');
  const r=output(kernel,value);
  if(r.status!=='valid'||!r.display?.[0]?.every(Number.isFinite))throw new Error('请选择曲线上的有限实点');
  return r.display[0];
}

function circleChart(source:GeometryValue,kernel:KernelPort):Chart{
  const r=output(kernel,source);
  if(r.status!=='valid'||!r.circle||!(r.circle.radius>0))throw new Error('需要半径为正的有限实圆');
  const {radius,center,normal}=r.circle,n=unit(normal);
  const k=n.map(Math.abs).indexOf(Math.min(...n.map(Math.abs)));
  const u=unit(add(axis(k),n,-n[k])),v=cross(n,u);
  const radial=(t:number)=>add(add([0,0,0],u,radius*Math.cos(t)),v,radius*Math.sin(t));
  const tangent=(t:number)=>add(add([0,0,0],u,-radius*Math.sin(t)),v,radius*Math.cos(t));
  return {lo:0,hi:2*Math.PI,map:t=>add(center,radial(t)),clear:()=>true,
    angle(p){
      const d=sub(p,center),t=Math.atan2(dot(d,v),dot(d,u));
      if(norm(sub(d,radial(t)))>128*Number.EPSILON*(radius+norm(center)))throw new Error(notOnCurve);
      return t<0?t+2*Math.PI:t;
    },
    jet(t){
      const x=radial(t),y=tangent(t);
      return {point:add(center,x),d1:y,d2:sub([0,0,0],x),d3:sub([0,0,0],y)};
    }};
}

// Rational charts from numericParameter already include the exact change
// of basis to world coordinates. With nonrational vertices apply the same
// change to the jets first, then divide by the sum of the four weights.
function makeChart(source:GeometryValue,kernel:KernelPort):Chart{
  if(source.kind==='circle')return circleChart(source,kernel);
  const path=numericParameter(source,kernel);
  if(!path||path.ranges.length!==2||source.tracedCurve)
    throw new Error('请使用有单参数表达式的实曲线或圆');
  const [lo,hi]=path.ranges;
  const frame=!path.components&&source.parameterMap?.frame?displayVertices(source.parameterMap.frame,kernel):undefined;
  const polys=(path.components??source.parameterMap?.polynomials)?.map(p=>
    p.map(t=>({powers:t.powers,coefficient:numeric(t.coefficient)})));
  const map=(t:number)=>vec(path.map(t,0));
  return {lo,hi,map,clear:(a,b)=>path.continuous?.([a],[b])??true,
    jet(t){
      if(polys){
        const raw=polys.map(p=>polynomialJet(p,[[t,1,0,0]]));
        const jets=raw.length===4?affineJets(raw,frame):raw;
        const col=(i:number):Vec=>[jets[0][i],jets[1][i],jets[2][i]];
        return {point:col(0),d1:col(1),d2:col(2),d3:col(3)};
      }
      const j=geodesicJet(source,t)??directionalJet(source,[t],[1]);
      if(!j)throw new Error('此曲线缺少可求导的参数表达式');
      return {point:vec(j.point),d1:vec(j.d1),d2:vec(j.d2),d3:vec(j.d3)};
    }};
}
const charts=new WeakMap<GeometryValue,{kernel:KernelPort;chart:Chart;reverse?:Chart}>();
function getCharts(source:GeometryValue,kernel:KernelPort){
  const saved=charts.get(source);
  if(saved?.kernel===kernel)return saved;
  const chart=makeChart(source,kernel);
  const m=source.parameterMap;
  const reverse=source.cubic&&m?makeChart({...source,parameterMap:{...m,polynomials:
    m.polynomials.map(p=>p.map(term=>({...term,powers:[3-term.powers[0],0]}))) }},kernel):undefined;
  const result={kernel,chart,reverse};
  charts.set(source,result);return result;
}

function frenet({point,d1,d2,d3}:CurveJet,parameter?:number):CurveFrame{
  const speed=norm(d1);
  if(!(speed>0)||![...point,speed,...d2,...d3].every(Number.isFinite))
    throw new Error('曲线在此处不正则或导数超出数值范围, 无法确定单位切向量');
  const tangent=unit(d1),w=cross(tangent,d2),bend=norm(w);
  const basic={point,parameter,tangent};
  if(!bend)return {...basic,curvature:0,reason:'曲率为零, 此处没有唯一的主法向量, 副法向量和挠率'};
  const curvature=bend/speed/speed;
  if(bend<=128*Number.EPSILON*norm(d2)||!(curvature>0&&Number.isFinite(curvature)))
    return {...basic,reason:'法向加速度过小或曲率超出数值范围, 无法稳定确定标架'};
  const binormal=unit(w),normal=unit(cross(binormal,tangent));
  const torsion=dot(binormal,d3)/bend/speed;
  return {...basic,normal,binormal,curvature,...(Number.isFinite(torsion)?{torsion}:{reason:'挠率超出数值范围'})};
}

function local(c:Chart,t:number,reverse:boolean){
  if(!Number.isFinite(t)||t<c.lo||t>c.hi)throw new Error('参数不在曲线的区间内');
  if(!c.clear(t,t)||!c.map(t).every(Number.isFinite))throw new Error('曲线在该参数处无定义或位于无穷远');
  const j=c.jet(t);
  const dt=128*Number.EPSILON*Math.abs(t);
  if(norm(j.d1)<=dt*norm(j.d2))throw new Error('切向量为零或在当前精度下无法确定');
  // In the second chart the coordinate is s = 1/t. Reverse its orientation
  // so the chart switch does not flip the tangent or the binormal.
  if(!reverse)return frenet(j,t);
  return frenet({...j,d1:sub([0,0,0],j.d1),d3:sub([0,0,0],j.d3)},t?1/t:undefined);
}

type Seed={t:number;point:Vec};
const seeds=new WeakMap<Chart,Seed[]>();
// A point may be incident to several branches. Seed from the actual
// mapping, refine each separated minimum and check all three coordinates.
// This is a local numerical inversion, not certification of incidence.
function matches(c:Chart,target:Vec){
  if(c.angle)return [c.angle(target)];
  let cached=seeds.get(c);
  if(!cached){
    cached=Array.from({length:129},(_,i)=>{
      const t=i===128?c.hi:c.lo+(c.hi-c.lo)*i/128;
      return {t,point:c.map(t)};
    });
    seeds.set(c,cached);
  }
  const step=(c.hi-c.lo)/128,values=cached.map(({point})=>norm(sub(point,target)));
  const candidates=cached.filter((_,i)=>Number.isFinite(values[i])&&
    !(values[i]>values[i-1]||values[i]>values[i+1])).sort((a,b)=>norm(sub(a.point,target))-norm(sub(b.point,target))).slice(0,16);
  const found:number[]=[];
  // Probe both sides as well: the nearest coarse seed can be a stationary
  // point at which Newton's correction is undefined.
  for(const {t:seed} of candidates)for(const start of [seed,seed-step/2,seed+step/2]){
    if(start<c.lo||start>c.hi)continue;
    let t=start;
    for(let k=0;k<48;k++){
      const delta=sub(target,c.map(t)),gap=norm(delta);
      if(gap===0){found.push(t);break;}
      let v:Vec;
      try{v=c.jet(t).d1;}catch{break;}
      const speed=norm(v),offset=dot(delta,v)/speed/speed;
      const uncertainty=128*Number.EPSILON*(norm(target)+speed*(Math.abs(t)+step));
      if(gap<=uncertainty&&Math.abs(offset)<=128*Number.EPSILON*(Math.abs(t)+step)){
        found.push(t);break;
      }
      if(!Number.isFinite(offset))break;
      let next=t;
      for(let scale=1;scale>=1/256;scale/=2){
        const trial=Math.max(c.lo,Math.min(c.hi,t+scale*offset));
        if(trial!==t&&c.clear(t,trial)&&norm(sub(target,c.map(trial)))<gap){next=trial;break;}
      }
      if(next===t)break;
      t=next;
    }
  }
  return found.filter((t,i)=>found.slice(0,i).every(s=>Math.abs(t-s)>512*Number.EPSILON*(Math.abs(t)+step)));
}

function aligned(a:CurveFrame,b:CurveFrame){
  const same=(x?:number,y?:number)=>x===undefined||y===undefined?x===y:
    Math.abs(x-y)<=Math.sqrt(Number.EPSILON)*Math.max(1,Math.abs(x),Math.abs(y));
  return same(norm(sub(a.tangent,b.tangent)),0)&&same(a.curvature,b.curvature)&&same(a.torsion,b.torsion)&&
    (!a.normal||!b.normal||same(norm(sub(a.normal,b.normal)),0));
}

export function curveFrame(source:GeometryValue,at:GeometryValue|number,kernel:KernelPort):CurveFrame{
  if(typeof at!=='number'&&!source.parameterMap&&(source.conic||source.equations?.length===2))
    return frenet(implicitCurveJet(source,finitePoint(at,kernel),kernel,at.approximate));
  const {chart,reverse}=getCharts(source,kernel);
  if(typeof at==='number'){
    if(reverse&&Number.isFinite(at)&&Math.abs(at)>1)return local(reverse,1/at,true);
    return local(chart,at,false);
  }
  const point=finitePoint(at,kernel);
  const frames=matches(chart,point).map(t=>local(chart,t,false));
  if(reverse)frames.push(...matches(reverse,point).map(t=>local(reverse,t,true)));
  if(!frames.length)throw new Error(notOnCurve);
  if(frames.some(f=>!aligned(f,frames[0])))throw new Error('这里有多条分支, 请用曲线参数指定要研究的分支');
  // The geometric frame may agree at two coincident ends of a periodic
  // path. Do not report either coordinate as the unique inverse.
  if(frames.length>1&&!reverse)return {...frames[0],parameter:undefined};
  return frames[0];
}

export function arcScale(source:GeometryValue,divisions:number,kernel:KernelPort){
  if(source.cubic)throw new Error('扭三次曲线经过无穷远点, 请指定有限连续的参数曲线段');
  if(!Number.isInteger(divisions)||divisions<1||divisions>256)throw new Error('弧长等分数应为 1 到 256 之间的整数');
  return integrateScale(getCharts(source,kernel).chart,divisions);
}
