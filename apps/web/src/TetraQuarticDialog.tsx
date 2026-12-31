import {useState} from 'react';
import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {automaticName,memberDefinition} from '@projective3d/basic';
import {quarticGroups,tetraQuartics} from '@projective3d/basic/tetrahedron';
import {buildDefinition,tools} from './toolkit';
import {exactInput} from './projectiveMethods';
import {MapObjectPicker} from './MapObjectPicker';
import {ToolSelect} from './ToolSelect';
import {ToolWindow,useCollectionPick,useToolPick} from './ToolWindow';
import {useMapSubmission} from './useMapSubmission';
import {Formula} from './Formula';
import {Icon} from './Icon';
import './tetraQuarticDialog.css';

type Props={
  state:SessionState;names:ReadonlyMap<string,string>;ids:readonly string[];
  close():void;commit(added:Definition[],signal:AbortSignal):void|Promise<void>;
};
type Item=typeof tetraQuartics[number];
const presetCenters={isogonal:'I',isotomic:'G'} as const;
type Preset=keyof typeof presetCenters;
const labels={line:'枢轴直线',lineFamily:'线性线丛',quadric:'二次曲面或球',plane:'平面'};
const signatures=new Map(tools.filter(t=>tetraQuartics.some(q=>q.command===t.command))
  .map(t=>[[t.command,...t.inputs].join('/'),t.id]));

// Resolve only the window's canonical inputs. Other historical command
// overloads (four loose vertices, cubic, matrix) stay in the registry.
export function quarticDefinition(state:SessionState,item:Item,inputs:Definition[],parameter:string,name:string,preset?:Preset){
  // Use the same member slots as a command with T.I or T.G. Resolve the
  // structural member by its host, even if another object has that name.
  const key=preset&&presetCenters[preset];
  if(key){
    const [frame,...rest]=inputs;
    const center=frame?.kind==='tetrahedron'&&memberDefinition(frame,key);
    if(!center||item.group==='一般型')throw Error('请选择共轭所用的四面体');
    inputs=[frame,center,...rest];
  }
  const tool=signatures.get([item.command,...inputs.map(d=>d.kind)].join('/'));
  if(!tool)throw Error('请检查曲面的输入对象');
  if(name&&!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name))throw Error('名称需以字母或下划线开头, 可包含数字');
  const added=buildDefinition(tool,inputs,item.parameter?[parameter]:[],state.definitions,name||undefined,state.frameId);
  if(!key)return added;
  return added.map(d=>{
    const inputMembers=d.inputs.map((_,i)=>i===1?key:d.parameters.inputMembers?.[i]??null);
    return {...d,inputs:d.inputs.map((id,i)=>i===1?inputs[0].id:id),parameters:{...d.parameters,inputMembers}};
  });
}

function pointChoices(state:SessionState,points:Definition[],names:Props['names'],query:string){
  const filter=query.trim().toLowerCase();
  const visible=points.filter(d=>!filter||[d.name,names.get(d.id)].some(s=>s?.toLowerCase().includes(filter)));
  const candidates=new Set(points.map(d=>d.id));
  const collections=state.collections?.map(c=>({...c,ids:c.ids.filter(id=>candidates.has(id))})).filter(c=>c.ids.length);
  return {visible,candidates,collections};
}

