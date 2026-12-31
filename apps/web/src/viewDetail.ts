import type {ConstructionDefinition,DisplayMap,DisplaySnapshot,GeometryValue,SampledMap,SurfaceFocus} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {packDetailRequest,type DetailPacket} from './weightTransfer.ts';

type Source={id:string;definition:ConstructionDefinition;value:GeometryValue;inputs?:GeometryValue[]};
export type DetailRequest=View&{source:Source};
export type DetailReply={id:number;mesh?:SampledMap};
type Listener={channel:string;finish:(mesh?:SampledMap)=>void};
type Job={listeners:Listener[];id:number;request:DetailPacket;key:string};
type View={focus:SurfaceFocus;radius:number;scale:number;publication?:boolean;strict?:boolean;publicationKey?:string};

// Only the direct implicit sampler is independent of the drawing name,
// colour and other styling. Keep the entire mathematical value (including
// its frame), effective sampling density and camera clip in the key.
function screenSurfaceKey({source,scale,publication,strict,focus,radius,weightLift}:DetailPacket){
  const {value,definition,inputs}=source;
  const degree=weightLift?.degree??(value.equations?.length===1?value.equations[0].degree:0);
  if(scale!==1||publication||strict||inputs||definition.kind!=='surface'||value.parameterMap||
    degree<=2)return;
  return JSON.stringify(['implicit',value,weightLift,definition.appearance?.sampling,radius,focus]);
}

function bytes(mesh:SampledMap){
  const size=(a:SampledMap['vertices']|SampledMap['indices'])=>ArrayBuffer.isView(a)?a.byteLength:a.length*8;
  return size(mesh.vertices)+size(mesh.indices)+size(mesh.normals)+(mesh.curveParameters?.t.byteLength??0)+
    (mesh.curveParameters?.power.byteLength??0)+64*(mesh.parts?.length??0)+32*(mesh.isolated?.length??0);
}

// A short-lived display worker can be terminated even inside a synchronous
// solver. The mathematical evaluator, its graph and its WASM state stay live.
export class DetailQueue{
  private active?:Job;
  private pending:Job[]=[];
  private serial=0;
  private worker?:Worker;
  private retained=new Map<string,{mesh:SampledMap;size:number}>();
  private used=0;
  private hits=0;
  private cancelled=0;
  private closed=false;
  private timer?:ReturnType<typeof setTimeout>;
  private create:()=>Worker;
  private limit:number;
  // Reserve 512 KiB of the 24 MiB budget for the worker's chart pages.
  constructor(create:()=>Worker,limit=24*1024*1024-512*1024){this.create=create;this.limit=limit;}
  stats(){return {bytes:this.used,hits:this.hits,cancelled:this.cancelled,entries:this.retained.size};}
  run(channel:string,input:DetailRequest):Promise<SampledMap|undefined>{
    if(this.closed)return Promise.resolve(undefined);
    // The mathematical value includes the original frame, denominator,
    // coefficients and plotting domain. Never key by drawing ID alone.
    const request=packDetailRequest(input);
    const screenKey=screenSurfaceKey(request),key=screenKey??JSON.stringify(request);
    const hit=this.retained.get(key);
    if(hit){
      this.hits++;this.retained.delete(key);this.retained.set(key,hit);
      return Promise.resolve(hit.mesh);
    }
    return new Promise(finish=>{
      if(screenKey){
        const same=this.active?.key===key?this.active:this.pending.find(job=>job.key===key);
        if(same){same.listeners.push({channel,finish});return;}
      }
      this.pending.push({listeners:[{channel,finish}],id:++this.serial,request,key});
      this.pump();
    });
  }
  private stop(){
    clearTimeout(this.timer);
    this.worker?.terminate();this.worker=undefined;
  }
  cancel(channel?:string){
    const keep=(job:Job)=>{
      job.listeners=job.listeners.filter(listener=>{
        if(channel!==undefined&&listener.channel!==channel)return true;
        this.cancelled++;listener.finish();return false;
      });
      return job.listeners.length>0;
    };
    this.pending=this.pending.filter(keep);
    if(this.active&&!keep(this.active)){
      this.active=undefined;
      this.stop();this.pump();
    }
  }
  dispose(){
    this.closed=true;
    this.cancel();this.stop();this.retained.clear();this.used=0;
  }
  private pump(){
    if(this.active||this.closed)return;
    clearTimeout(this.timer);
    const job=this.active=this.pending.shift();
    if(!job){
      if(this.worker)this.timer=setTimeout(()=>this.stop(),15000);
      return;
    }
    const done=(mesh?:SampledMap)=>{
      if(job!==this.active)return;
      this.active=undefined;
      if(mesh&&job.key.length<=65536){
        const size=bytes(mesh)+2*job.key.length;
        if(size<=this.limit){
          const old=this.retained.get(job.key);
          if(old){this.used-=old.size;this.retained.delete(job.key);}
          while(this.retained.size>=48||this.used+size>this.limit){
            const key=this.retained.keys().next().value!;
            this.used-=this.retained.get(key)!.size;this.retained.delete(key);
          }
          this.retained.set(job.key,{mesh,size});this.used+=size;
        }
      }
      for(const listener of job.listeners)listener.finish(mesh);
      this.pump();
    };
    try{
      const worker=this.worker??=this.create();
      worker.onmessage=({data}:MessageEvent<DetailReply>)=>{if(data.id===job.id)done(data.mesh);};
      const fail=()=>{if(this.active===job){this.stop();done();}};
      worker.onerror=fail;worker.onmessageerror=fail;
      worker.postMessage({id:job.id,request:job.request});
    }catch{this.stop();done();}
  }
}

