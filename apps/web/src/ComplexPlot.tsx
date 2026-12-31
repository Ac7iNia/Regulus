import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import {chartSnapshots,pointGuide,createViewport,type ConstructionSample,type ConstructionGuide,type GridSnap,type Viewport,type ViewportInteraction} from '@projective3d/render';
import type {DisplayVector3 as Vec,ConstructionDefinition,PowerPreference,ViewOptions} from '@projective3d/contracts';
import {placement} from '@projective3d/interaction';
import {labelContent} from './formulaMath';
import {candidate,inChart,pointAt,atPoint,type Candidate} from './lineAtlas';
import {lineAttachment,type Attachment} from './lineAttachment';
import type {CardData,Study} from './lineStudy';
import {hitColor,type Layer} from './lineLayers';
import {draftSection} from './lineDraftPreview';
import type {Dot} from './lineSpaceMath';
import {displayModels,displayPoint,chartPoint,type DisplayModel} from './specialCharts';
import type {LabelActions,LabelMove} from './LineMemberMark';
import {Formula} from './Formula';
import {lineFamilyType} from './objectTypes';
import {ObjectGlyph} from './ObjectGlyph';
import {familyName} from '@projective3d/basic/line-geometry';
import {Icon} from './Icon';
import {ViewActions} from './ViewControls';
import {memberRadius,type LineVisual} from './lineVisual';
import {layerProjection} from './lineLayerRenderer';

export type ChartLayer=Layer&{id:string;source:Layer['f'];partial?:boolean;error?:boolean};
export function chartLayers(base:CardData,study:Study){
  const list:ChartLayer[]=[];
  for(const c of study.cards){
    if(c.id===base.id||c.family.type==='klein'||!c.cut&&!c.error)continue;
    list.push({id:c.id,source:c.family,partial:c.partial,error:c.error,
      f:c.cut??c.family,chart:c.partial?c.cutChart:c.chart});
  }
  if(base.trace)list.unshift({id:'',source:base.trace,f:base.trace,chart:base.traceChart});
  return list;
}

type Props={labelMove?:LabelMove;model:DisplayModel;base:CardData;study:Study;slot:number;name(id:string):string;selected:string|null;
  labelActions?:LabelActions;
  viewport:React.RefObject<Viewport|null>;power?:PowerPreference;dark?:boolean;lineView:ViewOptions;
  definition(id:string):ConstructionDefinition|undefined;attach(p:Attachment):void;
  resize(radius:number):void;selection:readonly string[];previewStyle:boolean;hover:string|null;
  chooseCandidates?:ViewportInteraction['chooseCandidates'];onHoverTarget:ViewportInteraction['onHoverTarget'];
  accept?:(id:string)=>boolean;
  draft?:{op:'span'|'meet'|'intersection';ids:string[];more:boolean};
  select(id:string):void;openTrace?():void;
  pick(id:string):void;choose(p:Candidate,key?:symbol,id?:string,phase?:'drag'|'end'):void;active?:Candidate;
  perspective:boolean;visual(id:string):LineVisual;draggingId?:string;abortDrag():void;
  layers:ChartLayer[];hidden:string[];color:string;editable(id:string,tool:string):boolean;locked:ReadonlySet<string>;
  inline?:boolean;extract(id:string):void;
  placing:boolean;anchor?:Dot;place(p:Candidate,anchor?:Dot):void;clear():void;warn(value:boolean):void;
  extent:number;snap:GridSnap;grid:boolean;axes:boolean;labels:boolean;ready:boolean;inspect:boolean;openDisplay():void};
const traceId='@line-space/trace',draftId='@line-space/draft';
const constrained=new Set(['RingMember','PlaneMember','GridMember','ConicMember','SectionLine']);

