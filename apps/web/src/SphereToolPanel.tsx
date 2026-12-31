import {useMemo,useRef,useState} from 'react';
import {kindNames} from '@projective3d/basic';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {Formula} from './Formula';
import {sphereConstraintCandidate,variableSphereTool} from './sphereToolInputs';
import {descriptor,toolCandidates} from './toolkit';
import {ToolSelect,type ToolOption} from './ToolSelect';
import {ToolWindow} from './ToolWindow';
import type {viewTool} from './viewTool';
import {WorkspaceDraftControls} from './WorkspaceSnap';
import {MathInput,type MathInputHandle} from './MathInput';
import {acceptsRole,constructionMethods,methodAccepts,methodRole,methodSeed,methodTarget} from './constructionMethods';

type Props={
  tool:ReturnType<typeof viewTool>;state:SessionState;names:ReadonlyMap<string,string>;disabled:boolean;
};

type Form={ids:string[];scalar:string;notice?:string};
export function ConstructionMethodPanel({tool,state,names,disabled}:Props){
  const {active,slot}=tool;
  const absolute=active==='@AbsoluteElements',family=active==='@SphereFamilies';
  const title=absolute?'无穷远与绝对元素':family?'球族构造与运算':'约束球族';
  const methods=constructionMethods(active)!;
  const [method,setMethod]=useState(()=>methods.find(m=>m.id===slot.initialMethod)??methods[0]);
  const drafts=useRef(new Map<string,Form>()),scalar=useRef<MathInputHandle>(null);
  const busy=disabled||state.pending||!!state.error;
  const inputsFor=(ids:readonly string[])=>ids.flatMap(id=>state.definitions.find(d=>d.id===id)??[]);
  function initial(m:typeof method,ids:readonly string[],edited=false):Form{
    return {...methodSeed(m,ids,state.definitions,state.results,edited),scalar:m.id==='CircularPoint'?'':'1'};
  }
  const [form,setForm]=useState(()=>initial(method,slot.preselected));
  const lastEdited=useRef<readonly string[]|undefined>(undefined);
  const {ids}=form;
  const inputs=inputsFor(ids);
  const candidates=state.definitions.filter(d=>methodAccepts(method.id,d,state.results.get(d.id)));
  const valid=inputs.length===ids.length&&inputs.every((d,i)=>candidates.includes(d)&&acceptsRole(method.id,i,d,inputs));
  const target=valid&&methodTarget(method,inputs);
  const full=ids.length>=method.max||method.id==='CircularPoint'&&!!target;
  function change(i:number,value:string){
    const next=ids.slice();
    next.splice(i,1,...value?[value]:[]);
    lastEdited.current=next;
    setForm({...form,ids:next,notice:undefined});
  }
  function switchTo(value:string){
    const m=methods.find(v=>v.id===value)!;
    if(active)slot.recentMethods.set(active,m.id);
    drafts.current.set(method.id,form);
    setForm(drafts.current.get(m.id)??initial(m,lastEdited.current??slot.preselected,lastEdited.current!==undefined));
    setMethod(m);
  }
  function submit(){
    if(target&&!busy){
      if(active)slot.recentMethods.set(active,method.id);
      tool.commitMethod(method.id,ids,scalar.current?.getValue()??form.scalar);
    }
  }
  return <ToolWindow kind={absolute?'projective':'sphereGeometry'} tool={absolute?'AbsoluteConic':family?'SphereSeries':'TangentSpheres'}
    title={title} className="sphere-tool" close={()=>tool.choose(null)}>
    <div className="map-body">
      <div className="map-field">作法
        <ToolSelect label="作法" value={method.id} change={switchTo}
          options={methods.map(m=>({value:m.id,label:m.label,group:m.group}))}/>
      </div>
      <div>{method.id==='free'&&target?'可创建'+descriptor(target)!.label+(full?'.':', 或继续选择生成对象.')+' '+descriptor(target)!.description:method.hint}</div>
      {(!valid||form.notice||ids.length>method.max)&&<div role="status">{!valid?'输入已失效, 请移除或替换':
        ids.length>method.max?'最多选择 '+method.max+' 项, 请移除多余对象.':form.notice}</div>}
      {(full?ids:[...ids,'']).map((id,i)=>{
        const label=methodRole(method.id,i);
        const choices=candidates.filter(d=>(id===d.id||!ids.includes(d.id))&&acceptsRole(method.id,i,d,inputs));
        const options:ToolOption[]=choices.map(d=>{
          const result=state.results.get(d.id),label=names.get(d.id)??d.name;
          return {value:d.id,label,keywords:d.name+' '+kindNames[d.kind],
            content:<>{result?.status==='valid'&&result.value.approximate?'≈ ':null}<Formula>{label}</Formula></>};
        });
        if(id)options.unshift({value:'',label:'移除此项'});
        return <div className="map-field" key={method.id+i}>{label}
          <ToolSelect label={label} value={id} disabled={busy} options={options} change={v=>change(i,v)}
            pick={key=>choices.some(d=>d.id===key)?()=>change(i,key):undefined}
            placeholder={id?'输入已失效':ids.length>=method.min?'继续选择 (可选)':'选择对象'}/>
        </div>;
      })}
      {method.id==='CircularPoint'&&<div className="map-field">分支<ToolSelect label="虚圆点分支" value={form.scalar}
        options={[{value:'',label:'两个交点'},...descriptor('CircularPoint')!.branches!.map((label,i)=>({label,value:String(i+1)}))]}
        change={value=>setForm({...form,scalar:value})}/></div>}
      {method.scalar&&<label>{method.scalar}<MathInput key={method.id} ref={scalar} label={method.scalar} value={form.scalar}
        onChange={value=>setForm(f=>({...f,scalar:value}))} onEnter={submit} disabled={busy}/></label>}
    </div>
    <footer>
      {!!ids.length&&<button type="button" onClick={()=>change(ids.length-1,'')}>退一步</button>}
      <button type="button" className="accent" disabled={busy||!target||!!method.scalar&&!form.scalar.trim()} onClick={submit}>创建</button>
    </footer>
  </ToolWindow>;
}

