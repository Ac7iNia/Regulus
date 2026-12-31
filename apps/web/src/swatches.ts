import {useSyncExternalStore} from 'react';

const palette=(colors:string)=>colors.split(' ').map(hex=>'#'+hex);
export const palettes={
  基础:palette('267c70 2784e5 5751d8 9a53cf d44378 e55b49 df8e2b 34445f 55ab64 38b8bf 194c9e 6c3186 a91239 9e562f f2c246 818991'),
  霓虹:palette('00ffc2 10d9ff 5271ff 9d4bff ff2ed1 ff315e ff893a ffed36 8dff45 16efa2 00a3fe 6650ff c71aff fd5278 ffb764 ecf8ff'),
  清新:palette('4ba793 64b7cc 7694cb ab90cc e69fba eb8e7a e6b262 637989 8bc584 94dacf 84c0ef b9b1e6 f1b4c6 f9b59a ebd68b a7b8bd'),
  复古:palette('315f54 44798b 3c4b72 725675 90405c b8523c c48a3e 473830 7b895a 82a59b 788da2 ad8c91 d29082 d99461 dabb73 908378')
};
export type PaletteName=keyof typeof palettes|'自定义';
type Choice={name:PaletteName;custom?:readonly string[]};
const key='projective3d.swatches.v1',initial:Choice={name:'基础'};
export function readPalette(raw:string|null):Choice{
  try{
    const data=JSON.parse(raw??'null');
    const custom=Array.isArray(data?.custom)&&data.custom.length===16&&
      data.custom.every((v:unknown)=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v))?data.custom:undefined;
    const name=typeof data?.name==='string'&&(Object.hasOwn(palettes,data.name)||data.name==='自定义'&&custom)?data.name:'基础';
    return custom?{name,custom}:{name};
  }catch{return initial;}
}
const listeners=new Set<()=>void>();
let active:Choice|undefined;
function current(){
  if(!active){
    try{active=readPalette(window.localStorage.getItem(key));}catch{active=initial;}
  }
  return active;
}
function watch(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn);};}
export function usePalette(){
  const selected=useSyncExternalStore(watch,current,()=>initial);
  const colors=selected.name==='自定义'?selected.custom!:palettes[selected.name];
  function choose(name:PaletteName,custom=selected.custom){
    active={name,custom};
    try{window.localStorage.setItem(key,JSON.stringify(active));}catch{/* Session-only colors when storage is blocked. */}
    for(const notify of listeners)notify();
  }
  return {colors,choose,...selected};
}
