import {surfaceDragHistory} from './surfaceDrag.ts';
import {MeshQuery} from './pointVisibility.ts';
import {refineCurveCandidate,refineParameterCandidate,type CurveTask} from './curvePicking.ts';
import {curvePickRetry} from './curvePickRetry.ts';
import {startCurveDrag} from './curveDrag.ts';
import {extendPick,hoverQueue,layerWheel,overlapCycle,pickChoices,referencePick} from './preselection.ts';
import {snapDistance} from './constructionGuide.ts';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {insideClips} from '@projective3d/contracts';
import {Mesh,OrthographicCamera,Vector3,Vector2,Raycaster} from 'three/webgpu';
import {unitsPerPixel} from './screen-size.ts';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {attachPointInteraction,dragThresholdPx,pointPickRadiusPx,strokePickRadiusPx} from '@projective3d/interaction';
import type {PointerSample} from '@projective3d/interaction';
import {quadricRayHit,sphereRayHit} from './quadric.ts';
import type {DisplayVector3} from '@projective3d/contracts';
import {workPlaneHit} from './workPlane.ts';
import {pickLayers,setPickingRay,visibleDepth,type LayerHit} from './pickLayers.ts';
import type {ViewportState,ViewportInteraction} from './viewport.ts';
import type {viewportBatches} from './viewportBatches.ts';

