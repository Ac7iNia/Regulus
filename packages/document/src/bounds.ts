import type {Appearance,ConstructionDefinition as Definition,ConstructionResult,DefaultStyles,DisplayClip,DisplayVector3,ObjectKind,SurfaceFocus} from '@projective3d/contracts';
import {compositeRole} from './compositeParts.ts';

const originBox=(radius:number):DisplayClip=>({shape:'box',center:[0,0,0],radius});
export function rangePoint(d?:Definition){
  const r=d?.appearance?.localRange;
  return r&&r!=='unlimited'?r.centerPoint:undefined;
}
export function rangePosition(results:ReadonlyMap<string,ConstructionResult>,id:string){
  const p=results.get(id);
  if(p?.status!=='valid'||p.value.kind!=='point'||p.display?.length!==1)return;
  const center=p.display[0];
  return center.every(Number.isFinite)?center:undefined;
}
export function remapRangePoint(d:Definition,id?:string):Definition{
  const range=d.appearance?.localRange;
  if(!range||range==='unlimited'||!range.centerPoint||id===range.centerPoint)return d;
  const {centerPoint:_,...manual}=range;
  return {...d,appearance:{...d.appearance,localRange:id?{...manual,centerPoint:id}:manual}};
}
function range(style?:Appearance){
  return style?.localRange??(style?.bounds===undefined?undefined:originBox(style.bounds));
}

// The four displayed vertices are already dehomogenized by the kernel.
// Do not average homogeneous coordinates or introduce a construction input.
export function frameCenter(results:ReadonlyMap<string,ConstructionResult>,id?:string):DisplayVector3|undefined{
  const r=id?results.get(id):undefined;
  if(r?.status!=='valid'||r.value.kind!=='tetrahedron'||r.display?.length!==4)return;
  const p=r.display;
  const avg=(i:number)=>p.reduce((s,v)=>s+v[i]/4,0);
  const center:DisplayVector3=[avg(0),avg(1),avg(2)];
  return center.every(Number.isFinite)?center:undefined;
}
export function usesFrameCenter(kind:ObjectKind){
  return kind==='curve'||kind==='surface'||kind==='quadric'||kind==='circle'||kind==='sphere'||kind==='lieSphere'||kind==='sphereFamily';
}

/** Read legacy files with their original display defaults. Explicit values
 * always override the kind's inherited style, including an unlimited range. */
export function localRange(kind:ObjectKind,tool:string,style?:Appearance,defaults?:Appearance,result?:ConstructionResult,center?:DisplayVector3){
  const v=result?.status==='valid'?result.value:undefined;
  const quadratic=kind==='surface'&&tool.includes('ImplicitSurface')&&!v?.approximate&&v?.equations?.length===1&&v.equations[0].degree===2;
  const clip=range(style)??range(defaults)??(quadratic?'unlimited':kind==='quadric'?originBox(6)
    :tool.includes('Implicit')||/^(Fixed)?(SimsonEnvelope|PedalSphereTangentOctic)/.test(tool)?originBox(4)
    :planarTools.has(tool)?originBox(10)
    :'unlimited');
  if(clip==='unlimited'||!usesFrameCenter(kind))return clip;
  const explicit=style?.localRange??(style?.bounds===undefined?defaults?.localRange:undefined);
  if(explicit&&explicit!=='unlimited'&&!explicit.followFrame)return clip;
  return center||clip.followFrame?{...clip,center:center??[0,0,0] as DisplayVector3}:clip;
}

// A parameter chart owns its domain, independent of the sampling radius.
// Transformed maps are also eligible once their representation is known.
export function samplesParameter(d:Definition){
  return (d.kind==='curve'||d.kind==='surface')&&/^(Fixed)?((Bary|Homogeneous)?(Curve|Surface)|SteinerInversePedal(Points)?)$/.test(d.tool.name);
}

const planarTools=new Set(['ConicPoints','ConicLines','Ellipse','Hyperbola','Parabola','FixedConic','TriangleCubic','TriangleCubicFrame','FixedTriangleCubic']);
// A chart with its own parameter domain (including projective cubics) does
// not need resampling when the per-object world clip changes.
export function samplesWindow(d:Definition){
  const name=d.tool.name;
  // Only equation systems may also own a sampled common component.
  // Ordinary section points must never be recomputed on camera motion.
  if(d.kind==='pointSet')return name.startsWith('IntersectSystem_')||/^(?:Fixed(?:Deep|Extended)?System|DeepIntersect(?:Budget)?)$/.test(name);
  if(d.kind==='curve'&&/^(?:Component(?:FromList)?|ResidualCurve)$/.test(name))return true;
  return (d.kind==='curve'||d.kind==='surface')&&
    (planarTools.has(name)||name==='EllipticQuartic'||name.includes('Implicit')||name.startsWith('Intersect')||name.startsWith('Restrict_')||
      /^(Project|PlaneImage|PlanePreimage)(Circle|Curve)/.test(name)||
      /^(?:Fixed)?(?:SimsonEnvelope|PedalSphereTangentOctic|SimsonWallace|PedalVolumeCubic|PedalOrthocentricQuartic|SteinerQuartic|DesmicQuartic|ReflectionSphereQuintic|WeddleQuartic|SymmetricQuartic|HessianQuartic|ProductQuartic|PolarSurface|HessianSurface|SurfacePencil|PivotSectionCubic|CubicSurface|ClebschCubic|CayleyCubic|KummerQuartic|Tetrahedroid)/.test(name)||
      name.includes('Isogonal')||name.startsWith('Isoconjugate')||/^(Fixed)?(Pivot|Complex)Quartic/.test(name)||name.startsWith('Common')||/^(Bary)?Transform/.test(name));
}

