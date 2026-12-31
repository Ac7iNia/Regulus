import type {Crop} from './publication.ts';
import type {ProjectionRequest,ProjectionResult} from './publicationJob.ts';
import type {CoverageCache} from './publicationSurfaces.ts';
import type {Sheet} from './pointVisibility.ts';
import type {LightOptions} from './publicationLighting.ts';
import {publicationFootprint} from './publicationFootprint.ts';

type Regions=NonNullable<CoverageCache['regions']>;
type Run=(request:ProjectionRequest,signal:AbortSignal)=>Promise<ProjectionResult>;
type Paint={surface:Sheet;crossings?:number};

// Reserve the polygon triangulation first, including two bridge edges per
// potential hole. Use the projected area and accumulated boundary turning
// as proxies for smooth interior work and contour complexity respectively.
function demand(paths:VectorInkPaths,surface:Sheet,gloss:number,scale:number,ordered:boolean){
  let area=0,extent=0,turn=0,count=0;
  for(const path of paths){
    count+=path.length;
    if(!path.length)continue;
    const [ox,oy]=path[0];
    let ring=0;
    for(let i=0;i<path.length;i++){
      const [x,y]=path[i],[a,b]=path.at(i-1)!,[c,d]=path[(i+1)%path.length];
      ring+=(x-ox)*(d-oy)-(y-oy)*(c-ox);
      const u=x-a,v=y-b,s=c-x,t=d-y;
      turn+=Math.abs(Math.atan2(u*t-v*s,u*s+v*t));
    }
    // Each disconnected root domain or hole incurs its own refinement
    // along the fold. Net area alone can hide that work by cancellation.
    area+=ring;
    extent+=Math.sqrt(Math.abs(ring)/2);
  }
  const color=surface.color??'#7797c7';
  const contrast=/^#[0-9a-f]{6}$/i.test(color)?
    Math.max(...[1,3,5].map(k=>parseInt(color.slice(k,k+2),16)))/255:1;
  const finish=surface.shading==='bands'?2:surface.shading==='height'?1.5:1+gloss;
  const weight=(1+(ordered?extent:Math.sqrt(Math.abs(area)/2))*scale+turn)*(.5+contrast)*finish;
  const base=Math.max(1,count+2*paths.length-4);
  return {base,weight};
}
type VectorInkPaths=NonNullable<ReturnType<Regions['get']>>;

// Logical groups must not depend on the hardware or on which worker
// finishes first. A serial run visits the very same groups in order.
function accounts(plan:ReadonlyMap<number,number>){
  const groups=new Map<number,number>();
  let i=0;
  for(const key of plan.keys())groups.set(key,Math.floor(3*i++/plan.size));
  return groups;
}

// A flat sheet may still need interpolation for the grazing mask and
// the varying colour behind it. The serial and worker budgets must agree.
export function meshRequired(s:Sheet,light:LightOptions,layerCount:number){
  if(s.wireframe)return false;
  const plane='vertices' in s&&!('kind' in s);
  if(light.followView){
    if(plane&&s.shading!=='height')return layerCount>1&&(!!s.planeFade||(s.opacity??.28)<1);
    return true;
  }
  return s.shading!=='flat'&&(!plane||s.shading==='height');
}

