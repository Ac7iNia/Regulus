import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {kindNames} from '@projective3d/basic';
import type {ConstructionDefinition as Definition,DetachReply,DetachSlotReply,EvaluationReply} from '@projective3d/contracts';
import type {DrawingClip,PasteBinding,PersonalTool,SessionState} from '@projective3d/document';
import {Icon} from './Icon';
import './PasteBindings.css';

type Props={
  clip:DrawingClip;roots:readonly Definition[];state:SessionState;tools:readonly PersonalTool[];
  selected?:Definition;names:ReadonlyMap<string,string>;
  onCancel():void;onPick():void;onPaste(bindings?:ReadonlyMap<string,PasteBinding>):void;
};
type Frozen={values:Map<string,PasteBinding>;errors:Map<string,string>};

// The source may already have been closed. Replay its immutable definitions
// in isolation and ask the regular exact detach verifier for literals.
function freeze(clip:DrawingClip,roots:readonly Definition[],tools:readonly PersonalTool[],signal:AbortSignal){
  const worker=new Worker(new URL('./math.worker.ts',import.meta.url),{type:'module'});
  return new Promise<Frozen>((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    worker.onerror=e=>{e.preventDefault();reject(new Error('精确计算失败'));};
    const values=new Map<string,PasteBinding>(),errors=new Map<string,string>();
    const slots=new Map<string,{detachSlot:string;slot:number}>();
    for(const d of clip.records)d.inputs.forEach((id,slot)=>{
      if(!d.parameters.inputMembers?.[slot])slots.set(id,{detachSlot:d.id,slot});
    });
    const pending=new Map<string,string>();
    worker.onmessage=({data}:MessageEvent<EvaluationReply|DetachReply|DetachSlotReply|{ready:true}>)=>{
      if('ready' in data)return;
      if('results' in data){
        if(data.error){reject(new Error(data.error));return;}
        const results=new Map(data.results);
        for(const root of roots){
          const slot=slots.get(root.id),anchorId=crypto.randomUUID();
          if(slot){
            pending.set(anchorId,root.id);
            worker.postMessage({...slot,anchorId,revision:1});
          }else if(root.inputs.length)worker.postMessage({detach:root.id,revision:1});
          else{
            // An already independent frame may only occur via implicit slots.
            const result=results.get(root.id);
            if(root.tool.name.startsWith('Fixed')&&result?.status==='valid'&&!result.value.approximate&&
              (!result.value.precision||result.value.precision.tier==='exact'))
              values.set(root.id,{anchor:{...root,id:anchorId,name:'$'+anchorId,internal:true,appearance:{visible:false}}});
            else errors.set(root.id,'此输入没有可冻结的精确表示');
          }
        }
      }else if('detachSlot' in data){
        const id=pending.get(data.anchorId)!;
        if('error' in data)errors.set(id,data.error);
        else values.set(id,{anchor:data.anchor});
      }else if('error' in data)errors.set(data.detach,data.error);
      else{
        const {kind,parameters,tool}=data.definition,id=crypto.randomUUID();
        values.set(data.detach,{anchor:{id,name:'$'+id,kind,parameters,tool,internal:true,inputs:[],appearance:{visible:false}}});
      }
      if(values.size+errors.size===roots.length)resolve({values,errors});
    };
    // Prepare only the selected snapshots and the consumers needed to
    // address their input slots. Unrelated branches can carry large meshes.
    const byId=new Map(clip.records.map(d=>[d.id,d]));
    const needed=new Set(roots.map(d=>slots.get(d.id)?.detachSlot??d.id));
    for(const id of needed)for(const input of byId.get(id)!.inputs)needed.add(input);
    for(const install of tools)worker.postMessage({install});
    worker.postMessage({revision:1,definitions:clip.records.filter(d=>needed.has(d.id)),imports:clip.imports});
  }).finally(()=>worker.terminate());
}

