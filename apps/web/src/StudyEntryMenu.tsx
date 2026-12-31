import {useEffect,useRef,useState} from 'react';
import {deleteStudy,encodeStudy,examples,listStudies,loadStudy,readStudy,studyBytes,studyFilename,writeStudy,
  type StudyData,type StudyEntry} from './studyEntries';
import {families} from '@projective3d/basic/tetrahedron';
import {Formula} from './Formula';

type Pending={action:'打开';entry:StudyEntry;local?:string}|{action:'覆盖'|'删除';text:string;name:string};
type Props={data:StudyData;restore:(entry:StudyEntry)=>void};

export function StudyEntries({data,restore}:Props){
  const [name,rename]=useState(''),[names,list]=useState<string[]>([]),[selected,select]=useState('');
  const [saved,setSaved]=useState<{name:string;text:string}>();
  const [pending,ask]=useState<Pending>(),[message,notify]=useState(''),[error,fail]=useState('');
  const picker=useRef<HTMLInputElement>(null),request=useRef(0);
  const {kind}=data;
  const current=!!saved&&saved.name===name;
  let changed=false;
  if(current){
    try{
      const previous=readStudy(saved.text);
      if(previous.kind==='research')previous.input.seed??=1;
      changed=encodeStudy(name,data)!==encodeStudy(name,previous);
    }
    catch{changed=true;}
  }
  function attempt(action:()=>void){
    request.current++;
    fail('');notify('');ask(undefined);
    try{action();}catch(e){fail(e instanceof Error?e.message:'研究文件操作失败');}
  }
  function refresh(){
    try{
      const names=listStudies(window.localStorage,kind);
      list(names);select(current=>names.includes(current)?current:'');
    }
    catch{fail('无法访问本机存储, 仍可导出文件');}
  }
  useEffect(()=>{
    window.addEventListener('storage',refresh);
    return ()=>{request.current++;window.removeEventListener('storage',refresh);};
  },[kind]);
  function savedAs(text:string){
    const {name}=readStudy(text);
    rename(name);setSaved({name,text});select(name);refresh();notify('已保存到本机');
  }
  function save(){
    const text=encodeStudy(name,data),entry=readStudy(text);
    if(saved?.name===entry.name){
      if(saved.text===text&&loadStudy(window.localStorage,kind,entry.name).text===text){
        notify('已保存到本机');return;
      }
      ask({action:'覆盖',text,name:entry.name});return;
    }
    writeStudy(window.localStorage,text);savedAs(text);
  }
  function download(){
    const text=encodeStudy(name,data),url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=studyFilename(name);a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function upload(file:File){
    const revision=++request.current;
    try{
      if(file.size>studyBytes)throw new Error('研究文件超过 2 MiB');
      const bytes=await file.arrayBuffer();
      if(revision!==request.current)return;
      const entry=readStudy(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      if(entry.kind!==kind)throw new Error('请在'+(entry.kind==='metric'?'四面体':'研究')+'页导入此条目');
      attempt(()=>ask({action:'打开',entry}));
    }catch(e){if(revision===request.current)attempt(()=>{throw e;});}
  }
  function apply(p:Pending){
    if(p.action==='打开'){
      const {entry,local}=p;
      if(local&&loadStudy(window.localStorage,kind,entry.name).text!==local)
        throw new Error('本机条目已变化, 请重新选择');
      rename(entry.name);select(local?entry.name:'');setSaved(local?{name:entry.name,text:local}:undefined);
      restore(entry);return;
    }
    if(p.action==='删除'){
      deleteStudy(window.localStorage,kind,p.name,p.text);
      if(saved?.name===p.name)setSaved(undefined);
      select('');refresh();notify('已从本机删除');return;
    }
    if(!saved||saved.name!==p.name||p.text!==encodeStudy(name,data))throw new Error('输入已更改, 请重新保存');
    writeStudy(window.localStorage,p.text,saved.text);savedAs(p.text);
  }
  return <details className="study-entries" onToggle={e=>{if(e.currentTarget.open)refresh();}}>
    <summary>研究条目{name.trim()?' | '+name:''}{changed?' (未保存更改)':''}</summary>
    <div className="study-row">
      <input aria-label="研究名称" placeholder="研究名称" maxLength={64} value={name}
        onChange={e=>{request.current++;rename(e.target.value);ask(undefined);notify('');fail('');}}/>
      <button onClick={()=>attempt(save)}>保存到本机</button>
    </div>
    {names.length>0&&<div className="study-row">
      <select aria-label="本机研究" value={selected} onChange={e=>{request.current++;select(e.target.value);ask(undefined);}}>
        <option value="" disabled>选择本机研究</option>
        {names.map(n=><option key={n} value={n}>{n}</option>)}
      </select>
      <button disabled={!selected} onClick={()=>attempt(()=>{
        const {entry,text}=loadStudy(window.localStorage,kind,selected);
        ask({action:'打开',entry,local:text});
      })}>打开</button>
      <button disabled={!selected} onClick={()=>attempt(()=>{
        const {text}=loadStudy(window.localStorage,kind,selected);
        ask({action:'删除',text:saved?.name===selected?saved.text:text,name:selected});
      })}>删除</button>
    </div>}
    <div className="study-row">
      <button onClick={()=>attempt(download)}>导出研究文件</button>
      <button onClick={()=>picker.current?.click()}>导入研究文件</button>
      <input ref={picker} hidden type="file" accept=".rglstudy,.json,application/json" onChange={e=>{
        const file=e.target.files?.[0];e.target.value='';if(file)void upload(file);
      }}/>
    </div>
    {pending&&<div className="study-confirm">
      {pending.action==='打开'&&<div>{pending.entry.kind==='metric'?families[pending.entry.input.family][0]:
        examples[pending.entry.input.mode][0]} | {pending.entry.input.source.slice(0,120)}{pending.entry.input.source.length>120?'...':''}</div>}
      {pending.action==='打开'&&<div className="study-line">{pending.entry.kind==='metric'?
        pending.entry.input.values.join(', '):pending.entry.input.variables}</div>}
      {pending.action==='打开'&&pending.entry.kind==='research'&&pending.entry.input.target&&
        <div className="study-line">待证 <Formula>{pending.entry.input.target}</Formula></div>}
      <div>{pending.action==='打开'?'打开 "'+pending.entry.name+'" 将替换当前'+(changed?'未保存的':'')+'输入并重算.':
        '确定'+pending.action+'本机条目 "'+pending.name+'"?'} </div>
      <div className="study-row">
        <button onClick={()=>attempt(()=>apply(pending))}>确认{pending.action}</button>
        <button onClick={()=>ask(undefined)}>取消</button>
      </div>
    </div>}
    {error&&<div role="alert">{error}</div>}
    {message&&!changed&&<div role="status">{message}</div>}
  </details>;
}
