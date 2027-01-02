import {keepGeneratedSelection} from './dragSelection';
import {useContext,useLayoutEffect,useMemo,useState,type ReactNode} from 'react';
import {variableSphereTool} from './sphereToolInputs';
import {ToolPickContext} from './ToolWindow';
import type {DisplayVector3,PowerPreference,ViewOptions} from '@projective3d/contracts';
import {dragCoordinate,type DocumentSession,type SessionState} from '@projective3d/document';
import {placement} from '@projective3d/interaction';
import type {ConstructionSample,GridSnap,PickCandidates,Viewport} from '@projective3d/render';
import {BASIC_IMPORT} from '@projective3d/basic';
import {buildDefinition,hasLibrary} from './toolkit';
import type {viewTool} from './viewTool';
import type {WorkspaceScene} from './workspaceScene';
import type {SavedViews} from './workspaceViews';
import type {HoverTargets} from './CursorObjectBadge';
import {useSphereViewport} from './useSphereViewport';
import {useSphereDrag} from './useSphereDrag';
import {sphereSnapshot,sphereChartBase} from './sphereScene';
import {SphereToolbar} from './SphereToolbar';
import {EditorHeader} from './ViewHeader';
import {DrawingStart,ViewActions} from './ViewControls';
import {DrawingPrompt,WorkspaceDraftControls} from './WorkspaceSnap';
import {CanvasDisplay} from './CanvasControls';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {hoverSelect} from './wheelSelect';
import './lineSpace.css';
import './sphereSpace.css';

type Settings=NonNullable<SavedViews['sphereSpace']>;
type Props=import('./LineMemberMark').LabelActions&{
  settings:Settings;configure(patch:Settings):void;
  tool:ReturnType<typeof viewTool>;actions:ReactNode;
  sphereView:ViewOptions;onSphereView(view:ViewOptions):void;
  selectionTools(viewport:React.RefObject<Viewport|null>,focusable:boolean):ReactNode;
  recallTool?:React.Ref<()=>boolean>;chooseCandidates?:PickCandidates;power?:PowerPreference;dark?:boolean;
  hoverTargets?:HoverTargets;isolation:ReadonlySet<string>|null;
  focus:number;labelMove?:(id:string,offset:readonly [number,number])=>void;
  scene:WorkspaceScene;selection:readonly string[];previewStyle:boolean;
  setDragging(value:boolean):void;state:SessionState;selected:string|null;select(id:string|null):void;names:ReadonlyMap<string,string>;
  disabled:boolean;locked:ReadonlySet<string>;perform(action:(model:DocumentSession)=>void):void;
};

