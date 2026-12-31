import {BufferAttribute,BufferGeometry,Color,DoubleSide,DynamicDrawUsage,Float32BufferAttribute,InstancedBufferAttribute,StaticDrawUsage,
  InstancedMesh,Matrix4,Mesh,MeshBasicNodeMaterial,Vector3,type Scene} from 'three/webgpu';
import {attribute,bool,positionGeometry,screenCoordinate,screenDPR,varying,wgslFn} from 'three/tsl';
import {glyphMaterial,hollowRadius,pointBuffer,pointGeometry,pointMode} from './pointGlyph.ts';
import {patternBuffers,patternFrame,patternIndex,patternMaterial,uploadPatterns} from './strokePatterns.ts';
import {strokeRadius} from './screen-size.ts';
import type {PlaneGpuFrame} from './planeGpu.ts';
import {planeProjection,type Layer,type XY} from './planeGpuGeometry.ts';

const wireMask=wgslFn(`fn planeWire(pixel:vec2<f32>, wire:vec4<f32>)->bool{
  if(wire.z<0.5){return true;}
  let xy=(pixel-wire.xy)/wire.z;
  let cell=(xy-round(xy))*wire.z;
  if(wire.w<0.5){return min(abs(cell.x),abs(cell.y))<=0.7;}
  let period=select(select(23.0,16.0,wire.w<2.5),7.0,wire.w<1.5);
  let start=cell+0.5*wire.z;
  let phase=start-period*floor((start+3.5)/period);
  var d=max(-phase,phase-select(9.0,0.0,wire.w<1.5));
  if(wire.w>2.5){d=min(d,abs(phase-16.0));}
  let q=max(d,vec2<f32>(0.0));
  let dist=q*q+cell.yx*cell.yx;
  return min(dist.x,dist.y)<=0.49;
}`);
// Split adjacent translucent capsules on the angle bisector. Painting both
// caps would give a faded curve a dark dot on every sampling subdivision.
const jointMask=wgslFn(`fn planeJoint(p:vec3<f32>, joint:vec4<f32>)->bool{
  if(joint.w<0.5){return true;}
  let along=(p.y+1.0)*0.5*joint.z+p.z;
  let end=(p.y-1.0)*0.5*joint.z+p.z;
  return (joint.x>1024.0 || along>joint.x*p.x) && (joint.y>1024.0 || end<=joint.y*p.x);
}`);
function bisector(x:number,y:number,ux:number,uy:number,other?:XY){
  if(!other)return 2048;
  const dx=x-other[0],dy=y-other[1];
  const denominator=Math.hypot(dx,dy)+ux*dx+uy*dy;
  if(denominator<=0)return 2048;
  const slope=(dx*uy-dy*ux)/denominator;
  return Math.abs(slope)>1024?2048:slope;
}
function material(){
  const m=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,depthTest:false,side:DoubleSide});
  m.opacityNode=attribute('fade','float');
  m.forceSinglePass=true;
  return m;
}
function capacity(n:number){
  if(n>2**20)throw new Error('平面绘制数据超出预算');
  return 2**Math.ceil(Math.log2(Math.max(64,n)));
}
const attr=(n:number,size=1)=>new Float32BufferAttribute(new Float32Array(n*size),size).setUsage(DynamicDrawUsage);
const instance=(n:number)=>new InstancedBufferAttribute(new Float32Array(n),1).setUsage(DynamicDrawUsage);
// DynamicDrawUsage causes an upload even when the version did not change.
// Old point blocks only need an upload after explicit attribute writes.
function staticBuffers(geometry:BufferGeometry){
  for(const a of Object.values(geometry.attributes))if(a instanceof BufferAttribute)a.setUsage(StaticDrawUsage);
}
function triangles(scene:Scene,order:number,history=false){
  const m=material(),c=new Color();
  m.vertexColors=true;
  m.maskNode=wireMask(screenCoordinate.div(screenDPR),attribute('wire','vec4')) as ReturnType<typeof bool>;
  function geometry(n:number){
    const g=new BufferGeometry();
    g.setAttribute('position',attr(n,3));g.setAttribute('color',attr(n,3));
    g.setAttribute('wire',attr(n,4));g.setAttribute('fade',attr(n));
    if(history)staticBuffers(g);
    g.setDrawRange(0,0);
    return g;
  }
  const mesh=new Mesh(geometry(64),m);
  mesh.renderOrder=order;mesh.frustumCulled=false;scene.add(mesh);
  function update(paths:Layer['fills']){
    const count=paths.reduce((n,p)=>n+3*(p.path.length-2),0);
    if(mesh.geometry.getAttribute('position').count<count){
      const old=mesh.geometry;
      mesh.geometry=geometry(capacity(count));old.dispose();
    }
    const g=mesh.geometry,position=g.getAttribute('position'),color=g.getAttribute('color');
    const wire=g.getAttribute('wire'),fade=g.getAttribute('fade');
    let i=0;
    for(const p of paths){
      c.set(p.color);
      const w=p.wire,style=patternIndex(w?.lineStyle);
      for(let t=1;t<p.path.length-1;t++)for(let k=0;k<3;k++){
        const v=p.path[k===0?0:t+k-1];
        position.setXYZ(i,v[0],v[1],0);
        color.setXYZ(i,c.r,c.g,c.b);
        wire.setXYZW(i,w?.x??0,w?.y??0,w?.spacing??0,style);fade.setX(i,p.alpha);i++;
      }
    }
    g.setDrawRange(0,i);
    if(i)position.needsUpdate=color.needsUpdate=wire.needsUpdate=fade.needsUpdate=true;
  }
  return {update,dispose(){mesh.removeFromParent();mesh.geometry.dispose();m.dispose();}};
}