export function chartMembers(props:Props,rendered:readonly {id:string;dimension:number}[]){
  const {base,study,hidden,slot,active,draggingId,model,editable,visual,name}=props;
  let missing=false;
  const marks=base.inside.flatMap(id=>{
    if(hidden.includes(id))return [];
    const mask=base.finiteMask?.[id];
    if(mask===0)return [];
    if(mask!==undefined&&!(mask&(1<<slot))){missing=true;return [];}
    const p=draggingId===id&&active?active.p:study.points[id];
    const native=p&&inChart(base,p),dot=native&&displayPoint(native,model);
    if(!dot){missing=true;return [];}
    const style=visual(id),def=props.definition(id),tool=def?.tool.name;
    const owner=def?.inputs[0],carrier=owner?rendered.find(l=>l.id===owner):undefined;
    const attached=!!tool&&constrained.has(tool);
    const draggable=attached?!!carrier&&editable(id,tool!):editable(id,'ComplexMember');
    return [{id,dot,label:def?.appearance?.labelVisible===false?undefined:name(id),labelOffset:style.labelOffset,labelFontSize:style.labelFontSize,
      color:study.hits?.includes(id)?hitColor:style.baseColor,radius:memberRadius,draggable,
      curveId:attached&&carrier?.dimension===1?owner:undefined,
      surfaceId:attached&&carrier?.dimension===2?owner:undefined}];
  });
  return {marks,missing};
}

