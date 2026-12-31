import type {ConstructionResult} from '@projective3d/contracts';
import type {GgbNode} from './ggbTypes.ts';

// GeoGebra emits the ring, then its ordered vertices and consecutive edges.
// The native ring can start at a different corner or run in reverse. Match
// only an unambiguous rotation/reflection of the computed ring. The snapshot
// supplies no coordinates to the constructed points.
export function prepareGgbSection(step:GgbNode[],append:(nodes:GgbNode[])=>void,
    value:(label:string)=>ConstructionResult|undefined):GgbNode[]{
  const [region,...parts]=step;
  append([region]);
  const result=value(region.label),n=parts.length/2;
  if(result?.status!=='valid'||result.value.kind!=='polygon'||result.display?.length!==n||![3,4].includes(n))
    throw new Error('截面顶点数与源图不符');
  const points=result.display;
  const matches:number[][]=[];
  for(const direction of [1,-1])for(let first=0;first<n;first++){
    const order=Array.from({length:n},(_,i)=>(first+direction*i+n)%n);
    const fits=order.every((j,i)=>{
      const hint=parts[i].hint;
      if(!hint&&parts[i].internal)return true;
      if(hint?.length!==4||!hint.every(v=>v.trim()&&Number.isFinite(Number(v))))return false;
      const w=Number(hint[3]);
      if(!w)return false;
      const p=hint.slice(0,3).map(v=>Number(v)/w);
      const residual=Math.hypot(...p.map((x,k)=>x-points[j][k]));
      return Number.isFinite(residual)&&residual<=1e-9*Math.max(1,...p.map(Math.abs));
    });
    if(fits)matches.push(order);
  }
  if(matches.length!==1)throw new Error('截面顶点无法唯一对应源图');
  return parts.map((p,i)=>i<n?{...p,body:region.label+'.v'+(matches[0][i]+1)}:p);
}
