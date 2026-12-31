import type {DisplayMap,DisplaySnapshot} from '@projective3d/contracts';
import {Vector3,Float32BufferAttribute,type Camera,type Mesh} from 'three/webgpu';

// Reading the common, indexed doubles is essential here. Subtracting two
// already rounded GPU components loses the short transverse displacement
// of a long, obliquely viewed strip at *both* ends.
export function updateEyePositions(mesh:Mesh,vertices:DisplayMap['vertices'],camera:Camera){
  const e=camera.matrixWorld.elements,r=camera.matrixWorldInverse.elements;
  const key=e.join(',');
  if(mesh.userData.eyeKey===key&&mesh.userData.eyeSource===vertices)return;
  const geom=mesh.geometry;
  let eye=geom.getAttribute('eyePosition') as Float32BufferAttribute;
  if(!eye){
    eye=new Float32BufferAttribute(geom.getAttribute('position').count*3,3);
    geom.setAttribute('eyePosition',eye);
  }
  for(let i=0;i<vertices.length;i+=3){
    const x=vertices[i]-e[12],y=vertices[i+1]-e[13],z=vertices[i+2]-e[14];
    eye.array[i]=x*r[0]+y*r[4]+z*r[8];
    eye.array[i+1]=x*r[1]+y*r[5]+z*r[9];
    eye.array[i+2]=x*r[2]+y*r[6]+z*r[10];
  }
  eye.clearUpdateRanges();eye.addUpdateRange(0,vertices.length);
  eye.needsUpdate=true;
  mesh.userData.eyeKey=key;mesh.userData.eyeSource=vertices;
}

// If the span within one connected component still defeats its local
// origin, keep the *same* indexed draw and move the origin to the view.
// Quantise the anchor to a power-of-two lattice finer than the shortest
// affected edge times 1024. Small pans then need no buffer updates.
type Coordinates=Pick<DisplayMap,'vertices'|'indices'> & Partial<Pick<DisplayMap,'kind'>>;
const caches=[0,1].map(()=>new WeakMap<Coordinates['vertices'],WeakMap<Coordinates['indices'],number>>());
export function focusOrigin({vertices,indices,kind}:Coordinates,focus?:Vector3){
  if(!focus||!(vertices instanceof Float64Array)||vertices.length<6)return;
  const lattices=caches[Number(kind==='curve')];
  let entries=lattices.get(vertices);
  if(!entries)lattices.set(vertices,entries=new WeakMap());
  let step=entries.get(indices);
  if(step===undefined){
    let width=Infinity;
    const count=indices.length||vertices.length/3;
    for(let j=1;j<count;j++){
      const a=3*(indices[j]??j);
      for(let h=Math.max(0,j-2);h<j;h++){
        const b=3*(indices[h]??h);
        for(let k=0;k<3;k++){
          const x=vertices[a+k],y=vertices[b+k],o=vertices[k],d=x-y;
          if(!d||Math.abs(d)>=width)continue;
          if(Math.abs(Math.fround(x-o)-Math.fround(y-o)-d)>.001*Math.abs(d)||
            kind==='curve'&&Math.abs(Math.fround(x)-Math.fround(y)-d)>.001*Math.abs(d))width=Math.abs(d);
        }
      }
    }
    step=Number.isFinite(width)?2**(Math.floor(Math.log2(width))+10):0;
    entries.set(indices,step);
  }
  if(!step)return;
  const anchor=focus.clone().divideScalar(step).round().multiplyScalar(step);
  return Number.isFinite(anchor.x+anchor.y+anchor.z)?anchor:focus.clone();
}

// Split only precision-sensitive components which share NO vertex. This
// prevents independently rounded copies of a common edge at a chunk seam.
type Piece=Pick<DisplayMap,'vertices'|'normals'|'indices'|'curveParameters'>;
const retained=new WeakMap<DisplayMap,Piece[]>();
function chunks(m:DisplayMap){
  const saved=retained.get(m);
  if(saved)return saved;
  const {vertices:v,indices:I,normals,curveParameters:p}=m;
  const count=v.length/3,stride=m.kind==='surface'?3:2;
  const parts:Piece[]=[];
  retained.set(m,parts);
  if(I.length<2*stride||I.length%stride||!Number.isInteger(count))return parts;
  const parent=Int32Array.from({length:count},(_,i)=>i);
  function root(i:number){
    while(parent[i]!==i){
      parent[i]=parent[parent[i]];i=parent[i];
    }
    return i;
  }
  // Estimate the relative rounding loss along a chord in a single draw.
  // The surface origin is its first vertex. Lines can also be packed
  // around zero when their bounding box spans both sides of an axis.
  let inaccurate=false;
  for(let j=0;j<I.length;j+=stride){
    const a=I[j];
    if(!(Number.isInteger(a)&&a>=0&&a<count))return parts;
    for(let k=1;k<stride;k++){
      const b=I[j+k];
      if(!(Number.isInteger(b)&&b>=0&&b<count))return parts;
      parent[root(b)]=root(a);
      if(inaccurate)continue;
      for(let axis=0;axis<3;axis++){
        const x=v[3*a+axis],y=v[3*b+axis],o=v[axis];
        if(x===y)continue;
        const limit=Math.abs(x-y)*.001;
        if(Math.abs(Math.fround(x-o)-Math.fround(y-o)-(x-y))>limit||
          stride===2&&Math.abs(Math.fround(x)-Math.fround(y)-(x-y))>limit)inaccurate=true;
      }
    }
  }
  if(!inaccurate)return parts;
  const groups=new Map<number,number[]>();
  for(let i=0;i<I.length;i+=stride){
    const key=root(I[i]);
    let group=groups.get(key);
    if(!group){
      // Bound draw calls even for an adversarial point soup.
      if(groups.size===128)return parts;
      group=[];groups.set(key,group);
    }
    for(let k=0;k<stride;k++)group.push(I[i+k]);
  }
  if(groups.size<2)return parts;
  const ids=new Int32Array(count).fill(-1);
  for(const group of groups.values()){
    const indices=new Uint32Array(group.length);
    const vertices:number[]=[],N:number[]=[],t:number[]=[];
    for(let i=0;i<group.length;i++){
      const a=group[i],b=3*a;
      if(ids[a]===-1){
        ids[a]=vertices.length/3;
        vertices.push(v[b],v[b+1],v[b+2]);
        if(normals.length===v.length)N.push(normals[b],normals[b+1],normals[b+2]);
        if(p)t.push(p.t[a]);
      }
      indices[i]=ids[a];
    }
    parts.push({vertices:new Float64Array(vertices),normals:new Float32Array(N),indices,
      curveParameters:p&&{power:p.power,t:new Float64Array(t)}});
  }
  return parts;
}

// All new IDs are local to the renderer. Selection, drag and construction
// continue to address the original object and its entire parameter domain.
export function splitOrigins(s:DisplaySnapshot):DisplaySnapshot{
  if(!s.maps?.some(m=>m.vertices instanceof Float64Array))return s;
  const reserved=new Set(s.maps.map(m=>m.id)),maps:DisplayMap[]=[];
  for(const m of s.maps){
    const parts=m.vertices instanceof Float64Array?chunks(m):undefined;
    if(!parts?.length){maps.push(m);continue;}
    let serial=0;
    for(const [i,part] of parts.entries()){
      let id=m.id;
      if(i)do{id=m.id+'#origin'+(++serial);}while(reserved.has(id));
      reserved.add(id);
      maps.push({...m,...part,id,ownerId:i?m.ownerId??m.id:m.ownerId});
    }
  }
  return maps.length===s.maps.length?s:{...s,maps};
}
