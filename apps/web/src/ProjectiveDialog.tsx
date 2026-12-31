import {type ReactNode,useMemo} from 'react';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import {relationKind} from '@projective3d/basic';
import {ObjectBatchPicker} from './ObjectBatchPicker';
import {MapMatrixInput,matrixDraft,type MatrixDraft} from './MapMatrixInput';
import {useMapSubmission} from './useMapSubmission';
import {MapComparison,type ComparisonProps} from './MapComparison';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolSelect} from './ToolSelect';
import {ToolWindow} from './ToolWindow';
import {ToolRoutes,useRouteState,type ToolNavigation} from './ToolRoutes';
import {methodHelp} from './projectiveHelp';
import {mapSources,mappedPairs,suggestion,type MapTab,type MapOperation,type MapRequest} from './projectiveActions';
import {allowsManualMatrix,locusMethod,mapToolFor,mapToolTitle,suggestMapMethod} from './projectiveMethods';
import {formVariants,lineGroup,matrixSlot,methodOptions,ProjectiveInputs,relationDraft,submittedDraft,switchDraft} from './ProjectiveInputs';
export {MapProperties} from './MapProperties';

const tabs=[['define','定义变换'],['image','变换求像'],['compare','原像与像']] as const;
type Props=ComparisonProps&ToolNavigation&{request:MapRequest;close():void;commit(operation:MapOperation,signal?:AbortSignal):void|Promise<void>};
export function ProjectiveDialog({request,close,commit,navigate,...props}:Props){
  const {state,names}=props;
  const {definitions,results,frameId}=state;
  const byId=useMemo(()=>new Map(definitions.map(d=>[d.id,d])),[definitions]);
  const selectedMap=request.map&&byId.get(request.map);
  const tool=request.tool||(selectedMap&&mapToolFor(selectedMap))||'MapCreate';
  const maps=useMemo(()=>definitions.filter(d=>mapToolFor(d,tool)===tool),[definitions,tool]);
  const methods=methodOptions(tool);
  const {error,warn,submitting,cancelCheck,submit}=useMapSubmission();
  const [name,rename]=useRouteState('name',()=>suggestion(definitions));
  const selectedMaps=request.ids.filter(id=>{const d=byId.get(id);return d&&mapToolFor(d,tool)===tool;});
  const preselected=selectedMaps.length===1?selectedMaps[0]:undefined;
  const [map,change]=useRouteState('map',()=>request.map??preselected??(selectedMaps.length>1?'':maps[0]?.id??''));
  const active=byId.get(map),relation=relationKind(active),current=results.get(map);
  function canCompare(id:string){
    const r=results.get(id);
    return byId.get(id)?.kind==='projectiveMap'&&r?.status==='valid'&&!!r.value.projectiveMap&&
      !r.value.projectiveMap.conjugate&&!r.value.plane;
  }
  const spatial=canCompare(map);
  const [requestedTab,show]=useRouteState<MapTab>('tab',()=>request.tab==='compare'?'compare':
    request.tab==='image'||preselected?'image':'define');
  const tab=requestedTab==='compare'&&!spatial?'image':requestedTab;
  const [inverse,reverse]=useRouteState('inverse',false);
  const side=inverse?'像':'原像';
  const selectedPoints=request.ids.filter(id=>byId.get(id)?.kind==='point');
  const [draft,define]=useRouteState('definition',()=>{
    const preset=suggestMapMethod(request.ids,definitions,results,tool);
    if(preset)return relationDraft(preset.method,preset.variant,preset.variant==='polarities'?preset.ids.toReversed():preset.ids);
    if(tool==='MapCreate'&&selectedPoints.length>=5&&selectedPoints.length<=12&&selectedPoints.length===request.ids.length){
      const column=(side:number)=>Array.from({length:6},(_,i)=>selectedPoints[2*i+side]??'');
      return relationDraft('spatial','spatial6',[...column(0),...column(1)]);
    }
    return relationDraft(methods[0].value);
  });
  const {method,variant}=draft,variants=formVariants(method);
  const [saved]=useRouteState('methods',()=>new Map<string,typeof draft>());
  function chooseDraft(next:typeof draft){define(next);warn('');}
  function chooseMethod(next:string,id?:string){chooseDraft(switchDraft(saved,draft,state,next,id));}
  const [manual,edit]=useRouteState<Record<string,MatrixDraft>>('matrix',{});
  const key=variant.id;
  const matrixIndex=allowsManualMatrix(variant)?matrixSlot(variant):-1;
  const inline=matrixIndex>=0&&!draft.ids[matrixIndex];
  const data=manual[key]??matrixDraft(key);
  function matrixField(label:string,i:number,selector:ReactNode){
    return <MapMatrixInput variant={key} state={state} draft={data} value={draft.ids[i]}
      selector={<div className="map-field">{label}{selector}</div>}
      change={next=>{edit(prev=>({...prev,[key]:next}));warn('');}}/>;
  }
  const shapes=useMemo(()=>active&&tab==='image'?mapSources(active,definitions,results,inverse):[],
    [active,definitions,results,inverse,tab]);
  const [ids,select]=useRouteState('images',()=>request.ids.filter(id=>shapes.some(d=>d.id===id)));
  const sourceIds=useMemo(()=>new Set(shapes.map(d=>d.id)),[shapes]);
  const pairs=useMemo(()=>mappedPairs(definitions,map),[definitions,map]);
  const input=(key:string,id:string,choices:Definition[],set:(id:string)=>void)=>
    <MapObjectPicker label={key} value={id} choices={choices} names={names} change={id=>{set(id);warn('');}}
      fallback={tab==='define'?key===variant.slots[matrixIndex]?'manual':'clear':undefined}/>;
  const isLine=ids.some(id=>{const d=byId.get(id);return d?.kind==='segment'||d?.parameters.extent==='ray'||d?.tool.name==='Ray';});
  function dismiss(){cancelCheck();close();}
  function setTab(next:MapTab){cancelCheck();show(next==='compare'&&!spatial?'image':next);warn('');}
  function setMap(id:string){
    cancelCheck();
    change(id);select([]);reverse(false);warn('');
    if(tab==='compare'&&!canCompare(id))setTab('image');
  }
  const resolved=submittedDraft(draft);
  const slot=matrixSlot(resolved.variant);
  const disabled=submitting||state.pending||(tab!=='define'&&(!map||current?.status!=='valid'))||
    tab==='image'&&(!ids.length||ids.some(id=>!sourceIds.has(id)))||tab==='define'&&(
      resolved.ids.some((id,i)=>id?!byId.has(id):!(inline&&i===slot))||resolved.scalars.some(s=>!s.trim())||
      inline&&data.cells.some(s=>!s.trim()));
  function apply(){
    if(disabled)return;
    return submit(signal=>{
      if(tab==='image')return commit({kind:'image',map,ids,inverse},signal);
      return commit({kind:'relation',variant:resolved.variant.id,ids:resolved.ids,scalars:resolved.scalars,
        inline:inline?data:undefined,frame:resolved.variant.frame?frameId:undefined,conjugate:resolved.conjugate,name},signal);
    });
  }
  const confirm=tab==='define'?'创建变换':relation==='biform'?'求纤维':inverse?'创建原像':'创建像';
  const label=mapToolTitle[tool];
  return <ToolWindow title={label} tool={tool} kind={tool==='KleinCreate'?'lineGeometry':'projective'} mode={tab} close={dismiss} closeLabel={'关闭'+label}>
    <nav aria-label="射影变换操作">
      {tabs.map(([id,label])=>(id!=='compare'||spatial)&&<button key={id} aria-pressed={tab===id}
        disabled={id==='image'&&!maps.length} onClick={()=>setTab(id)}>{label}</button>)}
    </nav>
    <div className="map-body" inert={submitting}>
      <ToolRoutes tool={tool} navigate={navigate} seed={tool==='CorrespondenceCreate'&&tab==='image'?
        active&&locusMethod(active,state)?[active.id]:[]:undefined}/>
      {tab==='define'?<>
        {methods.length>1&&<div className="map-field">已知条件<ToolSelect label="确定方式" value={method}
          options={methods} change={chooseMethod}/></div>}
        {variants.length>1&&<div className="map-field">作法
          <ToolSelect label="构造方式" value={method==='line'?lineGroup(variant.id):variant.id}
            options={variants.map(v=>({value:v.id,label:v.label}))} change={id=>chooseMethod(method,id)}/>
        </div>}
        <div role="status">{methodHelp(method)?.[1]}</div>
        <ProjectiveInputs state={state} draft={draft} change={chooseDraft} input={input} renderMatrix={matrixField}
          chooseVariant={id=>chooseMethod(method,id)}/>
      </>:<>
        <div className="map-field map-active">变换{input('选择射影变换',map,maps,setMap)}</div>
        {current&&current.status!=='valid'&&<div role="alert">{current.reason}</div>}
        {tab==='image'?<>
          {current?.status==='valid'&&current.value.plane&&(current.value.projectiveMap||relation==='planarPolarity')&&
            <div role="status">仅接受载面内的对象.</div>}
          <div className="map-field">求像方向
            <ToolSelect label="求像方向" value={inverse?'inverse':'forward'}
              options={[{value:'forward',label:'正向求像'},{value:'inverse',label:'反向求原像'}]}
              change={value=>{reverse(value==='inverse');select([]);warn('');}}/>
          </div>
          <ObjectBatchPicker key={map+side} state={state} names={names} items={shapes} ids={ids} side={side}
            disabled={submitting} change={select} warn={warn}/>
          {isLine&&<div role="status">线段和射线将对整条载线求像.</div>}
        </>:<MapComparison key={map} {...props} map={map} pairs={pairs} chooseImages={()=>setTab('image')}/>}
      </>}
      {tab==='define'&&<label>名称<input aria-label="变换名称" value={name} onFocus={e=>e.currentTarget.select()} onChange={e=>{rename(e.target.value);warn('');}}/></label>}
      {error&&<div role="alert">{error}</div>}
    </div>
    {tab!=='compare'&&<footer>
      <button onClick={dismiss}>取消</button><button className="accent" disabled={disabled} onClick={apply}>{confirm}</button>
    </footer>}
  </ToolWindow>;
}
