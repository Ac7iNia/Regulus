// Lift dim strokes on graphite. The source color stays in the display snapshot
// so publication, the color picker and the saved document all see the original.
const cache=new Map<string,string>();
export function graphiteInk(hex:string){
  const known=cache.get(hex);
  if(known)return known;
  if(!/^#([\da-f]{3}|[\da-f]{6})$/i.test(hex))return hex;
  const raw=hex.length===4?hex.slice(1).replace(/./g,c=>c+c):hex.slice(1);
  const n=parseInt(raw,16),r=n>>16,g=(n>>8)&255,b=n&255;
  const lightness=.213*r+.715*g+.072*b;
  const weight=lightness<166?(166-lightness)/(255-lightness):0;
  const channel=(v:number)=>Math.round(v+(255-v)*weight).toString(16).padStart(2,'0');
  const ink=weight?'#'+channel(r)+channel(g)+channel(b):hex;
  if(cache.size>=512)cache.clear();
  cache.set(hex,ink);
  return ink;
}

// Display strokes only. Do not rewrite inks stored in snapshots or used
// by the art/paper passes. Scale all channels together to retain hue.
const paper=new Map<string,string>();
export function canvasInk(hex:string,dark:boolean,protect:boolean,publishing:boolean){
  if(!protect||publishing)return hex;
  if(dark)return graphiteInk(hex);
  const known=paper.get(hex);
  if(known)return known;
  if(!/^#([\da-f]{3}|[\da-f]{6})$/i.test(hex))return hex;
  const n=parseInt(hex.length===4?hex.slice(1).replace(/./g,c=>c+c):hex.slice(1),16);
  const rgb=[n>>16,n>>8&255,n&255];
  const y=.213*rgb[0]+.715*rgb[1]+.072*rgb[2];
  const ink=y>174?'#'+rgb.map(c=>Math.round(c*174/y).toString(16).padStart(2,'0')).join(''):hex;
  if(paper.size>=512)paper.clear();
  paper.set(hex,ink);
  return ink;
}
