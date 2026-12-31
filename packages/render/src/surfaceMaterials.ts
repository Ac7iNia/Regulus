import {Color,SRGBColorSpace} from 'three/webgpu';
import {materialPalettes,type CameraEnvironment,type CameraPreview,type DisplaySnapshot,type DisplaySurfaceStyle,type MaterialEffect,type MaterialSettings} from '@projective3d/contracts';
import type {PublicationArt} from './publication.ts';

type Finish=NonNullable<MaterialEffect['finish']>;
// Gloss, mirror, iridescence and satin sheen are independent lobes.
const finishes:Record<Finish,readonly [number,number,number,number]>={
  diffuse:[0,0,0,0],pearl:[.8,0,1,0],mirror:[1,1,0,0],satin:[.22,0,0,1]
};
const amount=({strength=1}:MaterialEffect)=>Number.isFinite(strength)?Math.max(0,Math.min(1,strength)):1;
const effects=(s:DisplaySurfaceStyle,art?:PublicationArt)=>
  !s.wireframe&&(art||s.material?.visible3d)?s.material?.effects:undefined;

export function hasFinish(s:DisplaySurfaceStyle){
  return !!(!s.wireframe&&s.material?.visible3d&&s.material.settings)||
    !!effects(s)?.some(e=>e.type!=='opacity'&&e.enabled!==false&&amount(e)>0);
}

// Preview is deliberately non-destructive. Only explicit publication settings
// may replace the source opacity, and geometry does not run a studio pass.
export const previewArt:PublicationArt=Object.freeze({preset:'pearl',originalColors:true,preserveOpacity:true});
export function previewSnapshot(source:DisplaySnapshot,preview:CameraPreview='material'){
  if(preview==='geometry')return {snapshot:source,materials:false};
  // Both live studio modes share the same opacity and picking rules.
  const snapshot=materialSnapshot(source);
  const materials=preview==='art'||snapshot.faces.some(hasFinish)||!!snapshot.spheres?.some(hasFinish)||
    !!snapshot.surfaces?.some(hasFinish)||!!snapshot.maps?.some(m=>m.kind==='surface'&&hasFinish(m));
  return {snapshot,materials};
}

// Opacity is a value, so zero is meaningful. All passes, including picks,
// transparent sorting and point attenuation, need the same resolved value.
export function materialSnapshot(source:DisplaySnapshot,art?:PublicationArt):DisplaySnapshot{
  let changed=false;
  function resolve<T extends DisplaySurfaceStyle>(s:T):T{
    if(s.wireframe)return s;
    let alpha:number|undefined;
    for(const e of effects(s,art)??[])if(e.type==='opacity'&&e.enabled!==false)alpha=amount(e);
    if(alpha===undefined&&art&&!art.preserveOpacity&&s.opacity!==0)alpha=1;
    if(alpha===undefined)return s;
    if(!art&&s.pickOpacity!==undefined){
      // Temporary inspection fades the material, preserving normal pickability.
      const opacity=Math.min(.09,alpha*.3);
      if(s.opacity===opacity&&s.pickOpacity===alpha)return s;
      changed=true;
      return {...s,pickOpacity:alpha,opacity};
    }
    if(s.opacity===alpha)return s;
    changed=true;
    return {...s,opacity:alpha};
  }
  const faces=source.faces.map(resolve),spheres=source.spheres?.map(resolve),surfaces=source.surfaces?.map(resolve);
  const maps=source.maps?.map(m=>m.kind==='surface'?resolve(m):m);
  return changed?{...source,faces,spheres,surfaces,maps}:source;
}

// The middle stop always remains the style color. Derive the outer stops
// in display HSL, then let Three interpolate their linear RGB values.
export function materialColors(color:string,{coloring,colors,hue,spread}:MaterialSettings):readonly [string,string,string]{
  if(coloring==='independent'&&colors)return colors;
  if(coloring!=='gradient')return [color,color,color];
  const {h,s,l}=new Color(color).getHSL({h:0,s:0,l:0},SRGBColorSpace);
  const stop=(shift:number,light:number)=>'#'+new Color().setHSL(h+shift/360,s,light,SRGBColorSpace).getHexString();
  return [stop(-hue,l*(1-spread)),color,stop(hue,l+(1-l)*spread)];
}

