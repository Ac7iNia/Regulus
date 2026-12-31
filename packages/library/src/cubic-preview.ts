import type {ConstructionDefinition,ConstructionResult,GeometryValue,ParameterTerm,TwistedCubicValue} from '@projective3d/contracts';
import {fraction} from './polynomial.ts';
import {encode} from './roots.ts';
import {surfaceResolution} from './sampling.ts';
import {cubicLocator,sampleProjectiveCubic} from './rational-cubic.ts';
import {numericPaths} from './numeric-path.ts';

const terms=(entries:string[])=>Array.from({length:4},(_,i):ParameterTerm[]=>
  entries.slice(4*i,4*i+4).flatMap((coefficient,j)=>coefficient==='0'?[]:[{powers:[j,0],coefficient}]));

// Express the floating display approximation as a decimal rational for the
// shared sampler. These terms are never attached to the exact parameter map.
function displayCoefficient(n:number){
  if(!n)return '0';
  const [digits,exponent]=n.toExponential(16).split('e');
  const shift=Number(exponent)-16;
  return encode(fraction(BigInt(digits.replace('.',''))*10n**BigInt(Math.max(0,shift)),10n**BigInt(Math.max(0,-shift))));
}
function rationalEntries(cubic:TwistedCubicValue){
  const entries=cubic.entries.map(z=>{
    const [re,im]=typeof z==='string'?[z,'0']:z;
    return im==='0'&&/^-?\d+(?:\/\d+)?$/.test(re)?re:undefined;
  });
  return entries.every((v):v is string=>v!==undefined)?entries:undefined;
}

const locators=new WeakMap<object,ReturnType<typeof cubicLocator>>();
export function closestCubic(matrix:readonly number[],hit:readonly number[],cubic?:TwistedCubicValue){
  const key=cubic??matrix;
  let locate=locators.get(key);
  if(!locate){
    locate=cubicLocator((cubic&&rationalEntries(cubic))??matrix.map(displayCoefficient));
    locators.set(key,locate);
  }
  return locate(hit);
}

export function cubicPreview(d:ConstructionDefinition,{cubic,preview}:{cubic:TwistedCubicValue;preview:number[]|null}):ConstructionResult{
  const rational=rationalEntries(cubic);
  const polynomials=rational&&terms(rational);
  const value:GeometryValue={kind:'curve',points:[],cubic,parameterMap:polynomials?{
    field:'C',homogeneous:'world',polynomials,variables:['t'],realPlotRanges:['-1','1'],
  }:undefined};
  try{
    const plot=rational??preview?.map(displayCoefficient);
    if(!plot)return {status:'valid',value,display:null,displayReason:cubic.affineType?'out-of-display-range':'未取得实参数化'};
    const sampledMap=sampleProjectiveCubic(plot,surfaceResolution(d,384));
    numericPaths.set(value,{locate:start=>closestCubic(preview??[],start,cubic)?.point});
    return {status:'valid',value,display:[],sampledMap,cubicDisplay:preview??undefined};
  }catch(error){
    return {status:'valid',value,display:null,displayReason:error instanceof Error?error.message:String(error)};
  }
}