const poles=['+z','-z','+x','-x','+y','-y'];
export function SphereSpace(props:Props){
  const {state,settings,configure,tool,sphereView,onSphereView,names,isolation,selected,disabled}=props;
  const {mode='point',radius=1,pole=0,base,hidden}=settings;
  const [anchor,setAnchor]=useState<DisplayVector3>();
  const [error,report]=useState('');
  const [snap,setSnap]=useState<GridSnap>('none');
  const contact=mode==='contact';
  const balls=useMemo(()=>state.definitions.filter(d=>!d.internal&&sphereChartBase(state,d.id)),[state.definitions,state.results]);
  const primary=balls.find(d=>d.id===base);
  const choice=balls.find(d=>d.id===selected)??balls[0];
  const name=(d:typeof balls[number])=>names.get(d.id)??d.name;
  const snapshot=useMemo(()=>sphereSnapshot(state,{mode,base,pole,radius,hidden:isolation?
    [...hidden??[],...state.definitions.filter(d=>!isolation.has(d.id)).map(d=>d.id)]:hidden},names),
    [state,mode,base,pole,radius,hidden,isolation,names]);
  const drag=useSphereDrag({...props,settings:{...settings,radius}});
  const picker=useContext(ToolPickContext);
  const placing=tool.owner==='sphere-space'&&tool.active==='Point';
  const active=placing?'@place':tool.active;
  const picks=useMemo(()=>[...tool.picked,...tool.references],[tool.draft,tool.picked.join('/'),tool.references]);
  const {host,viewport,status}=useSphereViewport({...props,snapshot,drag,picks,snap,error:report,
    preserveSelectionOnDrag:id=>mode==='point'&&keepGeneratedSelection(state.definitions,selected,id),
    active:!!active&&!tool.parameterTool,pointer,leave:clearPreview,pick:tool.toggleReference,
    acceptsHit:placing?()=>false:(id,alt)=>picker?.active?picker.accepts(id):tool.acceptsHit(id,alt)});
  function clearPreview(){viewport.current?.setPreview(null);}
  function choose(id:string|null){
    setAnchor(undefined);report('');clearPreview();
    tool.choose(id==='@place'?'Point':id,variableSphereTool(id));
  }
  useLayoutEffect(()=>{
    setAnchor(undefined);clearPreview();report('');
  },[mode,base,pole,radius,active,tool.draft]);
  function pointer(sample:ConstructionSample,click:boolean,alt=false){
    if(!placing){
      if(click&&sample.hit){
        if(picker?.active)picker.pick(sample.hit.id);
        else tool.card(sample.hit.id);
      }
      return;
    }
    if(contact&&!primary)return;
    const raw=placement(sample,anchor);
    if(!raw){clearPreview();return;}
    const grid=!alt&&sample.snapGrid?.(raw,anchor?'vertical':'horizontal');
    const p=grid||raw;
    viewport.current?.setPreview(p,!!anchor,{cursor:p,dots:[],strokes:[],kind:anchor?'height':grid?'grid':'free'});
    if(!click)return;
    if(!anchor){setAnchor(p);return;}
    props.perform(model=>{
      const doc=model.document;
      const coords=p.map(dragCoordinate);
      if(contact&&sphereChartBase(state,base)?.[5]===Number(coords[2])){
        report('基准球自身没有唯一接触方向, 请调整有向半径');return;
      }
      if(mode!=='point'&&!hasLibrary(doc.imports,BASIC_IMPORT))throw new Error('请先导入 basic');
      const defs=buildDefinition(contact?'ContactSphere':mode==='radius'?'SliceSphere':'Point',
        contact?[primary!]:[],mode==='point'?coords:[...coords,String(contact?pole:radius)],doc.definitions,undefined,doc.frameId);
      model.change(d=>d.add(tool.slot.output(defs)));tool.complete();props.select(defs[0].id);
      setAnchor(undefined);report('');clearPreview();
    });
  }
  return <>
    <EditorHeader className="view-corner line-space-header sphere-space-header" fallback={<><Icon name="sphereSpace"/>球空间</>}>
      <DrawingStart label="球空间投影" value={sphereView.projection??'perspective'} change={projection=>configure({projection})}
        tools={<SphereToolbar active={active} choose={choose} recallTool={disabled?null:props.recallTool}/>}/>
      <select ref={hoverSelect} className="line-mode" aria-label="球空间模式" value={mode} onChange={e=>{
        const next=e.target.value as Settings['mode'];
        configure({mode:next,...next==='radius'&&{radius},...next==='contact'&&!primary&&choice&&{base:choice.id}});
      }}>
        <option value="point">点球截面</option><option value="contact">接触球丛</option><option value="radius">定半径截面</option>
      </select>
      {contact&&<>
        <label className="line-subject">
          <span>{primary?<Formula>{name(primary)}</Formula>:'基准球'}</span><Icon name="down" size={12}/>
          <select ref={hoverSelect} value={primary?.id??''} aria-label="基准球" onChange={e=>configure({base:e.target.value})}>
            {!primary&&<option value="">选择基准球</option>}
            {balls.map(b=><option key={b.id} value={b.id}>{name(b)}</option>)}
          </select>
        </label>
        <label className="line-subject" title="投影极点">
          <span><Formula>{poles[pole]}</Formula></span><Icon name="down" size={12}/>
          <select ref={hoverSelect} value={pole} aria-label="投影极点" onChange={e=>configure({pole:Number(e.target.value)})}>
            {poles.map((p,i)=><option key={p} value={i}>{p}</option>)}
          </select>
        </label>
      </>}
      {mode==='radius'&&<label className="sphere-slice"><Formula>r=</Formula>
        <input type="number" aria-label="有向半径" step="any" defaultValue={radius}
          onChange={e=>{const x=e.currentTarget.valueAsNumber;if(Number.isFinite(x))configure({radius:x});}}
          onBlur={e=>{e.currentTarget.value=String(radius);}}/>
      </label>}
      {placing?<DrawingPrompt toolKey="@place">
        <span role="status">{anchor?contact?'移动鼠标确定有向半径':'移动鼠标确定高度':contact?'单击确定接触法向':mode==='point'?'单击确定点球位置':'单击确定球心位置'}</span>
        <WorkspaceDraftControls unnamed={tool.controls.unnamed} toggleUnnamed={tool.controls.toggleUnnamed}
          mode={tool.controls.mode} modes={tool.controls.modes} setMode={tool.controls.setMode}
          back={anchor?()=>{setAnchor(undefined);clearPreview();}:undefined} enabled={snap!=='none'}
          toggle={()=>setSnap(snap==='none'?'minor':'none')} snapTitle="参数网格捕捉, 按住 Alt 临时关闭"/>
        <button aria-label="取消作图" title="取消作图 (Esc)" onClick={()=>choose(null)}><Icon name="close" size={17}/></button>
      </DrawingPrompt>:props.actions||(!active&&(selected||!!props.selection.length)&&props.selectionTools(viewport,true))}
      <div className="line-view-tools">
        <CanvasDisplay chart disabled={disabled} snap={snap} setSnap={setSnap} view={sphereView} onView={onSphereView}/>
      </div>
    </EditorHeader>
    <div className="line-space sphere-space"><div className="line-stage" data-mode="section">
      <div className="viewport special-viewport complex-plot" ref={host} aria-label="球空间三维参数空间"
        data-stage={placing?anchor?'height':'plane':'move'} data-projection={sphereView.projection}/>
      <ViewActions zoom={factor=>viewport.current?.zoomBy(factor)} reset={()=>viewport.current?.resetCamera()}/>
      {contact&&!primary?<div className="line-empty">
        <strong>请选择非零半径的基准球</strong>
        {choice?<button onClick={()=>configure({base:choice.id})}>使用 <Formula>{name(choice)}</Formula></button>:
          <button onClick={()=>configure({mode:'point'})}>返回点球截面</button>}
      </div>:sphereView.axes&&<div className="sphere-key">
        <Formula>{contact?'(u,v,r)':mode==='radius'?'(x_c,y_c,z_c)':'(x,y,z)'}</Formula>
        {contact&&<Formula>{'C=C_0+(R-r)n(u,v)'}</Formula>}
      </div>}
      {(error||status.state==='error')&&<div role="alert" className="inline-error">{error||(status.state==='error'&&status.message)}</div>}
    </div></div>
  </>;
}