// A capsule has a rectangular strip plus a semicircle at each end.
// The instance matrix maps its third coordinate to a CSS-radius displacement
// along the line, so round caps never grow with the segment's length.
function capsule(){
  const p:number[]=[0,0,0],indices:number[]=[];
  for(let i=0;i<18;i++){
    const angle=(i%9)*Math.PI/8+(i>=9?Math.PI:0);
    p.push(Math.cos(angle),i>=9?-1:1,Math.sin(angle));
    indices.push(0,i+1,(i+1)%18+1);
  }
  const g=new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(p,3));g.setIndex(indices);
  return g;
}

// Planar octahedra already use the facet layer. The retained round markers
// need only a quad and a circular coverage mask, even at high pixel density.
const traceCoverage=wgslFn(`fn traceCoverage(p:vec2<f32>, inner2:f32, opacity:f32)->f32{
  let r=length(p);
  let pixel=max(length(dpdx(p)),0.000001);
  let outer=clamp(0.5+(1.0-r)/pixel,0.0,1.0);
  let inner=select(1.0,clamp(0.5+(r-sqrt(inner2))/pixel,0.0,1.0),inner2>0.0);
  return opacity*min(outer,inner);
}`);
function traceDisk(){
  const g=new BufferGeometry();
  // Border for the outer half-pixel of antialiasing.
  g.setAttribute('position',new Float32BufferAttribute([-1.25,-1.25,0,1.25,-1.25,0,1.25,1.25,0,-1.25,1.25,0],3));
  g.setIndex([0,1,2,0,2,3]);
  return g;
}
function instances(scene:Scene,points:boolean,historyOrder?:number){
  const m=material(),matrix=new Matrix4(),tint=new Color(),a=new Vector3(),b=new Vector3();
  let buffers:ReturnType<typeof patternBuffers>;
  const history=historyOrder!==undefined;
  if(history){
    m.opacityNode=traceCoverage(varying(positionGeometry.xy),attribute('outline','float'),attribute('fade','float'));
  }else if(points){
    glyphMaterial(m);
    const xy=varying(positionGeometry.xy);
    // A true ring keeps the underlay visible through a selected point.
    m.maskNode=(m.maskNode as ReturnType<typeof bool>).and(xy.dot(xy).greaterThanEqual(attribute('outline','float')));
  }else{
    patternMaterial(m);
    m.maskNode=(m.maskNode as ReturnType<typeof bool>).and(
      jointMask(varying(positionGeometry),attribute('joint','vec4')) as ReturnType<typeof bool>);
  }
  function allocate(n:number){
    const g=history?traceDisk():points?pointGeometry():capsule();
    g.setAttribute('fade',instance(n));
    if(points){
      if(!history)pointBuffer(g,n);
      g.setAttribute('outline',instance(n));
    }else{
      buffers=patternBuffers(g,n);
      g.setAttribute('joint',new InstancedBufferAttribute(new Float32Array(n*4),4).setUsage(DynamicDrawUsage));
    }
    const mesh=new InstancedMesh(g,m,n);
    mesh.setColorAt(0,tint);
    if(historyOrder===undefined){
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.instanceColor!.setUsage(DynamicDrawUsage);
    }else staticBuffers(g);
    mesh.count=0;mesh.frustumCulled=false;mesh.renderOrder=historyOrder??(points?3:2);
    scene.add(mesh);
    return mesh;
  }
  let batch=allocate(64);
  function release(){
    batch.removeFromParent();batch.dispose();batch.geometry.dispose();
  }
  function update(layer:Layer,dark:boolean){
    const count=points?layer.count:layer.edges;
    if(count>batch.instanceMatrix.count){
      const next=allocate(capacity(count));release();batch=next;
    }
    const fade=batch.geometry.getAttribute('fade');
    let i=0;
    if(points){
      const mode=history?undefined:batch.geometry.getAttribute('pointMode'),outline=batch.geometry.getAttribute('outline');
      function marker(x:number,y:number,r:number,color:string,alpha:number,hollow:boolean,cut:number){
        batch.setMatrixAt(i,matrix.makeScale(r,r,1).setPosition(x,y,0));
        batch.setColorAt(i,tint.set(color));
        fade.setX(i,alpha);
        mode?.setX(i,pointMode(hollow?'hollow':'disk'));
        outline.setX(i,history&&hollow?hollowRadius*hollowRadius:cut);i++;
      }
      for(const p of layer.dots){
        if(p.hollow)marker(p.x,p.y,p.r,p.color,p.alpha,true,0);
        else{
          const inner=Math.max(0,p.r-.7),outer=p.r+.7;
          marker(p.x,p.y,outer,dark?'#33363a':'#fff',1,false,(inner/outer)**2);
          if(inner)marker(p.x,p.y,inner,p.color,p.alpha,false,0);
        }
      }
      if(i){if(mode)mode.needsUpdate=true;outline.needsUpdate=true;}
    }else{
      const joint=batch.geometry.getAttribute('joint');
      for(const {path,color,alpha,width,style} of layer.lines){
        let arc=0;
        tint.set(color);
        const radius=width/2,pattern=patternIndex(style);
        // The 3D shader expresses radius in multiples of strokeRadius,
        // whereas the sheet uses a base radius of one CSS pixel. Scaling
        // both the dash frame and radius preserves the exact round cap and
        // makes the shader period equal to strokeDashArray(style,width/2).
        const factor=1/Math.min(strokeRadius,Math.max(1,Math.sqrt(radius)));
        const last=path.length-1,closed=path[0][0]===path[last][0]&&path[0][1]===path[last][1];
        for(let k=1;k<path.length;k++){
          const [x,y]=path[k-1],[X,Y]=path[k],dx=X-x,dy=Y-y,len=Math.hypot(dx,dy);
          if(!len)continue;
          const u=radius*dx/len,v=radius*dy/len;
          matrix.set(-v,dx/2,u,(X+x)/2,u,dy/2,v,(Y+y)/2,0,0,0,0,0,0,0,1);
          batch.setMatrixAt(i,matrix);batch.setColorAt(i,tint);fade.setX(i,alpha);
          if(alpha<1){
            const prev=k===1&&closed?path[last-1]:path[k-2],next=k===last&&closed?path[1]:path[k+1];
            joint.setXYZW(i,bisector(x,y,dx/len,dy/len,prev),bisector(X,Y,-dx/len,-dy/len,next),len/radius,1);
          }else joint.setXYZW(i,0,0,0,0);
          arc=patternFrame(buffers,i,a.set(x,y,0),b.set(X,Y,0),pattern,radius*factor,arc);
          if(pattern&&factor!==1){
            const frame=buffers.frames;
            frame.setXYZW(i,frame.getX(i)*factor,frame.getY(i)*factor,frame.getZ(i)*factor,frame.getW(i)*factor);
          }
          i++;
        }
      }
      if(i){joint.needsUpdate=true;uploadPatterns(buffers);}
    }
    batch.count=i;
    if(i)batch.instanceMatrix.needsUpdate=batch.instanceColor!.needsUpdate=fade.needsUpdate=true;
  }
  return {update,dispose(){release();m.dispose();}};
}