export function sameSurfaceFocus(a?:SurfaceFocus,b?:SurfaceFocus):boolean{
  return a===b||!!a&&!!b&&a.unitsPerPixel===b.unitsPerPixel&&a.center.every((x,i)=>x===b.center[i])&&
    a.viewport?.[0]===b.viewport?.[0]&&a.viewport?.[1]===b.viewport?.[1]&&
    (a.clip===b.clip||!!a.clip&&!!b.clip&&a.clip.every((x,i)=>x===b.clip![i]))&&
    a.additional?.length===b.additional?.length&&(!a.additional||a.additional.every((v,i)=>sameSurfaceFocus(v,b.additional![i])));
}

export function focusInBounds(focus?:SurfaceFocus,radius=4){
  if(!focus||radius<4)return;
  const views:SurfaceFocus[]=[];
  for(const {center,unitsPerPixel,clip:m,viewport} of [focus,...focus.additional??[]]){
    if(viewport&&unitsPerPixel>=1/96&&center.every(x=>Math.abs(x)<=1))continue;
    if(views.some(v=>v.center.every((x,i)=>x===center[i])&&v.unitsPerPixel<=unitsPerPixel))continue;
    if(!center.every(Number.isFinite)||!(unitsPerPixel>0&&Number.isFinite(unitsPerPixel)))continue;
    if(center.every(x=>Math.abs(x)<=radius)){views.push({center,unitsPerPixel});continue;}
    if(!m||m.length!==16||!m.every(Number.isFinite))continue;
    // Homogeneous half spaces w +/- x,y,z. Including the WebGL
    // near half-space is conservative for WebGPU's zero near plane.
    let outside=false;
    for(let i=0;i<3;i++)for(const s of [-1,1]){
      const support=(j:number)=>m[j+3]+s*m[j+i];
      if(support(12)+radius*(Math.abs(support(0))+Math.abs(support(4))+Math.abs(support(8)))<0)outside=true;
    }
    if(!outside)views.push({center:center.map(x=>Math.min(radius,Math.max(-radius,x))) as [number,number,number],unitsPerPixel});
  }
  const [primary,...additional]=views;
  return additional.length?{...primary,additional}:primary;
}

// Numeric polynomial previews keep their equations in a worker-local
// WeakMap. Their sampled radius survives transfer to the display session.
export function refocusSurface(d:Definition,result:ConstructionResult|undefined,previous?:SurfaceFocus,focus?:SurfaceFocus){
  if(samplesParameter(d)&&!d.appearance?.sampling){
    if(focus?.viewport||previous?.viewport)return !sameSurfaceFocus(previous,focus);
    // Ordinary views use the base tessellation. Only zoom into the
    // subpixel range changes the chord budget, never a lateral pan.
    const scale=(f?:SurfaceFocus)=>Math.min(1/512,f?.unitsPerPixel??Infinity);
    return scale(previous)!==scale(focus);
  }
  if(d.kind!=='surface'||!samplesWindow(d))return false;
  if(!result)return true;
  if(result.status!=='valid'||result.value.parameterMap)return false;
  const {equations}=result.value,radius=result.sampledMap?.samplingRadius;
  if(equations?equations.length!==1||equations[0].degree<=2:radius===undefined)return false;
  // Outside the sampled cube the default, origin-centred grid is reused.
  return !sameSurfaceFocus(focusInBounds(previous,radius),focusInBounds(focus,radius));
}

// A hidden carrier still constrains its intersection. Do not collapse a
// translated box and a sphere to just the smaller of the two radii.
export function displayClips(d:Definition,byId:ReadonlyMap<string,Definition>,defaults:DefaultStyles={},results?:ReadonlyMap<string,ConstructionResult>,center?:DisplayVector3,pointResults=results){
  const result:DisplayClip[]=[];
  function append(obj:Definition){
    const value=results?.get(obj.id);
    // A triangular patch already has a finite boundary. Only its own
    // explicit clip applies, never the default extent for unbounded planes.
    const patch=obj.kind==='plane'&&!(value?.status==='valid'&&value.fullPlaneOnly)&&
      (obj.appearance?.planeRegion??(compositeRole(obj)==='faces'?'patch':'full'))==='patch';
    const r=localRange(obj.kind,obj.tool.name,obj.appearance,patch?undefined:defaults[obj.kind],value,center);
    if(r==='unlimited')return true;
    if(r.centerPoint&&pointResults){
      const position=rangePosition(pointResults,r.centerPoint);
      if(!position)return false;
      result.push({center:position,shape:r.shape,radius:r.radius});
    }else result.push(r);
    return true;
  }
  // null means a temporary missing center, undefined means unrestricted.
  if(!append(d))return null;
  if(d.tool.name.startsWith('Intersect'))for(const id of d.inputs){
    const obj=byId.get(id);
    if(obj&&['plane','quadric','surface','sphere'].includes(obj.kind)&&!append(obj))return null;
  }
  return result.length?result:undefined;
}

// The samplers accept an origin-centred cube. This outer envelope is for
// sampling only. The renderer and hit tests both enforce the actual regions.
export function envelope(clip:readonly DisplayClip[]|undefined|null){
  if(clip?.length)return Math.min(...clip.map(({center,radius})=>radius+Math.max(...center.map(Math.abs))));
}
export function displayBounds(d:Definition,byId:ReadonlyMap<string,Definition>,defaults:DefaultStyles={}){
  return envelope(displayClips(d,byId,defaults));
}
export function samplingBounds(d:Definition,byId:ReadonlyMap<string,Definition>,defaults:DefaultStyles={},viewRadius?:number,center?:DisplayVector3,pointResults?:ReadonlyMap<string,ConstructionResult>){
  if(samplesWindow(d))return envelope(displayClips(d,byId,defaults,undefined,center,pointResults))??viewRadius;
}
