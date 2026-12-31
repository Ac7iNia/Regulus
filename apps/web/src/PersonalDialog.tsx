import {Fragment,useEffect,useRef,useState} from 'react';
import {Formula,MathText} from './Formula';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {PersonalTool,ToolPresentation} from '@projective3d/document';
import {compatibleKind} from '@projective3d/library';
import {kindNames} from '@projective3d/basic';
import {Icon} from './Icon';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolSelect} from './ToolSelect';
import {ToolWindow} from './ToolWindow';
import {ToolProfileFields} from './ToolManagement';
import {objectTypeName,type ObjectResults} from './objectTypes';

type PanelProps={
  definitions:readonly Definition[];names:ReadonlyMap<string,string>;tool:PersonalTool;alias?:string;disabled?:boolean;
  apply(tool:PersonalTool,inputs:Definition[]):void;
  close():void;
};
export function PersonalToolPanel({definitions,names,tool,alias,disabled,apply,close}:PanelProps){
  const [ids,setIds]=useState(()=>tool.args.map(()=>''));
  const [error,setError]=useState('');
  const choices=tool.args.map(a=>definitions.filter(d=>!d.internal&&compatibleKind(d.kind,a.kind)));
  const inputs=choices.map((list,i)=>list.find(d=>d.id===ids[i]));
  function submit(){
    if(disabled||!inputs.every((d):d is Definition=>!!d))return;
    try{apply(tool,inputs);close();}
    catch(err){setError(err instanceof Error?err.message:'无法使用工具');}
  }
  const {library,presentation}=tool;
  return <ToolWindow title={(alias??library.alias)+' | '+library.version} tool={library.package} kind="personal"
    strokes={presentation?.strokes} strokeStyles={presentation?.strokeStyles} close={close} closeLabel="关闭个人工具">
    <div className="map-body">
      {presentation?.description&&<div><MathText>{presentation.description}</MathText></div>}
      {tool.args.map((a,i)=><div className="map-field" key={i}>
        <span><Formula>{a.name}</Formula> | {kindNames[a.kind]}</span>
        <MapObjectPicker label={'输入 '+a.name} value={inputs[i]?.id??''} choices={choices[i]} names={names}
          fallback="clear" change={id=>{setIds(ids.with(i,id));setError('');}}/>
      </div>)}
      <div>输出 {tool.outputs.map((id,i)=>{
        const d=tool.nodes.find(n=>n.id===id)!;
        return <Fragment key={id}>{i>0&&', '}<Formula>{d.name}</Formula> ({kindNames[d.kind]})</Fragment>;
      })}</div>
      {error&&<div role="alert">{error}</div>}
    </div>
    <footer><button onClick={close}>取消</button>
      <button className="accent" disabled={disabled||!inputs.every(Boolean)} onClick={submit}>创建对象</button></footer>
  </ToolWindow>;
}

type Props={
  definitions:readonly Definition[];results?:ObjectResults;installed:PersonalTool[];
  create(name:string,inputs:string[],outputs:string[],replace:boolean,version:string,settings:ToolPresentation):Promise<void>;
  close():void;
};
export function PersonalDialog({definitions,results,installed,create,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [profile,setProfile]=useState<ToolPresentation>({});
  const [inputs,setInputs]=useState<string[]>([]),[outputs,setOutputs]=useState<string[]>([]);
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  function pick(label:string,ids:string[],set:(v:string[])=>void,excluded:string[]){
    return <fieldset><legend>{label}</legend>
      <div className="tool-chips">{ids.map((id,i)=><button type="button" key={id} onClick={()=>set(ids.filter(x=>x!==id))}>
        {i+1}. <Formula>{definitions.find(d=>d.id===id)?.name??''}</Formula><Icon name="close" size={13}/></button>)}</div>
      <ToolSelect label={'添加'+label} value="" placeholder={'选择'+label} change={id=>{set([...ids,id]);setError('');}}
        options={definitions.filter(d=>!d.internal&&!ids.includes(d.id)&&!excluded.includes(d.id)&&(label==='输入'||d.inputs.length>0)).map(d=>{
          const kind=objectTypeName(d,results?.get(d.id));
          return {value:d.id,label:d.name+' | '+kind,content:<><Formula>{d.name}</Formula> | {kind}</>};
        })}/>
    </fieldset>;
  }
  return <dialog ref={dialog} className="options-dialog personal-dialog" aria-label="新建个人工具"
    onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <div className="options-heading"><strong><Icon name="wrench"/>新建个人工具</strong>
      <button className="icon-button" aria-label="关闭个人工具" onClick={close}><Icon name="close"/></button></div>
    <form onSubmit={async e=>{
      e.preventDefault();
      const data=new FormData(e.currentTarget);
      try{
        setSaving(true);
        await create(String(data.get('toolName')).trim(),inputs,outputs,data.has('replace'),String(data.get('version')).trim(),profile);
        close();
      }catch(err){setSaving(false);setError(err instanceof Error?err.message:'无法创建工具');}
    }}>
      <label>工具名 (英文命令)<input name="toolName" required maxLength={40} placeholder="Bisector" autoComplete="off"/></label>
      <label>版本号<input name="version" required maxLength={20} defaultValue="1.0.0" autoComplete="off"/></label>
      {pick('输入',inputs,setInputs,outputs)}
      {pick('输出',outputs,setOutputs,inputs)}
      <ToolProfileFields installed={installed} value={profile} change={setProfile}/>
      <label className="tool-replace"><input type="checkbox" name="replace"/>将原输出改为工具调用</label>
      {error&&<div role="alert">{error}</div>}
      <button className="accent" disabled={saving||!inputs.length||!outputs.length}>保存并导入</button>
    </form>
  </dialog>;
}
