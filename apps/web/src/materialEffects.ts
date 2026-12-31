import {materialPalettes,type MaterialEffect,type MaterialSettings,type SurfaceMaterial} from '@projective3d/contracts';
import {legacySettings} from '@projective3d/render/materials';

export type Finish=MaterialSettings['finish'];
export const paletteNames={pearl:'珍珠',mint:'薄荷',sunset:'晚霞',ocean:'海洋'} as const;
export const finishNames={diffuse:'漫反射',pearl:'珠光',satin:'缎面',mirror:'镜面'} as const;
export const finishes={
  diffuse:{roughness:.65,gloss:0,reflection:0},
  pearl:{roughness:.24,gloss:.8,reflection:.12},
  satin:{roughness:.55,gloss:.28,reflection:0},
  mirror:{roughness:.04,gloss:.95,reflection:1}
} as const;
export const initialMaterial:MaterialSettings={coloring:'inherit',hue:28,spread:.33,finish:'diffuse',...finishes.diffuse};
export const materialPresets:readonly {name:string;settings:MaterialSettings}[]=[
  {name:'柔光',settings:initialMaterial},
  {name:'珠光',settings:{...initialMaterial,coloring:'gradient',finish:'pearl',...finishes.pearl}},
  {name:'薄荷',settings:{...initialMaterial,coloring:'independent',colors:materialPalettes.mint,finish:'satin',...finishes.satin}},
  {name:'镜面',settings:{...initialMaterial,finish:'mirror',...finishes.mirror}}
];

// Existing chains without a view flag keep their publication-only default.
export const materialVisible=(value?:SurfaceMaterial)=>value===undefined||!!value.visible3d;
export const settingsForMaterial=(color:string,value?:SurfaceMaterial)=>
  value?.settings??(value?.effects?legacySettings(color,value.effects):initialMaterial);

export function sameSettings(a?:MaterialSettings,b?:MaterialSettings){
  if(!a||!b)return a===b;
  return a.coloring===b.coloring&&a.finish===b.finish&&a.gloss===b.gloss&&a.reflection===b.reflection&&
    a.roughness===b.roughness&&a.spread===b.spread&&a.hue===b.hue&&
    a.colors?.join().toLowerCase()===b.colors?.join().toLowerCase();
}

// A preset or group can contain both explicit and implicit defaults.
export function sameEffects(a:readonly MaterialEffect[]=[],b:readonly MaterialEffect[]=[]){
  return a===b||a.length===b.length&&a.every((e,i)=>{
    const other=b[i];
    if(e.type!==other.type||(e.enabled!==false)!==(other.enabled!==false)||(e.strength??1)!==(other.strength??1))return false;
    switch(e.type){
      case 'color':return e.color?.toLowerCase()===other.color?.toLowerCase();
      case 'palette':return e.palette===other.palette;
      case 'finish':return e.finish===other.finish;
      case 'opacity':return true;
    }
  });
}
