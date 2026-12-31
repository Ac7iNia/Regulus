import {FieldLabel,PropDrawer} from './PropertyPrimitives';
import {Formula,MathText} from './Formula';
import {useLayoutEffect,useRef,useState} from 'react';
import type {ConstructionDefinition,MatrixValue} from '@projective3d/contracts';
import {nativePartKey} from '@projective3d/contracts';
import {formulaText,matrixCells} from '@projective3d/basic';
import {MathInput,type MathInputHandle} from './MathInput';
import {Icon} from './Icon';
import {MatrixEditor,MatrixTable} from './MatrixEditor';
import {nameSuggestion} from './nameSuggestions';

export function RenameObject({definition:d,definitions,names,disabled,onRename,close}:{
  definitions?:readonly ConstructionDefinition[];names?:ReadonlyMap<string,string>;
  definition:ConstructionDefinition|Pick<ConstructionDefinition,'name'|'id'>;disabled:boolean;onRename(id:string,name:string):void;close():void;
}){
  const form=useRef<HTMLFormElement>(null),finished=useRef(false);
  const [draft,setDraft]=useState(d.name);
  const candidate=definitions&&'tool' in d&&nameSuggestion(draft,d,definitions,names);
  const automatic='tool' in d&&!!nativePartKey(d);
  function cancel(){
    if(finished.current)return;
    finished.current=true;
    close();
  }
  function commit(){
    const node=form.current;
    if(!node||finished.current||disabled)return;
    if(!automatic&&!node.querySelector('input')?.value.trim())cancel();
    else node.requestSubmit();
  }
  // Commit before a new selection unmounts this row, even on a canvas click.
  useLayoutEffect(()=>{
    function outside(e:PointerEvent){
      if(form.current&&!form.current.contains(e.target as Node))commit();
    }
    document.addEventListener('pointerdown',outside,true);
    return ()=>document.removeEventListener('pointerdown',outside,true);
  });
  return <form ref={form} className="card-rename" onBlur={e=>{
    // StrictMode closes and reopens the dialog during effect replay. Closing
    // restores focus outside the form, but is not a request to submit.
    if(e.currentTarget.closest('dialog:not([open])'))return;
    if(!e.currentTarget.contains(e.relatedTarget))commit();
  }} onSubmit={event=>{
    event.preventDefault();
    if(finished.current)return;
    const name=String(new FormData(event.currentTarget).get('name')).trim();
    if(disabled)return;
    try{if(name!==d.name||automatic&&!name)onRename(d.id,name);}
    catch(reason){
      const input=event.currentTarget.querySelector('input')!;
      input.setCustomValidity(reason instanceof Error?reason.message:'请检查名称');
      input.reportValidity();input.select();
      return;
    }
    cancel();
  }} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}}}>
    <input name="name" aria-label="对象名称" autoFocus onFocus={e=>e.target.select()} defaultValue={d.name}
      required={!automatic} pattern={automatic?undefined:'.*\\S.*'} disabled={disabled}
      placeholder={automatic?'留空恢复自动名称':undefined} title={automatic?'留空恢复自动名称':undefined}
      onInput={e=>{e.currentTarget.setCustomValidity('');setDraft(e.currentTarget.value);}}/>
    {candidate&&<button type="button" className="name-suggestion" title={'改为 '+candidate.label} aria-label={'改为 '+candidate.label}
      disabled={disabled} onClick={()=>{
        const input=form.current!.querySelector('input')!;
        input.value=candidate.name;
        input.setCustomValidity('');
        commit();
      }}><Formula>{candidate.label}</Formula></button>}
    <button aria-label="确认重命名" title="确认重命名" disabled={disabled}><Icon name="check" size={16}/></button>
    <button type="button" aria-label="取消重命名" title="取消" onClick={cancel}><Icon name="close" size={16}/></button>
  </form>;
}

export function LabelRename({x,y,definition,definitions,names,disabled,onRename,close}:Parameters<typeof RenameObject>[0]&{x:number;y:number}){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const el=ref.current!;
    el.showModal();
    el.style.left=Math.max(4,Math.min(x-12,innerWidth-el.offsetWidth-4))+'px';
    el.style.top=Math.max(4,Math.min(y-16,innerHeight-el.offsetHeight-4))+'px';
    el.querySelector('input')?.select();
    return ()=>el.close();
  },[x,y]);
  return <dialog className="label-rename" aria-label={'重命名 '+definition.name} aria-modal="true" ref={ref}
    onCancel={close}>
    <RenameObject definition={definition} definitions={definitions} names={names} disabled={disabled} onRename={onRename} close={close}/>
  </dialog>;
}

