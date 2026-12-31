import {materialEffectLimit,materialPalettes} from '@projective3d/contracts';
import type {Appearance,DefaultStyles,DisplayClip,MaterialEffect,ObjectKind,SurfaceMaterial} from '@projective3d/contracts';
import {newDrawingStyles} from '@projective3d/document';

export const DEFAULT_STYLES_STORAGE_KEY='projective3d.default-styles.v1';

export type StorageLike=Pick<Storage,'getItem'|'setItem'|'removeItem'>;

const VALID_STYLE_KINDS:ReadonlySet<string>=new Set<ObjectKind>([
  'metric','tensor','movingFrame','kleinQuadric','lineFamily','list','matrix',
  'projectiveMap','isoconjugation','vector','point','line','segment','plane',
  'sphere','lieSphere','sphereFamily','quadric','circle','curve','surface','triangle','polygon','tetrahedron',
  'pentahedron','pointSet','scalar'
]);

const LINE_STYLES:ReadonlySet<string>=new Set(['solid','dotted','dashed','dash-dot']);
const SHADINGS:ReadonlySet<string>=new Set(['flat','diffuse','normal','bands','height']);
const PLANE_REGIONS:ReadonlySet<string>=new Set(['patch','half','full']);
const FINISHES:ReadonlySet<string>=new Set(['diffuse','pearl','mirror','satin']);
const COLORINGS:ReadonlySet<string>=new Set(['inherit','gradient','independent']);
const PALETTES:ReadonlySet<string>=new Set(Object.keys(materialPalettes));
const HEX_COLOR=/^#[a-f0-9]{6}$/i;

const BOOLEAN_KEYS=['visible','wireframe','planeGrid','planeFade','planeBorder','labelVisible','occlude'] as const;
const NUMBER_RANGES=[
  ['size',0.4,3],
  ['opacity',0,1],
  ['bounds',1,100],
  ['wireDensity',0.25,4]
] as const;

const ALLOWED_APPEARANCE_KEYS:ReadonlySet<string>=new Set([
  'color','size','pointShape','opacity','bounds','lineStyle','wireStyle','wireDensity',
  'shading','planeRegion','labelFontSize','localRange','material',
  ...BOOLEAN_KEYS
]);

function isPlainObject(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}

function finiteInRange(value:unknown,min:number,max:number):value is number{
  return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
}

function sanitizeLocalRange(value:unknown):'unlimited'|DisplayClip|null{
  if(value==='unlimited')return 'unlimited';
  if(!isPlainObject(value))return null;
  for(const key of Object.keys(value)){
    if(key!=='shape'&&key!=='center'&&key!=='radius'&&key!=='followFrame')return null;
  }
  if(value.shape!=='box'&&value.shape!=='sphere')return null;
  if(!Array.isArray(value.center)||value.center.length!==3||
    !value.center.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<=1e5))return null;
  if(!finiteInRange(value.radius,0.01,1000))return null;
  if(value.followFrame!==undefined&&value.followFrame!==true)return null;
  return {
    ...(value.followFrame===true&&{followFrame:true as const}),
    shape:value.shape,
    center:[value.center[0],value.center[1],value.center[2]],
    radius:value.radius
  };
}

function sanitizeMaterialEffect(value:unknown):MaterialEffect|null{
  if(!isPlainObject(value))return null;
  for(const key of Object.keys(value)){
    if(key!=='type'&&key!=='enabled'&&key!=='color'&&key!=='palette'&&key!=='finish'&&key!=='strength')return null;
  }
  if(value.enabled!==undefined&&typeof value.enabled!=='boolean')return null;
  if(value.strength!==undefined&&!finiteInRange(value.strength,0,1))return null;
  const base={
    ...(value.enabled!==undefined&&{enabled:value.enabled}),
    ...(value.strength!==undefined&&{strength:value.strength as number})
  };
  if(value.type==='color'){
    if(typeof value.color!=='string'||!HEX_COLOR.test(value.color))return null;
    return {type:'color',color:value.color,...base};
  }
  if(value.type==='palette'){
    if(typeof value.palette!=='string'||!PALETTES.has(value.palette))return null;
    return {type:'palette',palette:value.palette as keyof typeof materialPalettes,...base};
  }
  if(value.type==='finish'){
    if(typeof value.finish!=='string'||!FINISHES.has(value.finish))return null;
    return {type:'finish',finish:value.finish as NonNullable<MaterialEffect['finish']>,...base};
  }
  if(value.type==='opacity')return {type:'opacity',...base};
  return null;
}