// Draw retained markers above the lines but below all live markers.
function historyBatches(scene:Scene){
  type Block={items?:PlaneGpuFrame['items'];dark?:boolean;
    dots?:ReturnType<typeof instances>;facets?:ReturnType<typeof triangles>};
  const project=planeProjection(),blocks:Block[]=[];
  let previous:PlaneGpuFrame['history'],oldDark:boolean|undefined;
  function trim(count:number){
    while(blocks.length>count){
      const old=blocks.pop()!;
      old.dots?.dispose();old.facets?.dispose();
    }
  }
  return {
    update(frame:PlaneGpuFrame){
      const history=frame.history;
      if(history&&previous===history&&oldDark===frame.dark)return;
      previous=undefined;
      trim(history?.length??0);
      if(!history)return;
      for(let i=0;i<history.length;i++){
        const items=history[i],block=blocks[i]??(blocks[i]={});
        if(block.items===items&&block.dark===frame.dark)continue;
        const layer=project({...frame,items});
        if(layer.count){
          block.dots??=instances(scene,true,3-1/(2*i+2));
          block.dots.update(layer,frame.dark);
        }else{block.dots?.dispose();block.dots=undefined;}
        if(layer.facets.length){
          block.facets??=triangles(scene,3-1/(2*i+3),true);
          block.facets.update(layer.facets);
        }else{block.facets?.dispose();block.facets=undefined;}
        block.items=items;block.dark=frame.dark;
      }
      previous=history;oldDark=frame.dark;
    },
    dispose(){previous=undefined;trim(0);}
  };
}

export function planeBatches(scene:Scene){
  const project=planeProjection(),projectBase=planeProjection();
  const history=historyBatches(scene);
  let previous:PlaneGpuFrame['base'],oldDark:boolean|undefined;
  const fills=triangles(scene,1),lines=instances(scene,false),dots=instances(scene,true),facets=triangles(scene,4);
  return {
    update(frame:PlaneGpuFrame){
      const layer=project(frame);
      if(!frame.base||previous!==frame.base||oldDark!==frame.dark){
        previous=undefined;
        const base=frame.base?projectBase({...frame,items:frame.base}):layer;
        fills.update(base.fills);lines.update(base,frame.dark);
        previous=frame.base;oldDark=frame.dark;
      }
      history.update(frame);
      dots.update(layer,frame.dark);facets.update(layer.facets);
    },
    dispose(){history.dispose();fills.dispose();lines.dispose();dots.dispose();facets.dispose();}
  };
}
