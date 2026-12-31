import type {DisplaySnapshot,DisplayVector3 as Vec,ObjectKind} from '@projective3d/contracts';

export const traceKinds:readonly ObjectKind[]=['point','pointSet','line','segment','circle','curve','plane','sphere','quadric','surface'];
export const traceInterval=100;
export type TraceProjection=(p:Vec)=>readonly [number,number]|undefined;
type Sample={picture:DisplaySnapshot;order:number};
type Stroke={
  start:number;origin?:Sample;preview:boolean;orders:number[];
  candidate?:Sample;anchor?:Sample;
};
type Track={last?:Sample;time:number;history:DisplaySnapshot[];stroke?:Stroke};
type MutablePicture={revision:number}&{
  [K in 'points'|'segments'|'faces'|'spheres'|'surfaces'|'circles'|'maps']-?:NonNullable<DisplaySnapshot[K]>[number][]
};
const groups=['points','segments','faces','spheres','surfaces','circles','maps'] as const;

// Index only enabled objects. A component can be tracked on its own and via its owner.
function collect(source:DisplaySnapshot,tracks:ReadonlyMap<string,Track>){
  const result=new Map<string,MutablePicture>();
  function add<K extends typeof groups[number]>(id:string,key:K,entry:MutablePicture[K][number]){
    if(!tracks.has(id))return;
    let picture=result.get(id);
    if(!picture){
      picture={revision:source.revision,points:[],segments:[],faces:[],spheres:[],surfaces:[],circles:[],maps:[]};
      result.set(id,picture);
    }
    (picture[key] as MutablePicture[K][number][]).push(entry);
  }
  for(const key of groups)for(const item of source[key]??[]){
    add(item.id,key,item);
    if('ownerId' in item&&item.ownerId&&item.ownerId!==item.id)add(item.ownerId,key,item);
  }
  return result;
}
function equal(a:ArrayLike<number>,b:ArrayLike<number>){
  if(a===b)return true;
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}
function moved(a:DisplaySnapshot,b:DisplaySnapshot){
  if(a===b)return false;
  for(const group of groups)if((a[group]?.length??0)!==(b[group]?.length??0))return true;
  return a.points.some((p,i)=>!equal(p.position,b.points[i].position))||
    a.segments.some((s,i)=>s.endpoints.some((p,j)=>!equal(p,b.segments[i].endpoints[j])))||
    a.faces.some((f,i)=>f.vertices.some((p,j)=>!equal(p,b.faces[i].vertices[j])))||
    a.spheres?.some((s,i)=>s.radius!==b.spheres![i].radius||!equal(s.center,b.spheres![i].center))||
    a.surfaces?.some((s,i)=>!equal(s.coefficients,b.surfaces![i].coefficients))||
    a.circles?.some((c,i)=>c.radius!==b.circles![i].radius||!equal(c.center,b.circles![i].center)||!equal(c.normal,b.circles![i].normal))||
    a.maps?.some((m,i)=>m.kind!==b.maps![i].kind||!equal(m.vertices,b.maps![i].vertices)||!equal(m.indices,b.maps![i].indices));
}

// A bend can matter even when it falls just short of one sampling interval.
function significant(anchor:DisplaySnapshot,previous:DisplaySnapshot,next:DisplaySnapshot,project:TraceProjection){
  return previous.points.some((point,i)=>{
    const u=anchor.points[i],v=next.points[i];
    if(!u||!v)return true;
    const a=project(u.position),b=project(point.position),c=project(v.position);
    if(!a||!b||!c)return false;
    const x=b[0]-a[0],y=b[1]-a[1],dx=c[0]-b[0],dy=c[1]-b[1];
    const d=x*x+y*y;
    return d>=25||d>=4&&x*dx+y*dy<=0;
  });
}
function save(t:Track,s:Sample,now:number){
  t.history.push(s.picture);
  t.time=now;
  if(t.stroke){
    t.stroke.orders.push(s.order);
    t.stroke.anchor=s;
    t.stroke.candidate=undefined;
  }
}
function advance(t:Track,next:Sample|undefined,now:number,project?:TraceProjection){
  const last=t.last,stroke=t.stroke;
  t.last=next;
  if(!last||!next){
    if(stroke){stroke.anchor=undefined;stroke.candidate=undefined;}
    return false;
  }
  if(!moved(last.picture,next.picture))return false;
  const point=last.picture.points.length>0;
  const interval=stroke&&!point&&last.picture.segments.length?32:traceInterval;
  const anchor=stroke?.anchor?.picture??(!stroke?t.history.at(-1):undefined);
  if(now-t.time>=interval||stroke&&!anchor||point&&project&&anchor&&significant(anchor,last.picture,next.picture,project)){
    save(t,last,now);
    return true;
  }
  if(stroke)stroke.candidate=last;
  return false;
}

