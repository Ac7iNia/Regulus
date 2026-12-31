export type Tone='light'|'dark';
export type Appearance={shell:Tone;canvas:Tone};
export const appearanceKey='projective3d.appearance.v1';
export const defaultAppearance:Appearance={shell:'light',canvas:'light'};

export function readAppearance(raw:string|null):Appearance{
  try{
    const value=JSON.parse(raw??'null');
    const tone=(key:keyof Appearance):Tone=>value?.[key]==='dark'||value?.[key]==='light'?value[key]:defaultAppearance[key];
    return {shell:tone('shell'),canvas:tone('canvas')};
  }catch{return defaultAppearance;}
}

// The editor accepts CSS shorthand, the existing document stores #rrggbb.
export function normalizedColor(text:string){
  const value=text.trim().replace(/^#/,'').toLowerCase();
  if(!/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(value))return;
  return '#'+(value.length===3?value.replace(/./g,c=>c+c):value);
}
