import {DynamicDrawUsage,GreaterDepth,InstancedBufferAttribute,Line2NodeMaterial,
  Matrix4,Vector3,type BufferGeometry,type OrthographicCamera,type PerspectiveCamera,type MeshBasicNodeMaterial} from 'three/webgpu';
import {attribute,bool,screenCoordinate,screenDPR,wgslFn} from 'three/tsl';
import type {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import type {DisplayCircle,DisplayMap,LineStyle} from '@projective3d/contracts';
import type {StrokeGapMask} from './strokeGapMask.ts';

export function patternIndex(style?:LineStyle) {
  return style==='dotted'?1:style==='dashed'?2:style==='dash-dot'?3:0;
}

// Each instance carries an orthonormal coordinate frame in CSS pixels.
// Interpolating distances in world space makes dashes shrink with depth.
// The two offsets recover the arc length and the distance from the centreline.
const mask=wgslFn(`fn strokeInk(pixel:vec2<f32>, frame:vec4<f32>, params:vec2<f32>, hidden:f32)->bool {
  let mode=select(params.x,2.0,hidden>0.0);
  if (mode<0.5) { return true; }
  let radius=params.y;
  let scale=max(1.0,sqrt(radius/1.35));
  let period=select(select(23.0,16.0,mode<2.5),7.0,mode<1.5)*scale;
  let len=select(9.0*scale,0.0,mode<1.5);
  let s=dot(pixel,frame.xy)+frame.z;
  let t=s-period*floor((s+3.5*scale)/period);
  var dx=max(-t,t-len);
  if(mode>2.5){dx=min(dx,abs(t-16.0*scale));}
  let dy=dot(pixel,vec2<f32>(-frame.y,frame.x))+frame.w;
  return dx<=0.0 || dx*dx+dy*dy<=radius*radius;
}`);
export function patternMaterial(material:MeshBasicNodeMaterial|Line2NodeMaterial,hidden=false){
  material.maskNode=mask(screenCoordinate.div(screenDPR),attribute('dashFrame','vec4'),
    attribute('dashParams','vec4').xy,hidden?1:0) as ReturnType<typeof bool>;
  if(hidden){
    material.depthFunc=GreaterDepth;
    material.depthWrite=false;
    material.transparent=true;
    material.opacity=.72;
  }
}
export function patternBuffers(geometry:BufferGeometry,count:number){
  const buffer=(n:number)=>new InstancedBufferAttribute(new Float32Array(count*n),n).setUsage(DynamicDrawUsage);
  const frames=buffer(4),params=buffer(4),ranges=buffer(2);
  geometry.setAttribute('gapRange',ranges);
  geometry.setAttribute('dashFrame',frames);
  geometry.setAttribute('dashParams',params);
  return {frames,params,ranges};
}
type Buffers=ReturnType<typeof patternBuffers>;
export function patternFrame(buf:Buffers,index:number,a:Vector3,b:Vector3,mode:number,radius:number,arc=0){
  const length=Math.hypot(b.x-a.x,b.y-a.y);
  const u=length?(b.x-a.x)/length:1,v=length?(b.y-a.y)/length:0;
  buf.frames.setXYZW(index,u,v,arc-a.x*u-a.y*v,a.x*v-a.y*u);
  buf.params.setXYZW(index,mode,radius,arc,arc+length);
  return arc+length;
}
export function uploadPatterns(buf:Buffers){
  buf.frames.needsUpdate=buf.params.needsUpdate=true;
}

export function strokeProjector(camera:PerspectiveCamera|OrthographicCamera,width:number,height:number,gaps?:StrokeGapMask){
  const matrix=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const {near,far}=camera,m=camera.matrixWorldInverse.elements.slice();
  const depth=(p:Vector3)=>-(m[2]*p.x+m[6]*p.y+m[10]*p.z+m[14]);
  const a=new Vector3(),b=new Vector3(),original=new Vector3();
  function project(v:Vector3){
    v.applyMatrix4(matrix);
    v.set((v.x+1)*width*.5,(1-v.y)*height*.5,0);
  }
  return {
    edge(buf:Buffers,i:number,transform:Matrix4,style:LineStyle|undefined,radius:number){
      a.set(0,-1,0).applyMatrix4(transform);b.set(0,1,0).applyMatrix4(transform);
      const z=gaps?depth(a):0,w=gaps?depth(b):0;
      project(a);project(b);
      gaps?.add({x:a.x,y:a.y,u:b.x,v:b.y,z,w,attribute:buf.ranges,index:i,style,phase:0,radius});
      patternFrame(buf,i,a,b,patternIndex(style),radius);
    },
    curve(mesh:LineSegments2,style:LineStyle|undefined){
      const geometry=mesh.geometry;
      const start=geometry.getAttribute('instanceStart'),end=geometry.getAttribute('instanceEnd');
      const buf:Buffers={frames:geometry.getAttribute('dashFrame') as InstancedBufferAttribute,
        ranges:geometry.getAttribute('gapRange') as InstancedBufferAttribute,
        params:geometry.getAttribute('dashParams') as InstancedBufferAttribute};
      const mode=patternIndex(style);
      let arc=0;
      for(let i=0;i<start.count;i++){
        // A clipped gap, pole or a new connected component starts a new path.
        if(i&&!(start.getX(i)===end.getX(i-1)&&start.getY(i)===end.getY(i-1)&&start.getZ(i)===end.getZ(i-1)))arc=0;
        a.fromBufferAttribute(start,i);b.fromBufferAttribute(end,i);
        if(mesh.userData?.usesFocus){a.applyQuaternion(mesh.quaternion);b.applyQuaternion(mesh.quaternion);}
        a.add(mesh.position);b.add(mesh.position);
        // Match the wide-line shader. A sample at the eye must not reverse
        // the dash direction or inject infinite length into the next segment.
        const x=depth(a),y=depth(b);
        if(Math.max(x,y)<near||Math.min(x,y)>far){
          arc=0;buf.frames.setXYZW(i,1,0,0,0);buf.params.setXY(i,mode,1);continue;
        }
        if(x<near||x>far||y<near||y>far){
          original.copy(a);
          if(x<near||x>far){
            a.lerp(b,((x<near?near:far)-x)/(y-x));
            arc=0;
          }
          if(y<near||y>far)b.lerp(original,((y<near?near:far)-y)/(x-y));
        }
        project(a);project(b);
        if(!Number.isFinite(a.x+a.y+b.x+b.y)){
          arc=0;buf.frames.setXYZW(i,1,0,0,0);buf.params.setXY(i,mode,1);continue;
        }
        const radius=mesh.material.linewidth*.5;
        gaps?.add({x:a.x,y:a.y,u:b.x,v:b.y,z:Math.max(near,Math.min(far,x)),w:Math.max(near,Math.min(far,y)),
          radius,phase:arc,style,attribute:buf.ranges,index:i,path:mesh});
        arc=patternFrame(buf,i,a,b,mode,radius,arc);
      }
      uploadPatterns(buf);
    }
  };
}

export function hiddenCurve(){
  const material=new Line2NodeMaterial();
  material.alphaToCoverage=false;
  patternMaterial(material,true);
  return material;
}
export function disposeCurve(mesh:LineSegments2){
  mesh.material.dispose();
  mesh.userData.hiddenInk?.dispose();
}

export function circlePath(circle:DisplayCircle):DisplayMap {
  const {center,normal,radius,...rest}=circle;
  const n=new Vector3(...normal).normalize(),u=new Vector3(0,0,1);
  if(Math.abs(n.z)>.9)u.set(1,0,0);
  u.cross(n).normalize();
  const v=new Vector3().crossVectors(n,u),vertices:number[]=[],indices:number[]=[];
  const p=new Vector3(),count=384;
  for(let i=0;i<count;i++){
    const angle=i*2*Math.PI/count;
    p.set(...center).addScaledVector(u,radius*Math.cos(angle)).addScaledVector(v,radius*Math.sin(angle));
    vertices.push(p.x,p.y,p.z);indices.push(i,(i+1)%count);
  }
  return {...rest,kind:'curve',vertices,indices,normals:[]};
}