export function lightingBudget(crop:Crop,scale:number){
  const extra=Math.min(1,crop.width*crop.height*scale**2/36000000);
  const page=1000000+Math.floor(500000*extra);
  const layer=(crossings?:number)=>Math.floor((crossings?80000:50000)*(1+extra));
  function plan(regions:Regions,paints:ReadonlyMap<number,Paint>,gloss=0,light:LightOptions={}){
    const entries=[];
    const allowances=new Map<number,number>();
    let remaining=page;
    for(const [key,paths] of regions){
      const {surface,crossings}=paints.get(key)!;
      if(!paths.length||!meshRequired(surface,light,paints.size))continue;
      const {base,weight}=demand(paths,surface,gloss,scale,crossings!==undefined);
      if(!Number.isFinite(weight)||weight<=0||base>remaining)throw Error(surface.id+' 光照网格超出整页预算');
      remaining-=base;
      // Update in place below to retain discovery order through cloning.
      allowances.set(key,base);
      entries.push({key,base,weight,extra:Math.max(0,layer(crossings)-base)});
    }
    // Saturate the cheapest requests first, then split the remaining
    // refinement allowance by weight. A sheet's discovery order is irrelevant.
    entries.sort((a,b)=>a.extra/a.weight-b.extra/b.weight||a.key-b.key);
    let total=entries.reduce((sum,e)=>sum+e.weight,0);
    for(const [i,{key,base,weight,extra}] of entries.entries()){
      // The final share is an integer already. Avoid losing its last
      // triangle to cancellation in the sum of the preceding weights.
      const added=Math.min(extra,remaining,i+1===entries.length?remaining:Math.floor(remaining*weight/total));
      allowances.set(key,base+added);
      remaining-=added;
      total-=weight;
    }
    return allowances;
  }
  function ledger(plan:ReadonlyMap<number,number>){
    let left=page;
    for(const n of plan.values()){
      if(!Number.isSafeInteger(n)||n<=0||n>left)throw Error('光照网格超出整页预算');
      left-=n;
    }
    const groups=accounts(plan),credit=[0,0,0];
    let active:number|undefined,limit=0;
    function available(key:number,crossings?:number){
      const group=groups.get(key);
      if(active!==undefined||group===undefined)throw Error('光照层预算无效');
      active=key;
      const reserved=plan.get(key)!;
      // Preserve all later reservations and the existing per-layer memory
      // ceiling. Very long boundaries already own their full triangulation.
      limit=reserved+Math.min(credit[group],Math.max(0,layer(crossings)-reserved));
      return limit;
    }
    function settle(key:number,used:number){
      if(active!==key||!Number.isSafeInteger(used)||used<0||used>limit)throw Error('光照层超出预算');
      credit[groups.get(key)!]+=plan.get(key)!-used;
      groups.delete(key);
      active=undefined;
    }
    return {available,settle};
  }
  return {page,layer,plan,ledger};
}

// Complex implicit surfaces pay for repeated ray queries. Keep the
// one-worker path for small jobs or expensive-to-clone snapshots.
export function shadingSlots(request:ProjectionRequest){
  if(request.pass||!request.lighting||!request.options.faces)return 0;
  const {snapshot,crop,scale}=request;
  if(crop.width*crop.height*scale**2<4_000_000||
    !snapshot.maps?.some(m=>m.kind==='surface'&&m.polynomial?.length))return 0;
  const cores=globalThis.navigator?.hardwareConcurrency??1;
  if(cores<4)return 0;
  const mib=1024*1024;
  const bytes=publicationFootprint(request,24*mib);
  const memory=(navigator as Navigator&{deviceMemory?:number}).deviceMemory??4;
  // Include the extra worker for marks and reduce the concurrent clone
  // allowance on small devices. Large tasks retain the serial route.
  const room=Math.min(72,18*memory)*mib;
  if(bytes>24*mib||3*bytes>room)return 0;
  return cores>=6&&bytes<=16*mib&&4*bytes<=room?3:2;
}

// Contiguous groups preserve region discovery order for diagnostics.
// Keep all loops of a layer on one worker, including holes and seams.
function batches(regions:Regions,slots:number,constrained?:Map<number,number>){
  const entries=[...regions];
  const weights=entries.map(([,paths])=>paths.reduce((n,path)=>n+path.length,1));
  if(constrained&&slots>=2){
    // A worker must receive an entire account. With two slots merge the
    // middle account into the cheaper neighbour, preserving diagnostics.
    const groups=accounts(constrained);
    const second=entries.findIndex(([key])=>groups.get(key)===1);
    const third=entries.findIndex(([key])=>groups.get(key)===2);
    if(second>0&&third>second){
      if(slots>=3)return [new Map(entries.slice(0,second)),new Map(entries.slice(second,third)),new Map(entries.slice(third))];
      const diff=weights.reduce((n,w,i)=>n+(i<second?w:i>=third?-w:0),0);
      const cut=diff<0?third:second;
      return [new Map(entries.slice(0,cut)),new Map(entries.slice(cut))];
    }
  }
  let left=weights.reduce((n,w)=>n+w,0),first=0;
  const result:Regions[]=[];
  for(let count=Math.min(slots,entries.length);count>0;count--){
    const target=left/count;
    let end=first+1,weight=weights[first];
    while(end<=entries.length-count&&(count===1||weight+weights[end]/2<=target))weight+=weights[end++];
    result.push(new Map(entries.slice(first,end)));
    first=end;left-=weight;
  }
  return result;
}

