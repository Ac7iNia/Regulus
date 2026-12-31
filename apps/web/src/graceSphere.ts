import {decodeDrawing} from '@projective3d/document';
import {resolveText,textContext} from './textReferences';
import {typesetter} from './pageTextLayout';
import source from '../examples/grace-sphere.p3d.json?raw';

// Fit once on import. The result is an ordinary editable v1 drawing, with
// one camera and a page text. Resizing or reopening never rewrites user edits.
export async function graceSphere(width:number,height:number){
  const drawing=decodeDrawing(source);
  const view=drawing.view!,camera=view.camera!,proof=drawing.pageTexts![0];
  if(!width||!height)return drawing;
  // The file is composed for a 1.68 landscape viewport of height 15 world
  // units. Translate along the camera's right vector to keep the diagram
  // beside the proof even when the object and property panes are docked.
  const aspect=width/height;
  const span=Math.max(15,15*1.68/aspect);
  const [x,y]=camera.position.map((v,i)=>v-camera.target[i]);
  const offset=.29*(span*aspect-15*1.68)/Math.hypot(x,y);
  const move=([a,b,c]:typeof camera.target):typeof camera.target=>[a-y*offset,b+x*offset,c];
  const zoom=camera.zoom*(15/span)*Math.max(1,1.09/aspect);
  // Only names are referenced, so no worker values are needed for typesetting.
  const layout=await typesetter();
  const {note}=resolveText(proof,textContext(drawing.definitions,new Map(),new Map()));
  let size=Math.min(22,Math.ceil(width/69));
  while(size>8&&layout({...note,size},width*proof.width).height>height*(.965-proof.y))size--;
  return {...drawing,view:{...view,camera:{position:move(camera.position),target:move(camera.target),zoom}},
    pageTexts:[{...proof,size:Math.max(8,size)}]};
}