function sanitizeMaterial(value:unknown):SurfaceMaterial|null{
  if(!isPlainObject(value))return null;
  for(const key of Object.keys(value)){
    if(key!=='visible3d'&&key!=='settings'&&key!=='effects')return null;
  }
  if(value.visible3d!==undefined&&typeof value.visible3d!=='boolean')return null;
  const visible=value.visible3d===undefined?{}:{visible3d:value.visible3d};
  if(value.settings!==undefined){
    if(value.effects!==undefined||!isPlainObject(value.settings))return null;
    const s=value.settings;
    for(const key of Object.keys(s)){
      if(!['coloring','hue','spread','colors','finish','roughness','gloss','reflection'].includes(key))return null;
    }
    if(typeof s.coloring!=='string'||!COLORINGS.has(s.coloring))return null;
    if(typeof s.finish!=='string'||!FINISHES.has(s.finish))return null;
    if(!finiteInRange(s.hue,-180,180)||!finiteInRange(s.spread,0,1)||
      !finiteInRange(s.roughness,0,1)||!finiteInRange(s.gloss,0,1)||!finiteInRange(s.reflection,0,1))return null;
    const colors=s.colors;
    if((colors!==undefined||s.coloring==='independent')&&
      (!Array.isArray(colors)||colors.length!==3||!colors.every(c=>typeof c==='string'&&HEX_COLOR.test(c))))return null;
    return {
      ...visible,
      settings:{
        coloring:s.coloring as 'inherit'|'gradient'|'independent',
        hue:s.hue,spread:s.spread,
        ...(colors!==undefined&&{colors:[colors[0],colors[1],colors[2]] as const}),
        finish:s.finish as NonNullable<MaterialEffect['finish']>,
        roughness:s.roughness,gloss:s.gloss,reflection:s.reflection
      }
    };
  }
  if(!Array.isArray(value.effects)||value.effects.length>materialEffectLimit)return null;
  const effects:MaterialEffect[]=[];
  for(const item of value.effects){
    const clean=sanitizeMaterialEffect(item);
    if(!clean)return null;
    effects.push(clean);
  }
  return {...visible,effects};
}

function sanitizeAppearance(value:unknown):Appearance|null{
  if(!isPlainObject(value))return null;
  const out:Record<string,unknown>={};
  for(const [key,entry] of Object.entries(value)){
    if(entry===undefined)continue;
    if(!ALLOWED_APPEARANCE_KEYS.has(key))return null;
    if(key==='color'){
      if(typeof entry!=='string'||!HEX_COLOR.test(entry))return null;
      out.color=entry;
      continue;
    }
    if(key==='pointShape'){
      if(entry!=='disk'&&entry!=='hollow'&&entry!=='octahedron')return null;
      out.pointShape=entry;
      continue;
    }
    if(key==='lineStyle'||key==='wireStyle'){
      if(typeof entry!=='string'||!LINE_STYLES.has(entry))return null;
      out[key]=entry;
      continue;
    }
    if(key==='shading'){
      if(typeof entry!=='string'||!SHADINGS.has(entry))return null;
      out.shading=entry;
      continue;
    }
    if(key==='planeRegion'){
      if(typeof entry!=='string'||!PLANE_REGIONS.has(entry))return null;
      out.planeRegion=entry;
      continue;
    }
    if(key==='labelFontSize'){
      if(typeof entry!=='number'||!Number.isInteger(entry)||entry<8||entry>48)return null;
      out.labelFontSize=entry;
      continue;
    }
    if(key==='localRange'){
      const range=sanitizeLocalRange(entry);
      if(!range)return null;
      out.localRange=range;
      continue;
    }
    if(key==='material'){
      const material=sanitizeMaterial(entry);
      if(!material)return null;
      out.material=material;
      continue;
    }
    const range=NUMBER_RANGES.find(([name])=>name===key);
    if(range){
      if(!finiteInRange(entry,range[1],range[2]))return null;
      out[key]=entry;
      continue;
    }
    if((BOOLEAN_KEYS as readonly string[]).includes(key)){
      if(typeof entry!=='boolean')return null;
      out[key]=entry;
      continue;
    }
    return null;
  }
  return out as Appearance;
}

export function sanitizeDefaultStyles(value:unknown):DefaultStyles|undefined{
  if(!isPlainObject(value))return undefined;
  const result:DefaultStyles={};
  for(const [kind,style] of Object.entries(value)){
    if(style===undefined)continue;
    if(!VALID_STYLE_KINDS.has(kind))return undefined;
    const clean=sanitizeAppearance(style);
    if(!clean)return undefined;
    if(Object.keys(clean).length)result[kind as ObjectKind]=clean;
  }
  return result;
}

export function parseDefaultStyles(raw:string|null):DefaultStyles|undefined{
  if(!raw)return undefined;
  try{
    return sanitizeDefaultStyles(JSON.parse(raw));
  }catch{
    return undefined;
  }
}

function resolveStorage(storage?:StorageLike|null):StorageLike|undefined{
  if(storage!==undefined)return storage??undefined;
  try{
    return typeof window!=='undefined'?window.localStorage:undefined;
  }catch{
    return undefined;
  }
}

export function loadGlobalDefaultStyles(storage?:StorageLike|null):DefaultStyles{
  const target=resolveStorage(storage);
  if(!target)return newDrawingStyles();
  try{
    const parsed=parseDefaultStyles(target.getItem(DEFAULT_STYLES_STORAGE_KEY));
    return parsed??newDrawingStyles();
  }catch{
    return newDrawingStyles();
  }
}

export function saveGlobalDefaultStyles(styles:DefaultStyles,storage?:StorageLike|null):boolean{
  const clean=sanitizeDefaultStyles(styles);
  if(!clean)return false;
  const target=resolveStorage(storage);
  if(!target)return false;
  try{
    target.setItem(DEFAULT_STYLES_STORAGE_KEY,JSON.stringify(clean));
    return true;
  }catch{
    return false;
  }
}

export function clearGlobalDefaultStyles(storage?:StorageLike|null):void{
  const target=resolveStorage(storage);
  if(!target)return;
  try{
    target.removeItem(DEFAULT_STYLES_STORAGE_KEY);
  }catch{
    // Ignore storage errors in restricted environments.
  }
}
