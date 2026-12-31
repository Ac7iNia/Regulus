import type {DisplaySurfaceStyle} from '@projective3d/contracts';

export const pickThrough=(surface:DisplaySurfaceStyle)=>(surface.pickOpacity??surface.opacity??1)<=.05;

// Only absorb roundoff in a ray distance. A fixed relative display
// tolerance can let a distinct stroke win through an opaque sheet.
export const depthSlack=(d:number)=>32*Number.EPSILON*Math.max(1,Math.abs(d));
export const tiedDepth=(a:number,b:number)=>Math.abs(a-b)<=Math.max(depthSlack(a),depthSlack(b));

// Distance increases away from the eye. Record opaque surfaces before
// filtering by tool so an ineligible sheet still blocks objects behind it.
export function pickDepth(){
  let stop=Infinity;
  return {
    block(distance:number){if(Number.isFinite(distance))stop=Math.min(stop,distance);},
    visible(distance:number){return Number.isFinite(distance)&&(distance<=stop||tiedDepth(distance,stop));}
  };
}
