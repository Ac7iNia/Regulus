import type {FamilyMember,GeometryValue,HomogeneousInput as H,KernelPort,LineInput} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';
import {enumeratedLineFamily,pluckerFamily,type SurfaceLine} from './classic-lines.ts';
import {normConfiguration} from './fano-incidence.ts';
import {Linear,tr} from './projective/dynamics-linear.ts';
import {pair} from './singular-polynomial.ts';

const notCubic='需要光滑三次曲面经核验的 27 条互异单直线';

// With b6 fixed, its ten neighbours are five pairs. Try one member of
// each pair. A valid double six has precisely one b_i off the hub meeting
// all a_j except a_i, and exactly the stated 12-by-12 incidence table.
export function doubleSix(graph:number[][]){
  const meet=(i:number,j:number)=>graph[i].includes(j);
  const pairs=graph[0].map(i=>[i,graph[0].find(j=>meet(i,j))!]).filter(([i,j])=>i<j);
  if(pairs.length!==5)throw new Error(notCubic);
  const rest=graph.map((_,i)=>i).filter(i=>i!==0&&!meet(0,i));
  for(let mask=0;mask<32;mask++){
    const a=pairs.map((p,i)=>p[(mask>>i)&1]);
    const b=a.map((_,i)=>rest.filter(v=>a.every((x,j)=>meet(v,x)===(i!==j))));
    if(b.some(group=>group.length!==1))continue;
    const last=rest.filter(v=>a.every(x=>!meet(x,v))&&b.every(([x])=>meet(x,v)));
    if(last.length!==1)continue;
    const ids=[...a,last[0],...b.flat(),0];
    if(new Set(ids).size===12&&ids.every((x,i)=>ids.every((y,j)=>j<=i||meet(x,y)===(i<6&&j>=6&&i!==j-6))))
      return ids;
  }
  throw new Error(notCubic);
}

// The cubic through the configuration must be defined over R. Work with
// canonical Plücker coordinates, not the stored real flag or a creator id.
function checkConjugates(o:Linear,lines:LineInput[]){
  const coordinates=lines.map(line=>{
    const {plucker}=compute(o.kernel,{protocolVersion:1,op:'line',line,normalize:true}) as Pick<FamilyMember,'plucker'>;
    return [plucker.map(z=>pair(z)[0]),plucker.map(z=>pair(z)[1])];
  });
  const known=new Set(coordinates.map(p=>JSON.stringify(p)));
  for(const [re,im] of coordinates){
    const conjugate=o.scale([im],'-1')[0].map(z=>pair(z)[0]);
    if(!known.has(JSON.stringify([re,conjugate])))throw new Error(notCubic);
  }
}

// Two disjoint triples of planes covering the same nine lines give the
// Cayley-Salmon pencil G - lambda H, where G and H are the row and column
// products. On any other line both products restrict to nonzero cubics
// with the same three distinct zeros. Their ratio is thus constant there.
// Intersections away from the nine lines must identify all 18 constants.
function certifyPencil(kernel:KernelPort,lines:LineInput[],graph:number[][],triangles:number[][],planes:H[]){
  const partitions=new Map<string,number[]>();
  const concurrent=new Map<number,boolean>();
  for(let a=0;a<triangles.length;a++)for(let b=0;b<a;b++)for(let c=0;c<b;c++){
    const rows=[a,b,c],base=new Set(rows.flatMap(i=>triangles[i]));
    if(base.size!==9)continue;
    const key=[...base].sort((i,j)=>i-j).join(','),cols=partitions.get(key);
    if(!cols){partitions.set(key,rows);continue;}
    if(!rows.every(r=>cols.every(s=>triangles[r].filter(i=>triangles[s].includes(i)).length===1)))continue;
    const outside=graph.map((_,i)=>i).filter(i=>!base.has(i));
    // Only row and column neighbours may meet on the grid. Each outside
    // line therefore meets three mutually skew grid lines, one per factor.
    if([...base].some(i=>graph[i].filter(j=>base.has(j)).length!==4)
      ||outside.some(i=>[...rows,...cols].some(t=>triangles[t].filter(j=>graph[i].includes(j)).length!==1)))continue;
    const seen=new Set([outside[0]]);
    for(const i of seen)for(const j of graph[i]){
      if(base.has(j)||seen.has(j))continue;
      const k=graph[i].find(v=>graph[j].includes(v))!;
      if(base.has(k)){
        // The only possible grid line through i intersect j is their
        // unique common neighbour. An Eckardt point cannot link ratios.
        const triangle=triangles.findIndex(t=>t.includes(i)&&t.includes(j));
        if(!concurrent.has(triangle)){
          const {point}=compute(kernel,{protocolVersion:1,op:'intersect-lines',a:lines[i],b:lines[j]}) as {point:GeometryValue};
          const plane=planes[rows.find(t=>triangles[t].includes(k))!];
          concurrent.set(triangle,compute(kernel,{protocolVersion:1,op:'incident',point:point.coordinates!,plane}) as boolean);
        }
        if(concurrent.get(triangle))continue;
      }
      seen.add(j);
    }
    if(seen.size===outside.length)return;
  }
  throw new Error(notCubic);
}

