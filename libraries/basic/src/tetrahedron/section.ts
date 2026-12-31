import type {GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {compute} from '@projective3d/library';

// Count incident vertices only once, including when a whole edge lies in the
// plane. Other hits must lie strictly inside the corresponding closed edge.
export function sectionRing(kernel:KernelPort,vertices:readonly HomogeneousInput[],plane:HomogeneousInput){
  const hits:{edge:number;point:HomogeneousInput}[]=[];
  const on=vertices.map((point,i)=>{
    compute(kernel,{protocolVersion:1,op:'affine-real',point});
    const incident=compute(kernel,{protocolVersion:1,op:'incident',point,plane});
    if(incident)hits.push({edge:1<<i,point});
    return incident;
  });
  for(let i=0;i<4;i++)for(let j=i+1;j<4;j++){
    if(on[i]||on[j])continue;
    const hit=kernel.evaluate({protocolVersion:1,op:'construct',tool:'IntersectLinePlane',
      lines:[[vertices[i],vertices[j]]],planes:[plane],extent:'segment'});
    if(hit.status==='undefined'&&hit.reason==='parameter outside path domain')continue;
    if(hit.status!=='exact')throw hit;
    hits.push({edge:(1<<i)|(1<<j),point:(hit.value as GeometryValue).coordinates!});
  }
  if(hits.length<3)return ['平面与四面体不相交','截面退化为一个顶点','截面退化为一条棱'][hits.length];
  if(hits.length===4){
    // A quadrilateral cuts two pairs of opposite edges. Its diagonally
    // opposite vertices come from disjoint edges, independent of the camera.
    const opposite=hits.findIndex(h=>!(hits[0].edge&h.edge));
    if(opposite<0)throw {status:'unsupported'};
    [hits[2],hits[opposite]]=[hits[opposite],hits[2]];
  }
  return hits.map(h=>h.point);
}