export function viewportPicking(view:ViewportState,batches:ReturnType<typeof viewportBatches>,
  interaction:ViewportInteraction,canvas:HTMLCanvasElement,controls:OrbitControls){
  const {host,scene,inSelection,inside}=view;
  const {blockedPoints,faceMeshes,mapMeshes,occluders,snapGrid,gridSpacing,snapVisible}=batches;
  const projected=new Vector3(),meshQuery=new MeshQuery();
  const retry=curvePickRetry();
  let pendingHover:ReturnType<typeof setTimeout>|undefined;
  const cancelRetry=()=>{clearTimeout(pendingHover);pendingHover=undefined;retry.cancel();};
  const cycle=overlapCycle(interaction.preselect??(id=>{
    if(view.hover===id)return;
    view.hover=id;batches.updateSelection();view.invalidate();
  }));
  // A modified click is picked on release, like a line. Bypass point
  // drag capture so it cannot switch movement mode or start a drag.
  let extending=false,referencing=false;
  const modifiers=(e:PointerEvent)=>{
    const active=!!interaction.toolActive?.();
    extending=!!interaction.extendSelection&&extendPick(active,!!interaction.multiple?.(),e);
    referencing=referencePick(active,e);
    if(e.button!==0||referencing)cycle.clear();
    else cycle.at(e,view.currentSnapshot,active);
  };
  host.addEventListener('pointerdown',modifiers,true);
  const surfaceHistory=surfaceDragHistory();
  const detach=attachPointInteraction({...interaction,snapGrid,
    curveDrag:point=>startCurveDrag(batches.sourceSnapshot,point,view.camera,view.height,
      view.options.region==='unlimited'?Infinity:view.options.regionSize??10,interaction.hiddenCarrier),
    surfaceDrag:(point,ray)=>surfaceHistory.start(batches.sourceSnapshot,point,ray,view.camera,
      view.options.region==='unlimited'?Infinity:view.options.regionSize??10,interaction.hiddenCarrier),
    end(cancel){interaction.end(cancel);surfaceHistory.end(cancel);},
    choosePoints:interaction.chooseCandidates?(event,ids)=>interaction.chooseCandidates!(event,ids,interaction.select):undefined,
    toolActive:()=>extending||cycle.active||!!interaction.toolActive?.(),
    selected:()=>view.selectedId,canvas,camera:()=>view.camera,controls,points:()=>view.currentSnapshot.points.filter(p=>!p.ownerId&&!blockedPoints.has(p.id)&&(inSelection(p.id)||inside(p.position)))});
  const raycaster=new Raycaster(),ndc=new Vector2();let down:{x:number;y:number}|null=null;
  function sample(event:PointerEvent|WheelEvent,click:boolean,replay?:Map<string,DisplayVector3|undefined>){
    const turn='deltaY' in event,tool=!!interaction.toolActive?.();
    if(!click&&!turn&&!interaction.onHoverTarget&&!tool)return;
    const rect=canvas.getBoundingClientRect();view.camera.updateMatrixWorld();
    ndc.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);setPickingRay(raycaster,ndc,view.camera);
    let hit:PointerSample['hit'];let best=pointPickRadiusPx**2;
    const candidates=new Map<string,DisplayVector3>();
    let nearbyLayers:string[]|undefined;
    // The stationary cursor is replayed when Alt changes. Keep the
    // geometric hover candidate so releasing Alt restores it in place.
    const reference=click&&referencing;
    const requested=click&&!reference?cycle.at(event,view.currentSnapshot,tool):undefined;
    // Alt belongs to layer navigation here. An ordinary Alt-click still
    // bypasses snapping when no layer was explicitly chosen.
    const alt=event.altKey&&!turn&&!requested;
    const accept=(id:string)=>reference||!tool||interaction.acceptsHit?.(id,alt)!==false;
    const limit=view.options.region==='unlimited'?Infinity:view.options.regionSize??10;
    for(const p of view.currentSnapshot.points){if(blockedPoints.has(p.id)||!inSelection(p.id)&&!inside(p.position))continue;const q=new Vector3(...p.position).project(view.camera);const distance=((q.x+1)*rect.width/2+rect.left-event.clientX)**2+((1-q.y)*rect.height/2+rect.top-event.clientY)**2;if(visibleDepth(q.z,view.camera)&&distance<pointPickRadiusPx**2&&accept(p.ownerId??p.id)){
        if(reference&&p.ownerId)continue;
        const id=p.ownerId??p.id;
        if(click||turn)candidates.set(id,p.position);
        if(distance<best){best=distance;hit={id,position:p.position};}
      }}
    if(reference){
      if(hit&&interaction?.toggleReference){
        if(candidates.size>1&&interaction.chooseCandidates)
          interaction.chooseCandidates(event,pickChoices(hit.id,candidates.keys()),interaction.toggleReference);
        else interaction.toggleReference(hit.id);
      }
      return;
    }
    if(!hit){
      scene.updateMatrixWorld(true);
      let nearest=strokePickRadiusPx**2;
      for(const edge of view.currentSnapshot.segments){
        if(edge.guide)continue;
        const a=new Vector3(...edge.endpoints[0]),b=new Vector3(...edge.endpoints[1]),direction=b.clone().sub(a).normalize();
        const span=2*view.camera.far;
        if(edge.extent==='line'){const center=a.clone().addScaledVector(direction,view.camera.position.clone().sub(a).dot(direction));a.copy(center).addScaledVector(direction,-span);b.copy(center).addScaledVector(direction,span);}
        else if(edge.extent==='ray'){const start=a.clone(),center=Math.max(0,view.camera.position.clone().sub(a).dot(direction));a.copy(start).addScaledVector(direction,Math.max(0,center-span));b.copy(start).addScaledVector(direction,center+span);}
        const closest=new Vector3();raycaster.ray.distanceSqToSegment(a,b,undefined,closest);
        const q=closest.clone().project(view.camera),distance=((q.x+1)*rect.width/2+rect.left-event.clientX)**2+((1-q.y)*rect.height/2+rect.top-event.clientY)**2;
        if(inside(closest.toArray())&&insideClips(closest.toArray(),edge.clip,1e-5)&&closest.toArray().every(x=>Math.abs(x)<=(edge.bounds??Infinity))&&visibleDepth(q.z,view.camera)&&distance<strokePickRadiusPx**2&&accept(edge.id)){
          const stroke=edge.overlay&&mapMeshes.get(edge.id+'#line');
          if(view.options.faces&&(stroke&&stroke.userData.overlay?batches.layers.blocked(stroke,raycaster,raycaster.ray.origin.distanceTo(closest),limit):
            !batches.pointVisibility.opacity(view.camera,closest,limit,edge.carriers,0,true)))continue;
          candidates.set(edge.id,closest.toArray());
          if(distance>=nearest)continue;
          nearest=distance;hit={id:edge.id,position:closest.toArray() as [number,number,number]};
        }
      }
    }
    if(!hit){
      // Apply the same threshold before raycasting or depth filtering.
      // The face mesh and its outline can have the same owner ID.
      const pickable=(m:Mesh)=>!view.passThrough.has(m.userData.objectId);
      const meshes=[
        ...[...mapMeshes.values()].filter(m=>m.visible&&m instanceof LineSegments2),
        ...(view.options.faces?[...faceMeshes.values()].filter(pickable):[])];
      const hits:LayerHit[]=[];
      const depthMaps=new Set([...occluders.keys()].map(id=>mapMeshes.get(id)?.userData.objectId??id));
      const {origin,direction}=raycaster.ray;
      const missing:LayerHit[]=[];
      const investigate=click&&interaction.requestPickDetail;
      // Local render chunks must be matched together. A root absent
      // from one of them may be present in another part of the same map.
      const sources=investigate&&new Map(batches.sourceSnapshot?.maps?.map(m=>[m.id,m]));
      if(view.options.faces){
        if(investigate)for(const m of view.currentSnapshot.samplerHints??[]){
          if((m.opacity??1)<=.05||m.indices.length||!accept(m.id))continue;
          meshQuery.pick(m,raycaster.ray,limit,undefined,(position,distance)=>{
            if(inside(position))missing.push({id:m.id,position,distance});
          });
        }
        for(const m of view.currentSnapshot.maps??[]){
          if(m.kind!=='surface')continue;
          const id=m.ownerId??m.id;
          if(view.passThrough.has(id))continue;
          const source=sources&&sources.get(m.id);
          if(sources&&m.ownerId&&!source&&sources.has(m.ownerId))continue;
          const check=source&&source.polynomial&&!m.ownerId&&!m.cut&&accept(id);
          const p=meshQuery.pick(source||m,raycaster.ray,limit,undefined,check?(position,distance)=>{
            if(inside(position))missing.push({id,position,distance});
          }:undefined);
          if(!p)continue;
          hits.push({id,plane:m.plane,patch:m.patch,position:p,distance:new Vector3(...p).distanceTo(origin),opaque:!m.wireframe&&(!!m.occlude||(m.opacity??1)>=1)});
        }
        for(const s of view.currentSnapshot.spheres??[]){
          if(view.passThrough.has(s.id))continue;
          const p=sphereRayHit(s,origin.toArray(),direction.toArray(),limit);
          if(p)hits.push({id:s.id,position:p,distance:new Vector3(...p).distanceTo(origin),opaque:!s.wireframe&&(s.occlude||(s.opacity??1)>=1)});
        }
        for(const s of view.currentSnapshot.surfaces??[]){
          if(view.passThrough.has(s.id))continue;
          const p=quadricRayHit(s.coefficients,origin.toArray(),direction.toArray(),Math.min(s.bounds,limit),s.clip,undefined,s.cut);
          if(p)hits.push({id:s.id,position:p,distance:new Vector3(...p).distanceTo(origin),opaque:!s.wireframe&&(s.occlude||(s.opacity??1)>=1)});
        }
      }
      // Share one isolation budget across all overlapped chords. Regular
      // local solves still run when a singular component exhausts it.
      let isolationDeadline:number|undefined;
      const results=replay??new Map<string,DisplayVector3|undefined>(),jobs=new Map<string,CurveTask>();
      for(const h of raycaster.intersectObjects(meshes,false)){
        if(!(h.object instanceof Mesh))continue;
        const {objectId:id,bounds,overlay,patch,contact}=h.object.userData;
        let point=h.pointOnLine??h.point,distance=h.distance;
        if(h.object instanceof LineSegments2&&h.faceIndex!=null){
          const mesh=h.object;
          const world:Float64Array|undefined=mesh.userData.world;
          const base=h.faceIndex*6;
          // Screen-space packing preserves transverse position, but can
          // round the depth of a far endpoint by many world units. Refine
          // the selected segment against its retained, clipped doubles.
          const p=world&&new Vector3().fromArray(world,base),q=world&&new Vector3().fromArray(world,base+3);
          if(p&&q){
            raycaster.ray.distanceSqToSegment(p,q,undefined,point);
            distance=projected.copy(point).sub(origin).dot(direction);
          }
          const map=view.currentSnapshot.maps?.find(m=>(m.curveFields||m.curveParameters)&&mapMeshes.get(m.id)===mesh);
          if(map){
            const start=mesh.geometry.getAttribute('instanceStart'),end=mesh.geometry.getAttribute('instanceEnd');
            const a=p??new Vector3().fromBufferAttribute(start,h.faceIndex).applyMatrix4(mesh.matrixWorld);
            const tangent=(q??new Vector3().fromBufferAttribute(end,h.faceIndex).applyMatrix4(mesh.matrixWorld)).sub(a);
            const unit=unitsPerPixel(view.camera,view.height,-projected.copy(point).applyMatrix4(view.camera.matrixWorldInverse).z);
            const key=map.id+':'+h.faceIndex;
            const refined=results.has(key)?results.get(key):map.curveParameters?
              refineParameterCandidate(map,mesh.userData.sourceSegments?.[h.faceIndex],point.toArray(),raycaster.ray,2*unit,limit):
              refineCurveCandidate(map,point.toArray(),tangent.toArray(),tangent.length(),2*unit,limit,
                isolationDeadline??=performance.now()+(click?20:5),
                !replay&&!turn&&!requested?task=>jobs.set(key,task):undefined);
            results.set(key,refined);
            if(!refined)continue;
            point=new Vector3(...refined);
            projected.copy(point).project(view.camera);
            if(!visibleDepth(projected.z,view.camera)||Math.hypot((projected.x-ndc.x)*rect.width/2,
              (projected.y-ndc.y)*rect.height/2)>2+1.35*(map.size??1))continue;
            distance=projected.copy(point).sub(origin).dot(direction);
          }
        }
        if(!id||!inside(point.toArray())||!insideClips(point.toArray(),h.object.userData.clip,1e-5)||
          !point.toArray().every(v=>Math.abs(v)<=(bounds??Infinity)+1e-5))continue;
        if(view.options.faces&&overlay&&batches.layers.blocked(h.object,raycaster,distance,limit))continue;
        const stroke=h.object instanceof LineSegments2;
        if(view.options.faces&&contact){
          const unit=unitsPerPixel(view.camera,view.height,-projected.copy(point).applyMatrix4(view.camera.matrixWorldInverse).z);
          if(!batches.pointVisibility.opacity(view.camera,point,limit,contact,unit,true))continue;
        }
        const material=h.object.material;
        const opaque=!stroke&&(depthMaps.has(id)||!Array.isArray(material)&&material.depthWrite&&material.opacity>=1);
        hits.push({id,position:point.toArray(),distance,opaque,stroke,plane:!stroke,patch,overlay:overlay||!!contact});
      }
      if(jobs.size){
        const snapshot=view.currentSnapshot,camera=view.camera,matrix=camera.matrixWorld.clone();
        const projection=camera.projectionMatrix.clone(),keys=[...jobs.keys()];
        const resume=()=>retry.run([...jobs.values()],values=>{
          if(view.disposed||snapshot!==view.currentSnapshot||camera!==view.camera||
            !matrix.equals(camera.matrixWorld)||!projection.equals(camera.projectionMatrix)||tool!==!!interaction.toolActive?.())return;
          const current=canvas.getBoundingClientRect();
          if(current.width!==rect.width||current.height!==rect.height||current.left!==rect.left||current.top!==rect.top)return;
          keys.forEach((key,i)=>results.set(key,values[i]));
          sample(event,click,results);
        });
        if(click){resume();return;}
        pendingHover=setTimeout(resume,120);
      }
      if(interaction?.toolActive?.())nearbyLayers=[];
      const visible=pickLayers(hits,accept,nearbyLayers,raycaster.far);
      if(missing.length&&investigate){
        const next=pickLayers([...hits,...missing],accept,undefined,raycaster.far)[0];
        if(next&&missing.includes(next))investigate(next.id,next.position,view.currentSnapshot.revision);
      }
      if(visible.length)hit={id:visible[0].id,position:visible[0].position};
      for(const h of visible)candidates.set(h.id,h.position);
    }
    if(turn){
      const ids=[...candidates.keys()];
      if(!hit||ids.length<2)return false;
      candidates.set(hit.id,hit.position);
      // Point and line hits normally prefer screen distance. For an
      // explicit depth traversal only, order them along the picking ray.
      const depth=(id:string)=>projected.set(...candidates.get(id)!).dot(raycaster.ray.direction);
      ids.sort((a,b)=>depth(a)-depth(b));
      return cycle.turn(event,view.currentSnapshot,tool,pickChoices(ids[0],ids,tool?undefined:view.owners));
    }
    if(!click){
      interaction.onHoverTarget?.(hit&&(!event.altKey||interaction.acceptsHit?.(hit.id,true)!==false)?
        {id:hit.id,x:event.clientX-rect.left,y:event.clientY-rect.top}:null);
      if(!interaction.toolActive?.())return;
    }
    const origin=raycaster.ray.origin.toArray(),direction=raycaster.ray.direction.toArray();
    const normalPlane=view.workPlane,ortho=view.camera instanceof OrthographicCamera;
    const base=normalPlane?{id:normalPlane.id,grid:view.gridSnap!=='none',
      point:(ignore:boolean)=>workPlaneHit(normalPlane,origin,direction,ortho,gridSpacing(),ignore?'none':view.gridSnap)}:undefined;
    const visible=snapVisible;
    const distance=snapDistance(p=>{
      projected.set(...p).project(view.camera);
      if(visibleDepth(projected.z,view.camera))return [projected.x*rect.width/2,projected.y*rect.height/2];
    },[ndc.x*rect.width/2,ndc.y*rect.height/2],visible);
    const exact=best===pointPickRadiusPx**2&&interaction?.toolActive?.()?()=>{
      const shapes=view.options.faces?view.currentSnapshot:{...view.currentSnapshot,faces:[],spheres:[],surfaces:[],
        maps:view.currentSnapshot.maps?.filter(m=>m.kind==='curve')};
      return !!interaction.precise?.(nearbyLayers??[...candidates.keys()],
        {shapes,distance,passThrough:view.passThrough,visible,ray:{origin,direction}},click);
    }:undefined;
    if(click&&!alt&&!requested&&exact?.())return;
    const ray={origin,direction,snapGrid,base,distance,exact:click?undefined:exact};
    const extend=extending;
    const choose=(target:PointerSample['hit'])=>{
      if(tool)interaction?.pointer?.({...ray,hit:target},click,alt);
      else if(click&&extend&&target)interaction?.extendSelection?.(target.id);
      else if(click)interaction?.select(target?.id??null);
    };
    if(requested&&!hit)return;
    if(click&&hit&&(requested||candidates.size>1&&interaction.chooseCandidates)){
      candidates.set(hit.id,hit.position);
      const choices=pickChoices(hit.id,candidates.keys(),tool?undefined:view.owners);
      const confirm=(id:string)=>choose({id,position:candidates.get(id)??hit!.position});
      if(requested){if(choices.includes(requested))confirm(requested);}
      else interaction.chooseCandidates?.(event,choices,confirm);
    }else choose(hit);
  }
  const onDown=(e:PointerEvent)=>{if(e.button===0)down={x:e.clientX,y:e.clientY};};
  const hover=hoverQueue(e=>sample(e,false),()=>{
    interaction.onHoverTarget?.(null);
    if(interaction?.toolActive?.())interaction.leaveConstruction?.();
  });
  const onMove=(e:PointerEvent)=>{
    if(pendingHover!==undefined)cancelRetry();
    if(cycle.at(e,view.currentSnapshot,!!interaction.toolActive?.()))return;
    if(e.buttons||e.pointerType==='touch')hover.cancel();
    else if(interaction.onHoverTarget||interaction.toolActive?.())hover.move(e);
  };
  const onUp=(e:PointerEvent)=>{
    if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<dragThresholdPx)sample(e,true);
    down=null;cycle.clear();
  };
  const wheel=(e:WheelEvent)=>{
    cancelRetry();
    if(!cycle.active)hover.cancel();
    if(!down&&layerWheel(e)&&sample(e,false)){
      e.preventDefault();e.stopImmediatePropagation();
    }else cycle.clear();
  };
  const leave=()=>{down=null;cancelRetry();hover.cancel();cycle.clear();};
  const escape=(e:KeyboardEvent)=>{cancelRetry();if(e.key==='Escape')cycle.clear();};
  canvas.addEventListener('pointerdown',onDown,true);canvas.addEventListener('pointermove',onMove,true);canvas.addEventListener('pointerup',onUp,true);
  const exits=['pointerleave','pointercancel'] as const;
  for(const event of exits)canvas.addEventListener(event,leave,true);
  canvas.addEventListener('wheel',wheel,{capture:true,passive:false});
  window.addEventListener('blur',leave);window.addEventListener('keydown',escape);
  window.addEventListener('pointerdown',cancelRetry,true);
  controls.addEventListener('change',cancelRetry);
  controls.addEventListener('change',cycle.clear);
  controls.addEventListener('change',surfaceHistory.clear);
  host.addEventListener('pointerdown',hover.cancel,true);
  function dispose(){
    leave();host.removeEventListener('pointerdown',hover.cancel,true);
    host.removeEventListener('pointerdown',modifiers,true);
    for(const event of exits)canvas.removeEventListener(event,leave,true);
    canvas.removeEventListener('wheel',wheel,true);
    window.removeEventListener('blur',leave);window.removeEventListener('keydown',escape);
    window.removeEventListener('pointerdown',cancelRetry,{capture:true});
    controls.removeEventListener('change',cancelRetry);
    controls.removeEventListener('change',cycle.clear);
    controls.removeEventListener('change',surfaceHistory.clear);
    surfaceHistory.clear();
    detach();canvas.removeEventListener('pointerdown',onDown,true);canvas.removeEventListener('pointermove',onMove,true);canvas.removeEventListener('pointerup',onUp,true);
  };
  return {dispose,clearCycle:()=>{cancelRetry();cycle.clear();}};
}
