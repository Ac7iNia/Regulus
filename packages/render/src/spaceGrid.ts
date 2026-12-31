import {Color,Line2NodeMaterial,type Group} from 'three/webgpu';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import type {DisplaySpaceGrid} from '@projective3d/contracts';

// Only comparison views allocate these buffers. The grid has no document
// objects, labels or pick targets, and moving the camera needs no new data.
export function spaceGridLayer(parent:Group,colors:readonly string[]){
  // Use a light opaque stroke. The transparent pass can wash the lines
  // out on white WebGPU canvases. Leave the depth buffer to the objects.
  const paper=new Color(0xffffff);
  const axes=colors.map(color=>{
    const material=new Line2NodeMaterial();
    material.color.set(color).lerp(paper,.22);material.linewidth=1.25;
    material.alphaToCoverage=false;material.depthWrite=false;
    const mesh=new LineSegments2(new LineSegmentsGeometry(),material);
    mesh.frustumCulled=false;mesh.visible=false;parent.add(mesh);
    let buffer=new Float32Array(0);
    return {
      set(segments?:readonly number[]){
        mesh.visible=!!segments?.length;
        if(!segments?.length)return;
        if(segments.length>buffer.length){
          mesh.geometry.dispose();
          buffer=new Float32Array(6*2**Math.ceil(Math.log2(segments.length/6)));
          mesh.geometry=new LineSegmentsGeometry().setPositions(buffer);
        }
        buffer.set(segments);
        mesh.geometry.instanceCount=segments.length/6;
        mesh.geometry.getAttribute('instanceStart').needsUpdate=true;
      },
      dispose(){mesh.removeFromParent();mesh.geometry.dispose();material.dispose();}
    };
  });
  return {
    set(rows?:DisplaySpaceGrid){axes.forEach((axis,i)=>axis.set(rows?.[i]));},
    dispose(){axes.forEach(axis=>axis.dispose());}
  };
}