function inputFor(map:DisplayMap,d:ConstructionDefinition,state:SessionState):Source|undefined{
  const result=state.results.get(d.id);
  if(result?.status!=='valid'||!result.sampledMap||d.appearance?.previewPart||d.appearance?.cut||map.cut||
    d.kind!==map.kind||result.value.system||result.value.split?.status==='shared')return;
  const {value}=result;
  if(value.parameterMap&&!value.cubic&&!value.isogonalCurve||value.equations?.length&&
    !value.inversionCarrier&&!value.triangleCubic&&!value.ellipticQuartic){
    return {id:d.id,definition:d,value};
  }
  if(d.tool.package!=='projective3d.basic'||!value.approximate||
    !/^(Bary|Homogeneous)?(Curve|Surface|ImplicitCurve|ImplicitSurface)$/.test(d.tool.name))return;
  const inputs:GeometryValue[]=[];
  for(const id of d.inputs){
    const r=state.results.get(id);
    if(r?.status!=='valid')return;
    inputs.push(r.value);
  }
  return {id:d.id,definition:d,value,inputs};
}

export class ViewDetail{
  private queue:DetailQueue;
  private read:()=>SessionState;
  private revisions=new WeakMap<DisplaySnapshot,number>();
  private version=0;
  private tasks=new Map<string,AbortController>();
  constructor(queue:DetailQueue,read:()=>SessionState){this.queue=queue;this.read=read;}
  cancel(channel?:string){
    for(const [id,controller] of this.tasks)if(channel===undefined||id===channel){
      this.tasks.delete(id);controller.abort();
    }
    this.queue.cancel(channel);
  }
  dispose(){this.cancel();this.queue.dispose();}
  async refine(channel:string,snapshot:DisplaySnapshot,view:View,signal?:AbortSignal){
    this.cancel(channel);
    const state=this.read(),initial=state.snapshot;
    if(view.strict&&(state.pending||state.snapshot.revision!==snapshot.revision))throw Error('工程正在更新, 请稍后导出');
    if(signal?.aborted||state.pending||!snapshot.maps?.length||state.snapshot.revision!==snapshot.revision)return;
    if(view.strict){
      if(!this.revisions.has(initial))this.revisions.set(initial,++this.version);
      view={...view,publicationKey:JSON.stringify([channel,initial.revision,this.revisions.get(initial)])};
    }
    const definitions=new Map(state.definitions.map(d=>[d.id,d]));
    const owner=new AbortController();
    this.tasks.set(channel,owner);
    const abort=()=>{owner.abort();this.queue.cancel(channel);};
    signal?.addEventListener('abort',abort,{once:true});
    try{
      const maps:DisplayMap[]=[];
      let changed=false;
      for(const m of snapshot.maps){
        const d=definitions.get(m.id);
        const source=d&&inputFor(m,d,state);
        if(!source||!view.publication&&view.scale===1&&d?.appearance?.sampling){maps.push(m);continue;}
        // A bounded object retains its local extent. Only shrink an
        // unlimited scene window to the actual camera's requested radius.
        const radius=m.bounds??(view.publication?m.samplingRadius??view.radius:Math.min(m.samplingRadius??view.radius,view.radius));
        const sampled=await this.queue.run(channel,{...view,radius,source});
        if(owner.signal.aborted||this.read().snapshot!==initial||this.read().snapshot.revision!==snapshot.revision||this.read().pending){
          if(view.strict)throw Error('工程已变化, 请重新导出');
          return;
        }
        if(view.strict&&!sampled)throw Error('无法完成出版精修 '+m.id);
        if(!sampled?.indices.length){maps.push(m);continue;}
        maps.push({...m,parts:undefined,curveParameters:undefined,...sampled});
        changed=true;
      }
      return changed?{...snapshot,maps}:undefined;
    }finally{
      signal?.removeEventListener('abort',abort);
      if(this.tasks.get(channel)===owner)this.tasks.delete(channel);
    }
  }
}
