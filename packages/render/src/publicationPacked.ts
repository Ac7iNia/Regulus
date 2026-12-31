import type {VectorInk} from './publicationLines.ts';

type XY=[number,number];
type Paths=VectorInk['paths'];
type RecordInk=Omit<VectorInk,'paths'|'clips'|'tangents'>&{paths:number;clips?:number;tangents?:number};
type Points=Float64Array<ArrayBuffer>;
export type PackedInk={items:RecordInk[];groups:number[][];points:Points;groupPoints?:Map<number,Points>};

// Only the viewport's one-shot publication call can hand off the mesh.
// Other callers, including callers of the public encoder, keep their arrays.
const privateInk=new WeakSet<VectorInk[]>();
const received=new WeakMap<VectorInk[],PackedInk>();
// A parallel sort creates a new array but preserves each lazy item. Keep
// its path group indices without materializing the vertices on the UI thread.
const sources=new WeakMap<VectorInk,{packed:PackedInk;record:RecordInk}>();
export function ownProjection(ink:VectorInk[]){privateInk.add(ink);}

export function meshStorage(ink:readonly Pick<VectorInk,'mesh'>[]){
  const buffers=new Set<ArrayBuffer>();
  for(const {mesh} of ink)if(mesh){
    const patch=mesh.patches;
    for(const view of [mesh.xy,mesh.rgb,mesh.alpha,mesh.indices,patch?.xy,patch?.rgb])
      if(view?.buffer instanceof ArrayBuffer)buffers.add(view.buffer);
  }
  return [...buffers];
}

// Store each compound clip once. Path groups contain offset/length pairs
// into one transferable array, including the optional analytic tangents.
export function packInk(ink:VectorInk[]):PackedInk|undefined{
  const previous=received.get(ink);
  if(previous)return previous;
  const buffers=meshStorage(ink);
  const bytes=buffers.reduce((s,b)=>s+b.byteLength,0);
  const seen=new Set<Paths>();
  const merged=privateInk.has(ink);
  const blocks=new Set<Points>();
  let count=0;
  for(const item of ink){
    const source=merged&&sources.get(item);
    if(source){
      const {packed,record}=source;
      for(const id of [record.paths,record.clips,record.tangents])
        if(id!==undefined)blocks.add(packed.groupPoints?.get(id)??packed.points);
      continue;
    }
    for(const paths of [item.paths,item.clips])if(paths&&!seen.has(paths)){
      seen.add(paths);
      for(const path of paths)count+=path.length;
    }
    count+=item.tangents?.length??0;
  }
  if(!blocks.size&&count<20000&&bytes<4*1024*1024)return;
  let estimated=16*count+bytes;
  for(const block of blocks)estimated+=block.byteLength;
  if(estimated>256*1024*1024)throw Error('出版投影缓冲超出资源预算 ('+estimated+' / 268435456 B)');
  const points=new Float64Array(2*count),groups:number[][]=[];
  const ids=new Map<Paths,number>();
  let index=0;
  function pack(path:(XY|null)[]){
    const start=index;
    for(const p of path){
      points[index++]=p?p[0]:NaN;
      points[index++]=p?p[1]:NaN;
    }
    return [start,index];
  }
  function group(paths:Paths){
    const known=ids.get(paths);
    if(known!==undefined)return known;
    const id=groups.length,spans:number[]=[];
    ids.set(paths,id);
    for(const path of paths)spans.push(...pack(path));
    groups.push(spans);
    return id;
  }
  const groupPoints=new Map<number,Points>(),imported=new Map<number[],number>();
  const items=ink.map(item=>{
    const source=merged&&sources.get(item);
    if(source){
      const {packed,record}=source;
      const reuse=(id:number)=>{
        const spans=packed.groups[id],known=imported.get(spans);
        if(known!==undefined)return known;
        const index=groups.push(spans)-1;
        imported.set(spans,index);
        groupPoints.set(index,packed.groupPoints?.get(id)??packed.points);
        return index;
      };
      return {...record,paths:reuse(record.paths),
        ...record.clips!==undefined&&{clips:reuse(record.clips)},
        ...record.tangents!==undefined&&{tangents:reuse(record.tangents)}};
    }
    const {paths,clips,tangents,...rest}=item;
    return {...rest,paths:group(paths),...clips&&{clips:group(clips)},
      ...tangents&&{tangents:groups.push(pack(tangents))-1}};
  });
  return {items,groups,points,...groupPoints.size&&{groupPoints}};
}

// A direct pass can be forwarded without materializing the point arrays on
// the UI thread. Parallel merging may read layers but does not read paths.
export function unpackInk(packed:PackedInk,lazy=false):VectorInk[]{
  const {groups,points}=packed;
  const paths=new Map<number,Paths>();
  function read(block:Points,start:number,end:number):XY[]{
    const row:XY[]=[];
    for(let i=start;i<end;i+=2)row.push([block[i],block[i+1]]);
    return row;
  }
  function group(id:number){
    const known=paths.get(id);
    if(known)return known;
    const spans=groups[id],result:Paths=[],block=packed.groupPoints?.get(id)??points;
    for(let i=0;i<spans.length;i+=2)result.push(read(block,spans[i],spans[i+1]));
    paths.set(id,result);
    return result;
  }
  const ink=packed.items.map(record=>{
    const {paths,clips,tangents,...rest}=record;
    const item:VectorInk={...rest,get paths(){return group(paths);}};
    if(clips!==undefined)Object.defineProperty(item,'clips',{enumerable:true,get:()=>group(clips)});
    if(tangents!==undefined)Object.defineProperty(item,'tangents',{enumerable:true,
      get:()=>group(tangents)[0].map(p=>Number.isNaN(p[0])&&Number.isNaN(p[1])?null:p)});
    if(lazy)sources.set(item,{packed,record});
    return lazy?item:{...item};
  });
  if(lazy)received.set(ink,packed);
  return ink;
}

export function layoutTransfer(ink:VectorInk[],packed:PackedInk){
  const buffers=new Set([packed.points.buffer]);
  if(privateInk.has(ink)){
    for(const block of packed.groupPoints?.values()??[])buffers.add(block.buffer);
    for(const buffer of meshStorage(ink))buffers.add(buffer);
  }
  return [...buffers];
}
