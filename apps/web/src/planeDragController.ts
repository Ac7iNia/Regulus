import type {ConstructionDefinition,DisplayVector3 as Vec,SampledMap} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {basisParameters,DragCoordinator} from '@projective3d/interaction';
import {radialAttachment} from '@projective3d/library';

type Build=(p:Vec)=>ConstructionDefinition;
type Project=(p:Vec)=>Vec|null;
type Move={build:Build;position:Vec;preview:Vec|null};
interface Callbacks{
  busy():boolean;
  begin(id:string,screen?:import('./drawingTraces.ts').TraceProjection):SessionState;
  sample?(position:Vec,build:Build):void;
  apply(next:ConstructionDefinition):void;
  end(cancel:boolean):number;
  preview(id:string,position:Vec|null,untilRevision?:number):void;
  frame?(run:()=>void):()=>void;
  onError?(error:unknown):void;
}

function basisPreview(basis:readonly Vec[],kind:'line'|'plane',extent?:'line'|'segment'|'ray'):Project{
  const [a,b,c]=basis;
  return p=>{
    let [t,u]=basisParameters(p,basis,kind);
    if(extent==='segment')t=Math.min(1,Math.max(0,t));
    if(extent==='ray')t=Math.max(0,t);
    const coordinate=(k:number)=>a[k]+t*(b[k]-a[k])+(kind==='plane'?u*(c[k]-a[k]):0);
    return [coordinate(0),coordinate(1),coordinate(2)];
  };
}

// The sheet is orthonormal. Use the indexed world chords for feedback only,
// preserving gaps between branches and preferring the last point on a tie.
function curvePreview({vertices:v,indices}:Pick<SampledMap,'vertices'|'indices'>,previous:Vec):Project{
  return p=>{
    let best=Infinity,travel=Infinity;
    const chosen:[number,number,number]=[0,0,0];
    for(let k=0;k+1<indices.length;k+=2){
      const a=3*indices[k],b=3*indices[k+1];
      const dx=v[b]-v[a],dy=v[b+1]-v[a+1],dz=v[b+2]-v[a+2],length2=dx*dx+dy*dy+dz*dz;
      if(!(length2>0))continue;
      const x=p[0]-v[a],y=p[1]-v[a+1],z=p[2]-v[a+2];
      const t=Math.min(1,Math.max(0,(x*dx+y*dy+z*dz)/length2));
      const error=(x-t*dx)**2+(y-t*dy)**2+(z-t*dz)**2;
      if(!(error<=best&&Number.isFinite(error)))continue;
      const qx=v[a]+t*dx,qy=v[a+1]+t*dy,qz=v[a+2]+t*dz;
      const d=(previous[0]-qx)**2+(previous[1]-qy)**2+(previous[2]-qz)**2;
      if(error===best&&d>=travel)continue;
      best=error;travel=d;
      chosen[0]=qx;chosen[1]=qy;chosen[2]=qz;
    }
    if(!Number.isFinite(best))return null;
    previous=chosen;
    return chosen;
  };
}

function projector(state:SessionState,id:string):Project{
  const point=state.snapshot.points.find(p=>p.id===id);
  if(point?.attached){
    const key=point.curveId??point.surfaceId;
    const parent=key&&state.results.get(key);
    const carrier=parent&&parent.status==='valid'?parent:undefined;
    const ball=carrier?.circle??carrier?.sphere??carrier?.value.previewBall;
    if(ball)return p=>{
      const q=radialAttachment([...p],ball);
      return q?[q[0],q[1],q[2]]:null;
    };
    if(point.curveId){
      const map=state.snapshot.maps?.find(m=>m.kind==='curve'&&m.id===key)??carrier?.sampledMap;
      if(map?.indices.length)return curvePreview(map,point.position);
      const line=state.snapshot.segments.find(s=>s.id===key);
      if(line)return basisPreview(line.endpoints,'line',line.extent);
    }
    // No reliable carrier in this snapshot. Wait for the solver.
    return ()=>null;
  }
  if(point?.constraint){
    const {basis,kind,extent}=point.constraint;
    return basisPreview(basis,kind,extent);
  }
  const def=state.definitions.find(d=>d.id===id);
  if(def&&/^TrianglePoint(Frame)?$/.test(def.tool.name)){
    const basis=def.inputs.flatMap(input=>{
      const result=state.results.get(input);
      return result?.status==='valid'?result.display??[]:[];
    });
    return basis.length===3?basisPreview(basis,'plane'):()=>null;
  }
  return p=>p;
}

function nextFrame(run:()=>void){
  const token=requestAnimationFrame(run);
  return ()=>cancelAnimationFrame(token);
}

/** One transaction per sheet gesture. Only the original planeDrag builder
 * sees the pointer position; a display chord never enters a definition. */
export class PlaneDragController{
  get moving(){return !!this.active;}
  private readonly callbacks:Callbacks;
  private readonly coordinator:DragCoordinator<Move>;
  private active?:{id:string;project:Project;last?:Move};
  private disposed=false;
  constructor(callbacks:Callbacks){
    this.callbacks=callbacks;
    this.coordinator=new DragCoordinator<Move>({
      busy:()=>callbacks.busy(),
      frame:run=>(callbacks.frame??nextFrame)(()=>this.guard(run)),
      apply:({build,position})=>{
        const next=build(position);
        if(next.id!==this.active?.id)throw Error('拖动对象已改变');
        callbacks.apply(next);
      },
      end:cancel=>callbacks.end(cancel),
      preview:(move,revision)=>{
        const gesture=this.active;
        if(revision!==undefined)this.active=undefined;
        if(gesture)callbacks.preview(gesture.id,move?.preview??null,revision);
      },
    });
  }
  private guard(run:()=>void){
    try{run();}
    catch(error){
      if(this.active)this.coordinator.end(true);
      if(!this.callbacks.onError)throw error;
      this.callbacks.onError(error);
    }
  }
  begin=(id:string,screen?:import('./drawingTraces.ts').TraceProjection)=>{
    if(this.disposed)return;
    this.guard(()=>{
      if(this.active)this.coordinator.end(true);
      const state=this.callbacks.begin(id,screen);
      this.active={id,project:()=>null};
      this.coordinator.begin();
      this.active.project=projector(state,id);
    });
  };
  change=(build:Build,p:Vec)=>{
    const gesture=this.active;
    if(!gesture)return;
    this.guard(()=>{
      if(!p.every(Number.isFinite))throw Error('拖动位置无效');
      const last=gesture.last;
      if(last?.build===build&&p.every((v,k)=>v===last.position[k]))return;
      const position:Vec=[...p],preview=gesture.project(position);
      if(preview&&!preview.every(Number.isFinite))throw Error('无法定位约束点');
      gesture.last={build,position,preview};
      this.callbacks.sample?.(position,build);
      this.coordinator.move(gesture.last);
    });
  };
  idle=()=>{if(this.active)this.guard(()=>this.coordinator.idle());};
  end=(cancel:boolean)=>{if(this.active)this.guard(()=>this.coordinator.end(cancel));};
  dispose=()=>{this.disposed=true;this.end(true);};
}