function ThroughPoints({state,points,names,count,selected,change,warn,waiting}:Pick<Props,'state'|'names'>&{
  points:Definition[];count:number;selected:string[];change(ids:string[]):void;warn(message:string):void;waiting:boolean;
}){
  const [query,filter]=useState('');
  const {visible,candidates,collections}=pointChoices(state,points,names,query);
  function add(ids:string[]){
    const next=[...new Set([...selected,...ids])];
    if(next.length>count){warn('所选点数超过 '+count+', 请缩小选择范围');return;}
    change(next);
  }
  function toggle(id:string){
    if(selected.includes(id))change(selected.filter(key=>key!==id));
    else add([id]);
  }
  useCollectionPick(id=>{
    const group=collections?.find(c=>c.id===id);
    if(group)add(group.ids);
    else warn('该集合中没有可用的点');
  });
  useToolPick(id=>!waiting&&candidates.has(id)?()=>toggle(id):undefined);
  return <section className="quartic-points">
    <div className="map-filter">
      <strong>过点 {selected.length} / {count}</strong>
      <input type="search" aria-label="搜索过点" placeholder="按点名搜索" value={query} onChange={e=>filter(e.target.value)}/>
      <button onClick={()=>add(visible.map(d=>d.id))} disabled={!visible.length}>全选匹配</button>
      <button onClick={()=>change([])} disabled={!selected.length}>清空</button>
    </div>
    {!!collections?.length&&<div className="map-groups" aria-label="从集合添加点">
      {collections.map(c=><button key={c.id} onClick={()=>add(c.ids)}><Icon name="layers" size={14}/>{c.name}</button>)}
    </div>}
    <div className="map-choices" role="group" aria-label="选择过点">
      {visible.map(d=><label key={d.id} data-chosen={selected.includes(d.id)||undefined}>
        <input type="checkbox" aria-label={'过点 '+d.name} checked={selected.includes(d.id)} onChange={()=>toggle(d.id)}/>
        <Formula>{names.get(d.id)??d.name}</Formula>
      </label>)}
      {!visible.length&&<div role="status">没有匹配的点</div>}
    </div>
  </section>;
}

