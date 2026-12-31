import type {ConstructionDefinition as Def} from '@projective3d/contracts';
import type {DocumentSession} from '@projective3d/document';

type Edit={
  session:DocumentSession;source:Def;current:Def;key:symbol;
  queued?:string[];lastUpdate:number
};
const same=(d:Def,args:readonly string[])=>d.parameters.scalars?.length===args.length&&
  args.every((s,i)=>s===d.parameters.scalars![i]);

// Pointer feedback is independent of this clock. Feed the existing incremental
// evaluator at most one position per interval, and only after the previous
// document and chart have both been consumed. Pointer-up always bypasses it.
export class MemberDrag {
  private edit?:Edit;
  private timer?:ReturnType<typeof setTimeout>;
  private busy=false;
  private dragging:(on:boolean)=>void;
  private interval:number;
  constructor(dragging:(on:boolean)=>void,interval=32){
    this.dragging=dragging;
    this.interval=interval;
  }
  get active(){return !!this.edit;}
  private clear(){
    clearTimeout(this.timer);this.timer=undefined;
    this.edit=undefined;
    this.dragging(false);
  }
  cancel(){
    if(!this.edit)return;
    const {session}=this.edit;
    this.clear();
    session.change(doc=>doc.end(true));
  }
  private drain(){
    const edit=this.edit;
    if(!edit?.queued||this.busy||edit.session.state.pending||this.timer!==undefined)return;
    const delay=edit.lastUpdate+this.interval-performance.now();
    if(delay>0){
      this.timer=setTimeout(()=>{this.timer=undefined;this.drain();},Math.ceil(delay));
      return;
    }
    const args=edit.queued;
    edit.queued=undefined;
    if(same(edit.current,args))return;
    if(!edit.session.document.definitions.includes(edit.current)){this.cancel();return;}
    edit.lastUpdate=performance.now();
    try{
      edit.session.change(doc=>doc.redefine(edit.current.id,{...edit.current,parameters:{...edit.current.parameters,scalars:args}}));
      edit.current=edit.session.document.definitions.find(d=>d.id===edit.current.id)!;
    }catch(error){
      this.cancel();
      throw error;
    }
  }
  setBusy(busy:boolean){
    this.busy=busy;
    this.drain();
  }
  move(session:DocumentSession,source:Def,key:symbol,args:string[]){
    if(!this.edit){
      if(session.document.editing||!session.document.definitions.includes(source)||source.parameters.expressions)return;
      session.document.begin();
      this.edit={session,source,current:source,key,lastUpdate:-Infinity};
      this.dragging(true);
    }
    if(this.edit.key!==key||this.edit.current.id!==source.id||this.edit.session!==session)return;
    this.edit.queued=args;
    this.drain();
  }
  finish(session:DocumentSession,source:Def,key:symbol,args:string[]){
    const edit=this.edit;
    if(!edit){
      // A short gesture may have no frame between pointer-down and pointer-up.
      if(session.document.editing||!session.document.definitions.includes(source)||source.parameters.expressions)return;
      if(!same(source,args))session.change(doc=>doc.redefine(source.id,{...source,parameters:{...source.parameters,scalars:args}},key));
    }else{
      if(edit.session!==session||edit.key!==key||source.id!==edit.current.id)return;
      if(!session.document.definitions.includes(edit.current)){this.cancel();return;}
      const reset=same(edit.source,args);
      try{
        session.change(doc=>{
          if(!reset&&!same(edit.current,args))
            doc.redefine(edit.current.id,{...edit.current,parameters:{...edit.current.parameters,scalars:args}});
          doc.end(reset);
        });
      }catch(error){
        this.cancel();
        throw error;
      }
      this.clear();
    }
    return session.document.definitions.find(d=>d.id===source.id);
  }
}
