import {regionClipLimit,type ConstructionDefinition,type ConstructionResult,type DisplayRegion,type DisplayVector3 as Vec,type RegionClip} from '@projective3d/contracts';

type Results=ReadonlyMap<string,ConstructionResult>;
const minus=(a:Vec,b:Vec):Vec=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const finite=(p:Vec)=>p.length===3&&p.every(Number.isFinite);

// For a tetrahedron each face must contain its opposite vertex on the
// retained side, in either winding.
function plane(a:Vec,b:Vec,c:Vec,side:1|-1|Vec,pivot=-1):DisplayRegion|undefined{
  const [x,y,z]=minus(b,a),[u,v,w]=minus(c,a);
  const n:Vec=[y*w-z*v,z*u-x*w,x*v-y*u],length=Math.hypot(...n);
  if(!Number.isFinite(length)||length<=64*Number.EPSILON*Math.hypot(x,y,z)*Math.hypot(u,v,w))return;
  let sign:number;
  if(typeof side==='number')sign=side*(Math.sign(n[pivot])||1);
  else{
    const d=minus(side,a),height=dot(n,d);
    if(!Number.isFinite(height)||Math.abs(height)<=64*Number.EPSILON*length*Math.hypot(...d))return;
    sign=Math.sign(height);
  }
  const normal:Vec=[sign*n[0]/length,sign*n[1]/length,sign*n[2]/length],offset=dot(normal,a);
  if(Number.isFinite(offset))return {shape:'plane',normal,offset};
}

function resolve({id,region}:RegionClip,results:Results):DisplayRegion[]|undefined{
  const source=results.get(id);
  if(source?.status!=='valid')return;
  const {display:p,value:{kind},sphere}=source;
  if(kind==='sphere'&&sphere&&(region==='inside'||region==='outside')){
    const {center,radius}=sphere;
    if(finite(center)&&Number.isFinite(radius)&&radius>=0)
      return [{shape:'sphere',center,radius,outside:region==='outside'}];
    return;
  }
  if(!p?.every(finite))return;
  if(kind==='plane'&&p.length===3&&(region==='positive'||region==='negative')){
    // Align the geometric normal with the normalized equation. For y=0
    // the kernel's display basis is (X,Z), whose cross product is -Y.
    const {coordinates,previewHomogeneous}=source.value;
    const pivot=coordinates?.slice(0,3).findIndex(([real,imag])=>real==='1'&&imag==='0')??
      previewHomogeneous?.slice(0,3).findIndex(x=>x!==0)??-1;
    const sign=previewHomogeneous&&previewHomogeneous[pivot]<0?-1:1;
    const face=plane(p[0],p[1],p[2],region==='positive'?sign:sign===1?-1:1,pivot);
    if(face)return [face];
  }
  if(kind==='tetrahedron'&&region==='inside'&&p.length===4){
    const faces:DisplayRegion[]=[];
    for(let i=0;i<4;i++){
      const face=plane(p[(i+1)%4],p[(i+2)%4],p[(i+3)%4],p[i]);
      if(!face)return;
      faces.push(face);
    }
    return faces;
  }
}

export function regionClipAvailable(rule:RegionClip,results:Results){
  return !!resolve(rule,results);
}

export function resolveRegionClips(rules:readonly RegionClip[],results:Results){
  const regions:DisplayRegion[]=[];
  for(const rule of rules){
    const shapes=resolve(rule,results);
    if(!shapes)return;
    regions.push(...shapes);
  }
  return regions;
}

export function readRegionClips(value:unknown):RegionClip[]{
  if(!Array.isArray(value)||!value.length||value.length>regionClipLimit)throw new Error('无效的裁剪区域数量');
  const ids=new Set<string>();
  return value.map(item=>{
    const {id,region}=item??{};
    if(typeof id!=='string'||!id||ids.has(id)||!['positive','negative','inside','outside'].includes(region))
      throw new Error('无效的裁剪区域');
    ids.add(id);
    return {id,region};
  });
}

export function checkRegionRefs(d:ConstructionDefinition,byId:Pick<ReadonlyMap<string,ConstructionDefinition>,'get'>){
  const r=d.appearance?.localRange;
  if(r&&r!=='unlimited'&&r.centerPoint!==undefined){
    const p=byId.get(r.centerPoint);
    if(r.followFrame||!r.centerPoint||!p||p.kind!=='point'||p.internal||
      (d.kind!=='line'&&d.kind!=='plane'))throw new Error('显示中心点无效');
  }
  const rules=d.appearance?.regionClips;
  if(!rules)return;
  for(const {id,region} of readRegionClips(rules)){
    const source=byId.get(id);
    if(d.kind!=='surface'||!source||source.internal||
      !(source.kind==='plane'?(region==='positive'||region==='negative'):
        source.kind==='sphere'?(region==='inside'||region==='outside'):
        source.kind==='tetrahedron'&&region==='inside'))throw new Error('裁剪对象与区域不符');
  }
}