type Configuration={planes:H[];six:SurfaceLine[]};
const cache=new WeakMap<KernelPort,WeakMap<GeometryValue,{snapshot:string;result:Configuration}>>();
export function fanoConfiguration(kernel:KernelPort,input:GeometryValue){
  const family=input.lineFamily;
  if(input.kind!=='lineFamily'||input.approximate||input.precision&&input.precision.tier!=='exact'||
      !family?.enumerated||family.type!=='finite'||family.members.length!==27||
      family.members.some(l=>l.multiplicity!==1))throw new Error(notCubic);
  // Constructor values can cross a worker boundary or be edited in place.
  // Object identity only locates the entry. Ordered coordinates certify
  // that the stored incidence table still belongs to the same exact input.
  const snapshot=JSON.stringify(family.members.map(m=>m.plucker));
  let entries=cache.get(kernel);
  if(!entries)cache.set(kernel,entries=new WeakMap());
  const known=entries.get(input);
  if(known?.snapshot===snapshot)return structuredClone(known.result);
  const lines=Array<GeometryValue>(family.members.length);
  const line=(i:number)=>lines[i]??=compute(kernel,geometryRequest('PluckerLine',[],family.members[i].plucker)) as GeometryValue;
  const check=(i:number,j:number)=>compute(kernel,geometryRequest('Klein:KleinPair',[line(i),line(j)])) as {meet:boolean;same:boolean};
  // Schedule a costly cross-field pair first. Text size and polynomial
  // identity only prioritize requests, never determine incidence. Consume
  // the exact result in the original order to preserve both certificates.
  const priority=family.members.map(({plucker},index)=>{
    let largest='';
    for(const s of plucker.flat())if(s.length>largest.length&&s.startsWith('alg(extended;'))largest=s;
    return {index,size:largest.length,polynomial:largest.slice(0,largest.indexOf(';','alg(extended;'.length))};
  }).sort((a,b)=>b.size-a.size);
  const first=priority[0],other=priority.find(x=>x.size&&x.polynomial!==first.polynomial);
  const u=other?Math.max(first.index,other.index):-1,v=other?Math.min(first.index,other.index):-1;
  const prior=other?check(u,v):undefined;
  const graph=family.members.map(():number[]=>[]);
  for(let i=0;i<lines.length;i++)for(let j=0;j<i;j++){
    const {meet,same}=prior&&i===u&&j===v?prior:check(i,j);
    if(same)throw new Error(notCubic);
    if(meet){graph[i].push(j);graph[j].push(i);}
  }
  if(graph.some(neighbors=>neighbors.length!==10))throw new Error(notCubic);
  const triangles:number[][]=[];
  for(let i=0;i<lines.length;i++)for(let j=0;j<i;j++){
    const common=graph[i].filter(k=>graph[j].includes(k)),meet=graph[i].includes(j);
    if(common.length!==(meet?1:5))throw new Error(notCubic);
    if(meet&&common[0]<j)triangles.push([common[0],j,i]);
  }
  if(triangles.length!==45)throw new Error(notCubic);
  const ids=doubleSix(graph),spans=lines.map(({points:[u,v]})=>[u,v] as const);
  // Concurrent triples need the same coplanarity check as ordinary
  // triangles. In particular, concurrency alone is not sufficient.
  const o=new Linear(kernel);
  checkConjugates(o,spans);
  const planes=triangles.map(([i,j,k])=>{
    const rows=tr(o.basis([...lines[i].points,...lines[j].points]));
    if(rows.length!==1)throw new Error(notCubic);
    const plane=o.plane(rows[0]).coordinates!;
    if(!lines[k].points.every(point=>compute(kernel,{protocolVersion:1,op:'incident',point,plane})))throw new Error(notCubic);
    return plane;
  });
  if(new Set(planes.map(p=>JSON.stringify(p))).size!==45)throw new Error(notCubic);
  certifyPencil(kernel,spans,graph,triangles,planes);
  const result={planes,six:ids.map(i=>({u:spans[i][0],v:spans[i][1]}))};
  entries.set(input,{snapshot,result});
  return structuredClone(result);
}

export function fanoDoubleSix(kernel:KernelPort,input:GeometryValue){
  const proof=normConfiguration(kernel,input);
  if(proof)return pluckerFamily(kernel,doubleSix(proof.graph).map(i=>structuredClone(proof.members[i])),11);
  return enumeratedLineFamily(kernel,fanoConfiguration(kernel,input).six,11);
}
