import {materialEffectLimit,materialPalettes,type CameraEnvironment,type SurfaceMaterial,type MaterialEffect} from '@projective3d/contracts';

function record(v:unknown):v is Record<string,unknown>{
  return typeof v==='object'&&!!v&&!Array.isArray(v);
}
function choice<const T extends string>(value:unknown,list:readonly T[]):T{
  if(typeof value!=='string'||!list.includes(value as T))throw new Error('未知的材质或环境选项');
  return value as T;
}
function limit(value:unknown,min:number,max:number){
  if(typeof value!=='number'||!(value>=min&&value<=max))throw new Error('材质或灯光参数超出范围');
  return value;
}
function readEffect(effect:unknown):MaterialEffect{
  if(!record(effect)||effect.enabled!==undefined&&typeof effect.enabled!=='boolean')throw new Error('材质效果无效');
  const type=choice(effect.type,['color','palette','finish','opacity']);
  const options={...effect.enabled!==undefined&&{enabled:effect.enabled},
    ...effect.strength!==undefined&&{strength:limit(effect.strength,0,1)}};
  if(type==='color'){
    if(typeof effect.color!=='string'||!/^#[a-f0-9]{6}$/i.test(effect.color))throw new Error('材质颜色无效');
    return {type,color:effect.color,...options};
  }
  if(type==='palette')return {type,palette:choice(effect.palette,Object.keys(materialPalettes) as (keyof typeof materialPalettes)[]),...options};
  if(type==='finish')return {type,finish:choice(effect.finish,['diffuse','pearl','mirror','satin']),...options};
  return {type,...options};
}
export function readMaterial(v:unknown):SurfaceMaterial{
  if(!record(v)||v.visible3d!==undefined&&typeof v.visible3d!=='boolean')throw new Error('材质设置无效');
  const visible=v.visible3d===undefined?{}:{visible3d:v.visible3d};
  if(v.settings!==undefined){
    const s=v.settings;
    if(v.effects!==undefined||!record(s))throw new Error('材质设置无效');
    const coloring=choice(s.coloring,['inherit','gradient','independent']);
    const colors=s.colors;
    if((colors!==undefined||coloring==='independent')&&(!Array.isArray(colors)||colors.length!==3||
      !colors.every(c=>typeof c==='string'&&/^#[a-f0-9]{6}$/i.test(c))))throw new Error('材质配色无效');
    return {...visible,settings:{coloring,hue:limit(s.hue,-180,180),spread:limit(s.spread,0,1),
      ...colors!==undefined&&{colors:colors as [string,string,string]},
      finish:choice(s.finish,['diffuse','pearl','mirror','satin']),roughness:limit(s.roughness,0,1),
      gloss:limit(s.gloss,0,1),reflection:limit(s.reflection,0,1)}};
  }
  if(!Array.isArray(v.effects)||v.effects.length>materialEffectLimit)throw new Error('材质效果链无效');
  return {...visible,effects:v.effects.map(readEffect)};
}
export function readEnvironment(v:unknown):CameraEnvironment{
  if(!record(v))throw new Error('摄像机环境无效');
  return {
    ...v.preview!==undefined&&{preview:choice(v.preview,['geometry','material','art'])},
    ...v.sky!==undefined&&{sky:choice(v.sky,['studio','night','sunset','daylight'])},
    ...v.light!==undefined&&{light:choice(v.light,['camera','world','off'])},
    ...v.rotation!==undefined&&{rotation:limit(v.rotation,-180,180)},
    ...v.intensity!==undefined&&{intensity:limit(v.intensity,0,2)}
  };
}
