import {useCallback,useEffect,useMemo,useState} from 'react';
import type {SessionState} from '@projective3d/document';
import {MathInput} from './MathInput';
import {useRouteState} from './ToolRoutes';
import {ToolSelect} from './ToolSelect';
import {constructionPlan,linePanelSelection,lineConstructionRequest,memberConstruction,memberMethods,
  lineConstructionTools as tools,type LineConstruction} from './lineConstructionTools';
import './lineConstructions.css';

type Props={
  state:SessionState;selectedIds:readonly string[];baseId:string;members?:readonly string[];
  active:boolean;enabled:boolean;name(id:string):string;panelId?:string;integrated?:boolean;
  create(op:string,inputs:string[],args?:string[],pin?:boolean):void;
};

const initial=tools.find(t=>t.id==='Transversals')!;
const preset=(t:LineConstruction,state:SessionState)=>t.inputs[0]==='tetrahedron'&&state.frameId?[state.frameId]:[];

// Both workspaces share the form for multi-selection and scalar parameters.
// Fixed line-space signatures still complete directly at the last click.
export function useLineConstructions({state,baseId,members,active,enabled,name,create,panelId,selectedIds,integrated}:Props){
  const [start]=useRouteState('initial',()=>panelId?linePanelSelection(panelId,selectedIds,state,integrated):{tool:initial,picks:[]});
  const [entry,choose]=useRouteState('entry',start.tool);
  const [picks,setPicks]=useRouteState<readonly string[]>('picks',start.picks);
  const [positioned,position]=useRouteState('positioned',false);
  const [edits,remember]=useRouteState<{ids:readonly string[];positioned:boolean}[]>('history',[]);
  const [method,setMethod]=useState<string>();
  const [values,setValues]=useRouteState<{op:string;args:string[]}|undefined>('args',undefined);
  const family=entry.id==='@Member'&&picks[0]?state.results.get(picks[0]):undefined;
  const methods=useMemo(()=>family?.status==='valid'&&family.value.lineFamily?memberMethods(family.value.lineFamily):[],[family]);
  const tool=useMemo(()=>entry.id==='@Member'?memberConstruction(methods.find(t=>t.id===method)??methods[0]):entry,[entry,methods,method]);
  const args=values?.op===tool.operation?values.args:tool.defaults;
  const [pin,setPin]=useState(false);
  function change(next:LineConstruction,seed:readonly string[]=preset(next,state)){
    choose(next);setMethod(undefined);setValues(undefined);setPicks(seed);position(false);setPin(false);
    remember([]);
  }
  useEffect(()=>{
    if(active&&tool.base&&!baseId)change(initial);
  },[active,baseId,tool]);
  const {slots,ids,accepted,prompt,more,acceptsLine}=useMemo(()=>active?constructionPlan(tool,state,picks,members,positioned):
    {slots:[],ids:[],accepted:[],more:false,prompt:undefined,acceptsLine:false},[active,tool,state.definitions,state.results,members,picks,positioned]);
  const request=useMemo(()=>active&&enabled&&!state.pending&&lineConstructionRequest(tool,ids,args,state,baseId),
    [active,enabled,state.pending,tool,ids,args,state.definitions,state.results,state.frameId,baseId]);
  const next=slots.find((_,i)=>!ids[i]);
  const direct=!panelId&&!tool.confirm&&!tool.fields.length;
  const hint=prompt??(next?tool.label+' · 选择'+next.label:tool.fields.length?'输入参数并创建'+tool.label:'创建'+tool.label);
  // Preserve reference equality across unrelated pointer and hover updates.
  // A changed draft invalidates the projection cache in the shared viewport.
  const draft=useMemo(()=>{
    if(!active||panelId)return;
    const op=tool.id.startsWith('LineSpan')||tool.id==='@LineSpan'||tool.id==='PencilLines'?'span':
      tool.id==='Transversals'&&accepted.some(id=>state.definitions.find(d=>d.id===id)?.kind==='lineFamily')?'intersection':
      tool.id==='Transversals'||tool.id==='@baseTransversals'?'meet':undefined;
    if(op)return {op,ids:accepted,more} as const;
  },[active,panelId,tool.id,accepted,more,state.definitions]);
  function replace(i:number,id:string){
    if(tool.id==='@Member'&&i===0){change(entry,id?[id]:[]);return;}
    if(panelId&&ids[i]!==id)remember(prev=>[...prev.slice(-63),{ids:picks,positioned}]);
    if(panelId&&!tool.overload){position(true);setPicks(ids.with(i,id));return;}
    setPicks(ids[i]?accepted.map(key=>key===ids[i]?id:key).filter(Boolean):[...accepted,id]);
  }
  function inputName(id:string){
    const r=state.results.get(id);
    return (r?.status==='valid'&&r.value.approximate?'≈ ':'')+name(id);
  }
  const accepts=useCallback((id:string)=>active&&!accepted.includes(id)&&slots.some((slot,i)=>!ids[i]&&slot.options.has(id)),
    [active,accepted,slots,ids]);
  return {active,tool,slots,ids,args,change,baseId,name,inputName,pin,setPin,replace,panelId,enabled,
    skipped:panelId&&start.picks.length<selectedIds.length?selectedIds.filter(id=>!start.picks.includes(id)):[],
    action:'construct-'+tool.id,hint,direct,accepts,acceptsLine,methods,
    chooseMethod(id:string){setMethod(id);setValues(undefined);setPicks(accepted.slice(0,1));},
    draft,
    pick(id:string){
      if(!accepts(id))return;
      if(positioned){replace(slots.findIndex((s,i)=>!ids[i]&&s.options.has(id)),id);return;}
      const next=constructionPlan(tool,state,[...accepted,id],members);
      const req=direct&&!next.more&&enabled&&!state.pending&&lineConstructionRequest(tool,next.ids,args,state,baseId);
      if(req)create(req.op,req.inputs,req.args,tool.pin&&pin);
      else setPicks(next.accepted);
    },
    back:edits.length?()=>{
      const last=edits.at(-1)!;
      setPicks(last.ids);position(last.positioned);remember(edits.slice(0,-1));
    }:accepted.length?()=>{position(false);setPicks(accepted.slice(0,-1));}:undefined,
    reset(){position(false);remember([]);setPicks(preset(tool,state));},
    setArg(i:number,value:string){setValues(prev=>({op:tool.operation,
      args:(prev?.op===tool.operation?prev.args:tool.defaults).map((s,j)=>i===j?value:s)}));},
    ready:!!request,
    submit(){if(request)create(request.op,request.inputs,request.args,tool.pin&&pin);}
  };
}

