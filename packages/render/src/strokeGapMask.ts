import {DataTexture,FloatType,RGBAFormat,type InstancedBufferAttribute,type Line2NodeMaterial,type MeshBasicNodeMaterial} from 'three/webgpu';
import {attribute,bool,screenCoordinate,screenDPR,textureLoad,wgslFn} from 'three/tsl';
import {crossingGaps,type Strand} from './strokeGaps.ts';

// Store bounds in dot(pixel,tangent), not arc length. Subtracting a large
// near-plane projection in f32 would swallow a short gap on an infinite line.
const keepInk=wgslFn(`fn strandInk(pixel:vec2f,frame:vec4f,spans:vec2f,radius:f32,table:texture_2d<f32>)->bool{
  let x=dot(pixel,frame.xy);
  let h=dot(pixel,vec2f(-frame.y,frame.x))+frame.w;
  var lo=i32(spans.x+0.5);
  var hi=i32(spans.y+0.5);
  let stop=hi;
  while(hi-lo>3){
    let mid=(lo+hi)/2;
    let reach=textureLoad(table,vec2i(mid%1024,mid/1024),0).w;
    if(x>reach){lo=mid+1;}else{hi=mid;}
  }
  for(var i=lo;i<stop;i++){
    let cut=textureLoad(table,vec2i(i%1024,i/1024),0);
    if(x<cut.x-radius*abs(cut.z)){break;}
    let s=x-h*cut.z;
    if(s>=cut.x&&s<=cut.y){return false;}
  }
  return true;
}`);

type Material=Line2NodeMaterial|MeshBasicNodeMaterial;
type Entry=Strand&{attribute:InstancedBufferAttribute;index:number};

export class StrokeGapMask {
  private readonly table=new DataTexture(new Float32Array(4096),1024,1,RGBAFormat,FloatType);
  private readonly keep=keepInk(screenCoordinate.div(screenDPR),attribute('dashFrame','vec4'),
    attribute('gapRange','vec2'),attribute('dashParams','vec4').y,textureLoad(this.table)) as ReturnType<typeof bool>;
  private readonly entries:Entry[]=[];
  constructor(){this.table.needsUpdate=true;}
  apply(material:Material){
    material.maskNode=material.maskNode?this.keep.and(material.maskNode as ReturnType<typeof bool>):this.keep;
  }
  add(s:Entry){this.entries.push(s);}
  flush(perspective:boolean){
    const cuts=crossingGaps(this.entries,perspective);
    let n=0;
    for(const intervals of cuts.values())n+=intervals.length;
    if(n>this.table.image.width*this.table.image.height){
      this.table.dispose();
      const height=2**Math.ceil(Math.log2(n/1024));
      this.table.image={width:1024,height,data:new Float32Array(4096*height)};
    }
    const data=this.table.image.data!;
    let offset=0,last:InstancedBufferAttribute|undefined;
    this.entries.forEach(({x,y,u,v,attribute,index,radius},i)=>{
      if(last!==attribute){
        attribute.needsUpdate=true;
        last=attribute;
      }
      const start=offset;
      const ranges=cuts.get(i);
      if(ranges){
        const length=Math.hypot(u-x,v-y),origin=(x*(u-x)+y*(v-y))/length;
        let reach=-Infinity;
        for(const [a,b,slope] of ranges){
          data[4*offset]=origin+a;
          data[4*offset+1]=origin+b;
          data[4*offset+2]=slope;
          // Prefix maximum allows binary search even for overlapping cuts.
          reach=Math.max(reach,origin+b+radius*Math.abs(slope));
          data[4*offset+3]=reach;
          offset++;
        }
      }
      attribute.setXY(index,start,offset);
    });
    if(offset)this.table.needsUpdate=true;
    this.entries.length=0;
  }
  dispose(){this.entries.length=0;this.table.dispose();}
}