export function TetraQuarticDialog({state,names,ids,commit,close}:Props){
  const {definitions,results}=state;
  const available=definitions.filter(d=>exactInput(d,results));
  const byId=new Map(available.map(d=>[d.id,d]));
  const selected=ids.flatMap(id=>byId.get(id)??[]);
  const chosen=(kind:string)=>selected.find(d=>d.kind===kind)?.id;
  const ofKind=(kind:string)=>available.filter(d=>d.kind===kind);
  const points=ofKind('point'),maps=ofKind('isoconjugation'),frames=ofKind('tetrahedron');
  const [item,setItem]=useState<Item>(()=>tetraQuartics[chosen('lineFamily')?1:0]);
  const {carrier,group,count,parameter}=item;
  const [mode,setMode]=useState(()=>chosen('isoconjugation')||!chosen('tetrahedron')&&maps.length?'map':'frame');
  const general=group==='一般型',fromMap=!general&&mode==='map',needsFixed=!general&&mode==='frame';
  const center=!general&&(mode==='isogonal'||mode==='isotomic')?mode:undefined;
  const [frame,setFrame]=useState(()=>chosen('tetrahedron')??frames.find(d=>d.id===state.frameId)?.id??
    (frames.length===1?frames[0].id:''));
  const [map,setMap]=useState(()=>chosen('isoconjugation')??(maps.length===1?maps[0].id:''));
  const initialPoints=selected.filter(d=>d.kind==='point').map(d=>d.id);
  const [fixed,setFixed]=useState(()=>initialPoints.length===1||chosen('tetrahedron')?initialPoints[0]??'':'');
  const [targets,setTargets]=useState<Record<string,string>>(()=>({
    line:chosen('line')??'',lineFamily:chosen('lineFamily')??'',plane:chosen('plane')??'',
    quadric:chosen('quadric')??chosen('sphere')??''
  }));
  // Keep large selections when browsing lower-dimensional systems.
  const [sets,setSets]=useState<Record<number,string[]>>({});
  const preset=initialPoints.filter(id=>!needsFixed||id!==fixed);
  const through=count?sets[count]??(preset.length<=count?preset:[]):[];
  const [level,setLevel]=useState('1');
  const [name,rename]=useState(()=>automaticName('surface',definitions,state.frameId));
  const {error,warn,submitting,submit}=useMapSubmission();
  const eligible=available.filter(d=>{
    if(carrier==='quadric')return d.kind==='quadric'||d.kind==='sphere';
    if(d.kind!==carrier)return false;
    const r=results.get(d.id),v=r?.status==='valid'?r.value:undefined;
    if(carrier==='lineFamily'){
      const family=v?.lineFamily;
      return !!family&&['complex','special'].includes(family.type)&&family.constraints.length===1;
    }
    return carrier!=='line'||d.parameters.extent!=='ray'&&v?.extent!=='ray'&&d.tool.name!=='Ray';
  });
  const target=carrier?targets[carrier]:'';
  const slots=[...fromMap?[map]:needsFixed?[frame,fixed]:[frame],...carrier?[target]:[],...count?through:[]];
  const ready=!state.pending&&!submitting&&slots.every(id=>byId.has(id))&&(!count||through.length===count)&&
    (!carrier||eligible.some(d=>d.id===target))&&(!parameter||!!level.trim());
  function choose(next:Item){
    setItem(next);
    if(next.count&&!sets[next.count]&&through.length&&through.length<=next.count)
      setSets({...sets,[next.count]:through});
    warn('');
  }
  function picker(label:string,value:string,choices:Definition[],set:(id:string)=>void){
    return <div className="map-field" key={label}>{label}
      <MapObjectPicker label={label} value={value} choices={choices} names={names} fallback="clear"
        change={id=>{set(id);warn('');}}/>
    </div>;
  }
  function create(){
    if(ready)void submit(signal=>commit(quarticDefinition(state,item,slots.map(id=>byId.get(id)!),level.trim(),name.trim(),center),signal));
  }
  const sliders=ofKind('scalar').filter(d=>d.tool.name==='Slider');
  return <ToolWindow title="四面体四次曲面" tool="TetrahedronQuartics" kind="quartic" close={close} className="tetra-quartics">
    <div className="map-body" inert={submitting}>
      <div className="map-field">曲面分类<ToolSelect label="曲面分类" value={group}
        options={quarticGroups.map(label=>({label,value:label}))} change={g=>choose(tetraQuartics.find(q=>q.group===g)!)}/></div>
      <div className="map-field">曲面类型<ToolSelect label="曲面类型" value={item.command}
        options={tetraQuartics.filter(q=>q.group===group).map(q=>({label:q.label,value:q.command}))}
        change={key=>choose(tetraQuartics.find(q=>q.command===key)!)}/></div>
      <p>{item.description}</p>
      {!general&&<div className="map-field">共轭输入<ToolSelect label="共轭输入" value={mode}
        options={[{value:'map',label:'已有等度共轭'},{value:'frame',label:'四面体 + 不动点'},
          {value:'isogonal',label:'等角共轭'},{value:'isotomic',label:'等截共轭'}]}
        change={v=>{setMode(v);warn('');}}/></div>}
      {fromMap?picker('等度共轭',map,maps,setMap):picker('四面体',frame,frames,setFrame)}
      {needsFixed&&picker('不动点',fixed,points,setFixed)}
      {carrier&&picker(labels[carrier],target,eligible,id=>setTargets({...targets,[carrier]:id}))}
      {parameter&&<div className="map-field">曲面束参数
        <div className="quartic-parameter">
          <input aria-label="曲面束参数" value={level} onChange={e=>{setLevel(e.target.value);warn('');}}/>
          {!!sliders.length&&<MapObjectPicker label="选择滑动条" value={sliders.find(s=>s.name===level)?.id??''}
            choices={sliders} names={names} change={id=>{setLevel(byId.get(id)!.name);warn('');}}/>}
        </div>
      </div>}
      {!!count&&<ThroughPoints {...{state,names,points,count,warn}} waiting={needsFixed&&!fixed}
        selected={through} change={ids=>{setSets({...sets,[count]:ids});warn('');}}/>}
      <label>名称<input aria-label="曲面名称" value={name} onFocus={e=>e.currentTarget.select()}
        onChange={e=>{rename(e.target.value);warn('');}}/></label>
      {error&&<div role="alert">{error}</div>}
    </div>
    <footer><button onClick={close}>取消</button>
      <button className="accent" disabled={!ready} onClick={create}>{submitting?'正在检查':'创建曲面'}</button></footer>
  </ToolWindow>;
}
