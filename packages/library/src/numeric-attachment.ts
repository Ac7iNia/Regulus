import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {numericParameter,type ParameterPath} from './numeric-parameter.ts';
import {numericPaths} from './numeric-path.ts';
import {parameterAttachment} from './numeric-closest.ts';
import {implicitAttachment} from './numeric-implicit.ts';
import {productCharts,projectiveCharts} from './homogeneous-map.ts';
import {distinctClosest} from './numeric-projection.ts';

type Domain='projective'|'product';
const atlases=new WeakMap<GeometryValue,{kernel:KernelPort;domain:Domain;charts:ParameterPath[]}>();

// Use the same homogeneous polynomials as the expanded display, including
// the reciprocal charts. A later change in display range cannot move a point.
function atlas(value:GeometryValue,kernel:KernelPort,domain:Domain){
  const hit=atlases.get(value);
  if(hit?.kernel===kernel&&hit.domain===domain)return hit.charts;
  const m=value.parameterMap!,surface=value.kind==='surface';
  const polys=m.polynomials.length===3?[...m.polynomials,[{powers:[0,0] as const,coefficient:'1'}]]:m.polynomials;
  const patches=domain==='product'?productCharts(polys):projectiveCharts(polys,surface);
  const charts:ParameterPath[]=[];
  for(const {local} of patches){
    const parameterMap={...m,polynomials:local,realPlotRanges:surface?['-1','1','-1','1']:['-1','1']};
    const path=numericParameter({...value,parameterMap},kernel);
    if(path)charts.push(path);
  }
  atlases.set(value,{kernel,domain,charts});
  return charts;
}

// Worker-local numerical placement. It never returns exact coordinates,
// modifies the carrier, or treats a preview vertex as a construction.
export function locateAttachment(value:GeometryValue,start:number[],kernel:KernelPort,domain?:Domain):number[]|undefined{
  if(start.length!==3||!start.every(Number.isFinite))return;
  try{
    const locate=numericPaths.get(value)?.locate;
    let point:number[]|undefined;
    if(locate)point=locate(start);
    else if(domain&&value.parameterMap)
      point=distinctClosest(start,atlas(value,kernel,domain).map(p=>parameterAttachment(p,start)),1e-9);
    else{
      const path=numericParameter(value,kernel);
      point=path?parameterAttachment(path,start,value.surfaceSection):implicitAttachment(value,start,kernel);
    }
    if(point?.length===3&&point.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e8))return point;
  }catch{/* Unresolved domains or exhausted budgets leave the point unavailable. */}
}
