import {doubleSixColors} from '@projective3d/library';
import type {Appearance,ConstructionResult,ConstructionDefinition,DefaultStyles,ObjectKind} from '@projective3d/contracts';
import {compositePartFields,compositeRole,vertexDefaultsFor,type CompositeRole} from './compositeParts.ts';

// A visible, valid double six colours its six source lines without writing
// upstream styles. Removing it or passing through a degeneracy restores them.
export function doubleSixInks(defs:readonly ConstructionDefinition[],results?:ReadonlyMap<string,ConstructionResult>){
  const inks=new Map<string,string>();
  if(results)for(const d of defs){
    if(d.tool.name!=='DoubleSix'||d.appearance?.visible===false)continue;
    const result=results.get(d.id);
    if(result?.status!=='valid')continue;
    const hub=result.value.lineFamily?.schlafliHub;
    if(hub!==undefined)d.inputs.forEach((id,i)=>inks.set(id,doubleSixColors[Number(i===hub)]));
  }
  return inks;
}

/** A ray uses kind=line. All three line extents share one default style. */
export const styleCategory=(kind:ObjectKind):ObjectKind=>kind==='segment'?'line':kind;
export const defaultStyleFor=(styles:DefaultStyles|undefined,kind:ObjectKind):Appearance|undefined=>styles?.[styleCategory(kind)];

// Stable IDs survive edits, visibility changes, deletion of other layers and
// round trips. Adjacent IDs walk the hue wheel in golden-angle steps.
const linePalette=[0x187db2,0x545fcb,0x9863d3,0xb95687,0xd95953,0xc47b20,0x669437,0x20997b];
function lineFamilyColor(id:string){
  let hash=0;
  for(let i=0;i<id.length;i++)hash=(Math.imul(hash,31)+id.charCodeAt(i))>>>0;
  const pos=(Math.imul(hash,0x9e3779b1)>>>0)/0x100000000*linePalette.length;
  const i=Math.floor(pos),a=linePalette[i],b=linePalette[(i+1)%linePalette.length],t=pos-i;
  return '#'+[16,8,0].map(k=>Math.round((a>>k&255)*(1-t)+(b>>k&255)*t).toString(16).padStart(2,'0')).join('');
}

const partKind={vertices:'point',edges:'segment',faces:'plane'} as const;
/** The legacy appearance of the whole body applies to its own edges and
 * faces only. Input points can only inherit a deliberate vertex-group edit. */
export function partStyleFor(styles:DefaultStyles|undefined,owner:ConstructionDefinition,role:CompositeRole):Appearance{
  const result={...defaultStyleFor(styles,partKind[role])};
  const inherited=role==='vertices'||owner.kind==='triangle'||owner.kind==='polygon'?undefined:owner.appearance;
  if(role==='faces'&&inherited?.material)result.material=inherited.material;
  // A body's own label, offset, clipping and visibility are not defaults
  // for a child's label, clipping or eye switch.
  for(const field of compositePartFields[role]){
    const value=owner.partStyles?.[role]?.[field]??inherited?.[field];
    if(value!==undefined)Object.assign(result,{[field]:value});
  }
  return result;
}

/** The snapshot and both style editors must agree on inherited properties.
 * Each caller applies the object's own overrides after this step. */
export function inheritedStyleFor(styles:DefaultStyles|undefined,d:ConstructionDefinition,
  definitions:readonly ConstructionDefinition[]|ReadonlyMap<string,ConstructionDefinition>){
  const base=defaultStyleFor(styles,d.kind);
  if(d.kind==='lineFamily'||d.kind==='kleinQuadric'){
    return {...base,color:base?.color??lineFamilyColor(d.id),wireframe:base?.wireframe??false,opacity:base?.opacity??.5};
  }
  if(d.kind==='tetrahedron'||d.kind==='pentahedron')return {...base,opacity:base?.opacity??styles?.plane?.opacity};
  if(d.kind==='point'&&compositeRole(d)!=='vertices'){
    const group=vertexDefaultsFor(d.id,definitions);
    return group?{...base,...group}:base;
  }
  const role=compositeRole(d);
  if(!role)return base;
  const owner=d.inputs[0];
  const parent='get' in definitions?definitions.get(owner):definitions.find(obj=>obj.id===owner);
  return parent?partStyleFor(styles,parent,role):base;
}

// Explicit defaults belong to a new drawing. A v1 file with missing styles
// continues to use the original, type-specific renderer fallbacks.
export function newDrawingStyles():DefaultStyles{
  return withSizeDefaults({
    plane:{opacity:.7,bounds:10},triangle:{opacity:.7},polygon:{opacity:.7},
    sphere:{opacity:.7},lieSphere:{opacity:.7},
    quadric:{opacity:.7,localRange:'unlimited'},surface:{opacity:.7},
    curve:{localRange:'unlimited'}
  });
}

const sizedKinds:readonly ObjectKind[]=['point','pointSet','line','vector','circle','curve','metric','movingFrame',
  'pentahedron','lineFamily','kleinQuadric','lieSphere','sphereFamily'];
export const hasSizeStyle=(kind:ObjectKind)=>sizedKinds.includes(styleCategory(kind));
export const defaultSizeFor=(kind:ObjectKind)=>hasSizeStyle(kind) ? 0.8 : 1;

// Legacy v1 drawings used unit widths except for the two sphere-space categories.
export function withSizeDefaults(styles:DefaultStyles,legacy=false):DefaultStyles{
  const result={...styles};
  for(const kind of sizedKinds){
    if(styles[kind]?.size!==undefined)continue;
    const oldSize=kind==='lieSphere'||kind==='sphereFamily' ? .9 : 1;
    result[kind]={...styles[kind],size:legacy?oldSize:defaultSizeFor(kind)};
  }
  return result;
}

/** Preserve the appearance of legacy files which had separate segment defaults.
 * Their former defaults become explicit overrides on those existing segments. */
export function migrateLineStyles(definitions:readonly ConstructionDefinition[],styles:DefaultStyles){
  if(!styles.segment)return{definitions,styles};
  const legacy=Object.fromEntries(Object.entries(styles.segment).filter(([key,v])=>['color','size','lineStyle'].includes(key)&&v!==undefined));
  const defaults={...styles};delete defaults.segment;
  return{styles:defaults,definitions:definitions.map(d=>d.kind==='segment'?{...d,appearance:{...legacy,...Object.fromEntries(Object.entries(d.appearance??{}).filter(([,v])=>v!==undefined))}}:d)};
}
