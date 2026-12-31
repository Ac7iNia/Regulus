import {DataTexture,FloatType,RGBAFormat,type BufferGeometry} from 'three/webgpu';

// Only an explicit mirror needs this index. Geometry for faces and maps is
// already in world space. Spheres and quadrics use analytic rays instead.
export const triangleBudget=131072;
const width=1024;
const layout=(g:BufferGeometry)=>{
  const p=g.getAttribute('position'),n=g.getAttribute('normal'),ix=g.index;
  return {p,n,ix,version:'version' in p?p.version:p.data.version,
    normalVersion:'version' in n?n.version:n.data.version,indexVersion:ix?.version,
    count:Math.floor((ix?.count??p.count)/3)};
};
type Layout=ReturnType<typeof layout>;

// Stackless preorder hierarchy. Each box has a jump past its subtree on
// a miss. Leaves contain up to four triangles and their vertex normals.
// All addresses are exact float32 texel indices, independent of row wraps.
function append(dst:Float32Array,offset:number,{p,n,ix,count}:Layout,model:number){
  const order=new Uint32Array(count);
  const vertex=(i:number)=>ix?ix.getX(i):i;
  const centers=new Float32Array(count*3);
  for(let i=0;i<count;i++){
    order[i]=i;
    const a=vertex(i*3),b=vertex(i*3+1),c=vertex(i*3+2);
    for(let k=0;k<3;k++)centers[i*3+k]=(p.getComponent(a,k)+p.getComponent(b,k)+p.getComponent(c,k))/3;
  }
  function node(start:number,end:number){
    const at=offset;
    offset+=8;
    let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
    for(let i=start;i<end;i++){
      const t=order[i]*3;
      for(let j=t;j<t+3;j++){
        const id=vertex(j),x=p.getX(id),y=p.getY(id),z=p.getZ(id);
        minX=Math.min(minX,x);minY=Math.min(minY,y);minZ=Math.min(minZ,z);
        maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);maxZ=Math.max(maxZ,z);
      }
    }
    dst[at]=minX;dst[at+1]=minY;dst[at+2]=minZ;
    dst[at+4]=maxX;dst[at+5]=maxY;dst[at+6]=maxZ;
    if(end-start>4){
      const x=maxX-minX,y=maxY-minY,z=maxZ-minZ;
      const axis=x>=y&&x>=z?0:y>=z?1:2;
      const split=(dst[at+axis]+dst[at+axis+4])*.5;
      let mid=start;
      for(let i=start;i<end;i++)if(centers[order[i]*3+axis]<split){
        const tmp=order[i];order[i]=order[mid];order[mid++]=tmp;
      }
      // Repeated or very skewed centroids must still shrink both children.
      if(Math.min(mid-start,end-mid)<(end-start)/8)mid=(start+end)>>>1;
      dst[at+7]=0;
      node(start,mid);
      node(mid,end);
    }else{
      dst[at+7]=model+1;
      for(let i=start;i<end;i++){
        for(let k=0;k<3;k++){
          const id=vertex(order[i]*3+k),pos=offset+4*k;
          dst[pos]=p.getX(id);dst[pos+1]=p.getY(id);dst[pos+2]=p.getZ(id);
          dst[pos+12]=n.getX(id);dst[pos+13]=n.getY(id);dst[pos+14]=n.getZ(id);
        }
        offset+=24;
      }
    }
    dst[at+3]=offset/4;
  }
  if(count)node(0,count);
  return offset;
}

export class MirrorGeometry{
  private buffer=new Float32Array(4);
  readonly texture=new DataTexture(this.buffer,1,1,RGBAFormat,FloatType);
  private source:Layout[]=[];
  private first=0;
  private length=0;

  constructor(){this.texture.needsUpdate=true;}

  update(geometries:readonly BufferGeometry[],first:number){
    const entries=geometries.map(layout);
    if(first===this.first&&entries.length===this.source.length&&entries.every((m,i)=>{
      const old=this.source[i];
      return old.p===m.p&&old.n===m.n&&old.ix===m.ix&&old.version===m.version&&
        old.normalVersion===m.normalVersion&&old.indexVersion===m.indexVersion;
    }))return this.length;
    const total=entries.reduce((sum,m)=>sum+m.count,0);
    if(total>triangleBudget){
      this.update([],0);
      return;
    }
    // A binary hierarchy with N triangles has fewer than 2N nodes.
    const height=Math.ceil(total*10/width);
    if(this.buffer.length<height*width*4||(!total&&this.buffer.length>4)){
      this.texture.dispose();
      this.buffer=new Float32Array(height?height*width*4:4);
      this.texture.image={data:this.buffer,width:height?width:1,height:height||1};
    }
    let offset=0;
    entries.forEach((g,i)=>{offset=append(this.buffer,offset,g,i+first);});
    this.texture.needsUpdate=true;
    this.first=first;
    this.source=entries;
    this.length=offset/4;
    return this.length;
  }

  dispose(){this.texture.dispose();this.source=[];}
}
