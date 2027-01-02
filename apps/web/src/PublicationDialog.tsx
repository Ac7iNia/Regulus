import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import type {PowerPreference,ViewOptions} from '@projective3d/contracts';
import {createViewport,publicationArtBackground,type PublicationInfo,type Viewport} from '@projective3d/render';
import {cameraOptions,type CameraWindow} from './workspaceCameras';
import type {WorkspaceScene} from './workspaceScene';
import {composeLabels,layoutLabels,paintLabels} from './publishLabels';
import {planeSources,infinitySheet,planeRaster,planeMarks,type PlaneSource} from './planePublication';
import {initialFigure,PublicationLabelSize} from './PublicationLabelSize';
import {loadFormulaFonts} from './formulaFonts';
import {drawingSvg,embeddedPng} from './publishDrawing';
import {drawingPdf,pdfSize} from './publishPdf';
import {placeRaster} from './publicationRasterPlacement';
import {isPaper,paperMetrics,vectorFormat,encodePng,previewJob,printRequest,publicationPreferences,scalesFor,validLabelPt,type Framing,type PrintOptions} from './publicationSettings';
import {PublicationCrop,PublicationFraming} from './PublicationFraming';
import {Icon} from './Icon';
import {PageTextEditor,type PageTextControls} from './PageText';
import {paintPage,prepareText,type PageComposition} from './publishPage';
import {publicationFiles} from './publicationFiles';
import {PublicationLabelEditor} from './PublicationLabelEditor';
import type {LabelPreview,LabelShifts} from './vectorLabelLayout';
import type {ExportImage} from './publicationSettings';
import './publication.css';

