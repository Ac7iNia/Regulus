import {cameraLayer} from './cameraGuides';
import {pointerQueue} from './preselection.ts';
import {visualOverlays} from './visualOverlays.ts';
import {createGuideLayer} from './constructionGuide.ts';
import {idealMarkerLayer,type Obstacle} from './ideal-markers';
import {selectionArrowLayer,type ObstacleRect} from './selectionArrow.ts';
import {type FrameDirection,type DisplayLabel} from '@projective3d/contracts';
import {OrthographicCamera,Vector3,Vector2,Raycaster} from 'three/webgpu';
import {samplingProjection} from './cameraScale.ts';
import {pointRadius,unitsPerPixel} from './screen-size';
import {geometryLabel,labelDrag,pointOutline,setGeometryLabel,setLabelHighlight} from './geometryLabel.ts';
import {setPointerRay} from '@projective3d/interaction';
import type {DisplaySnapshot,DisplayVector3} from '@projective3d/contracts';
import {generatorLayer} from './generatorLayer.ts';
import type {ViewportState,Viewport} from './viewport.ts';

export function viewportLabels(view:ViewportState,snapVisible:(point:DisplayVector3)=>boolean,showingPreview:()=>boolean){
  const {host,interaction,inside,invalidate,inSelection,isSelected}=view;
  const labels: { labelFontSize?:number; text:string; element: HTMLSpanElement|HTMLButtonElement; position: Vector3; axis: boolean;id?:string;direction?:FrameDirection;offset?:readonly [number,number];show?:boolean;facesOnly?:boolean }[] = [];
  type Label=typeof labels[number];
  const otherLabels=new Map<string,Label>();
  const gesture=labelDrag();
  const overlay = document.createElement('div');
  overlay.className = 'geometry-labels';
  // Buttons sit above the canvas. Use their own click target without
  // raycasting the unrelated geometry behind the text.
  const badge=pointerQueue<{id:string;event:PointerEvent}>(({id,event})=>{
    if(!interaction?.onHoverTarget)return;
    if(interaction.toolActive?.()&&interaction.acceptsHit?.(id,event.altKey)===false){
      interaction.onHoverTarget(null);return;
    }
    const rect=host.getBoundingClientRect();
    interaction.onHoverTarget({id,x:event.clientX-rect.left,y:event.clientY-rect.top});
  },()=>interaction?.onHoverTarget?.(null));
  overlay.addEventListener('pointerdown',badge.cancel,true);
  overlay.addEventListener('wheel',badge.cancel,{passive:true});
  const guideLayer=createGuideLayer(overlay),generators=generatorLayer(overlay);
  const otherCameras=cameraLayer(overlay);
  let cayley:{point:DisplayVector3;ids:readonly string[]}|undefined;
  const idealLayer=idealMarkerLayer(overlay);
  const visual=visualOverlays(view,overlay);
  let idealMarkers:Parameters<Viewport['setIdealMarkers']>[0]=[];
  let pickIdeal:Parameters<Viewport['setIdealMarkers']>[1]=()=>{};
  let showIdeal=view.options.idealMarkers!==false;
  function refreshIdeal(){
    showIdeal=view.options.idealMarkers!==false;
    idealLayer.set(showIdeal?idealMarkers:[],pickIdeal);
  }
  const directionLayer=selectionArrowLayer(overlay);
  let obstacleRects:readonly ObstacleRect[]=[];
  function setLabel(item:Label,text:string){
    setGeometryLabel(item,text,interaction?.labelContent);
  }
  function label(text: string, at: DisplayVector3, axis = false, hex = '#245c49',id?:string) {
    const element=geometryLabel(!!id,axis);
    element.style.color = hex;
    element.style.setProperty('--label-ink',hex);
    const item:Label={text:'',element,position:new Vector3(...at),axis,id};
    setLabel(item,text);
    if(id&&element instanceof HTMLButtonElement){
      // Only synthetic point markers borrow their owner's identity. Edges
      // and faces have separate labels, locks and selection state.
      element.dataset.renameObject=id;
      const targetId=()=>pointLabels.has(id)?view.owners.get(id)??id:id;
      const sampleLabel=(event:MouseEvent,click:boolean)=>{
        const rect=host.getBoundingClientRect();
        view.camera.updateMatrixWorld();
        const ray=new Raycaster(),p=item.position.clone().project(view.camera);
        const ndc=click&&!event.detail?new Vector2(p.x,p.y):new Vector2(
          (event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2);
        setPointerRay(ray,ndc,view.camera);
        interaction?.pointer?.({origin:ray.ray.origin.toArray(),direction:ray.ray.direction.toArray(),
          hit:{id:targetId(),position:item.position.toArray()}},click,event.altKey);
      };
      gesture.bind(item,{
        hover:e=>{
          if(e.isPrimary&&interaction?.onHoverTarget)badge.move({id:targetId(),event:e});
          if(interaction?.toolActive?.())sampleLabel(e,false);
        },
        leave:()=>{badge.cancel();if(interaction?.toolActive?.())interaction.leaveConstruction?.();},
        target:()=>({id:targetId(),multiple:interaction?.multiple?.(),toolActive:interaction?.toolActive?.(),
          locked:interaction?.locked,toggleReference:interaction?.toggleReference,extend:interaction?.extendSelection,
          rename:interaction?.rename,select:interaction?.select}),
        preview:invalidate,
        commit:offset=>interaction?.labelMove?.(targetId(),offset,item.direction),
        construct:event=>sampleLabel(event,true)
      });
    }
    overlay.append(element);
    labels.push(item);
    return item;
  }
  const pointLabels = new Map<string,Label>();
  const movementBadge = document.createElement('span');
  movementBadge.className = 'movement-badge';
  overlay.append(movementBadge);
  // A screen-space outline makes selected points legible on top of crossings.
  // It follows the point, never its draggable label, and is outside GPU export.
  const pointOutlines=new Map<string,HTMLSpanElement>();
  function updateOutlines(){
    for(const [id,outline] of pointOutlines){
      if(pointLabels.has(id)&&isSelected(id))continue;
      outline.remove();pointOutlines.delete(id);
    }
    if(!view.selectedId&&!view.constructionSelection.size)return;
    for(const point of view.currentSnapshot.points){
      if(point.ownerId||!isSelected(point.id))continue;
      const existing=pointOutlines.get(point.id);
      const outline=pointOutline(pointRadius*(point.size??1),existing);
      if(!existing){
        overlay.prepend(outline);pointOutlines.set(point.id,outline);
      }
    }
  }
  function syncLabels(next:DisplaySnapshot){
    const nameKey=(l:DisplayLabel)=>l.direction?l.id+'#direction-'+l.direction:l.id;
    const visibleNames=new Set(next.labels?.map(nameKey));
    for(const [id,item] of otherLabels)if(!visibleNames.has(id)){
      if(gesture.item===item)gesture.cancel();
      labels.splice(labels.indexOf(item),1);item.element.remove();otherLabels.delete(id);
    }
    for(const name of next.labels??[]){
      const key=nameKey(name);
      const item=otherLabels.get(key)??label(name.text,name.position,false,name.color,name.id);
      item.direction=name.direction;
      item.position.set(...name.position);item.facesOnly=name.facesOnly;
      item.element.inert=view.passThrough.has(name.id);
      item.labelFontSize=name.labelFontSize;
      setLabel(item,name.text);
      if(gesture.item!==item)item.offset=name.offset;
      item.element.style.color=name.color;
      item.element.style.setProperty('--label-ink',name.color);
      otherLabels.set(key,item);
    }
    const pointIds = new Set(next.points.map(point => point.id));
    for(const [id,item] of pointLabels){
      if(pointIds.has(id))continue;
      if(gesture.item===item)gesture.cancel();
      item.element.remove();
      labels.splice(labels.indexOf(item),1);
      pointLabels.delete(id);
    }
    for(const point of next.points){
      const item=pointLabels.get(point.id)??label(point.label,point.position,false,point.color,point.id);
      pointLabels.set(point.id,item);
      item.position.set(...(view.dragPreview?.id===point.id?view.dragPreview.position:point.position));
      item.labelFontSize=point.labelFontSize;
      setLabel(item,point.label);
      item.element.style.color=point.color;
      item.element.style.setProperty('--label-ink',point.color);
      item.show=point.labelVisible;
      if(gesture.item!==item)item.offset=point.labelOffset;
    }
  }
  const projected = new Vector3();
  function labelVisible(item:Label,showLabels:boolean,showAxes:boolean,interactive=true){
    return showLabels&&item.show!==false&&(!item.facesOnly||view.options.faces)&&(!item.id||interactive&&inSelection(item.id)||inside(item.position.toArray()))&&
      (!item.axis||showAxes)&&projected.z>-1&&projected.z<1&&Math.abs(projected.x)<1&&Math.abs(projected.y)<1;
  }
  const project=(p:DisplayVector3):[number,number]|undefined=>{
      projected.set(...p).project(view.camera);
      if(projected.z>=-1&&projected.z<=1)return [(projected.x+1)*view.width/2,(1-projected.y)*view.height/2];
  };
  function updateGuide(){
    let hint=view.guide;
    if(cayley&&view.guide?.kind!=='cayley'&&cayley.ids.every(id=>pointLabels.has(id))&&snapVisible(cayley.point)){
      const p=cayley.point;
      hint=view.guide?{...view.guide,dots:[...view.guide.dots,p]}:{kind:'object',cursor:p,strokes:[],dots:[p]};
    }
    const p=hint?.livePoint?.position;
    const unit=p?unitsPerPixel(view.camera,view.height,-projected.set(...p).applyMatrix4(view.camera.matrixWorldInverse).z):0;
    guideLayer.draw(hint,project,view.width,view.height,!view.guide?.sphere?undefined:view.camera instanceof OrthographicCamera?
      {direction:view.camera.getWorldDirection(projected).toArray()}:{eye:view.camera.position.toArray()},unit);
  }
  function updateLabels() {
    view.camera.updateMatrixWorld();
    if(showIdeal!==(view.options.idealMarkers!==false))refreshIdeal();
    otherCameras.draw(view.camera,view.width,view.height);
    updateGuide();
    generators.draw(project,view.width,view.height);
    const obstacles:Obstacle[]=[];
    const direction=view.controls&&directionLayer.draw(view.currentSnapshot,view.stylePreview?null:view.selectedId,view.options.faces,
      view.options.region==='unlimited'?Infinity:view.options.regionSize??10,view.camera,view.controls.target,view.width,view.height,
      view.dragPreview?.id===view.selectedId?view.dragPreview.position:undefined,obstacleRects);
    if(direction)obstacles.push(direction);
    interaction?.orientation?.(view.camera.matrixWorldInverse.elements);
    if(view.controls&&interaction?.samplingRange){
      const {radius,scale,center,clip}=samplingProjection(view.camera,view.controls.target,view.width,view.height);
      interaction.samplingRange(view.options.region==='unlimited'?radius:view.options.regionSize??10,scale,center,clip,[view.width,view.height]);
    }
    let axisIndex=0;
    for (const item of labels) {
      if(item.axis&&interaction?.axisName)setLabel(item,interaction.axisName(axisIndex++));
      const size=item.labelFontSize??view.options.labelFontSize;
      const cssSize=size?size+'px':'';
      if(item.element.style.fontSize!==cssSize)item.element.style.fontSize=cssSize;
      projected.copy(item.position).project(view.camera);
      const visible=labelVisible(item,view.options.labels,view.options.axes);
      item.element.hidden = !visible;
      if(visible&&item.id)setLabelHighlight(item.element,isSelected(item.id),
        !view.stylePreview&&(view.hover===item.id||view.hover===view.owners.get(item.id)));
      const [dx,dy]=item.offset??[0,0];
      const x=(projected.x+1)*view.width/2,y=(1-projected.y)*view.height/2;
      item.element.style.transform = `translate(${x+dx}px, ${y+dy}px)`;
      const outline=item.id&&pointOutlines.get(item.id);
      if(outline){
        outline.hidden=projected.z<=-1||projected.z>=1;
        outline.style.transform=`translate(${x}px,${y}px)`;
      }
      if(idealLayer.active&&item.id){
        // Use projected pixels and label offsets, without forcing DOM layout.
        if(pointLabels.has(item.id)&&projected.z>-1&&projected.z<1&&(inSelection(item.id)||inside(item.position.toArray())))
          obstacles.push({x,y,halfWidth:8,halfHeight:8});
        if(visible){
          const halfWidth=5+6*item.text.length;
          obstacles.push({x:x+dx+9+halfWidth,y:y+dy-14,halfWidth,halfHeight:14});
        }
      }
    }
    idealLayer.update(view.camera,view.width,view.height,view.options,isSelected,obstacles);
    visual.update();
    const activeBadge = Boolean(movementBadge.dataset?.mode || movementBadge.textContent);
    const point = view.stylePreview||showingPreview()||!activeBadge?undefined:
      view.currentSnapshot.points.find(point => point.id === view.selectedId && point.draggable && !point.attached);
    movementBadge.hidden = !point;
    if (point) {
      projected.copy(pointLabels.get(point.id)!.position).project(view.camera);
      movementBadge.hidden = projected.z < -1 || projected.z > 1;
      movementBadge.style.transform = `translate(${(projected.x + 1) * view.width / 2}px, ${(1 - projected.y) * view.height / 2}px)`;
    }
  }
  const api:Pick<Viewport,'setCameraGuides'|'setIdealMarkers'|'setCayleyPreview'|'setObstacleRects'|'setGenerators'>={
    setCameraGuides(guides,pick){
      otherCameras.set(guides,pick);
      view.camera.updateMatrixWorld();
      otherCameras.draw(view.camera,view.width,view.height);
    },
    setIdealMarkers(markers,pick){
      idealMarkers=markers;
      pickIdeal=pick;
      refreshIdeal();
      invalidate();
    },
    setCayleyPreview(point,ids){cayley=point&&ids?{point,ids}:undefined;invalidate();},
    setObstacleRects(rects){
      const next=rects.filter(r=>r.width>0&&r.height>0);
      if(next.length===obstacleRects.length&&next.every((r,i)=>{
        const prev=obstacleRects[i];
        return Math.abs(r.left-prev.left)<.5&&Math.abs(r.top-prev.top)<.5&&
          Math.abs(r.right-prev.right)<.5&&Math.abs(r.bottom-prev.bottom)<.5;
      }))return;
      obstacleRects=next;
      invalidate();
    },
    setGenerators(lines,choose){generators.set(lines,choose);invalidate();},
  };
  function dispose(){
      badge.cancel();
      visual.dispose();
      idealMarkers=[];
      pickIdeal=()=>{};
      gesture.cancel();
      directionLayer.dispose();
      obstacleRects=[];
      overlay.remove();
    overlay.replaceChildren();labels.length=0;
    pointLabels.clear();otherLabels.clear();pointOutlines.clear();
  }
  return {overlay,pointLabels,labels,movementBadge,label,updateOutlines,syncLabels,updateLabels,updateGuide,
    projected,labelVisible,get idealMarkers(){return idealMarkers;},get dragging(){return !!gesture.item;},api,dispose};
}
