import type {ConstructionResult,KernelPort,SampledMap,SurfaceFocus} from '@projective3d/contracts';
import {implicitPreview,liftedPerturbationCandidate,packWeightLift,parameterPreview,screenSurfaceSheets,worldEquation,type ConstructionRegistry} from '@projective3d/library';
import type {DetailRequest} from './viewDetail.ts';
import {publicationGraph} from './publicationGraph.ts';

type TileStats={reused?:boolean;inside?:number;skipped?:number;boundary?:number};
// Index ranges preserve adjacency and winding. An immutable sampler
// result is the geometry+frame+density version, independent of the camera.
// Weak keys don't extend the life of evicted mathematical charts.
const span=128*3;
const tiles=new WeakMap<SampledMap,Float64Array>();
function tileBoxes({vertices:v,indices:I}:SampledMap){
  const boxes=new Float64Array(6*Math.ceil(I.length/span));
  for(let j=0,t=0;j<I.length;j+=span,t+=6){
    const end=Math.min(I.length,j+span);
    boxes.fill(Infinity,t,t+3);boxes.fill(-Infinity,t+3,t+6);
    for(let i=j;i<end;i++){
      const k=3*I[i];
      for(let d=0;d<3;d++){
        const x=v[k+d];
        if(x<boxes[t+d])boxes[t+d]=x;
        if(x>boxes[t+3+d])boxes[t+3+d]=x;
      }
    }
  }
  return boxes;
}

// A block may be culled only if it misses the SAME half-space for
// every vertex. w + .125 |w| is convex, so only rejection is safe at
// corners crossing the eye. For inclusion use a linear lower bound.
export function visibleSurface(mesh:SampledMap,focus:SurfaceFocus,stats?:TileStats):SampledMap{
  const m=focus.clip;
  if(!m||m.length!==16||!m.every(Number.isFinite)||mesh.parts?.length)return mesh;
  const {vertices:v,indices:I,normals:n}=mesh;
  const cached=tiles.get(mesh),boxes=cached??(I.length>=span?tileBoxes(mesh):undefined);
  if(!cached&&boxes)tiles.set(mesh,boxes);
  if(stats)Object.assign(stats,{reused:!!cached,inside:0,skipped:0,boundary:0});
  const masks=new Uint8Array(v.length/3).fill(255),keep=new Uint8Array(I.length/3);
  function project(x:number,y:number,z:number,strict=false){
    const a=m!;
    const w=x*a[3]+y*a[7]+z*a[11]+a[15];
    const limit=(strict ? .875*w : w+.125*Math.abs(w))+1e-10;
    let mask=0;
    for(let j=0;j<3;j++){
      const q=x*a[j]+y*a[j+4]+z*a[j+8]+a[j+12];
      if(q< -limit)mask|=1<<(2*j);
      if(q>limit)mask|=2<<(2*j);
    }
    return mask;
  }
  function mask(i:number){
    return masks[i]===255?(masks[i]=project(v[3*i],v[3*i+1],v[3*i+2])):masks[i];
  }
  let kept=0;
  for(let j=0,t=0;j<I.length;j+=span,t+=6){
    const end=Math.min(I.length,j+span);
    if(boxes){
      let outside=63,any=0;
      for(let c=0;c<8;c++){
        const x=boxes[t+(c&1?3:0)],y=boxes[t+(c&2?4:1)],z=boxes[t+(c&4?5:2)];
        outside&=project(x,y,z);
        any|=project(x,y,z,true);
      }
      if(outside){if(stats)stats.skipped!++;continue;}
      if(!any){
        if(stats)stats.inside!++;
        keep.fill(1,j/3,end/3);kept+=end-j;
        continue;
      }
    }
    if(stats)stats.boundary!++;
    for(let i=j;i<end;i+=3)if(!(mask(I[i])&mask(I[i+1])&mask(I[i+2]))){
      keep[i/3]=1;kept+=3;
    }
  }
  if(kept===I.length)return mesh;
  const ids=new Int32Array(masks.length).fill(-1),indices=new Uint32Array(kept);
  const vertices:number[]=[],normals:number[]=[];
  for(let i=0,t=0;i<I.length;i+=3){
    if(!keep[i/3])continue;
    for(let j=i;j<i+3;j++){
      const a=I[j],b=3*a;
      if(ids[a]<0){
        ids[a]=vertices.length/3;
        vertices.push(v[b],v[b+1],v[b+2]);
        if(n.length)normals.push(n[b],n[b+1],n[b+2]);
      }
      indices[t++]=ids[a];
    }
  }
  return {...mesh,vertices,indices,normals};
}