export function ParameterFields({tool,labels,values,disabled,onApply}:{
  tool:string;labels:readonly string[];values:readonly string[];disabled:boolean;onApply(values:string[]):void;
}){
  const [draft,setDraft]=useState<readonly string[]>(values);
  const [error,setError]=useState('');
  const [revision,resetFields]=useState(0);
  const fields=useRef<Array<MathInputHandle|null>>([]);
  const original=useRef<Array<string|undefined>>([]);
  const form=useRef<HTMLFormElement>(null);
  const equationCount=/^(?:Fixed)?(?:Bary)?Implicit/.test(tool)||tool==='FixedSystem'?labels.length:
    /^(?:Curve|Surface)$/.test(tool)?3:
    /^(?:Fixed)?(?:Bary|Homogeneous)(?:Curve|Surface)(?:Points)?$/.test(tool)?4:
    /^Fixed(?:Line|Curve|Cubic|Surface)Section$/.test(tool)?5:0;
  const equation=(i:number)=>i<equationCount;
  const changed=draft.some((s,i)=>s!==(values[i]??''));
  const point=tool==='Point',slider=tool==='Slider';
  const compact=labels.length>1&&labels.every((k,i)=>k.length<=3&&!equation(i))&&values.every(s=>s.length<=12);
  const read=(form:HTMLFormElement)=>{
    const data=new FormData(form);
    return labels.map((_,i)=>equation(i)?draft[i]??'':String(data.get('v'+i)??'').trim());
  };
  const editor=<form ref={form} className="parameter-fields" onChange={e=>{
    if((e.target as Element).closest('.math-input'))return;
    setDraft(read(e.currentTarget));setError('');
  }} onReset={()=>{setDraft(values);setError('');original.current=[];resetFields(n=>n+1);}} onSubmit={event=>{
    event.preventDefault();
    if(!changed||disabled)return;
    const next=read(event.currentTarget);
    if(slider&&!next[2])next.pop();
    try{onApply(next.map((s,i)=>{
      if(!equation(i)||s===values[i])return s;
      if(!s.trim())throw new Error('请输入'+labels[i]);
      return formulaText(s,false);
    }));}
    catch(reason){setError(reason instanceof Error?reason.message:'请检查参数');}
  }}>
    <div className={compact?'coordinate-fields':'parameter-rows'}>
      {labels.map((label,i)=><label key={i}><span><FieldLabel text={label}/></span>
        {equation(i)?<div key={revision} onFocusCapture={()=>{
          // MathLive serializes powers and spacing on blur even without edits.
          original.current[i]??=fields.current[i]?.getValue();
        }} onKeyDownCapture={e=>{
          if(e.key==='Escape'&&!e.nativeEvent.isComposing&&!e.defaultPrevented&&changed&&(e.target as {mode?:string}).mode!=='latex'){
            // Flush MathLive's blur event before restoring the source.
            e.preventDefault();e.stopPropagation();(e.target as HTMLElement).blur();form.current?.reset();
          }
        }}>
          <MathInput label={'修改 '+label} ref={field=>{fields.current[i]=field;}} value={draft[i]??''}
            disabled={disabled} onEnter={()=>form.current?.requestSubmit()} onChange={text=>{
              setDraft(old=>labels.map((_,j)=>i===j?(text===original.current[i]?values[i]:text):old[j]));
              setError('');
            }}/>
        </div>:<span className="formula-editor">
        <input aria-label={point?'坐标 '+label:tool.startsWith('PointOn')?'路径参数 '+i:'修改 '+label}
          name={'v'+i} defaultValue={values[i]??''} placeholder={slider&&i===2?'自动':undefined}
          required={!(slider&&i===2)} disabled={disabled} autoComplete="off" spellCheck={false}/>
        {draft[i]&&<span aria-hidden="true"><Formula>{draft[i]}</Formula></span>}
        </span>}
      </label>)}
    </div>
    {error&&<div role="alert" className="object-state invalid"><MathText>{error}</MathText></div>}
    {changed&&<div className="field-actions">
      <button type="reset" disabled={disabled}>取消</button>
      <button className="accent" disabled={disabled}><Icon name="check" size={15}/>{point?'应用坐标':'应用参数'}</button>
    </div>}
  </form>;
  return slider?<PropDrawer name="detail:slider-range" title="范围与步长">{editor}</PropDrawer>:editor;
}

export function CardMatrix({matrix,shape,formulas,disabled,onApply}:{
  matrix?:MatrixValue;shape?:readonly [number,number];formulas?:string[];disabled:boolean;onApply(rows:string[]):void;
}){
  const [editing,setEditing]=useState(false);
  const cells=shape&&formulas&&!matrix?.sparse&&shape[0]*shape[1]*2===formulas.length&&matrixCells(shape,formulas);
  return <>
    {cells&&(editing||!matrix)?<MatrixEditor initial={cells} disabled={disabled} onApply={onApply}/>:matrix&&<MatrixTable matrix={matrix}/>}
    {cells&&matrix&&<button className="card-link" type="button" disabled={disabled} onClick={()=>setEditing(!editing)}>
      <Icon name={editing?'close':'edit'} size={15}/>{editing?'取消编辑':'编辑矩阵'}
    </button>}
  </>;
}
