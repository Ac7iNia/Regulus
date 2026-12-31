import {planeStrokeSnap} from './planePicking.ts';
import {pointPickRadiusPx} from '@projective3d/interaction';
import type {DisplayVector3 as Vec,DisplayPoint,DisplayCircle,DisplaySegment,DisplayMap} from '@projective3d/contracts';
import type {XY} from './planeGeometry';

type Shapes={points:readonly DisplayPoint[];segments:readonly DisplaySegment[];circles:readonly DisplayCircle[];maps?:readonly DisplayMap[]};
// The SVG hit stroke is intentionally wider than the ink. Resolve to the
// actual visual position and keep its object ID for the construction tool.
export function planeSnap(shapes:Shapes,screen:(p:Vec)=>XY,xy:XY,p:Vec,id:string|null,label:boolean,accept:(id:string)=>boolean=()=>true){
  let nearest:DisplayPoint|undefined,best=pointPickRadiusPx**2;
  for(const point of shapes.points){
    if(!accept(point.ownerId??point.id))continue;
    if(label){
      if((point.ownerId??point.id)===id)return {id,p:point.position};
      continue;
    }
    const [x,y]=screen(point.position);
    const distance=(x-xy[0])**2+(y-xy[1])**2;
    if(distance<best){nearest=point;best=distance;}
  }
  if(nearest)return {id:nearest.ownerId??nearest.id,p:nearest.position};
  if(!id)return {id,p};
  if(!accept(id))return {id:null,p};
  const point=shapes.points.find(q=>q.id===id);
  if(point)return {id,p:point.position};
  const snapped=planeStrokeSnap(shapes,screen,xy,p,id);
  return label&&!snapped.id?{id,p}:snapped;
}