export function sampleDetail({source,focus,radius,scale,publication=scale>1}:DetailRequest,kernel:KernelPort,registry:ConstructionRegistry){
  const {value,definition:d,inputs}=source;
  const fine=publication||scale>1||focus.unitsPerPixel<=1/512||d.appearance?.sampling==='fine';
  const definition={...d,appearance:{...d.appearance,bounds:radius,sampling:fine?'fine' as const:d.appearance?.sampling}};
  const parameter=value.parameterMap||inputs&&!d.tool.name.includes('Implicit');
  if(publication&&scale>=4&&(d.tool.name==='Surface'||d.tool.name==='BarySurface')&&
    !d.appearance?.projectiveDomain&&!d.appearance?.biprojectiveDomain&&value.parameterMap){
    const graph=publicationGraph(value,focus,scale,kernel);
    if(graph)return graph;
  }
  // A view-specific reprojection matrix has already been scaled to output
  // pixels. The implicit grid only needs its quantised window and focus.
  // Halve the screen-space error allowance on paper without changing
  // the projection, crop, near plane or final raster dimensions.
  const paper:SurfaceFocus=parameter&&publication?{...focus,unitsPerPixel:focus.unitsPerPixel/2,
    viewport:focus.viewport&&[2*focus.viewport[0],2*focus.viewport[1]]}:focus;
  const hint=parameter?paper:focus.center.every(x=>Math.abs(x)<=radius)?
    {center:focus.center,unitsPerPixel:focus.unitsPerPixel}:undefined;
  const port:KernelPort={evaluate:r=>kernel.evaluate(r),surfaceFocus:hint};
  let result:ConstructionResult|undefined;
  if(value.simsonEnvelope?.sourceDomain)result=registry.resolve(d.tool)?.resample?.(definition,value,port);
  else if(inputs)result=registry.resolve(d.tool)?.evaluate(definition,inputs,port);
  else if(parameter)result=parameterPreview(definition,value,port);
  else{
    // Stay on the adaptive window path for large algebraic surfaces.
    const cap=d.kind==='surface'&&radius>=4?64:96;
    const n=scale>1?Math.min(cap,Math.max(54,2*Math.ceil(18*Math.sqrt(scale)))):fine?54:36;
    if(d.kind==='surface'&&!publication&&scale===1&&hint&&focus.clip&&!value.split&&!value.approximate&&
        value.equations?.length===1&&value.equations[0].degree>2&&
        (value.equations[0].degree<=12||!liftedPerturbationCandidate(value.equations[0])&&!packWeightLift(value.equations[0])?.denseWorld)){
      try{
        const sheets=screenSurfaceSheets(worldEquation(value.equations[0]),radius,n,focus);
        if(sheets)return visibleSurface({...sheets,samplingRadius:radius},focus);
      }catch{/* An unavailable exact world chart retains the normal sampler. */}
    }
    result=implicitPreview(value,n,radius,port);
  }
  if(result?.status!=='valid'||!result.sampledMap)return;
  // Publication can include reflections of offscreen surfaces.
  return d.kind==='surface'&&!publication&&scale===1?visibleSurface(result.sampledMap,focus):result.sampledMap;
}