// The chart supplies the document mapping. Projection, picking, camera control,
// label layout and point gestures all belong to the ordinary drawing viewport.
export function ComplexPlot(props:Props){
  const {viewport,model,base,study,slot,selected,name,select,openTrace,active,hidden,layers,color,
    perspective,visual,extent:r,snap,grid,axes,labels,inspect,openDisplay,placing,anchor,draft,
    selection,hover,power,dark,lineView,previewStyle}=props;
  const host=useRef<HTMLDivElement>(null);
  const [error,report]=useState('');
  const [pixels,setPixels]=useState(128);
  const [snapshot]=useState(chartSnapshots);
  const [modes]=useState(()=>new Set<string>());
  const [modeChange,refresh]=useState(0);
  const drag=useRef<{id:string;key:symbol;last?:Candidate}|undefined>(undefined);
  const projectLayers=useMemo(()=>layerProjection(p=>displayPoint(p,model),model),[model]);
  const projectDraft=useMemo(()=>layerProjection(p=>displayPoint(p,model)),[model]);
  const rendered=useMemo(()=>projectLayers(base,layers.filter(l=>!l.error&&!hidden.includes(l.id)),r,pixels,
      l=>!!l.id&&!visual(l.id).wireframe,l=>l.id?visual(l.id).wireDensity??1:1),
    [base,layers,hidden,r,pixels,visual,projectLayers]);
  const drawn=useMemo(()=>rendered.map(l=>{
    const ink=l.id?visual(l.id):undefined;
    return {...l,id:l.id||traceId,ink:ink?{...ink,color:ink.baseColor}:
      {color:hitColor,size:l.dimension===2?pointGuide.strokeWidth:pointGuide.strokeWidth/2.5,wireframe:true,opacity:.5}};
  }),[rendered,visual]);
  function preview(probe?:{id?:string;point?:Candidate},cursor?:Vec,kind:ConstructionGuide['kind']='object'){
    const strokes:ConstructionGuide['strokes']=[],dots:Vec[]=[];
    let shape:ReturnType<typeof projectDraft>[number]['shape']|undefined;
    if(draft){
      const ids=draft.more&&probe?.id&&props.accept?.(probe.id)?[...draft.ids,probe.id]:draft.ids;
      const points=ids.flatMap(id=>study.points[id]?[study.points[id]!]:[]);
      const families=study.cards.filter(c=>ids.includes(c.id)).map(c=>c.family);
      if(ids.length===points.length+families.length){
        if(draft.more&&probe?.point&&!families.length&&draft.op!=='intersection')points.push(probe.point.p);
        const layer=draftSection(base,draft.op,points,families);
        if(layer){
          shape=projectDraft(base,[{...layer,id:draftId}],r,pixels)[0].shape;
          const vertices=shape.vertices.map(({x,y,z}):Vec=>[x,y,z]);
          for(const path of shape.strokes)for(let i=1;i<path.length;i++){
            const a=vertices[path[i-1]],b=vertices[path[i]];
            if(a&&b)strokes.push({a,b});
          }
          for(const i of shape.dots)if(vertices[i])dots.push(vertices[i]);
        }
      }
    }
    // The shared guide overlay draws curves and both wire directions. No
    // temporary surface enters picking, the document or depth peeling.
    if(host.current){
      if(shape&&draft)host.current.dataset.draft=draft.op;
      else delete host.current.dataset.draft;
    }
    viewport.current?.setPreview(cursor??null,!!anchor,cursor||shape?
      {cursor:cursor??[0,0,0],kind,color,dots,strokes}:undefined);
  }
  function locate(p:readonly number[]){
    const native=inChart(base,p);
    return native&&displayPoint(native,model);
  }
  const visible=new Set(rendered.map(l=>l.id));
  const {marks,missing}=chartMembers(props,rendered);
  const data=snapshot(drawn,marks);
  const partial=selected&&rendered.some(l=>l.id===selected&&l.partial);
  const mode=(id:string)=>modes.has(id)?'vertical':'horizontal';
  function leave(){
    preview();
    if((placing||props.inline)&&!anchor)props.clear();
  }
  function pointer(sample:ConstructionSample,click:boolean,alt=false){
    const {hit}=sample;
    const drawing=placing||props.inline;
    if(drawing&&!props.ready)return;
    if(!placing&&hit&&!anchor&&(!props.inline||props.accept?.(hit.id))){
      if(props.inline)props.clear();
      if(click){preview();props.pick(hit.id);}
      else if(draft)preview({id:hit.id});
      return;
    }
    if(!drawing&&!draft?.more)return;
    let m:Candidate|undefined;
    if(drawing&&!anchor&&hit&&!alt){
      const attached=lineAttachment(base,study,layers,model,slot,hit.id,hit.position);
      if(!attached){leave();if(click)report('此处无法确定成员参数.');return;}
      if(click){report('');viewport.current?.setPreview(null);props.attach(attached);return;}
      m=attached;
    }
    const raw=m?undefined:placement(sample,anchor&&[anchor.x,anchor.y,anchor.z]);
    const snapped=raw&&!alt&&sample.snapGrid?.(raw,anchor?'vertical':'horizontal');
    const position=snapped||raw;
    if(!m&&position)m=candidate(base,pointAt(chartPoint(atPoint(position),model)),slot);
    if(!drawing){preview(m?{point:m}:undefined);return;}
    const dot=m&&locate(m.p);
    props.warn(!dot);
    if(!dot||!m){leave();return;}
    if(click){report('');props.place(m,anchor?undefined:dot);}
    else props.choose(m);
    const cursor:Vec=[dot.x,dot.y,dot.z];
    if(click&&anchor)preview();
    else preview({point:m},cursor,hit&&!alt?'path':anchor?'height':snapped?'grid':'free');
  }
  function move(id:string,position:Vec){
    const g=drag.current,def=props.definition(id);
    if(!g||g.id!==id||!def)return;
    const m=def.tool.name==='ComplexMember'?candidate(base,pointAt(chartPoint(atPoint(position),model)),slot):
      lineAttachment(base,study,layers,model,slot,def.inputs[0],position,def.tool.name);
    if(!m||m.id!==def.tool.name||m.owner!==def.inputs[0])return;
    g.last=m;
    props.choose(m,g.key,id,'drag');
  }
  const latest=useRef({props,pointer,move,leave,visible});
  useLayoutEffect(()=>{latest.current={props,pointer,move,leave,visible};});
  useLayoutEffect(()=>{
    const current=()=>latest.current.props;
    let live=true;
    const view=createViewport(host.current!,data,status=>{
      if(live&&status.state==='error')report(status.message);
    },{
      mode,labelContent,axisName:index=>displayModels[current().model].axes[index],select:id=>{
        if(id===traceId)current().openTrace?.();
        else if(id)current().select(id);
        else current().clear();
      },
      chooseCandidates:props.chooseCandidates,
      multiple:()=>!!current().labelActions?.multiple,
      extendSelection:id=>current().labelActions?.extend?.(id),
      toggleReference:id=>current().pick(id),
      locked:id=>current().locked.has(id),
      labelMove:(id,offset)=>current().labelMove?.(id,offset),
      rename:(id,e)=>current().labelActions?.rename?.(id,e),
      toggle(id){if(modes.has(id))modes.delete(id);else modes.add(id);refresh(i=>i+1);},
      onHoverTarget:hit=>current().onHoverTarget?.(hit&&hit.id!==traceId&&hit.id!==draftId?hit:null),
      cameraChanged:()=>current().onHoverTarget?.(null),
      samplingRange(radius,scale){
        if(live&&scale>0&&Number.isFinite(scale))setPixels(2**Math.ceil(Math.log2(scale)));
        if(live&&radius>0&&Number.isFinite(radius)){
          const next=2**Math.ceil(Math.log2(radius));
          if(next!==current().extent)current().resize(next);
        }
      },
      toolActive:()=>current().placing||current().inspect,
      acceptsHit(id,alt){
        const p=current();
        if(id===draftId||id===traceId)return false;
        if((p.placing||p.inline)&&p.anchor)return false;
        if(p.placing)return !alt&&latest.current.visible.has(id);
        return !p.accept||p.accept(id)||!!p.inline&&!alt&&latest.current.visible.has(id);
      },
      pointer:(...args)=>latest.current.pointer(...args),leaveConstruction:()=>latest.current.leave(),
      begin(id){drag.current={id,key:Symbol()};},
      move:(id,p)=>latest.current.move(id,p),
      end(cancel){
        const g=drag.current;drag.current=undefined;
        if(!live)return;
        if(!cancel&&g?.last)current().choose(g.last,g.key,g.id,'end');
        else current().abortDrag();
      },
      error:report
    },power);
    viewport.current=view;
    return ()=>{live=false;view.dispose();viewport.current=null;};
  },[power,viewport]);
  useLayoutEffect(()=>viewport.current?.setOptions({...lineView,axes,plane:grid,labels,
    projection:perspective?'perspective':'orthographic'}),[power,lineView,perspective,axes,grid,labels]);
  useLayoutEffect(()=>viewport.current?.setSnapshot(data),[power,data]);
  useLayoutEffect(()=>viewport.current?.setDarkCanvas(!!dark),[power,dark]);
  useLayoutEffect(()=>viewport.current?.setGridSnap(snap),[power,snap]);
  useLayoutEffect(()=>viewport.current?.setStylePreview(previewStyle),[power,previewStyle]);
  useLayoutEffect(()=>viewport.current?.setPreselection(hover),[power,hover]);
  useLayoutEffect(()=>viewport.current?.setSelection(selected,mode(selected??''),!placing&&!inspect),[power,selected,modeChange]);
  useLayoutEffect(()=>viewport.current?.setConstructionSelection([...selection,...draft?.ids??[]]),[power,selection,draft?.ids.join('/')]);
  useLayoutEffect(()=>{preview();report('');},[placing,props.inline,model,slot,base,draft?.op,draft?.ids.join('/'),projectDraft,r,pixels]);
  return <>
    <div ref={host} className="viewport special-viewport complex-plot" aria-label="基准线丛三维参数空间"
      data-stage={placing||props.inline?anchor?'height':'plane':'move'} data-projection={perspective?'perspective':'orthographic'}/>
    {error&&<div className="inline-error" role="alert">{error}</div>}
    <ViewActions zoom={factor=>viewport.current?.zoomBy(factor)} reset={()=>viewport.current?.resetCamera()}/>
    {!placing&&(!active||inspect)&&<div className="line-legend">
      {rendered.map(l=><button key={l.id} data-legend-id={l.id} data-rename-object={l.id||undefined}
        data-partial={l.partial||undefined} data-center={!!((study.centers?.[l.id]??0)&(1<<slot))||undefined}
        aria-pressed={l.id?visual(l.id).selected:undefined}
        title={(l.id?name(l.id):'相交轨迹')+' ('+familyName(l.source)+')'+(l.partial?' 仅显示与基准线丛相交的部分':'')+
          ((study.centers?.[l.id]??0)&(1<<slot)?' 投影中心在截面上, 图像可能降次':'')}
        disabled={inspect&&(!l.id||props.accept?.(l.id)===false)}
        onClick={l.id?()=>inspect?props.pick(l.id):select(l.id):openTrace??openDisplay}>
        <ObjectGlyph kind={lineFamilyType(l.source)} color={l.id?visual(l.id).baseColor:hitColor}/>
        {l.id?<Formula>{name(l.id)}</Formula>:'相交轨迹'}{l.partial?' ∩':''}
      </button>)}
      {!inspect&&selected&&partial&&<button aria-label="提取交集" disabled={!props.ready} onClick={()=>props.extract(selected)}>提取交集</button>}
      {missing&&<button onClick={openDisplay} title="部分成员不在当前实参数图中, 可切换参数图"><Icon name="info" size={15}/>切换参数图</button>}
    </div>}
  </>;
}
