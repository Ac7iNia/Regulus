import {objectColors} from '@projective3d/basic';
import type {Appearance,ConstructionDefinition as Definition,DefaultStyles,ObjectKind} from '@projective3d/contracts';
import {compositePartFields,defaultSizeFor,inheritedStyleFor} from '@projective3d/document';
import {isSlider} from './objectBranches.ts';
import {hasDrawing,lineSpaceLayer} from './selectionIds.ts';
import {materialVisible,sameEffects,sameSettings} from './materialEffects.ts';

const {edges:line,vertices:point,faces:face}=compositePartFields;
const outlined=[...face,'lineStyle'] as const;
const layer=[...line,'opacity','wireframe'] as const;
const chartLayer=[...face,'size','lineStyle'] as const;
const planeFields=['planeFade','planeBorder','planeGrid'] as const;
const plane=[...face,...planeFields] as const;
const oriented=[...chartLayer,...planeFields] as const;
export type BatchField=typeof line[number]|typeof plane[number]|typeof point[number];
export type RangePatch=Pick<Appearance,'bounds'|'localRange'>;
export type ApplySelectionStyle=(ids:readonly string[],patch:Partial<Appearance>|ReadonlyMap<string,RangePatch>,key?:symbol)=>void;
export const supportsRange=(kind:ObjectKind)=>['curve','circle','line','plane','sphere','lieSphere','sphereFamily','quadric','surface','lineFamily'].includes(kind);
export type BatchControls={fields:readonly BatchField[];mixed:ReadonlySet<BatchField>};

export function styleFamily(kind:ObjectKind){
  if(lineSpaceLayer(kind))return 'layers';
  if(!hasDrawing(kind))return;
  if(kind==='point'||kind==='pointSet')return 'points';
  if(['segment','line','vector','circle','curve','metric','movingFrame','sphereFamily'].includes(kind))return 'lines';
  return 'faces';
}
export function hasSurfaceMaterial(d:Definition){
  return styleFamily(d.kind)==='faces'&&!(d.kind==='tetrahedron'&&d.tool.name==='Frame');
}

export function commonMaterial(members:readonly Definition[],defaults:DefaultStyles|undefined,byId:ReadonlyMap<string,Definition>){
  const surfaces=members.filter(hasSurfaceMaterial);
  if(!surfaces.length)return;
  const read=(d:Definition)=>d.appearance?.material??inheritedStyleFor(defaults,d,byId)?.material;
  const value=read(surfaces[0]);
  let mixedVisibility=false,mixed=false;
  for(const d of surfaces){
    const next=read(d);
    if(next===value)continue;
    if(materialVisible(next)!==materialVisible(value))mixedVisibility=true;
    if(!sameSettings(next?.settings,value?.settings)||!sameEffects(next?.effects,value?.effects))mixed=true;
    if(mixed&&mixedVisibility)break;
  }
  const first=surfaces[0];
  const color=first.appearance?.color??inheritedStyleFor(defaults,first,byId)?.color??objectColors[first.kind];
  return {surfaces,value,color,mixed,mixedVisibility,overridden:surfaces.some(d=>d.appearance?.material!==undefined)};
}
export const familyTitles={all:'全部',points:'点',lines:'线',faces:'面',layers:'直线空间'} as const;
export type Family=keyof typeof familyTitles;
function fields(kind:ObjectKind):readonly BatchField[]{
  switch(styleFamily(kind)){
    case 'points':return point;
    case 'lines':return line;
    case 'faces':return kind==='tetrahedron'||kind==='pentahedron'?outlined:kind==='plane'?plane:kind==='lieSphere'?oriented:face;
    case 'layers':return kind==='lineFamily'?chartLayer:layer;
    default:return [];
  }
}

export function findMembers(ids:readonly string[],byId:ReadonlyMap<string,Definition>){
  return ids.flatMap(id=>byId.get(id)??[]);
}

export function commonStyle(members:readonly Definition[],defaults:DefaultStyles|undefined,byId:ReadonlyMap<string,Definition>,selection=true){
  const first=members[0];
  // Point diameter and stroke width share a storage key, but not a control.
  const common=(!selection&&first.kind==='plane'?face:fields(first.kind)).filter(k=>members.every(m=>fields(m.kind).includes(k)&&
    (k!=='size'||styleFamily(m.kind)===styleFamily(first.kind))&&
    (k==='color'||k==='lineStyle'||k==='size'||lineSpaceLayer(m.kind)===lineSpaceLayer(first.kind))));
  const mixed=new Set<BatchField>();
  const effective=(d:Definition)=>{
    const base=inheritedStyleFor(defaults,d,byId);
    const val=<K extends BatchField>(k:K)=>d.appearance?.[k]??base?.[k];
    const lineStyle=val('lineStyle')??'solid';
    return {color:val('color')??objectColors[d.kind],size:val('size')??defaultSizeFor(d.kind),
      pointShape:val('pointShape')??'disk',lineStyle,wireStyle:val('wireStyle')??(d.kind==='lineFamily'?lineStyle:'solid'),wireDensity:val('wireDensity')??1,
      opacity:val('opacity')??(d.kind==='plane'||d.kind==='tetrahedron' ? .28 : d.kind==='triangle'||d.kind==='polygon' ? .12 : 1),
      planeFade:val('planeFade')??false,planeGrid:val('planeGrid')??false,planeBorder:val('planeBorder')??false,
      shading:val('shading')??'diffuse',occlude:val('occlude')??false,wireframe:val('wireframe')??false};
  };
  const value=effective(first);
  for(let i=1;i<members.length;i++){
    const other=effective(members[i]);
    for(const k of common)if(value[k]!==other[k])mixed.add(k);
  }
  return {value,fields:common,mixed};
}

export function visibilityChange(definitions:readonly Definition[],ids:readonly string[]){
  const selected=new Set(ids);
  const targets=definitions.filter(d=>selected.has(d.id)&&(hasDrawing(d.kind)||isSlider(d)));
  if(!targets.length)return;
  return {ids:targets.map(d=>d.id),visible:!targets.some(d=>isSlider(d)?d.appearance?.visible===true:d.appearance?.visible!==false)};
}

// Batch edits are shallow per-field patches on stable IDs. Preserve labels,
// local ranges and any other member-specific settings, including during reset.
export function applyMemberStyle(definitions:readonly Definition[],ids:readonly string[],patch:Parameters<ApplySelectionStyle>[1]){
  const targets=new Set(ids);
  return definitions.map(d=>{
    if(!targets.has(d.id))return d;
    if('get' in patch){
      const range=patch.get(d.id);
      if(!range||!supportsRange(d.kind))return d;
      return {...d,appearance:{...d.appearance,bounds:range.bounds,localRange:range.localRange}};
    }
    const slider=d.tool&&isSlider(d);
    if(!slider&&!styleFamily(d.kind))return d;
    const allowed:readonly string[]=fields(d.kind);
    const changed=Object.entries(patch).filter(([k,v])=>(k==='visible'&&(slider||hasDrawing(d.kind))||k==='labelVisible'&&hasDrawing(d.kind)||allowed.includes(k)||
      k==='material'&&hasSurfaceMaterial(d))&&d.appearance?.[k as keyof Appearance]!==v);
    if(!changed.length)return d;
    return {...d,appearance:{...d.appearance,...Object.fromEntries(changed)}};
  });
}