// Keep the serial guard close to the page limit. Verify actual triangle
// counts in the original region order even when all workers shared a plan.
function needsSerial(request:ProjectionRequest,coverage:CoverageCache,results:ProjectionResult[],plan:Map<number,number>){
  const budget=lightingBudget(request.crop,request.scale);
  let remaining=budget.page;
  const counts=new Map<number,number>();
  let borrowed=false;
  for(const result of results)for(const item of result.ink)if(item.mesh){
    const key=item.layer!/2,count=item.mesh.indices.length/3;
    if(!plan.has(key)||counts.has(key)||!Number.isSafeInteger(count)||count<0)throw Error('光照层预算无效');
    if(count>plan.get(key)!)borrowed=true;
    counts.set(key,count);
  }
  if(borrowed){
    // A static cap would force a full second render even when all costs
    // were covered. Replay the debits, never the shading or ray samples.
    const ledger=budget.ledger(plan);
    const crossings=new Map(coverage.styles!.map(s=>[s.key,s.crossings]));
    for(const key of plan.keys()){
      if(!counts.has(key))return true;
      ledger.available(key,crossings.get(key));
      ledger.settle(key,counts.get(key)!);
    }
    return false;
  }
  const limits=new Map(coverage.styles!.map(s=>[s.key,budget.layer(s.crossings)]));
  for(const key of coverage.regions!.keys()){
    const used=counts.get(key);
    if(used===undefined)continue;
    if(remaining<limits.get(key)!)return true;
    remaining-=used;
  }
  return remaining<0;
}

export async function parallelProjection(request:ProjectionRequest,signal:AbortSignal,slots:number,run:Run,progress?:(fraction:number)=>void){
  signal.throwIfAborted();
  const all=new AbortController();
  const stop=()=>all.abort(signal.reason);
  signal.addEventListener('abort',stop,{once:true});
  const pass=(pass:ProjectionRequest['pass'],coverage?:CoverageCache,layerBudgets?:Map<number,number>)=>
    run({...request,pass,light:{...request.light,coverage,layerBudgets}},all.signal);
  async function surfaces(){
    const cached=request.light?.coverage;
    const base=cached?.regions&&cached.styles?{coverage:cached,issues:cached.issues}:await pass('coverage',{issues:[]});
    const coverage=base.coverage;
    if(!coverage?.regions||!coverage.styles)throw Error('矢量投影失败');
    progress?.(.4);
    let done=0;
    const {snapshot}=request;
    const sheets:Sheet[]=[...snapshot.faces,...snapshot.spheres??[],...snapshot.surfaces??[],
      ...snapshot.maps?.filter(m=>m.kind==='surface')??[]];
    const paints=new Map(coverage.styles.map(({key,id,crossings})=>[key,{surface:sheets[id],crossings}]));
    const budget=lightingBudget(request.crop,request.scale);
    const layerBudgets=budget.plan(coverage.regions,paints,request.light?.gloss,request.light);
    let constrained=false;
    for(const [key,n] of layerBudgets)if(n<budget.layer(paints.get(key)!.crossings)){constrained=true;break;}
    const groups=batches(coverage.regions,slots,constrained?layerBudgets:undefined);
    const shade=(regions:Regions)=>pass('shade',{regions,styles:coverage.styles,issues:[]},layerBudgets);
    let results=await Promise.all(groups.map(async regions=>{
      const result=await shade(regions);
      if(!all.signal.aborted)progress?.(.4+.5*(++done/groups.length));
      return result;
    }));
    if(results.length>1&&needsSerial(request,coverage,results,layerBudgets)){
      results=[];
      results.push(await shade(coverage.regions));
    }
    return {coverage,issues:base.issues.concat(results.flatMap(r=>r.issues)),ink:results.flatMap(r=>r.ink)};
  }
  try{
    const [marks,paint]=await Promise.all([pass('marks'),surfaces()]);
    signal.throwIfAborted();
    const at=marks.gridIssues??0;
    const issues=marks.issues.slice(0,at).concat(paint.issues,marks.issues.slice(at));
    if(issues.length>1024)throw Error('未解区域过多, 请缩小裁剪范围');
    const ink=paint.ink.concat(marks.ink).sort((a,b)=>a.layer!-b.layer!);
    return {coverage:paint.coverage,ink,issues};
  }finally{
    signal.removeEventListener('abort',stop);
    all.abort();
  }
}