// Every palette has the same two interpolation intervals. Folding the
// ordered colour operations into its three stops is exactly equivalent to
// mixing each layer per fragment, including a later colour covering a ramp.
export function surfacePaint(s:DisplaySurfaceStyle&{color?:string},phase:number,art?:PublicationArt){
  const rgb=new Color(s.color??'#7797c7');
  const ramp=[rgb.clone(),rgb,rgb.clone()];
  const coating=[0,0,0,0];
  const blend=(colors:readonly string[],weight:number)=>{
    for(let i=0;i<3;i++){
      if(weight===1)ramp[i].set(colors[i]);
      else ramp[i].lerp(new Color(colors[i]),weight);
    }
  };
  const gloss=art?.gloss;
  const settings=!s.wireframe&&(art||s.material?.visible3d)?s.material?.settings:undefined;
  if(settings){
    blend(materialColors(s.color??'#7797c7',settings),1);
    const [,,pearl,satin]=finishes[settings.finish];
    coating.splice(0,4,settings.gloss,settings.reflection,pearl,satin);
  }else if(art){
    coating[0]=gloss!==undefined&&Number.isFinite(gloss)?Math.max(0,Math.min(1,gloss)):.8;
    if(!art.originalColors){
      // Preserve the original studio presets when there is no local colour.
      if(art.preset==='mint')for(const c of ramp)c.setRGB(.47,.89,.68);
      else{
        ramp[0].setRGB(.29,.88,.71);
        ramp[1].setRGB(.45,.65,.96);
        ramp[2].setRGB(.99,.66,.91);
      }
    }
  }
  for(const e of effects(s,art)??[]){
    const weight=amount(e);
    if(e.enabled===false||!weight)continue;
    switch(e.type){
      case 'color':{
        const color=e.color??'#7797c7';
        blend([color,color,color],weight);
        break;
      }
      case 'palette':blend(materialPalettes[e.palette??'pearl'],weight);break;
      case 'finish':{
        const target=finishes[e.finish??'pearl'];
        for(let i=0;i<4;i++)coating[i]=weight===1?target[i]:coating[i]+(target[i]-coating[i])*weight;
        break;
      }
    }
  }
  return {middle:[...rgb.toArray(),phase],low:ramp[0].toArray(),high:ramp[2].toArray(),coating,roughness:settings?.roughness??0};
}

export function lightingSettings({sky='studio',light='camera',intensity=1,rotation=0}:CameraEnvironment={}){
  const angle=Number.isFinite(rotation)?rotation*Math.PI/180:0;
  return [(['studio','night','sunset','daylight'] as const).indexOf(sky),light==='world'?1:0,
    light==='off'?0:Number.isFinite(intensity)?Math.max(0,Math.min(2,intensity)):1,angle] as const;
}

// Keep evaluating unedited v1 layers in order. When their properties are
// edited, start from the evaluated stops rather than picking a single layer.
export function legacySettings(color:string,effects:readonly MaterialEffect[]):MaterialSettings{
  const {low,middle,high,coating:[gloss,reflection,pearl,satin]}=
    surfacePaint({color,material:{visible3d:true,effects}},0);
  const independent=effects.some(e=>(e.type==='palette'||e.type==='color')&&e.enabled!==false&&amount(e)>0);
  const hex=(v:number[])=>'#'+new Color().fromArray(v).getHexString();
  return {coloring:independent?'independent':'inherit',hue:28,spread:.33,
    ...independent&&{colors:[hex(low),hex(middle),hex(high)] as const},
    finish:reflection>Math.max(pearl,satin)?'mirror':pearl>satin?'pearl':satin>0?'satin':'diffuse',
    gloss,reflection,roughness:0};
}