export function SphereToolPanel({tool,state,names,disabled}:Props){
  const {active,draft,controls,picked}=tool;
  function option(d:ConstructionDefinition):ToolOption{
    const r=state.results.get(d.id),label=names.get(d.id)??d.name;
    return {value:d.id,label,keywords:d.name+' '+kindNames[d.kind],content:<>{r?.status==='valid'&&r.value.approximate?'≈ ':null}<Formula>{label}</Formula></>};
  }
  const candidates=useMemo(()=>active?state.definitions.filter(d=>sphereConstraintCandidate(active,d,state.results.get(d.id))).map(option):[],
    [active,state.definitions,state.results,names]);
  if(!variableSphereTool(active))return null;
  const available=candidates.filter(o=>!picked.includes(o.value));
  const full=!toolCandidates(active).some(t=>t.inputs.length>picked.length);
  const busy=disabled||state.pending||!!state.error;
  const {finish,...actions}=controls;
  return <ToolWindow kind="sphereGeometry" tool={active} title={descriptor(active)!.label} className="sphere-tool" close={()=>tool.choose(null)}>
    <div className="map-body">
      <div className="map-groups"><WorkspaceDraftControls {...actions}/></div>
      {draft.anchor&&<div role="status">{tool.prompt}</div>}
      {(full?draft.inputs:[...draft.inputs,undefined]).map((input,i)=>{
        const label='约束对象 '+(i+1);
        return <div key={i} className="map-field">{label}
          <ToolSelect label={label} value={input?.id??''} disabled={busy}
            options={input?[{value:'',label:'移除此项'},option(input),...available]:available}
            targetOnly pick={key=>available.some(d=>d.value===key)?()=>tool.changeSphereConstraint(i,key):undefined}
            placeholder={picked.length?'继续选择 (可选)':'选择对象'}
            change={value=>tool.changeSphereConstraint(i,value)}/>
        </div>;
      })}
    </div>
    <footer><button type="button" className="accent" disabled={busy||!finish} onClick={finish}>创建</button></footer>
  </ToolWindow>;
}
