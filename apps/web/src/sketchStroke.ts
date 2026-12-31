// The icon file format stores polylines, including closed shapes, on a
// 240-unit square. Keep the whole stroke inside it, even at the boldest width.
export type SketchTool='pen'|'line'|'rectangle'|'circle';
export function sketchPosition(x:number,y:number,margin:number){
  const axis=(n:number)=>Math.min(240-margin,Math.max(margin,Math.round(n)));
  return [axis(x),axis(y)];
}

export function sketchStroke(tool:SketchTool,origin:number[],cursor:number[],margin:number,points=origin){
  const [a,b]=origin,[x,y]=cursor;
  if(tool==='pen'){
    if(points.length>=1024||Math.hypot(points.at(-2)!-x,points.at(-1)!-y)<3)return points;
    return [...points,x,y];
  }
  if(a===x&&b===y)return [a,b];
  if(tool==='line')return [a,b,x,y];
  if(tool==='rectangle')return [a,b,x,b,x,y,a,y,a,b];
  // Start at the centre, then drag to the circumference. Clamp the radius,
  // not individual samples, so a circle near an edge cannot become flat.
  const radius=Math.min(Math.hypot(x-a,y-b),a-margin,b-margin,240-margin-a,240-margin-b);
  if(!radius)return [a,b];
  const steps=4*Math.max(4,Math.ceil(Math.PI*Math.sqrt(radius)));
  const ring:number[]=[];
  for(let i=0;i<steps;i++){
    const t=2*Math.PI*i/steps;
    ring.push(a+Math.round(radius*Math.cos(t)),b+Math.round(radius*Math.sin(t)));
  }
  return [...ring,ring[0],ring[1]];
}