export class DrawingTraces{
  private projects=new Map<string,Map<string,Track>>();
  private active?:string;
  private tracks=new Map<string,Track>();
  private source?:DisplaySnapshot;
  private revision?:number;
  private generation=0;
  private epoch=0;
  private frame?:number;
  private gesture?:{driver:string;project?:TraceProjection};
  version=()=>this.generation;
  private listeners=new Set<()=>void>();
  private readonly redraw:()=>void;
  private readonly project?:TraceProjection;
  constructor(redraw:()=>void,project?:TraceProjection){this.redraw=redraw;this.project=project;}
  watch=(fn:()=>void)=>{
    this.listeners.add(fn);
    return ()=>{this.listeners.delete(fn);};
  };
  get tracking(){return this.tracks.size>0;}
  ids(){return [...this.tracks.keys()];}
  enabled(id:string){return this.tracks.has(id);}
  private changed(batch=false){
    if(batch&&typeof requestAnimationFrame==='function'){
      this.frame??=requestAnimationFrame(()=>{this.frame=undefined;this.changed();});
      return;
    }
    if(this.frame!==undefined){cancelAnimationFrame(this.frame);this.frame=undefined;}
    this.generation++;
    this.redraw();
    for(const fn of this.listeners)fn();
  }
  set(id:string,enabled:boolean){
    if(enabled===this.enabled(id))return;
    this.epoch++;
    if(enabled){
      const track:Track={history:[],time:-Infinity};
      this.tracks.set(id,track);
      const picture=this.source&&collect(this.source,new Map([[id,track]])).get(id);
      if(picture)track.last={picture,order:0};
    }else this.tracks.delete(id);
    this.changed();
  }
  select(project:string,open:readonly {id:string}[]){
    for(const id of this.projects.keys())if(!open.some(p=>p.id===id))this.projects.delete(id);
    if(this.active===project)return;
    this.finish(true);
    this.epoch++;
    this.active=project;
    this.source=undefined;
    this.revision=undefined;
    this.tracks=this.projects.get(project)??new Map();
    this.projects.set(project,this.tracks);
    this.changed();
  }
  begin(driver:string,project?:TraceProjection){
    this.finish(false);
    this.epoch++;
    this.gesture={driver,project};
    for(const t of this.tracks.values()){
      if(t.last)t.last={picture:t.last.picture,order:0};
      t.stroke={start:t.history.length,origin:t.last,orders:[],preview:false};
      t.time=-Infinity;
    }
  }
  // Only a free point with an unambiguous world position takes this route.
  // The real snapshot remains authoritative even while a preview is ahead.
  preview(id:string,p:Vec,order:number){
    const track=this.tracks.get(id),stroke=track?.stroke;
    if(!track||!stroke||this.gesture?.driver!==id||!p.every(Number.isFinite))return;
    const picture=stroke.origin?.picture;
    if(!picture||picture.points.length!==1||picture.points[0].id!==id)return;
    stroke.preview=true;
    const next={picture:{...picture,points:[{...picture.points[0],position:p}]},order};
    if(advance(track,next,performance.now(),this.gesture.project??this.project))this.changed(true);
  }
  // Use the content revision paired with this accepted snapshot, never a
  // later document revision read from a React layout effect.
  update(source:DisplaySnapshot,definitions:readonly {id:string;kind:ObjectKind}[],revision:number,now=performance.now(),order=0){
    if(this.source===source)return;
    const record=this.revision!==undefined&&this.revision!==revision;
    if(record)this.epoch++;
    this.source=source;
    this.revision=revision;
    if(!this.tracking)return;
    const valid=new Set<string>();
    for(const d of definitions)if(this.tracks.has(d.id)&&traceKinds.includes(d.kind))valid.add(d.id);
    const pictures=collect(source,this.tracks);
    let added=false,removed=false;
    for(const [id,track] of this.tracks){
      if(!valid.has(id)){
        this.tracks.delete(id);removed=true;
        continue;
      }
      if(track.stroke?.preview)continue;
      const picture=pictures.get(id),next=picture&&{picture,order};
      if(!record){track.last=next;continue;}
      if(advance(track,next,now,this.gesture?.project??this.project))added=true;
    }
    if(added||removed)this.changed(!removed&&!!this.gesture);
  }
  finish(cancel:boolean,preservePreview=false){
    if(!this.gesture)return;
    this.gesture=undefined;
    const epoch=++this.epoch;
    const orderByTrack=new Map<string,{start:number;orders:number[]}>();
    const final=this.source&&collect(this.source,this.tracks);
    let dirty=false;
    for(const [id,t] of this.tracks){
      const s=t.stroke;
      if(!s)continue;
      if(cancel){
        dirty||=t.history.length!==s.start;
        t.history.length=s.start;
        t.last=s.origin;
        t.time=-Infinity;
      }else{
        if(s.candidate&&t.last&&moved(s.candidate.picture,t.last.picture)){
          save(t,s.candidate,performance.now());
          dirty=true;
        }
        const picture=final?.get(id);
        // A second drag may start before the previous release reply.
        // Do not replace a validated driver by an older solver snapshot.
        if(!preservePreview||!s.preview)t.last=picture&&{picture,order:0};
        if(!s.preview)orderByTrack.set(id,{start:s.start,orders:s.orders});
      }
      t.stroke=undefined;
    }
    if(dirty||this.frame!==undefined)this.changed();
    if(cancel)return;
    // Backfills are independent samples. Insert in input order, never join
    // across an undefined result or mutate the accepted document snapshot.
    return (order:number,source:DisplaySnapshot)=>{
      if(epoch!==this.epoch)return;
      let added=false;
      for(const [id,picture] of collect(source,this.tracks)){
        const range=orderByTrack.get(id),t=this.tracks.get(id);
        if(!range||!t)continue;
        const {start,orders}=range;
        let i=orders.length;
        while(i&&orders[i-1]>order)i--;
        const left=i?t.history[start+i-1]:undefined,right=t.history[start+i]??t.last?.picture;
        if(orders[i-1]===order||left&&!moved(left,picture)||right&&!moved(right,picture))continue;
        orders.splice(i,0,order);
        t.history.splice(start+i,0,picture);
        added=true;
      }
      if(added)this.changed(true);
    };
  }
  rollback(revision:number){
    this.finish(true);
    // Restoring the starting definition may round a raw preview differently.
    // Its reply refreshes the baseline but must not record another movement.
    this.revision=revision;
  }
  reset(){
    this.finish(true);
    this.epoch++;
    this.source=undefined;
    this.revision=undefined;
    if(this.frame!==undefined){cancelAnimationFrame(this.frame);this.frame=undefined;}
  }
  pictures(hidden?:ReadonlySet<string>){
    const result:DisplaySnapshot[]=[];
    for(const [id,track] of this.tracks){
      if(hidden?.has(id))continue;
      for(const picture of track.history){
        const owner=picture.faces[0]?.ownerId??picture.segments[0]?.ownerId;
        if(!owner||!hidden?.has(owner))result.push(picture);
      }
    }
    return result;
  }
}