type Props={scene:WorkspaceScene;initial:string;planes?:readonly string[];initialPlane?:string;names?:ReadonlyMap<string,string>;projectTitle?:string;settings?:ViewOptions;power?:PowerPreference;cameras:readonly CameraWindow[];close():void;page?:PageTextControls};
const emptyInfo=()=>undefined;
const noView=()=>()=>{};
const finishes=new Map<number,string>([[0,'漫反射'],[.35,'微光'],[.55,'柔润'],[.8,'亮泽']]);
// Keep the encoder's technical diagnostics intact. Resolve IDs at display
// time so a renamed object is also updated in a reused proof.
export function publicationNotices(snapshot:WorkspaceScene['snapshot'],names?:ReadonlyMap<string,string>){
  const idPattern=/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}(?:#[\w-]+)?/i;
  let kinds:Map<string,string>|undefined;
  function objectName(id:string){
    const root=id.split('#',1)[0];
    const name=names?.get(id)?.trim()||names?.get(root)?.trim();
    if(name&&!idPattern.test(name))return name;
    if(!kinds){
      kinds=new Map();
      for(const p of snapshot.points)kinds.set(p.id,'点');
      for(const l of snapshot.segments)kinds.set(l.id,'线');
      for(const c of snapshot.circles??[])kinds.set(c.id,'圆');
      for(const f of snapshot.faces)kinds.set(f.id,'平面');
      for(const s of snapshot.spheres??[])kinds.set(s.id,'球面');
      for(const q of snapshot.surfaces??[])kinds.set(q.id,'二次曲面');
      for(const m of snapshot.maps??[])kinds.set(m.id,m.kind==='curve'?'曲线':'曲面');
    }
    return '未命名'+(kinds.get(id)??kinds.get(root)??'对象');
  }
  const ids=new RegExp(idPattern,'gi');
  const readable=(raw:string)=>raw.replace(ids,objectName);
  return {objectName,readable};
}
export function PublicationDialog({scene,initial,planes=[],initialPlane,names,projectTitle='未命名工程',cameras,settings,power,close,page}:Props){
  const root=useRef<HTMLDialogElement>(null);
  const sheetLabels=useRef(new Map<string,LabelShifts>());
  const [name,setName]=useState(projectTitle);
  // The auxiliary window keeps the last drawing pane active for tools.
  // Prefer the explicit publication target and keep a real camera for 3D.
  let infinityId='projective-ball';
  while(planes.includes(infinityId))infinityId+='-';
  const initialInfinity=initial==='projective-ball';
  const [id,select]=useState(initialInfinity?'view':initial);
  const [sheet,setSheet]=useState(initialInfinity?infinityId:initialPlane??'');
  const plane=sheet===infinityId||planes.includes(sheet)?sheet:'';
  const sources=planeSources(scene);
  const hasInfinity=useSyncExternalStore(sources.subscribe,()=>!!sources.get(infinitySheet),()=>!!sources.get(infinitySheet));
  const showInfinity=hasInfinity||plane===infinityId;
  const read=()=>plane?sources.get(plane===infinityId?infinitySheet:plane):undefined;
  const mounted=useSyncExternalStore(sources.subscribe,read,read);
  const [preferences]=useState(()=>publicationPreferences(()=>window.localStorage));
  const selected=cameras.find(c=>c.id===id),source=scene.get(id);
  const [temporary,setTemporary]=useState<{id:string;view?:Viewport;error?:string}>();
  const offline=useRef<HTMLDivElement>(null);
  const size=source?.publicationInfo?.();
  const detached=!plane&&settings&&(!source||selected?.closed||size&&(size.width<=1||size.height<=1));
  // A closed camera keeps its pose and local visibility. Render it off-screen
  // without changing a window, connecting a controller or raising a new tab.
  useEffect(()=>{
    if(!detached||!settings)return;
    const host=offline.current!;
    const main=scene.get('view')?.publicationInfo();
    host.style.width=(main&&main.width>1?main.width:1200)+'px';
    host.style.height=(main&&main.height>1?main.height:800)+'px';
    let live=true;
    const view=createViewport(host,scene.viewSnapshot(id),status=>{
      if(live&&status.state==='error')setTemporary({id,error:status.message});
    },undefined,power);
    view.setOptions(selected?cameraOptions(settings,selected.projection,selected.environment??{}):settings);
    const pose=source?.cameraState()??selected?.camera;
    if(pose)view.restoreCamera(pose);
    setTemporary({id,view});
    return()=>{live=false;view.dispose();};
  },[id,detached,settings,scene,power,source,selected]);
  const current=temporary?.id===id?temporary:undefined;
  const camera=plane?undefined:detached?current?.view:source;
  const cameraInfo=useSyncExternalStore(camera?.watchPublication??noView,camera?.publicationInfo??emptyInfo,camera?.publicationInfo??emptyInfo);
  const view=plane?mounted:camera,info=plane?mounted?.info:cameraInfo,key=plane===infinityId?plane:plane?'plane-'+plane:id;
  useLayoutEffect(()=>{
    const el=root.current!;
    el.showModal();return()=>el.close();
  },[]);
  return <dialog className="publication-dialog" ref={root} aria-modal="true" aria-label="渲染" onCancel={close}>
    <header>
      <strong>渲染</strong>
      <label className="publication-view">视图<select aria-label="渲染视图" disabled={!planes.length&&!showInfinity} value={plane} onChange={e=>setSheet(e.target.value)}>
        <option value="">3D</option>
        {planes.map(p=><option key={p} value={p}>平面 {names?.get(p)??p}</option>)}
        {showInfinity&&<option value={infinityId}>无穷远平面</option>}
      </select></label>
      {!plane&&<label className="publication-camera">机位<select aria-label="导出视图" value={id} onChange={e=>select(e.target.value)}>
        <option value="view">主摄像机</option>
        {cameras.map(c=><option key={c.id} value={c.id}>{c.title}{c.closed?' (已关闭)':''}</option>)}
      </select></label>}
      <button className="icon-button" aria-label="关闭渲染" onClick={close}><Icon name="close"/></button>
    </header>
    <div className="publication-offline" aria-hidden="true" ref={offline}/>
    {detached&&current?.error?<div role="alert" title={current.error}>{publicationNotices(scene.snapshot,names).readable(current.error)}</div>:view&&info?<Publication key={key} id={key} scene={scene} preferences={preferences} view={view} info={info} page={page}
      name={name} names={names} setName={setName} projectTitle={projectTitle} sheetLabels={sheetLabels.current}/> :<div role="status">此视图尚未就绪</div>}
  </dialog>;
}

// At most one prepared page belongs to a mounted camera. Project changes
// remount the dialog. The immutable source and camera guard also cover
// per-view visibility, frame changes and background refinement.
type PageCache={view?:object;scene?:WorkspaceScene;files?:ReturnType<typeof publicationFiles>;entry?:{key:string;current:()=>boolean;page:import('@projective3d/contracts').PublicationPage;
  order:(readonly [string,string]|undefined)[];shrink:number;proof?:Blob;labelProof?:LabelPreview}};
