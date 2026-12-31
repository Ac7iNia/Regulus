import type {ConstructionResult,GeometryValue,NumericCertificate,NumericMode,ToolSpecification} from '@projective3d/contracts';
import {numericPaths} from '../numeric-path.ts';

function target(mode:NumericMode) { return mode==='dd'?1e-28:1e-9; }
function valid(x:number) { return x>=0&&Number.isFinite(x); }

export function validPrecision(v:GeometryValue){
  const c=v.precision;
  if(v.approximate!==undefined&&typeof v.approximate!=='boolean')return false;
  if(!c)return c===undefined;
  if((c.mode!=='f64'&&c.mode!=='dd')||!valid(c.residual)||!valid(c.errorBound))return false;
  if(c.tier==='exact')return !v.approximate&&c.certified===true&&c.residual===0&&c.errorBound===0;
  if(c.tier==='preview-only')return v.approximate===true&&c.certified===false;
  if(c.tier!=='certified-numeric'||c.certified!==true||v.approximate!==true)return false;
  // The integrator has distinct global drift and transport limits. The
  // ordinary construction contract is tighter and never inherits them.
  if(c.mode==='dd'&&(v.conjugate||v.geodesic||v.vectorField||v.flowVector||v.flowPoint))
    return c.residual<=1e-21&&c.errorBound<=1e-20;
  return Math.max(c.residual,c.errorBound)<=target(c.mode);
}

/** Admitting a checked carrier for drawing never upgrades an unchecked probe. */
export function acceptsValue(tool:Pick<ToolSpecification,'acceptsPreview'|'acceptsNumeric'>,v:GeometryValue){
  if(!validPrecision(v))return false;
  if(v.precision?.tier==='certified-numeric')return !!(tool.acceptsNumeric||tool.acceptsPreview);
  return !v.approximate||!!tool.acceptsPreview;
}

/** Preserve worker-local mathematical evaluators without copying functions to the display snapshot. */
export function checkedValue(value:GeometryValue,precision:NumericCertificate):GeometryValue{
  const next={...value,approximate:true,precision};
  const path=numericPaths.get(value);
  if(path)numericPaths.set(next,path);
  return next;
}

// A rational multiple of pi and an angle with an exact cosine are symbolic
// operands for special identities. A sampled angle has neither property.
export function represented(v:GeometryValue){
  return v.precision?v.precision.tier==='exact'&&validPrecision(v):
    !v.approximate||!!(v.scalar?.piFactor||v.scalar?.angleCosine?.exact);
}

/** Apply the same output contract to graph evaluation, staged previews and
 * locus replay. A local certificate contains only the excess input gain. */
export function checkedConstruction(result:ConstructionResult,inputs:readonly GeometryValue[],
  combine:typeof propagateCertificate=propagateCertificate,keepPathIdentity=false):ConstructionResult{
  if(result.status!=='valid')return result;
  const {value}=result;
  if(!validPrecision(value)||inputs.some(v=>!validPrecision(v)))
    return {status:'unsupported',reason:'数值精度证书无效'};
  if(value.precision?.tier!=='certified-numeric'){
    if(!value.approximate&&inputs.some(v=>!represented(v)))
      return {status:'unsupported',reason:'不能把数值结果作为精确值使用'};
    return result;
  }
  if(inputs.some(v=>!represented(v)&&v.precision?.tier!=='certified-numeric'&&
    (v.precision||!numericPaths.get(v)?.analyticInputs)))
    return {status:'unsupported',reason:'上游数值缺少精度证书'};
  const precision=combine(inputs.flatMap(v=>v.precision?[v.precision]:numericPaths.get(v)?.analyticInputs??[]),value.precision);
  if(!precision.certified)return {status:'unsupported',reason:'误差累计超出当前数值精度'};
  if(keepPathIdentity){
    // A new geodesic is the key for the local integrator and dense path.
    Object.assign(value,{approximate:true,precision});
    return result;
  }
  return {...result,value:checkedValue(value,precision)};
}

/** Inputs are relative to a problem-specific scale. Neither residual nor
 * error estimate alone certifies a value. Invalid diagnostics fail closed. */
export function numericCertificate(mode:NumericMode,residual:number,errorBound:number,
  tolerance=target(mode)):NumericCertificate {
  const certified=valid(residual)&&valid(errorBound)&&valid(tolerance)&&
    residual<=tolerance&&errorBound<=tolerance;
  return {tier:'certified-numeric',mode,residual,errorBound,certified};
}

/** Transport normalized bounds with an optional local sensitivity factor.
 * The caller supplies a conservative amplification for ill-conditioned maps. */
export function propagateCertificate(inputs:readonly (NumericCertificate|undefined)[],
  local:NumericCertificate,amplification=1):NumericCertificate {
  let {mode,residual,errorBound,certified,errorKind}=local;
  let preview=local.tier==='preview-only';
  for (const input of inputs) {
    if (!input||input.tier==='exact') continue;
    if (input.errorKind==='estimate') errorKind='estimate';
    if (input.mode==='f64') mode='f64';
    if (input.tier==='preview-only') preview=true;
    certified&&=input.certified&&valid(input.residual)&&valid(input.errorBound);
    residual=Math.max(residual,input.residual);
    errorBound+=input.errorBound*amplification;
  }
  const result=numericCertificate(mode,residual,errorBound);
  return {...result,...errorKind&&{errorKind},tier:preview?'preview-only':result.tier,
    certified:!preview&&valid(amplification)&&certified&&result.certified};
}
