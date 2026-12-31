import {objectColors} from '@projective3d/basic';
import type {Appearance,ConstructionDefinition,DefaultStyles,LineStyle,ObjectKind,SurfaceMaterial} from '@projective3d/contracts';
import {defaultSizeFor,inheritedStyleFor} from '@projective3d/document';
import {hasSurfaceMaterial} from './memberStyles.ts';
import {hasDrawing,lineSpaceLayer} from './selectionIds.ts';

export const BRUSH_APPEARANCE_FIELDS=[
  'color','size','pointShape','lineStyle','opacity','shading','occlude',
  'wireframe','wireStyle','wireDensity','planeFade','planeBorder','planeGrid',
  'labelFontSize','material'
] as const;

export type BrushField=typeof BRUSH_APPEARANCE_FIELDS[number];

export interface BrushStyle {
  readonly sourceId:string;
  readonly sourceKind:ObjectKind;
  readonly fields:readonly BrushField[];
  readonly appearance:Partial<Pick<Appearance,BrushField>>;
}

export interface BrushContext {
  readonly defaults?:DefaultStyles;
  readonly definitions?:readonly ConstructionDefinition[]|ReadonlyMap<string,ConstructionDefinition>;
}

const SIZE_STROKE_KINDS:ReadonlySet<ObjectKind>=new Set([
  'metric','movingFrame','vector','line','segment','circle','curve','pentahedron','lieSphere','sphereFamily'
]);
const LINE_STYLE_KINDS:ReadonlySet<ObjectKind>=new Set([
  'metric','movingFrame','vector','line','segment','circle','curve','tetrahedron','pentahedron','lieSphere','sphereFamily'
]);
const SURFACE_KINDS:ReadonlySet<ObjectKind>=new Set([
  'plane','sphere','lieSphere','quadric','surface','triangle','polygon','tetrahedron','pentahedron','lineFamily'
]);

function isPointKind(kind:ObjectKind){
  return kind==='point'||kind==='pointSet';
}

export function canBrushObject(definition:ConstructionDefinition):boolean{
  return hasDrawing(definition.kind)||lineSpaceLayer(definition.kind);
}

export function compatibleBrushFields(target:ConstructionDefinition,sourceKind?:ObjectKind):readonly BrushField[]{
  if(!canBrushObject(target))return [];
  const kind=target.kind;
  const point=isPointKind(kind);
  const layer=lineSpaceLayer(kind);
  const hasSize=point||layer||SIZE_STROKE_KINDS.has(kind);
  const hasLineStyle=layer||LINE_STYLE_KINDS.has(kind);
  const hasSurface=SURFACE_KINDS.has(kind);
  const fields:BrushField[]=['color','labelFontSize'];
  // Point diameter and stroke width share the `size` key but represent distinct visual semantics.
  if(hasSize&&(sourceKind===undefined||isPointKind(sourceKind)===point))fields.push('size');
  if(point&&(sourceKind===undefined||isPointKind(sourceKind)))fields.push('pointShape');
  if(hasLineStyle)fields.push('lineStyle');
  if(hasSurface||layer)fields.push('opacity','wireframe');
  if(hasSurface)fields.push('shading','occlude','wireStyle','wireDensity');
  if(kind==='plane'||kind==='lieSphere')fields.push('planeFade','planeBorder','planeGrid');
  if(hasSurfaceMaterial(target))fields.push('material');
  return fields;
}

function sameMaterial(a?:SurfaceMaterial,b?:SurfaceMaterial):boolean{
  if(a===b)return true;
  if(!a||!b)return false;
  return JSON.stringify(a)===JSON.stringify(b);
}

function fallbackOpacity(kind:ObjectKind):number{
  if(lineSpaceLayer(kind))return 0.5;
  if(kind==='plane'||kind==='tetrahedron'||kind==='pentahedron')return 0.28;
  if(kind==='triangle'||kind==='polygon')return 0.12;
  return 1;
}

