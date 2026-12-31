import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {ConstructionDefinition as Def,DisplayPoint,DisplayVector3,DragMode} from '@projective3d/contracts';
import {dragCoordinate,freePointMove,type DocumentSession,type SessionState} from '@projective3d/document';
import {DragCoordinator} from '@projective3d/interaction';
import {MemberDrag} from './memberDrag.ts';
import type {SavedViews} from './workspaceViews';

type Settings=NonNullable<SavedViews['sphereSpace']>;
type Props={
  settings:Settings;state:SessionState;
  setDragging(value:boolean):void;
  perform(action:(model:DocumentSession)=>void):void;
};

function constant(s:unknown){
  if(typeof s!=='string'||!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+|\d+\/\d+)$/.test(s))return NaN;
  const [n,d='1']=s.split('/');
  return Number(n)/Number(d);
}
function editable(d:Def,state:SessionState,{mode='point',radius=0,pole=0,base}:Settings){
  if(d.worksheet)return false;
  const {tool,inputs,parameters:p}=d,r=state.results.get(d.id);
  if(d.kind!==(mode==='point'?'point':'lieSphere')||d.internal||tool.package!=='projective3d.basic'||p.expressions||p.inputMembers?.some(Boolean)||
    r?.status!=='valid'||!r.display)return false;
  const args=tool.name==='Point'?p.coordinates:p.scalars;
  if(args?.length!==4||!args.every(s=>Number.isFinite(constant(s))))return false;
  if(mode==='point')return !inputs.length&&(
    tool.name==='Point'&&p.coordinates?.[3]==='1'||
    tool.name==='HomogeneousPoint'&&!!r.value.affinePosition);
  if(!p.scalars)return false;
  return mode==='radius'?tool.name==='SliceSphere'&&!inputs.length&&constant(args[3])===radius:
    tool.name==='ContactSphere'&&inputs.length===1&&inputs[0]===base&&constant(args[3])===pole;
}

// The viewport retains the handlers from pointer-down. Keep the active edit
// across incremental replies, but discard it on a chart change or unmount.
export function sphereDragController(setDragging:Props['setDragging']){
  const member=new MemberDrag(setDragging);
  let gesture:{session:DocumentSession;source:Def;key:symbol;point?:DragCoordinator;args?:string[]}|undefined;
  function cancel(){
    const g=gesture;gesture=undefined;
    g?.point?.end(true);
    member.cancel();
  }
  function settle(state:SessionState){
    if(state.error){cancel();return;}
    member.setBusy(state.pending);
    gesture?.point?.idle();
  }
  function bind({state,settings,perform}:Pick<Props,'state'|'settings'|'perform'>){
    const ids=new Set(state.definitions.filter(d=>editable(d,state,settings)).map(d=>d.id));
    function begin(id:string,point:DisplayPoint){
      if(!ids.has(id)||point.ownerId||point.id!==id||gesture)return;
      const source=state.definitions.find(d=>d.id===id)!;
      perform(session=>{
        const doc=session.document;
        if(doc.editing||session.state.error||session.state.pending||!doc.definitions.includes(source))return;
        const key=Symbol();
        if(source.kind!=='point'){gesture={session,source,key};return;}
        const point=new DragCoordinator({
          busy:()=>session.state.pending,
          begin(){doc.begin();setDragging(true);},
          apply:({position,mode})=>session.change(d=>d.redefine(id,freePointMove(source,position,mode,state.results.get(id)))),
          preview(){}, // A chart must never push its coordinates into another camera.
          end(cancel){
            session.change(d=>d.end(cancel));
            setDragging(false);
            return doc.revision;
          }
        });
        point.begin();
        gesture={session,source,key,point};
      });
    }
    function move(id:string,position:DisplayVector3,mode:DragMode){
      const g=gesture;
      if(!g||g.source.id!==id)return;
      perform(session=>{
        if(session!==g.session){cancel();return;}
        try{
          if(g.point){
            // A busy solver defers apply to a layout effect. Reject an
            // unrepresentable coordinate here, inside the guarded gesture.
            if(session.state.pending)freePointMove(g.source,position,mode,state.results.get(id));
            g.point.move({id,position,mode});
            return;
          }
          const args=[...g.source.parameters.scalars!];
          if(mode==='horizontal'){
            args[0]=dragCoordinate(position[0]);
            args[1]=dragCoordinate(position[1]);
          }else args[2]=dragCoordinate(position[2]);
          g.args=args;
          member.move(session,g.source,g.key,args);
        }catch(error){cancel();throw error;}
      });
    }
    function end(abort:boolean){
      const g=gesture;
      if(!g)return;
      if(abort){cancel();return;}
      perform(session=>{
        if(session!==g.session){cancel();return;}
        try{
          if(g.point)g.point.end(false);
          else if(g.args)member.finish(session,g.source,g.key,g.args);
          gesture=undefined;
        }catch(error){cancel();throw error;}
      });
    }
    return {ids,begin,move,end};
  }
  return {bind,cancel,settle};
}

export function useSphereDrag({state,settings,perform,setDragging}:Props){
  const [controller]=useState(()=>sphereDragController(setDragging));
  const latest=useRef(perform);
  const {mode,radius,base,pole}=settings;
  useLayoutEffect(()=>{latest.current=perform;},[perform]);
  useLayoutEffect(()=>controller.cancel,[controller,mode,radius,base,pole]);
  useLayoutEffect(()=>controller.settle(state),[controller,state]);
  return useMemo(()=>controller.bind({state,settings:{mode,radius,base,pole},perform:action=>latest.current(action)}),
    [controller,state,mode,radius,base,pole]);
}
