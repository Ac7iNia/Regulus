import {useMemo,useState} from 'react';
import type {ConstructionDefinition,ObjectKind} from '@projective3d/contracts';
import type {ConstructionRegistry} from '@projective3d/library';
import {kindNames} from '@projective3d/basic';
import {objectTypeName,type ObjectResults} from './objectTypes';
import {inputCandidates,rewireInputs,type RewireRequest} from './workspaceRewire';
import {Formula,MathText} from './Formula';
import './workspaceDependencies.css';

type Edit={definitions:readonly ConstructionDefinition[];source:ConstructionDefinition;rewire(request:RewireRequest):void;done():void};
export type RewireProps={registry?:ConstructionRegistry;rewire?(request:RewireRequest):void};
type InputProps=RewireProps&Pick<Edit,'definitions'|'source'>&{
  name(d:ConstructionDefinition):string;results?:ObjectResults;dragging:boolean;
  detachSlot(id:string,slot:number):void;freezeSlot?(slot:number):(()=>void)|undefined;close():void;
};

export function DependencyInputs({definitions,source,name,results,registry,rewire,dragging,detachSlot,freezeSlot,close}:InputProps){
  const [editing,edit]=useState<string>();
  const groups=useMemo(()=>{
    const byId=new Map(definitions.map(d=>[d.id,d]));
    const grouped=new Map<string,{input:ConstructionDefinition;slots:number[]}>();
    source.inputs.forEach((id,i)=>{
      const input=byId.get(id);
      if(!input)return;
      if(!grouped.has(id))grouped.set(id,{input,slots:[]});
      grouped.get(id)!.slots.push(i+1);
    });
    return grouped;
  },[definitions,source]);
  if(!groups.size)return null;
  const policy=registry&&rewire?rewireInputs(source,registry):undefined;
  return <fieldset>
    <legend>部分解除</legend>
    {source.inputs.map((id,i)=>{
      const group=groups.get(id);
      if(!group)return null;
      const {input,slots}=group,freeze=freezeSlot?.(i),member=source.parameters.inputMembers?.[i];
      // Match rewireDefinition: only a frozen slot can use expression input kinds.
      const allowed=input.internal&&registry&&rewire?rewireInputs(source,registry,true):policy;
      const open=editing===id;
      return <div key={i}>
        <div className="dependency-slot">
          <div className="detach-action">
            <span>输入 {i+1} {input.internal?<MathText>{name(input)}</MathText>:
              <Formula>{name(input)+(member?'.'+member:'')}</Formula>}</span>
            {!input.internal&&<button className="card-link" type="button" disabled={dragging} onClick={()=>{
              close();
              if(freeze)freeze();else detachSlot(source.id,i);
            }}>{freeze?'冻结数值':'解除'}</button>}
          </div>
          {i===slots[0]-1&&allowed&&'kinds' in allowed&&<button className="card-link" type="button"
            disabled={dragging} aria-label={'改接输入 '+slots.join(', ')+' '+name(input)}
            aria-expanded={open} onClick={()=>edit(open?undefined:id)}>改接</button>}
        </div>
        {open&&i===slots[0]-1&&allowed&&'kinds' in allowed&&rewire&&!dragging&&
          <RewireForm definitions={definitions} source={source} slots={slots} name={name}
            type={d=>objectTypeName(d,results?.get(d.id))} kinds={allowed.kinds}
            rewire={request=>{rewire(request);close();}} done={()=>edit(undefined)}/>}
      </div>;
    })}
    {policy&&'reason' in policy&&![...groups.values()].some(g=>g.input.internal)&&
      <div className="detach-reason">{policy.reason}</div>}
  </fieldset>;
}

export function RewireForm({definitions,source,rewire,done,slots,kinds,name,type=objectTypeName}:Edit&{
  slots:readonly number[];kinds:readonly ObjectKind[];name(d:ConstructionDefinition):string;
  type?(d:ConstructionDefinition):string;
}){
  const [slot,setSlot]=useState(slots[0]-1),[target,setTarget]=useState(''),[error,setError]=useState('');
  const kind=kinds[slot];
  const candidates=useMemo(()=>inputCandidates(definitions,source,kind,slot),[definitions,source,kind,slot]);
  const valid=candidates.some(d=>d.id===target);
  return <form aria-label="改接构造输入" className="dependency-rewire"
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();done();}}}
    onSubmit={e=>{
      e.preventDefault();
      if(!valid)return;
      try{rewire({source,slot,target});done();}
      catch(reason){setError(reason instanceof Error?reason.message:'无法改接输入');}
    }}>
    {slots.length>1&&<select aria-label="改接位置" value={slot} onChange={e=>{
      setSlot(Number(e.target.value));setTarget('');setError('');
    }}>{slots.map(n=><option key={n} value={n-1}>输入 {n}</option>)}</select>}
    <select autoFocus aria-label={'新输入 '+(slot+1)} value={valid?target:''} disabled={!candidates.length}
      onChange={e=>{setTarget(e.target.value);setError('');}}>
      <option value="">{candidates.length?'选择'+kindNames[kind]:'没有可替换的输入'}</option>
      {candidates.map(d=><option key={d.id} value={d.id}>{name(d)} | {type(d)}</option>)}
    </select>
    {error&&<p role="alert">{error}</p>}
    <div>
      <button type="button" className="subtle" onClick={done}>取消</button>
      <button className="accent" disabled={!valid}>改接</button>
    </div>
  </form>;
}
