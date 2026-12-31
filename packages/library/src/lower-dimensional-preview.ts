import type {ConstructionResult,Equation} from '@projective3d/contracts';
import {worldEquation} from './common-surface.ts';
import {centralQuadric} from './quadric-chart.ts';
import {boxRadius,clipLine,displayPosition,planeTrace} from './affine-trace.ts';
import {compare,negate} from './roots.ts';
import {realQuarticCut} from './quadric-levels.ts';
import {contour} from './contour.ts';

type Display=Pick<Extract<ConstructionResult,{status:'valid'}>,'display'|'displayReason'|'residualLine'|'sampledMap'>;

function realSection(e:Equation,radius:number,n:number):Display|undefined{
  const cut=realQuarticCut(worldEquation(e));
  if(!cut)return;
  if(!cut.length)return {display:null,displayReason:'当前仿射片内没有实点'};
  const point=lowerDimensionalPreview(cut,radius);
  if(point)return point;
  try{
    const sampledMap=cut[1].degree===1?planeTrace(cut,radius):contour(cut,radius,n);
    return sampledMap?{display:[],sampledMap}:{display:null,displayReason:'显示范围内没有可见线段'};
  }catch(error){
    return {display:null,displayReason:error instanceof Error?error.message:'当前区域未采到实截线'};
  }
}

// Call with original rational equations or a certified plane restriction,
// before displayEquation can round an algebraic frame. A real affine
// stratum says nothing about the dimension of the complex projective set.
export function lowerDimensionalPreview(equations:readonly Equation[],radius=4,curveResolution?:number):Display|undefined{
  try{
    // Only callers that support curve buffers on a surface should opt in.
    if(curveResolution&&equations.length===1&&equations[0].degree===4)
      return realSection(equations[0],radius,curveResolution);
    if(!equations.some(e=>e.degree===2))return;
    const chart=centralQuadric(equations.map(worldEquation));
    if(!chart)return;
    const {axes,constant,center,free}=chart;
    if(!axes.length||axes.some(a=>a.weight[0]*axes[0].weight[0]<0n))return;
    if(constant[0]){
      if(constant[0]*axes[0].weight[0]>0n)return {display:null,displayReason:'当前仿射片内没有实点'};
      return;
    }
    const r=boxRadius(radius);
    if(!free.length){
      if(center.some(x=>compare(x,r)>0n||compare(x,negate(r))<0n))
        return {display:null,displayReason:'孤立实点位于显示范围外'};
      return {display:[displayPosition(center)]};
    }
    // Plane cuts with a double line are already drawn by previewSupport.
    if(free.length===1&&equations.length===1){
      const line=clipLine(center,free[0],r);
      return line?{display:[],residualLine:line}:{display:null,displayReason:'显示范围内没有可见线段'};
    }
  }catch{/* A failed exact chart does not certify a dimension or emptiness. */}
}