export function PasteBindings({clip,roots,state,names,tools,selected,onPick,onPaste,onCancel}:Props){
  const dialog=useRef<HTMLDialogElement>(null),controller=useRef<AbortController|undefined>(undefined);
  const [index,setIndex]=useState(0),[picking,pick]=useState(false),[busy,setBusy]=useState(false);
  const [bindings,change]=useState(new Map<string,PasteBinding>());
  const [errors,report]=useState(new Map<string,string>()),[error,setError]=useState('');
  const root=roots[index],binding=bindings.get(root.id);
  const label=(d:Definition)=>d.name||kindNames[d.kind];
  const labels=useMemo(()=>new Map(state.definitions.map(d=>[d.id,names.get(d.id)??label(d)])),[names,state.definitions]);
  const targets=useMemo(()=>state.definitions.filter(d=>!d.internal&&d.kind===root.kind),[state.definitions,root.kind]);
  const valid=(id:string)=>state.results.get(id)?.status==='valid';
  function assign(target?:string){
    const next=new Map(bindings);
    if(target)next.set(root.id,{target});else next.delete(root.id);
    const remaining=new Map(errors);remaining.delete(root.id);
    report(remaining);change(next);setError('');
  }
  useEffect(()=>()=>controller.current?.abort(),[]);
  useLayoutEffect(()=>{
    if(picking){
      const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();pick(false);}};
      window.addEventListener('keydown',escape);
      return ()=>window.removeEventListener('keydown',escape);
    }
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[picking]);
  useEffect(()=>{
    if(!picking||!selected)return;
    pick(false);
    if(selected.kind!==root.kind||selected.internal||!valid(selected.id))setError('请选择有效的'+kindNames[root.kind]);
    else assign(selected.id);
  },[picking,selected]);
  async function freezeAvailable(list:readonly Definition[]){
    const current=controller.current=new AbortController();
    setBusy(true);setError('');
    try{
      const result=await freeze(clip,list,tools,current.signal);
      if(current.signal.aborted)return;
      const next=new Map(bindings),messages=new Map(errors);
      for(const [id,value] of result.values){next.set(id,value);messages.delete(id);}
      for(const [id,message] of result.errors)messages.set(id,message);
      change(next);report(messages);
    }catch(e){if(!current.signal.aborted)setError(e instanceof Error?e.message:'精确冻结失败');}
    finally{if(!current.signal.aborted)setBusy(false);}
  }
  function submit(){
    try{
      for(const value of bindings.values())if('target' in value&&(state.pending||!valid(value.target)))
        throw new Error('请确认目标输入仍然有效');
      onPaste(bindings.size?bindings:undefined);
    }catch(e){setError(e instanceof Error?e.message:'粘贴失败');}
  }
  const remaining=roots.filter(d=>!bindings.has(d.id));
  return <>
    {picking&&<div className="paste-pick popup" role="status">
      请选择{label(root)}的目标{kindNames[root.kind]}
      <button className="subtle" onClick={()=>pick(false)}>返回</button>
    </div>}
    <dialog ref={dialog} aria-label="重新选择根输入" aria-modal="true" className="options-dialog paste-bindings"
      onCancel={e=>{e.preventDefault();onCancel();}}>
      <div className="options-heading">
        <strong><Icon name="rebind"/>重新选择根输入</strong>
        <button className="icon-button" aria-label="关闭粘贴" onClick={onCancel}><Icon name="close"/></button>
      </div>
      <div className="paste-roots">
        {roots.map((d,i)=>{
          const item=bindings.get(d.id);
          return <button key={d.id} aria-pressed={index===i} onClick={()=>setIndex(i)} disabled={busy}>
            <span>{label(d)}</span><span>{kindNames[d.kind]}</span>
            <span>{!item?'保留原输入':'target' in item?labels.get(item.target)??'目标不可用':'已冻结常量'}</span>
            {errors.has(d.id)&&<small>{errors.get(d.id)}</small>}
          </button>;
        })}
      </div>
      <div className="paste-choice">
        <select aria-label={'替换 '+label(root)} disabled={busy}
          value={binding?'target' in binding?'id:'+binding.target:'frozen':''}
          onChange={e=>assign(e.target.value.slice(3))}>
          <option value="">保留原输入</option>
          {binding&&'anchor' in binding&&<option value="frozen" disabled>已冻结常量</option>}
          {targets.map(d=><option key={d.id} value={'id:'+d.id} disabled={!valid(d.id)}>{names.get(d.id)??label(d)}</option>)}
        </select>
        <button className="subtle" disabled={busy} onClick={()=>{onPick();pick(true);}}><Icon name="focus"/>点选</button>
        <button className="subtle" disabled={busy} onClick={()=>void freezeAvailable([root])}>精确冻结</button>
      </div>
      {error&&<div className="paste-error" role="alert">{error}</div>}
      <div className="paste-actions">
        <button disabled={busy||!remaining.length} onClick={()=>void freezeAvailable(remaining)}>
          {busy?'正在冻结':'精确冻结可用输入'}
        </button>
        <button className="subtle" onClick={onCancel}>取消</button>
        <button className="accent" disabled={busy} onClick={submit}>{bindings.size?'粘贴':'直接粘贴'}</button>
      </div>
    </dialog>
  </>;
}
