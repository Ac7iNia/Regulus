export type LabelIdentity={objectId?:string;text?:string;direction?:string};
export type LabelShifts=Readonly<Record<string,readonly [number,number]>>;
export const labelKey=({objectId,text,direction}:LabelIdentity)=>JSON.stringify([objectId,direction,text]);

// Shifts are stored in page bp. The framing canvas still uses the full
// source camera, before cropping, placing columns or scaling the drawing.
export function shiftedAnchor<T extends {x:number;y:number}>(anchor:T,identity:LabelIdentity,projection:number,shifts?:LabelShifts){
  const offset=identity.objectId&&identity.text&&shifts?.[labelKey(identity)];
  return offset?{...anchor,x:anchor.x+offset[0]/projection,y:anchor.y+offset[1]/projection}:anchor;
}

type Box=readonly [number,number,number,number];
export function limitLabelShift(bounds:Box,clip:Box,dx:number,dy:number):[number,number]{
  // Keep ordinary names inside the drawing. Oversize formulas can pan
  // between either edge without disappearing into a margin.
  const fit=(value:number,a:number,b:number)=>Math.max(Math.min(a,b),Math.min(value,Math.max(a,b)));
  return [fit(dx,clip[0]-bounds[0],clip[2]-bounds[2]),fit(dy,clip[1]-bounds[1],clip[3]-bounds[3])];
}