type Drawing=ReturnType<typeof useLineConstructions>;
export function LineConstructionControls({direct,tool,pin,setPin,submit,ready}:Drawing){
  if(!direct)return null;
  return <>
    {tool.pin&&<label className="line-pin-base"><input type="checkbox" checked={pin} onChange={e=>setPin(e.target.checked)}/>设为基准线丛</label>}
    {ready&&<button type="button" aria-label="创建" onClick={submit}>创建</button>}
  </>;
}

export function LineConstructionForm({drawing,embedded=false}:{drawing:Drawing;embedded?:boolean}){
  const {tool,slots,ids,args,replace,setArg,ready,submit}=drawing;
  return <div className="line-constructions">
    {drawing.methods.length>1&&<div className="map-field">提取方式
      <ToolSelect label="提取方式" value={tool.operation} change={drawing.chooseMethod}
        options={drawing.methods.map(t=>({value:t.id,label:t.label}))}/>
    </div>}
    {slots.map(({label,options},i)=>{
      const available=[...options].filter(id=>ids[i]===id||!ids.includes(id));
      const empty=ids[i]?'移除此项':!available.length?'暂无可选对象':ready?'继续选择 (可选)':'选择对象';
      return <div className="map-field construction-slot" key={i}>
        {label}
        <ToolSelect label={label} value={ids[i]} change={value=>replace(i,value)}
          pick={drawing.panelId&&drawing.enabled?id=>available.includes(id)?()=>replace(i,id):undefined:undefined}
          pickFilled={!!ids[i]} options={[
          {value:'',label:empty,disabled:!ids[i]},
          ...available.map(id=>({value:id,label:drawing.inputName(id),formula:true}))
        ]}/>
      </div>;
    })}
    {!!tool.fields.length&&<div className="construction-scalars" onKeyDown={e=>{if(e.key!=='Escape')e.stopPropagation();}}>
      {tool.fields.map((label,i)=><label key={tool.operation+i}>{label}
        <MathInput label={label} value={args[i]} onChange={value=>setArg(i,value)} onEnter={submit}/>
      </label>)}
    </div>}
    {embedded&&<button type="button" className="accent" disabled={!ready} onClick={submit}>创建</button>}
  </div>;
}

export function LineConstructions(drawing:Drawing){
  if(!drawing.active||drawing.direct)return null;
  return <LineConstructionForm drawing={drawing} embedded/>;
}
