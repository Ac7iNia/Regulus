import {kindNames} from '@projective3d/basic';
import type {ConstructionDefinition as Def,ObjectKind} from '@projective3d/contracts';
import {lineFamilyEntry} from './lineFamilyEntries';
import {lineGeometryTools} from '@projective3d/basic/line-geometry';
import {MathText} from './Formula';
import {ToolSelect} from './ToolSelect';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolWindow,useToolPick} from './ToolWindow';
import {ToolRoutes,useRouteState,type ToolNavigation} from './ToolRoutes';
import {constructionSlots,constructionTool,linePanelPick,linePanelVariants,memberAmbiguity} from './lineConstructionTools';
import {LineConstructionForm,useLineConstructions} from './LineConstructions';
import type {SessionState} from '@projective3d/document';

type Props=ToolNavigation&{id:string;integrated?:boolean;state:SessionState;ids:readonly string[];names:ReadonlyMap<string,string>;disabled:boolean;
  submit(id:string,inputs:Def[],values:string[],showLineSpace:boolean):void;close():void};
const signature=(inputs:readonly ObjectKind[])=>inputs.length>1&&inputs.every(k=>k===inputs[0])?
  kindNames[inputs[0]]+' × '+inputs.length:inputs.map(k=>kindNames[k]).join(', ');

const methodNames:Record<string,string>={
  LineComplex:'Plücker 线性方程系数',ComplexMatrix:'反对称矩阵',ComplexThrough:'五条独立直线',
  SpecialComplex:'轴线',AssociatedComplex:'扭三次曲线',
  MemberLine:'按序号取成员',MemberCheck:'验证成员',MemberThrough:'过点取成员',MemberOnLine:'沿准线取成员',
  MemberThroughXY:'按平面参数取成员',MemberPartial:'按线丛参数取成员',MemberCoordinates:'按双平面坐标验证'
};

export function LineToolPanel({id,state,ids:initial,names,disabled,submit,close,navigate,integrated}:Props){
  const shared=lineFamilyEntry.get(id);
  const [manual,setManual]=useRouteState('manual',false);
  const [openSpace,showSpace]=useRouteState('openSpace',id==='BattagliniComplex'&&!integrated);
  const [tangent,selfPair]=useRouteState('tangent',false);
  const find=(key:string)=>state.definitions.find(d=>d.id===key);
  const drawing=useLineConstructions({panelId:id,integrated,state,selectedIds:initial,baseId:'',active:true,enabled:!disabled,
    name:key=>names.get(key)??find(key)?.name??key,
    create:(op,ids,args)=>submit(op,ids.map(key=>find(key)!),args??[],openSpace)});
  const {ids,tool,change}=drawing;
  const variants=linePanelVariants(id,integrated);
  const ambiguous=id==='MemberLine'&&!manual&&memberAmbiguity(tool,ids,state);
  const axis=id==='Axis'&&state.results.get(ids[0]);
  const single=axis&&axis.status==='valid'&&axis.value.lineFamily?.axes.length===1;
  const oneSurface=id==='BattagliniComplex'&&tangent;
  const surfaces=oneSurface?constructionSlots(constructionTool('BattagliniComplexSphere','直线族'),state):[];
  function chooseSurface(key:string){
    const surface=find(key);
    change(constructionTool(surface?.kind==='sphere'?'BattagliniComplexSpheres':'BattagliniComplex','直线族'),surface?[key]:[]);
  }
  function create(){
    if(ambiguous||disabled||state.pending)return;
    if(oneSurface){
      const surface=find(ids[0]);
      if(surface)submit(surface.kind==='sphere'?'BattagliniComplexSpheres':'BattagliniComplex',[surface,surface],[],openSpace);
      return;
    }
    if(single){submit('FirstAxis',[find(ids[0])!],[],openSpace);return;}
    drawing.submit();
  }
  useToolPick(key=>{
    if(disabled||ids.includes(key)||oneSurface)return;
    if(drawing.accepts(key))return ()=>drawing.pick(key);
    if(manual||tool.overload)return;
    const item=find(key);
    const next=item&&linePanelPick(id,tool,ids,item,state);
    if(next)return ()=>change(next.tool,next.picks);
  });
  const title=integrated&&id==='LineSpan'?'三线定同族':integrated&&id==='OppositeRegulus'?'取另一族':
    shared?.label??(id==='LinePencil'?'点星, 线场与直线束':id==='Transversals'?'相交的全体直线':id==='OppositeRegulus'?'曲面上的 Regulus':lineGeometryTools.find(t=>t.id===id)!.label);
  return <ToolWindow kind="lineGeometry" tool={id} title={title} className="line-tool" close={close} closeLabel="取消直线几何作图">
    <div className="map-body">
      <ToolRoutes tool={id} navigate={navigate} seed={ids.filter(Boolean)}/>
      {!!drawing.skipped.length&&<div role="status">未带入 {drawing.skipped.map(drawing.name).join(', ')}. 请检查输入类型和数量.</div>}
      {id==='BattagliniComplex'&&<label>同一曲面求切线族<input type="checkbox" checked={tangent} onChange={e=>{
        selfPair(e.target.checked);
        setManual(false);
        chooseSurface(ids.find(Boolean)??'');
      }}/></label>}
      {!oneSurface&&!tool.overload&&variants.length>1&&<div className="map-field">作法
        <ToolSelect label="构造方式" value={ambiguous?'':tool.id} placeholder="请选择取线或验证" options={variants.map(t=>({
          value:t.id,label:methodNames[t.id]??[signature(t.inputs),...t.fields??[]].filter(Boolean).join(', '),content:methodNames[t.id]
        }))} change={value=>{
          setManual(true);
          if(value===tool.id)return;
          const target=constructionTool(value,'直线族');
          change(target,target.inputs.map((k,i)=>k==='tetrahedron'?state.frameId??'':k===tool.inputs[i]?ids[i]??'':'').filter(Boolean));
        }}/>
      </div>}
      <div><MathText>{ambiguous?'请选择验证成员或沿准线取成员. 验证通过后返回所选直线.':
        oneSurface?'取与所选二次曲面或球相切的直线族.':single?'所选直线族有唯一轴线或准线.':
        integrated&&id==='LineSpan'?'选择三条两两异面的直线, 构造包含它们的同一族母线.':
        id==='@LineSpan'?'包含所选直线. '+drawing.hint:id==='Transversals'?'与每条所选直线相交. '+drawing.hint:
        tool.overload?drawing.hint:tool.description}</MathText></div>
      {oneSurface?<div className="map-field">二次曲面或球<MapObjectPicker label="二次曲面或球" value={ids[0]} fallback="clear"
        choices={state.definitions.filter(d=>surfaces.some(s=>s.options.has(d.id)))} names={names} change={chooseSurface}/></div>:
        <LineConstructionForm drawing={{...drawing,
          tool:single?{...tool,fields:[]}:tool,submit:create,setArg(i,value){setManual(true);drawing.setArg(i,value);}}}/>}
      <div className="map-groups">
        {drawing.back&&<button type="button" onClick={drawing.back}>撤回选取</button>}
        <label><input type="checkbox" checked={openSpace} onChange={e=>showSpace(e.target.checked)}/>创建后打开直线空间</label>
      </div>
    </div>
    <footer><button onClick={close}>取消</button>
      <button className="accent" disabled={disabled||state.pending||ambiguous||(oneSurface?!ids[0]:!drawing.ready)} onClick={create}>创建</button></footer>
  </ToolWindow>;
}
