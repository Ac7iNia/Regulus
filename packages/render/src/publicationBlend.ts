type RGB=[number,number,number];
type Backdrop={premultiplied:RGB;alpha:number;exact:boolean};

// The page and isolated forms use DeviceRGB. Work in premultiplied linear
// light, solving for just the source ink that makes the reader's encoded
// source-over equal the target. The PDF still paints each original layer.
export function backdrop(transparent=false):Backdrop{
  const a=transparent?0:1;
  return {premultiplied:[a,a,a],alpha:a,exact:true};
}
export const encode=(x:number)=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
export const decode=(x:number)=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
export function paintLayer(b:Backdrop,source:RGB,opacity:number):RGB{
  if(!opacity)return source;
  const behind=b.alpha*(1-opacity),a=opacity+behind,p=b.premultiplied;
  if(!behind){
    for(let i=0;i<3;i++)p[i]=opacity*source[i];
    b.alpha=a;b.exact=true;
    return source;
  }
  const ink:RGB=[0,0,0];
  for(let i=0;i<3;i++){
    const bottom=p[i]/b.alpha;
    p[i]=opacity*source[i]+(1-opacity)*p[i];
    const channel=(a*encode(p[i]/a)-behind*encode(bottom))/opacity;
    // There need not be an in-gamut solution (e.g. white over black).
    // Never substitute a clipped hue or change the object's opacity.
    if(!(channel>=-1e-10&&channel<=1+1e-10))b.exact=false;
    ink[i]=decode(Math.min(1,Math.max(0,channel)));
  }
  b.alpha=a;
  return b.exact?ink:source;
}
