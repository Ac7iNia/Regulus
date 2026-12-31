import {useLayoutEffect,useRef,useState} from 'react';
import {Icon} from './Icon';
import {builtInPresets,capturePreset,editPresets,maxName,presetKey,readPresets,type PresetLayout,type WorkspacePreset} from './workspacePresets';
import './layoutPresets.css';

type Edit={kind:'rename'|'replace'|'remove';index:number};
type Props={current:PresetLayout;apply(preset:WorkspacePreset):void;close():void};

function load(){
  try{return {list:readPresets(localStorage.getItem(presetKey)),warning:''};}
  catch{return {list:[],warning:'无法读取本机工作区预设'};}
}

export function LayoutPresets({current,apply,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null),field=useRef<HTMLInputElement>(null);
  const [{list,warning},setLibrary]=useState(load);
  const [edit,setEdit]=useState<Edit>(),[name,setName]=useState(''),[error,setError]=useState('');
  const selected=edit&&list[edit.index];
  const confirming=edit&&edit.kind!=='rename';
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();return()=>el.close();
  },[]);
  useLayoutEffect(()=>{
    if(edit?.kind==='rename'){field.current?.focus();field.current?.select();}
  },[edit]);
  function begin(action?:Edit){
    setError('');setName(action?.kind==='rename'?list[action.index].name:'');setEdit(action);
  }
  function save(){
    try{
      const entry=edit?.kind==='remove'?undefined:edit?.kind==='rename'?{...selected!,name}:
        capturePreset(selected?.name??name,current);
      const next=editPresets(list,edit?.index??list.length,entry);
      // Do not overwrite an edit made in another tab while this dialog was open.
      const latest=load();
      if(latest.warning||JSON.stringify(latest.list)!==JSON.stringify(list)){
        setLibrary(latest);begin();setError('本机预设已变化, 请重新选择');return;
      }
      localStorage.setItem(presetKey,JSON.stringify(next));
      setLibrary({list:next,warning:''});begin();
    }catch(e){setError(e instanceof Error&&!(e instanceof DOMException)?e.message:'无法保存本机预设');}
  }
  const submit=edit?.kind==='remove'?'确认删除':edit?.kind==='replace'?'确认更新':edit?'确认改名':'保存当前布局';
  return <dialog className="layout-presets" ref={dialog} aria-label="工作区预设" aria-modal="true"
    onCancel={e=>{if(edit){e.preventDefault();begin();}else close();}}>
    <header><strong>工作区预设</strong>
      <button className="icon-button" aria-label="关闭" onClick={close}><Icon name="close"/></button>
    </header>
    <div className="preset-defaults">
      {builtInPresets.map((preset,i)=><button key={preset.name} disabled={!!edit} onClick={()=>apply(preset)}>
        <Icon name={i===0?'cube':i===1?'splitColumns':'formula'} size={17}/>{preset.name}
      </button>)}
    </div>
    {list.length>0&&<div className="preset-list" role="group" aria-label="本机预设">
      {list.map((item,index)=><div key={item.name} data-editing={index===edit?.index||undefined}>
        <button className="menu-item" title={'套用 '+item.name} disabled={!!edit} onClick={()=>apply(item)}>
          <Icon name={item.layout.dockTree?'dockView':item.layout.arrangement==='tabs'?'tabs':'floatWindow'} size={16}/>
          <span>{item.name}</span>
        </button>
        {([['rename','重命名','edit'],['replace','用当前布局更新','save'],['remove','删除','trash']] as const).map(([kind,label,icon])=>
          <button className="icon-button" title={label} key={kind} aria-label={label+' '+item.name}
            onClick={()=>begin({kind,index})}><Icon name={icon} size={16}/></button>)}
      </div>)}
    </div>}
    {warning||error?<div role="alert">{warning||error}</div>:null}
    {!warning&&<form onSubmit={e=>{e.preventDefault();save();}}>
      {confirming?<span>{edit.kind==='remove'?'删除':'用当前布局更新'} "{selected?.name}"?</span>:
        <input ref={field} value={name} maxLength={maxName} placeholder={edit?'新名称':'预设名称'} aria-label="预设名称"
          onChange={e=>{setName(e.target.value);setError('');}}/>}
      {edit&&<button className="subtle" type="button" onClick={()=>begin()}>取消</button>}
      <button className={edit?.kind==='remove'?'danger':'accent'} disabled={!confirming&&!name.trim()}>
        {!edit&&<Icon name="save" size={15}/>}{submit}
      </button>
    </form>}
  </dialog>;
}
