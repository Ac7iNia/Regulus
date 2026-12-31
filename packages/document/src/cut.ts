import type {SampledMap,CutPlane} from '@projective3d/contracts';

// Clip in display space only. One interpolant per shared edge keeps
// adjacent triangles watertight, including the cut through a vertex.
const cache=new WeakMap<SampledMap,{key:string;mesh:SampledMap;outline:number[]}>();
export function clipSurface(source:SampledMap,cut:CutPlane){
  const {axis,offset,side}=cut,key=[axis,offset,side].join();
  const old=cache.get(source);
  if(old?.key===key)return old;
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[],outline:number[]=[];
  const remap=new Map<number,number>(),edges=new Map<number,number>();
  const distance=(a:number)=>side*(source.vertices[3*a+axis]-offset);
  const vertex=(a:number,b=a,t=0)=>{
    const id=vertices.length/3;
    for(let i=0;i<3;i++){
      const mix=(v:SampledMap['vertices'])=>v[3*a+i]*(1-t)+v[3*b+i]*t;
      vertices.push(i===axis&&a!==b?offset:mix(source.vertices));
      if(source.normals.length)normals.push(mix(source.normals));
    }
    return id;
  };
  function copy(a:number){
    if(!remap.has(a))remap.set(a,vertex(a));
    return remap.get(a)!;
  }
  function cross(a:number,b:number){
    if(distance(a)===0)return copy(a);
    if(distance(b)===0)return copy(b);
    const k=Math.min(a,b)*source.vertices.length+Math.max(a,b);
    if(!edges.has(k))edges.set(k,vertex(a,b,distance(a)/(distance(a)-distance(b))));
    return edges.get(k)!;
  }
  for(let i=0;i<source.indices.length;i+=3){
    const polygon:number[]=[],hits:number[]=[];
    for(let j=0;j<3;j++){
      const a=source.indices[i+j],b=source.indices[i+(j+1)%3];
      const inside=distance(a)>=0;
      if(inside)polygon.push(copy(a));
      if(inside!==(distance(b)>=0)){const id=cross(a,b);polygon.push(id);hits.push(id);}
    }
    if(hits.length===2&&hits[0]!==hits[1])outline.push(...hits);
    for(let j=2;j<polygon.length;j++){
      const a=polygon[0],b=polygon[j-1],c=polygon[j];
      if(a!==b&&b!==c&&c!==a)indices.push(a,b,c);
    }
  }
  const result={key,mesh:{vertices,normals,indices,...source.samplingRadius&&{samplingRadius:source.samplingRadius}},outline};
  cache.set(source,result);
  return result;
}

// A surface may have a one-dimensional real trace. The index stream then
// contains disjoint segment pairs, including after a component was chosen.
export function clipTrace(source:SampledMap,segments:SampledMap['indices'],{axis,offset,side}:CutPlane):SampledMap{
  const vertices=[...source.vertices],indices:number[]=[];
  for(let i=0;i<segments.length;i+=2){
    let a=segments[i],b=segments[i+1];
    const x=side*(vertices[3*a+axis]-offset),y=side*(vertices[3*b+axis]-offset);
    if(x<0&&y<0)continue;
    if(x<0||y<0){
      if(x===0||y===0)continue;
      const k=vertices.length/3;
      for(let j=0;j<3;j++)vertices.push(j===axis?offset:vertices[3*a+j]+(vertices[3*b+j]-vertices[3*a+j])*x/(x-y));
      if(x<0)a=k;else b=k;
    }
    indices.push(a,b);
  }
  return {vertices,indices,normals:[]};
}
