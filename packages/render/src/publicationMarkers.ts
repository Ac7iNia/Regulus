import type {DisplayPoint} from '@projective3d/contracts';
import {Vector3,type OrthographicCamera,type PerspectiveCamera} from 'three/webgpu';
import {placeMarkers,type IdealMarker} from './ideal-markers.ts';
import {labelPosition,type PublicationLabel,type PublicationOptions} from './publication.ts';

// Both paper and raster captures use the actual camera, never the selected
// object's DOM position or its transient "create point" affordance.
export function publicationMarkers(camera:OrthographicCamera|PerspectiveCamera,width:number,height:number,bound:number,
  points:readonly DisplayPoint[],markers:readonly IdealMarker[],
  options:Pick<PublicationOptions,'labels'|'idealMarkers'|'multiplicityMarkers'|'crop'>){
  const result:PublicationLabel[]=[];
  if(!options.idealMarkers&&!options.multiplicityMarkers)return result;
  const obstacles=[];
  const p=new Vector3();
  for(const point of points){
    if(point.position.some(x=>Math.abs(x)>bound))continue;
    p.set(...point.position).project(camera);
    if(!(Math.abs(p.x)<=1&&Math.abs(p.y)<=1&&Math.abs(p.z)<=1))continue;
    const anchor=labelPosition(p.x,p.y,undefined,width,height);
    if(options.idealMarkers)obstacles.push({...anchor,halfWidth:8,halfHeight:8});
    const m=point.multiplicity;
    if(!options.multiplicityMarkers||m===undefined||!Number.isSafeInteger(m)||m<2)continue;
    // Reserve the upper right for the ordinary name, even if it is hidden.
    result.push({text:'×'+m,color:point.color,axis:false,
      x:anchor.x-(options.crop?.left??0)-5,y:anchor.y-(options.crop?.top??0)+30});
  }
  if(options.idealMarkers){
    const real=markers.filter(m=>m.pointId).sort((a,b)=>a.pointId!<b.pointId!?-1:a.pointId!>b.pointId!?1:0);
    const widths=real.map(m=>options.labels&&m.labelVisible?Math.min(width*.42,54+14*m.name.length):54);
    const positions=placeMarkers(real,camera,width,height,bound,obstacles,undefined,0,widths);
    real.forEach((m,i)=>{
      const at=positions[i];
      if(!at)return;
      result.push({text:'∞'+(options.labels&&m.labelVisible?m.name:''),axis:false,color:m.edge.color??'#4b638e',
        x:at.x-widths[i]/2-(options.crop?.left??0),y:at.y+13-(options.crop?.top??0)});
    });
  }
  return result;
}
