// Half the visible height per unit eye distance. On narrow canvases reserve
// the same horizontal margin for the axes in 3D and the parameter chart.
export const cameraHalfSpan=(width:number,height:number)=>
  Math.tan(21*Math.PI/180)*Math.max(1,1.09*height/width);
export const verticalFov=(halfSpan:number)=>Math.atan(halfSpan)*360/Math.PI;
export const dollyDistance=(distance:number,factor:number)=>distance/factor;

// Express chart clipping in fractions of eye distance for both GPU and input.
export const chartDepth={near:.025,far:256} as const;
export type ChartTarget={x:number;y:number;z:number};
export function chartAxes(yaw:number,pitch:number){
  const a=Math.cos(yaw),b=Math.sin(yaw),c=Math.cos(pitch),s=Math.sin(pitch);
  return {right:[a,b,0],up:[-b*s,a*s,c],eye:[b*c,-a*c,s]} as const;
}
