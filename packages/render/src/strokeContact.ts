import {Line2NodeMaterial,Matrix4,MeshBasicNodeMaterial,Vector3,Vector4,type Camera,type Mesh,type Node} from 'three/webgpu';
import {clipSpace,screenCoordinate,screenSize,userData,wgslFn} from 'three/tsl';
import type {DisplayFace,DisplayMap} from '@projective3d/contracts';

// A camera-facing ribbon has the depth of its centre line even at its
// lateral edges. A sloping carrier can otherwise tint or hide half of it.
// Depth is affine on a projected plane. Cover the nearest MSAA sample
// of this pixel, retaining the normal depth test against all other ink.
const planeDepth=wgslFn(`fn planeDepth(plane:vec3f, pixel:vec2f, size:vec2f)->f32{
  let uv=vec2f(2,-2)*pixel/size+vec2f(-1,1);
  let z=dot(plane,vec3f(uv,1));
  if(z<0.0 || z>1.0){return 1.0;}
  let nearest=z-dot(abs(plane.xy),1.0/size);
  return clamp(nearest-0.00000048,0.0,1.0);
}`);
const at=(name:string)=>planeDepth(userData(name,'vec3'),screenCoordinate,screenSize) as Node<'float'>;
const nearest=at('contactNear').min(at('contactFar'));

type Ink=Line2NodeMaterial|MeshBasicNodeMaterial;
const variants=new WeakMap<Ink,{ink:Ink;version:number;release:()=>void}>();
function variant(source:Ink){
  let entry=variants.get(source);
  if(!entry||entry.version!==source.version||entry.ink.maskNode!==source.maskNode){
    entry?.release();
    const ink=source instanceof Line2NodeMaterial?new Line2NodeMaterial({
      alphaToCoverage:source.alphaToCoverage,transparent:source.transparent,
      depthWrite:source.depthWrite,opacity:source.opacity
    }):source.clone();
    ink.vertexNode=source.vertexNode;
    ink.contextNode=source.contextNode;
    ink.maskNode=source.maskNode;
    ink.depthNode=clipSpace.z.div(clipSpace.w).min(nearest);
    const release=()=>{
      source.removeEventListener('dispose',release);
      variants.delete(source);
      ink.dispose();
    };
    source.addEventListener('dispose',release);
    variants.set(source,entry={ink,version:source.version,release});
  }
  entry.ink.color.copy(source.color);
  if(source instanceof Line2NodeMaterial&&entry.ink instanceof Line2NodeMaterial)entry.ink.linewidth=source.linewidth;
  return entry.ink;
}

// A construction reference alone does not prove that this entire curve
// lies on a plane. Test the original chart vertices, not the expanded
// ribbon. Ordinary segments were already checked by planeStrokeGroups.
function incident(mesh:Mesh,p:Vector4){
  const {vertices:v,indices}=mesh.userData as Partial<DisplayMap>;
  if(!v)return true;
  const tolerance=v instanceof Float32Array?4*2**-23:64*Number.EPSILON;
  for(let j=0;j<(indices?.length||v.length/3);j++){
    const i=3*(indices?.[j]??j);
    const x=v[i]*p.x,y=v[i+1]*p.y,z=v[i+2]*p.z;
    const scale=Math.max(1,Math.abs(x)+Math.abs(y)+Math.abs(z),Math.abs(p.w));
    if(!(Math.abs(x+y+z+p.w)<=tolerance*scale))return false;
  }
  return true;
}

export class StrokeContact{
  private readonly planes=new Map<string,Vector4>();
  private readonly ribbons=new Map<Mesh,Vector4[]>();

  plane(face:DisplayFace){
    if(face.wireframe||face.opacity===0&&!face.occlude)return;
    const [p,q,r]=face.vertices.map(v=>new Vector3(...v));
    const n=q.sub(p).cross(r.sub(p)).normalize();
    if(n.lengthSq())this.planes.set(face.id,new Vector4(n.x,n.y,n.z,-n.dot(p)));
  }

  attach(mesh:Mesh,carriers:readonly string[]){
    const planes=carriers.map(k=>this.planes.get(k)).filter(p=>p!==undefined).filter(p=>incident(mesh,p));
    if(planes.length)this.ribbons.set(mesh,planes);
  }

  draw(camera:Camera,draw:()=>void){
    if(!this.ribbons.size)return draw();
    const transform=new Matrix4().multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse).transpose();
    const saved=new Map<Mesh,Ink>();
    const row=new Vector4();
    try{
      for(const [mesh,planes] of this.ribbons){
        const source=mesh.material;
        if(!mesh.visible||!(source instanceof MeshBasicNodeMaterial||source instanceof Line2NodeMaterial))continue;
        // All carriers share one projected line. Their depth gradients
        // differ only along its normal, so the two extreme slopes suffice.
        let low:Vector3|undefined,high:Vector3|undefined;
        const direction=new Vector3(),v=new Vector3();
        for(const plane of planes){
          row.copy(plane).applyMatrix4(transform);
          v.set(-row.x/row.z,-row.y/row.z,-row.w/row.z);
          if(!Number.isFinite(v.x+v.y+v.z))continue;
          if(!low||!high){low=v.clone();high=v.clone();continue;}
          if(!direction.lengthSq())direction.subVectors(v,low);
          const k=v.dot(direction);
          if(k<low.dot(direction))low.copy(v);
          if(k>high.dot(direction))high.copy(v);
        }
        if(!low||!high)continue;
        mesh.userData.contactNear=low;
        mesh.userData.contactFar=high;
        saved.set(mesh,source);
        mesh.material=variant(source);
      }
      draw();
    }finally{
      for(const [mesh,source] of saved)mesh.material=source;
    }
  }
}