function effectiveFieldValue<K extends BrushField>(
  source:ConstructionDefinition,
  inherited:Appearance|undefined,
  field:K
):Appearance[K]{
  const explicit=source.appearance?.[field]??inherited?.[field];
  if(explicit!==undefined){
    return (field==='material'?structuredClone(explicit):explicit) as Appearance[K];
  }
  switch(field){
    case 'color':return objectColors[source.kind] as Appearance[K];
    case 'size':return defaultSizeFor(source.kind) as Appearance[K];
    case 'pointShape':return 'disk' as Appearance[K];
    case 'lineStyle':return 'solid' as Appearance[K];
    case 'opacity':return fallbackOpacity(source.kind) as Appearance[K];
    case 'shading':return 'diffuse' as Appearance[K];
    case 'occlude':
    case 'wireframe':
    case 'planeFade':
    case 'planeBorder':
    case 'planeGrid':return false as Appearance[K];
    case 'wireStyle':{
      const lineStyle:LineStyle=source.appearance?.lineStyle??inherited?.lineStyle??'solid';
      return (source.kind==='lineFamily'?lineStyle:'solid') as Appearance[K];
    }
    case 'wireDensity':return 1 as Appearance[K];
    case 'labelFontSize':
    case 'material':return undefined as Appearance[K];
  }
}

export function extractBrushStyle(source:ConstructionDefinition,context?:BrushContext):BrushStyle{
  const inherited=context?inheritedStyleFor(context.defaults,source,context.definitions??[source]):undefined;
  const allowed=compatibleBrushFields(source);
  const appearance:Record<string,unknown>={};
  for(const field of allowed){
    const value=effectiveFieldValue(source,inherited,field);
    if(value!==undefined)appearance[field]=value;
  }
  return {
    sourceId:source.id,
    sourceKind:source.kind,
    fields:allowed,
    appearance:appearance as Partial<Pick<Appearance,BrushField>>
  };
}

function isBrushStyle(value:ConstructionDefinition|BrushStyle):value is BrushStyle{
  return 'sourceKind' in value&&'sourceId' in value;
}

export function applyStyleBrush(
  source:ConstructionDefinition|BrushStyle,
  target:ConstructionDefinition,
  context?:BrushContext
):ConstructionDefinition{
  const brush=isBrushStyle(source)?source:extractBrushStyle(source,context);
  if(target.id===brush.sourceId||!canBrushObject(target))return target;
  const sourceFields=new Set(brush.fields);
  const allowed=compatibleBrushFields(target,brush.sourceKind);
  const patch:Record<string,unknown>={};
  let changed=false;
  for(const field of allowed){
    if(!sourceFields.has(field))continue;
    const value=brush.appearance[field];
    const current=target.appearance?.[field];
    if(field==='material'){
      if(sameMaterial(current as SurfaceMaterial|undefined,value as SurfaceMaterial|undefined))continue;
      patch.material=value===undefined?undefined:structuredClone(value);
      changed=true;
      continue;
    }
    if(current===value)continue;
    patch[field]=value;
    changed=true;
  }
  if(!changed)return target;
  return {...target,appearance:{...target.appearance,...patch}};
}

export function applyStyleBrushToDefinitions(
  definitions:readonly ConstructionDefinition[],
  source:ConstructionDefinition|BrushStyle,
  targetIds:string|readonly string[],
  context?:BrushContext
):readonly ConstructionDefinition[]{
  const brush=isBrushStyle(source)?source:extractBrushStyle(source,context);
  const targets=typeof targetIds==='string'?new Set([targetIds]):new Set(targetIds);
  if(!targets.size)return definitions;
  let changed=false;
  const next=definitions.map(d=>{
    if(!targets.has(d.id))return d;
    const updated=applyStyleBrush(brush,d);
    if(updated!==d)changed=true;
    return updated;
  });
  return changed?next:definitions;
}