function fileKey(id:string,settings:ReturnType<typeof printRequest>,composition?:PageComposition){
  return JSON.stringify([id,settings,composition]);
}
type ProofInfo=Pick<ExportImage,'current'|'displayOrder'|'labelProof'>;
type Preview={request:PrintOptions;error:string}|({request:PrintOptions;url:string;previewUrl?:string;width:number;height:number;layers?:string;diagnostics?:string[]}&ProofInfo);
type CameraSource=Pick<Viewport,'capture'>&Partial<Pick<Viewport,'publicationInfo'|'captureDetailed'|'captureVector'>>;
type ProofRequest=ReturnType<typeof printRequest>&{labelShifts?:LabelShifts;editingLabels?:boolean};
export async function capturePublication(view:CameraSource|PlaneSource,options:ProofRequest,signal:AbortSignal,composition?:PageComposition,scene?:WorkspaceScene,cameraId="view",cache:PageCache={},progress?:(percent:number)=>void){
  signal.throwIfAborted();
  const {crop,scale,format,fontSize,labelSizePt,halo,transparent}=options;
  const sheet='readPlane' in view;
  if(sheet&&format==='litPdf')throw Error('平面视图不支持曲面光照');
  const detail=scene?.detail,channel='#publication/'+cameraId,source=scene?.snapshot;
  const lighting=format==='litPdf';
  const light=options.light;
  const hidden=light?.followView?scene?.localHidden?.(cameraId):undefined;
  const settings={...options,lighting,light,art:undefined,vector:format==='mixedSvg',illustration:vectorFormat(format)};
  function checked(frame:ReturnType<Viewport['capture']>,region=crop){
    if(frame.scale!==scale||frame.canvas.width!==region.width*scale||frame.canvas.height!==region.height*scale)
      throw new Error('输出尺寸已有变化, 请重新导出');
    return frame;
  }
  if(vectorFormat(format)){
    if(cache.scene!==scene||cache.view!==view){
      cache.scene=scene;cache.view=view;
      cache.files=undefined;cache.entry=undefined;
    }
    const file=fileKey(cameraId,options,composition);
    const finished=cache.files?.get(file);
    if(finished)return finished;
    const split=composition?.texts.some(t=>t.visible!==false)?composition.split:0;
    const metrics=paperMetrics(crop,options,split);
    const drawing=options.drawing;
    const key=JSON.stringify([cameraId,source?.revision,crop,drawing,metrics,light,options.axes,options.plane,options.labels,
      options.idealMarkers,options.multiplicityMarkers,fontSize,sheet&&options.planeStyles,labelSizePt,halo,transparent,options.fixedStyle,composition,
      options.labelShifts,options.editingLabels,'bundled-fonts-v1']);
    const {buildPreparedPage,encodePreparedPage,isLargePage}=await import('./publishVector');
    signal.throwIfAborted();
    let entry=cache.entry;
    if(entry?.key!==key||!entry.current()){
      cache.entry=undefined;
      progress?.(5);
      const labelProof:LabelPreview|undefined=options.editingLabels?{labels:[],clip:[0,0,0,0]}:undefined;
      const layout={dpi:metrics.dpi,pageWidthPt:metrics.pageWidthPt,
        labelLayout:labelProof||options.labelShifts?{editor:labelProof,shifts:options.labelShifts}:undefined,
        pageHeightPt:isPaper(options.framing)?metrics.pageHeightPt:undefined,fixedStyle:options.fixedStyle,
        fontSize,labelSizePt,halo,transparent,composition};
      let prepared:Awaited<ReturnType<typeof buildPreparedPage>>,valid:()=>boolean,order:NonNullable<PageCache['entry']>['order'];
      if(sheet){
        const {buildPlanePage}=await import('./vectorPlane');
        if(options.labels||options.idealMarkers||options.multiplicityMarkers)await loadFormulaFonts();
        signal.throwIfAborted();
        prepared=await buildPlanePage({...layout,fontSize:options.planeStyles===false?fontSize:undefined,width:view.info.width,height:view.info.height,crop,placement:drawing,drawing:view.readPlane(options)},signal);
        valid=view.current;order=[];
      }else{
        const projection={...settings,crop:drawing?.crop??crop};
        const geometry=light?.followView?scene?.publicationSnapshot?.(cameraId):undefined;
        const frame=view.captureVector?await view.captureVector({...projection,scale:metrics.scale,pointScale:metrics.pointScale,coordinated:true},
          detail||geometry?async(snapshot,focus,radius,stop)=>await detail?.refine(channel,geometry??snapshot,
            {focus,radius,scale:metrics.scale,publication:true,strict:true},stop)??geometry:undefined,signal,fraction=>progress?.(5+Math.round(70*fraction))):
          {...checked(view.capture(projection),projection.crop),issues:[],current:()=>true};
        if(!frame.ink)throw new Error('无法生成矢量线稿');
        const issue=frame.issues[0];
        if(issue&&!frame.ink.length)throw Error(issue.objectId+' '+issue.reason+' '+issue.bounds.join(','));
        progress?.(75);
        prepared=await buildPreparedPage({...layout,...crop,drawing,ink:frame.ink,issues:frame.issues,labels:frame.labels},signal);
        valid=frame.current;order=frame.issues.map(issue=>issue.displayOrder);
      }
      signal.throwIfAborted();
      const current=()=>cache.scene===scene&&cache.view===view&&source===scene?.snapshot&&
        (!light?.followView||hidden===scene?.localHidden?.(cameraId))&&valid();
      if(!current())throw Error('视图已变化, 请重新导出');
      entry=cache.entry={key,...prepared,current,order,labelProof};
    }
    const {page,shrink}=entry;
    if(!entry.current())throw Error('视图已变化, 请重新导出');
    progress?.(90);
    const {blob,preview}=await encodePreparedPage(page,lighting?'pdf':options.editingLabels&&format==='pdf'?'svg':format,signal,()=>{
      if(cache.entry===entry)cache.entry=undefined;
    },entry.proof);
    signal.throwIfAborted();
    if(!entry.current())throw Error('视图已变化, 请重新导出');
    if(preview)entry.proof=preview;
    const fit=shrink<1?', 文本已缩放至 '+Math.round(100*shrink)+'%':'';
    // Bounds in the dialog use the same physical point space as the file.
    const diagnostics:string[]=[],displayOrder:[string,string,string][]=[];
    for(const [index,{origin,reason,boundsPt}] of page.diagnostics.entries()){
      const message=[origin.objectId,reason,boundsPt&&'['+boundsPt.map(x=>x.toFixed(2)).join(', ')+'] pt'].filter(Boolean).join(' ');
      const pair=entry.order[index];
      if(pair)displayOrder.push([...pair,message]);
      else diagnostics.push(message);
    }
    const image={blob,preview,labelProof:entry.labelProof,width:page.sizePt[0],height:page.sizePt[1],layers:(lighting?'纯矢量光照':format==='pdf'?'矢量底色':'矢量线稿')+fit,diagnostics,displayOrder,current:entry.current};
    if(!entry.labelProof&&(sheet||view.captureVector)&&(page.resources.paths.length>=1024||isLargePage(page)))
      (cache.files??=publicationFiles()).set(file,entry.current,image,signal);
    return image;
  }
  const page=format==='photoPdf'?pdfSize(crop.width*scale,crop.height*scale,scale):undefined;
  const raster=options.rasterDrawing,input=raster?{...settings,crop:raster.crop}:settings;
  const frame=sheet?await planeRaster(view,input,signal):checked(detail&&view.captureDetailed?await view.captureDetailed(input,(snapshot,focus,radius)=>
    detail.refine(channel,snapshot,{focus,radius,scale,publication:true},signal),signal):view.capture(input),input.crop);
  signal.throwIfAborted();
  const art=!sheet&&view.publicationInfo?.()?.options.environment?.preview==='art'?{preset:'pearl' as const}:undefined;
  const width=crop.width*scale,height=crop.height*scale;
  if('labels' in frame&&frame.labels.length)await loadFormulaFonts();
  const prepared=await prepareText(composition,width/scale,height/scale);
  const text=prepared&&art?{...prepared,artPaper:publicationArtBackground(art)}:prepared;
  signal.throwIfAborted();
  const fit=text&&text.shrink<1?', 文本已缩放至 '+Math.round(100*text.shrink)+'%':'';
  const marks='sheet' in frame?planeMarks(frame.sheet.element,fontSize,input.crop,frame.sheet,options,options.planeStyles!==false):[];
  const background=art&&publicationArtBackground(art);
  if(format==='mixedSvg'){
    const labels='sheet' in frame?marks:layoutLabels(frame,fontSize,halo);
    const layer='ink' in frame&&frame.ink?{ink:frame.ink,transparent}:await embeddedPng(frame.canvas);
    const result=drawingSvg(width,height,frame.scale,layer,labels,fontSize,halo,text,transparent,raster,background);
    return {...result,layers:result.layers+fit};
  }
  if('sheet' in frame)paintLabels(frame.canvas.getContext('2d')!,marks,scale,fontSize,halo);
  else composeLabels(frame,fontSize,halo);
  const placed=placeRaster(frame.canvas,scale,crop,raster,transparent,background);
  const canvas=text?await paintPage(placed,text,scale,transparent,signal):placed;
  if(!page)return fit?{blob:await encodePng(canvas),width,height,layers:fit.slice(3)}:canvas;
  const blob=await drawingPdf(canvas,frame.scale,transparent,signal);
  const preview=await encodePng(canvas);
  return {blob,preview,width,height,layers:'嵌入位图的分辨率为 '+Math.round(width*72/page.width)+' ppi'+fit};
}
export {PublicationCrop};
function Publication({view,info,id,preferences,page,scene,name,names,setName,projectTitle,sheetLabels}:{
  sheetLabels:Map<string,LabelShifts>;
  scene:WorkspaceScene;view:Viewport|PlaneSource;info:PublicationInfo;id:string;preferences:ReturnType<typeof publicationPreferences>;page?:PageTextControls;
  name:string;names?:ReadonlyMap<string,string>;setName(value:string):void;projectTitle:string;
}){
  const sheet='readPlane' in view;
  const [{preferred:saved,remember,warning},change]=useState(()=>{
    const initial=preferences.forCamera(id,info);
    if(sheet&&initial.preferred.format==='litPdf')initial.preferred={...initial.preferred,format:'pdf'};
    // Discard legacy whole-scene material overrides. The camera owns its lighting.
    if(initial.preferred.art)initial.preferred={...initial.preferred,art:undefined};
    return initial;
  });
  // Preview valid keystrokes, but persist only the completed value on blur.
  // Keeping the same options object on commit also preserves the save link.
  const [labelDraft,setLabelDraft]=useState<string>();
  const activeDraft=vectorFormat(saved.format)&&saved.labels?labelDraft:undefined;
  const draftPt=Number(activeDraft);
  const invalidLabel=activeDraft!==undefined&&!validLabelPt(draftPt);
  const preferred=useMemo(()=>validLabelPt(draftPt)&&draftPt!==saved.labelSizePt?
    {...saved,labelSizePt:draftPt}:saved,[saved,draftPt]);
  function setOptions(next:PrintOptions,save=remember){
    change(preferences.update(id,info,next,save,remember));
  }
  const [edit,setEdit]=useState(false),[mode,setMode]=useState('overlay');
  const [framing,setFraming]=useState(false);
  const [editingLabels,setEditingLabels]=useState(false);
  const [labelShifts,setLabelShifts]=useState<LabelShifts|undefined>(()=>sheetLabels.get(id));
  // Keep the paper calculation when the crop editor replaces the inspector.
  const [figure,setFigure]=useState(initialFigure);
  const [split,setSplit]=useState(.55),[vertical,setVertical]=useState(.5);
  const [pose,refreshPose]=useState(0);
  useEffect(()=>sheet?undefined:scene.onCameraChange(()=>refreshPose(n=>n+1)),[scene,sheet]);
  const visibility=()=>sheet?undefined:scene.localHidden?.(id);
  const hidden=useSyncExternalStore(scene.watchLocalHidden??noView,visibility,visibility);
  // A detached camera isn't registered for scene broadcasts. Refresh its
  // labels and marks as well as the geometry passed to the shading job.
  useLayoutEffect(()=>{
    if(!('readPlane' in view)&&scene.get(id)!==view)view.setSnapshot(scene.viewSnapshot(id));
  },[view,scene,scene.snapshot,id,hidden]);
  const options=useMemo(()=>({...printRequest(preferred,info),
    ...vectorFormat(preferred.format)&&preferred.labels&&{editingLabels,labelShifts},
    composition:page?.visibleTexts.length&&mode!=='off'?
    {texts:page.visibleTexts,split:mode==='columns'?split:0,vertical}:undefined}),[preferred,info,page?.visibleTexts,mode,split,vertical,pose,scene,scene.snapshot,view,hidden,editingLabels,labelShifts]);
  const scales=scalesFor(info,options.format==='pdf'||options.format==='photoPdf'?options.crop:undefined);
  const vector=vectorFormat(options.format);
  const projection=sheet?'平面':info.options.projection==='orthographic'?'正交':'透视';
  const previewMode=info.options.environment?.preview;
  const method=options.format==='litPdf'?'矢量光照':options.format==='pdf'?'矢量底色':vector?'几何线稿':
    sheet?'位图':previewMode==='art'?'艺术预览':previewMode==='geometry'?'几何作图':'材质预览';
  const last=useRef<{vector:PrintOptions['format'];bitmap:PrintOptions['format'];sheet?:Framing;bitmapFrame?:Framing}>({vector:sheet?'pdf':'litPdf',bitmap:'png'});
  function switchKind(toVector:boolean){
    if(toVector===vector)return;
    last.current[vector?'vector':'bitmap']=preferred.format;
    if(vector)last.current.sheet=isPaper(preferred.framing)?preferred.framing:undefined;
    else last.current.bitmapFrame=preferred.framing;
    const framing=toVector?last.current.sheet??preferred.framing:
      isPaper(preferred.framing)?last.current.bitmapFrame??'full':preferred.framing;
    setOptions({...preferred,format:toVector?last.current.vector:last.current.bitmap,framing});
  }
  let pageWidthPt:number|undefined,styleUnit:number|undefined;
  if(vector)try{
    const metrics=paperMetrics(options.crop,preferred,options.composition?.split);
    pageWidthPt=metrics.pageWidthPt;
    styleUnit=preferred.fixedStyle?.75:metrics.scale*72/metrics.dpi;
  }catch{
    // capturePublication reports invalid page sizes without unmounting the controls.
  }
  const label=options.format==='mixedSvg'?'SVG':options.format==='tikz'?'TiKZ':options.format==='photoPdf'||options.format==='litPdf'?'PDF':options.format.toUpperCase();
  const extension=options.format==='mixedSvg'?'svg':options.format==='tikz'?'tex':options.format==='photoPdf'||options.format==='litPdf'?'pdf':options.format;
  const base=name.trim().replace(/\.(?:png|svg|pdf|tex)$/i,'').trim()||projectTitle;
  const filename=base.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.'+extension;
  const cache=useRef<PageCache>({});
  const [preview,setPreview]=useState<Preview>();
  const [progress,setProgress]=useState<{request:PrintOptions;percent:number}>();
  const result=preview?.request===options?preview:undefined;
  useEffect(()=>{
    let live=true;
    // Milestones, not elapsed time. Contour retries cannot roll the bar back.
    const advance=(percent:number)=>{
      if(live)setProgress(old=>old?.request===options&&old.percent>=percent?old:{request:options,percent});
    };
    let proof:ProofInfo={};
    const job=previewJob(async signal=>{
      const file=await capturePublication(view,options,signal,options.composition,scene,id,cache.current,advance);
      if('current' in file)proof={current:file.current,displayOrder:file.displayOrder,labelProof:file.labelProof};
      if('readPlane' in view)proof.current??=view.current;
      return file;
    },
      (url,width,height,layers,previewUrl,diagnostics)=>setPreview({request:options,url,width,height,layers,previewUrl,diagnostics,...proof}),
      error=>setPreview({request:options,error}));
    // Coalesce changes to the page before allocating a full-size export.
    const ready=vector&&cache.current.files?.get(fileKey(id,options,options.composition));
    const start=async()=>{await document.fonts.ready;if(live)await job.run();};
    const next=ready?undefined:window.setTimeout(start,vector?80:24);
    if(ready)void start();
    return()=>{live=false;window.clearTimeout(next);job.cancel();};
  },[options,view,vector,scene,id]);
  const image=result&&'url' in result?result:undefined;
  // The embedded PDF viewer aligns small pages to its top edge. Center the
  // viewer itself, allowing for page gutters at 96 CSS pixels per inch.
  const proofHeight=image&&image.width>0?
    `min(100%, max(48px, min(calc((100cqw - 18px) * ${image.height/image.width} + 16px), ${Math.ceil(image.height*96/72)+16}px)))`:undefined;
  const {objectName,readable}=publicationNotices(scene.snapshot,names);
  if(editingLabels)return <PublicationLabelEditor image={image} error={result&&'error' in result?readable(result.error):undefined}
    lighting={options.format==='litPdf'} transparent={options.transparent} initial={labelShifts}
    close={shifts=>{
      if(shifts){
        if(Object.keys(shifts).length)sheetLabels.set(id,shifts);
        else sheetLabels.delete(id);
        setLabelShifts(sheetLabels.get(id));
      }
      setEditingLabels(false);
    }}/>;
  if(framing)return <PublicationFraming info={info} view={view} settings={preferred} revision={scene.snapshot.revision} pose={pose} split={options.composition?.split}
    labelShifts={options.labelShifts}
    close={next=>{
      // The old preview was unmounted while framing. Do not ask a new image
      // element to decode its URL just as the previous job revokes it.
      if(next){setPreview(undefined);setOptions(next);}
      setFraming(false);
    }}/>;
  return <div className="publication-body">
    <div className="publication-proof">
      <div className="publication-preview" aria-busy={!result} data-transparent={options.transparent||undefined}>
        {result&&'error' in result?<div role="alert" title={result.error}>{readable(result.error)}</div>:image?
          image.request.format==='litPdf'||image.request.format==='pdf'?<iframe style={{height:proofHeight}} title={image.request.format==='litPdf'?'PDF 矢量图 (光照) 预览':'PDF 矢量图 (底色) 预览'} src={image.url+'#toolbar=0&navpanes=0&view=Fit'}/>:
          <img alt="渲染预览" src={image.previewUrl??image.url}/>:<div role="status">正在绘制</div>}
      </div>
      {vector&&!(result&&'error' in result)&&<progress aria-label="矢量渲染进度" max={100}
        value={image?100:progress?.request===options?progress.percent:0}/>}
    </div>
    <div className="publication-options">
      <div className="publication-scroll">
        <section className="publication-section">
          <h3>输出<span className="publication-mode">{projection} | {method}</span></h3>
          <div className="publication-kind" role="group" aria-label="渲染类型">
            <button type="button" aria-label="矢量" aria-pressed={vector} onClick={()=>switchKind(true)}>矢量</button>
            <button type="button" aria-label="位图" aria-pressed={!vector} onClick={()=>switchKind(false)}>位图</button>
          </div>
          <label>格式<select aria-label="渲染格式" value={options.format} onChange={e=>setOptions({...preferred,format:e.target.value as PrintOptions['format']})}>
            <optgroup label="矢量" hidden={!vector} disabled={!vector}>
              <option value="svg">SVG 矢量图</option>
              <option value="pdf">PDF 矢量图 (底色)</option>
              <option value="tikz">TiKZ 源码 (.tex)</option>
              {!sheet&&<option value="litPdf">PDF 矢量图 (光照)</option>}
            </optgroup>
            <optgroup label="位图" hidden={vector} disabled={vector}>
              <option value="png">PNG</option>
              <option value="photoPdf">PDF 位图</option>
              <option value="mixedSvg">SVG 混合图</option>
            </optgroup>
          </select></label>
          <label className="publication-name">文件名<input aria-label="文件名" type="text" value={name} placeholder={projectTitle}
            onChange={e=>setName(e.target.value)} onBlur={()=>setName(base)}/><span>.{extension}</span></label>
          <button type="button" className="publication-adjust" aria-label="裁剪与缩放"
            data-framing={typeof preferred.framing==='string'?preferred.framing:'custom'} onClick={()=>setFraming(true)}>
            <Icon name="crop" size={16}/>裁剪与缩放{preferred.placement?' ('+Math.round(preferred.placement.zoom*100)+'%)':''}
          </button>
          {vector&&<>
            <label>参考精度<select aria-label="参考精度" value={preferred.dpi??600} onChange={e=>setOptions({...preferred,dpi:Number(e.target.value)})}>
              {[300,600,1200].map(d=><option key={d} value={d}>{d} dpi</option>)}
            </select></label>
            <label>{preferred.labelSizePt===undefined?'线宽, 点径与字号':'线宽与点径'}<select value={preferred.fixedStyle?'fixed':'scale'} onChange={e=>setOptions({...preferred,fixedStyle:e.target.value==='fixed'})}>
              <option value="scale">随版面</option><option value="fixed">固定尺寸</option>
            </select></label>
          </>}
          {!vector&&<label>倍率<select value={options.scale} disabled={!scales.length} onChange={e=>setOptions({...preferred,scale:Number(e.target.value)})}>
            {(scales.length?scales:[1]).map(n=><option key={n} value={n}>{n}×</option>)}
          </select></label>}
        </section>
        {options.format==='litPdf'&&<section className="publication-section">
          <h3>光照</h3>
          <label>曲面细节<select aria-label="曲面细节" value={preferred.fineLight?'fine':'balanced'}
            onChange={e=>setOptions({...preferred,fineLight:e.target.value==='fine'})}>
            <option value="balanced">均衡</option>
            <option value="fine">精细</option>
          </select></label>
          <label>表面质感<select aria-label="表面质感" value={preferred.gloss??'follow'}
            onChange={e=>setOptions({...preferred,gloss:e.target.value==='follow'?undefined:Number(e.target.value)})}>
            <option value="follow">跟随 3D 视图</option>
            {[...finishes].map(([value,label])=><option key={value} value={value}>{label}</option>)}
            {preferred.gloss!==undefined&&!finishes.has(preferred.gloss)&&
              <option value={preferred.gloss}>自定义 ({preferred.gloss})</option>}
          </select></label>
          {previewMode==='art'&&options.light?.followView&&
            <div className="publication-mode" role="status">仅跟随几何材质. 导出艺术特效请选位图.</div>}
          <label>兼容模式<input type="checkbox" aria-label="兼容模式" checked={preferred.compatible??false}
            onChange={e=>setOptions({...preferred,compatible:e.target.checked})}/></label>
        </section>}
        <section className="publication-section">
          <h3>画面</h3>
          <div className="publication-checks">
            {([['transparent','透明背景'],['axes','坐标轴'],['plane','参考网格'],['labels','标签'],
              ['idealMarkers','无穷远点标记'],['multiplicityMarkers','交点重数']] as const).map(([k,text])=>
              <label key={k}>{text}<input type="checkbox" checked={!!options[k]} onChange={e=>setOptions({...preferred,[k]:e.target.checked})}/></label>)}
            {!sheet&&!vector&&previewMode!=='art'&&
              <label>曲面轮廓增强<input type="checkbox" checked={!!options.surfaceRim}
                onChange={e=>setOptions({...preferred,surfaceRim:e.target.checked})}/></label>}
          </div>
          {options.labels&&<>
            {vector&&<button type="button" className="publication-adjust" onClick={()=>setEditingLabels(true)}>
              <Icon name="tag" size={16}/>移动标签</button>}
            <PublicationLabelSize sheet={sheet} figure={figure} setFigure={setFigure} options={preferred} vector={vector}
              draft={activeDraft} setDraft={setLabelDraft} pageWidthPt={pageWidthPt} styleUnit={styleUnit} change={setOptions}/>
            <label>标签描边<input type="checkbox" checked={options.halo} onChange={e=>setOptions({...preferred,halo:e.target.checked})}/></label>
          </>}
        </section>
        {page&&page.texts.length>0&&<section className="publication-section publication-text">
          <h3>页面文本</h3>
          <button type="button" onClick={()=>setEdit(true)}><Icon name="text" size={16}/>编辑页面文本</button>
          {!!page.visibleTexts.length&&<label>排版<select value={mode} onChange={e=>setMode(e.target.value)}>
            <option value="overlay">画布位置</option><option value="columns">左文右图</option><option value="off">仅绘图</option>
          </select></label>}
          {!!page.visibleTexts.length&&mode==='columns'&&<>
            <label>文字占宽<input type="range" min=".25" max=".75" step=".01" value={split} onChange={e=>setSplit(Number(e.target.value))}/></label>
            <label>图形位置<input type="range" min="0" max="1" step=".01" value={vertical} onChange={e=>setVertical(Number(e.target.value))}/></label>
          </>}
        </section>}
        <section className="publication-section publication-preferences">
          <label>记住设置<input type="checkbox" checked={remember} onChange={e=>setOptions(preferred,e.target.checked)}/></label>
          {warning&&<div role="alert">{warning}</div>}
          {!!image?.diagnostics?.length&&<details><summary>出版诊断 ({image.diagnostics.length})</summary>{image.diagnostics.map((message,i)=><div key={i} title={message}>{readable(message)}</div>)}</details>}
          {!!image?.displayOrder?.length&&<details><summary>重合面已按显示顺序排列</summary>
            {image.displayOrder.map(([a,b,detail],i)=><div key={i} title={detail}>{objectName(a)} 优先于 {objectName(b)}</div>)}
          </details>}
        </section>
      </div>
      <footer>
        <div className="publication-status">
          <output title={vector&&image?image.width.toFixed(2)+' × '+image.height.toFixed(2)+' bp':undefined}>
            {vector?(image?[image.width,image.height].map(n=>Number((n*25.4/72).toFixed(2))).join(' × ')+' mm':''):<>{image?image.width:options.crop.width*options.scale} × {image?image.height:options.crop.height*options.scale} px</>}</output>
          {image?.layers&&<span title={image.layers}>{image.layers}</span>}
          {!result&&vector&&<span>{progress?.request===options?progress.percent:0}%</span>}
        </div>
        {image&&!invalidLabel?<a className="save-image" download={filename} href={image.url} onClick={event=>{
          if(image.current&&!image.current()){event.preventDefault();refreshPose(n=>n+1);}
        }}><Icon name="save" size={16}/>保存 {label}</a>:
          <button className="accent" disabled>保存 {label}</button>}
      </footer>
    </div>
    {page&&edit&&<PageTextEditor {...page} close={()=>setEdit(false)}/>}
  </div>;
}
