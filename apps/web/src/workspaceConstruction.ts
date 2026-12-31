import {BASIC_IMPORT} from '@projective3d/basic';
import {TRIANGLE_IMPORT} from '@projective3d/basic/triangle';
import {CUBIC_IMPORT,pickCubicParameter} from '@projective3d/basic/twisted-cubic';
import type {ConstructionDefinition as Definition,ConstructionResult,DisplayVector3} from '@projective3d/contracts';
import {dragCoordinate,movableAttachment,type SessionState} from '@projective3d/document';
import {acceptsInput,type ToolDraft} from './personalSelection.ts';
import {hasLibrary} from './toolkit.ts';
import {polarityMatch} from './polarity.ts';
import {sphereChart} from './sphericalConstruction.ts';
import {placingCut,placingVertex} from './polyhedronDraft.ts';

type Input={kind:'point'|'object'|'basis'|'path'|'cubic';source:Definition}|{kind:'blocked'}|{kind:'free'};
export function hasConicCarrier(result:ConstructionResult|undefined){
  if(result?.status!=='valid')return false;
  const {conic,equations}=result.value;
  return !!conic||equations?.length===2&&[1,2].every(n=>equations.some(e=>e.degree===n));
}
export const takesPoint=(draft:ToolDraft,planar=false)=>draft.tool==='Point'||draft.tool!=='Locus'&&acceptsInput(draft,'point',planar);
export const canStepBack=(d:ToolDraft)=>!!d.tool&&(!!d.anchor||d.inputs.length>0);
// Undefined means the current slot requires an object, with no free-point alternative.
export const bypassSnap=(enabled:boolean|undefined,alt:boolean)=>enabled!==undefined&&(!enabled||alt);
// Alt suppresses snapping to a nearby feature, not the explicit carrier
// under the pointer. A disabled snap control still requests a free point.
export function allowConstructionHit(input:Input,enabled:boolean|undefined,alt:boolean){
  return input.kind!=='blocked'&&(!bypassSnap(enabled,alt)||enabled===true&&alt&&attachmentTarget(input)!==null);
}
export function snapKind(input:Input){
  if(input.kind==='point')return 'point';
  if(input.kind==='basis'||input.kind==='path'||input.kind==='cubic')return 'path';
}

// Picking an existing point or an object as a tool input only needs the
// placement guide. Tint a carrier when this click would attach a new point.
export function attachmentTarget(input:Input){
  return input.kind==='basis'||input.kind==='path'||input.kind==='cubic'?input.source.id:null;
}

// A click, a temporary point in a multi-step tool and a drag in either
// viewport all record the same parameters. Existing locator definitions
// keep their old meaning until the user explicitly moves the point.
export function attachmentParameters(tool:string,p:DisplayVector3,carrier?:ConstructionResult,source?:Definition){
  if(tool==='PointOnSphereChart'){
    const scalars=carrier?.status==='valid'&&carrier.sphere&&sphereChart(p,carrier.sphere);
    return scalars?{scalars}:undefined;
  }
  const scalars=p.map(dragCoordinate);
  let pathDomain:Definition['parameters']['pathDomain'];
  if(carrier?.status==='valid'&&carrier.value.parameterMap&&source?.appearance){
    if(tool==='PointOnSurface'&&source.appearance.biprojectiveDomain)pathDomain='product';
    else if((tool==='PointOnSurface'||tool==='PointOnCurve')&&source.appearance.projectiveDomain)pathDomain='projective';
  }
  return {scalars,...(pathDomain&&{pathDomain}),...((tool==='PointOnQuadric'||tool==='PointOnSurface')&&{realChart:true as const})};
}

// Retain the mathematical carrier and all downstream IDs. Even a point
// originally given by a single t may pass through the chart boundary [0:1].
export function movedAttachment(d:Definition,p:DisplayVector3,carrier?:ConstructionResult,source?:Definition):Definition|undefined{
  if(!movableAttachment(d,carrier))return;
  if(d.tool.name==='CubicPoint'||d.tool.name==='CubicPointPair'){
    if(carrier?.status!=='valid'||!carrier.cubicDisplay)return;
    const scalars=pickCubicParameter(carrier.cubicDisplay,p,carrier.value.cubic);
    return {...d,tool:{...d.tool,name:'CubicPointPair'},parameters:{scalars}};
  }
  const parameters=attachmentParameters(d.tool.name,p,carrier,source);
  return parameters&&{...d,parameters:!source&&d.parameters.pathDomain?{...parameters,pathDomain:d.parameters.pathDomain}:parameters};
}

// Both views must prefer a declared input to a newly attached point. A hit is
// an object ID. The sampled position is only a seed for an explicit point tool.
export function constructionInput(d:ToolDraft,state:Pick<SessionState,'definitions'|'imports'|'results'>,
  id:string|null,planar=false):Input{
  if(!d.tool)return {kind:'blocked'};
  if(id===null)return {kind:'free'};
  const source=state.definitions.find(o=>o.id===id)??d.points.find(o=>o.id===id);
  if(!source)return {kind:'blocked'};
  if(d.tool==='Locus')return source.kind==='point'?{kind:'point',source}:{kind:'blocked'};
  if(source.kind==='point')return takesPoint(d,planar)?{kind:'point',source}:{kind:'blocked'};
  if(placingCut(d)||placingVertex(d))return {kind:'blocked'};
  if(d.tool==='Polarity'&&acceptsInput(d,source.kind)){
    return polarityMatch([...d.inputs,source],state,planar)?{kind:'object',source}:{kind:'blocked'};
  }
  // A body hit chooses the reference tetrahedron first. Once it has been
  // chosen, a face of another tetrahedron can itself be the source plane.
  const pickBody=d.tool==='Isogonal'&&!d.inputs.length&&['TetrahedronFace','TetrahedronEdge'].includes(source.tool.name);
  const attachCurve=d.tool==='AutoPlane'&&source.kind==='curve'&&!hasConicCarrier(state.results.get(id));
  if(d.tool!=='Point'&&!attachCurve&&!pickBody&&acceptsInput(d,source.kind,planar))return {kind:'object',source};
  const body=source.tool.name==='TriangleEdge'?'triangle':source.tool.name==='PolygonEdge'?'polygon':
    source.tool.name==='PentahedronEdge'||source.tool.name==='PentahedronFace'?'pentahedron':
    source.tool.name.startsWith('Tetrahedron')?'tetrahedron':undefined;
  if(body&&d.tool!=='Point'){
    const owner=state.definitions.find(o=>o.id===source.inputs[0]&&o.kind===body);
    if(owner&&acceptsInput(d,owner.kind))return {kind:'object',source:owner};
  }
  if(!takesPoint(d,planar))return {kind:'blocked'};
  if(source.kind==='triangle'&&hasLibrary(state.imports,TRIANGLE_IMPORT))return {kind:'basis',source};
  if(source.kind==='curve'&&hasLibrary(state.imports,CUBIC_IMPORT)){
    const result=state.results.get(id);
    if(result?.status==='valid'&&result.cubicDisplay)return {kind:'cubic',source};
  }
  if(hasLibrary(state.imports,BASIC_IMPORT)){
    if(['plane','polygon','line','segment'].includes(source.kind))return {kind:'basis',source};
    if(['sphere','circle','quadric','curve','surface'].includes(source.kind))return {kind:'path',source};
  }
  return {kind:'blocked'};
}
