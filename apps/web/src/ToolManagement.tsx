import {useId,useMemo,useRef,useState,type PointerEvent} from 'react';
import type {LibraryImport} from '@projective3d/contracts';
import {drawingDependencies,encodeToolBundle,toolPresentation,type PersonalTool,type ToolPresentation} from '@projective3d/document';
import {kindNames} from '@projective3d/basic';
import {sameLibrary} from '@projective3d/library';
import {groups,polytopesProfileLabel,sphereProfileLabel} from './toolShelf';
import {importPersonal,suggestedAlias} from './toolkit';
import {importGroup,installedGroups} from './personalTools';
import {ToolIcon,ToolStrokes,strokeWidths} from './ToolIcon';
import {ToolSelect} from './ToolSelect';
import {usePalette} from './swatches';
import {sketchPosition,sketchStroke,type SketchTool} from './sketchStroke';
import {Icon} from './Icon';
import './toolManagement.css';

const displayName=(t:PersonalTool)=>t.presentation?.name??t.library.alias;
const signature=(t:PersonalTool)=>t.args.map(arg=>kindNames[arg.kind]).join(', ');
const optionName=(t:PersonalTool)=>displayName(t)+' ('+signature(t)+') | '+t.library.version;
function toolOption(tool:PersonalTool,group?:string){
  const label=optionName(tool);
  return {value:tool.library.package,label,content:label,group};
}

type Drawing=PointerEvent<SVGSVGElement>;
type Ink=NonNullable<ToolPresentation['strokeStyles']>[number];
const sketchTools=[
  ['pen','手绘','按住拖动绘制, 单击画点','M2 15Q7 3 9 9T16 9T22 9'],
  ['line','直线','从起点拖到终点','M4 20 20 4'],
  ['circle','圆','从圆心拖到圆周','M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18Z'],
  ['rectangle','矩形','从一个角拖到对角','M3 5H21V19H3Z']
] as const;
function coordinates(e:Drawing,margin:number){
  const box=e.currentTarget.getBoundingClientRect();
  return sketchPosition((e.clientX-box.left)*240/box.width,(e.clientY-box.top)*240/box.height,margin);
}
function Sketch({value,change}:Pick<Fields,'value'|'change'>){
  const {colors}=usePalette();
  const [mode,setMode]=useState<SketchTool>('pen');
  const [width,setWidth]=useState(3),[slot,setSlot]=useState(-1);
  const pen=useRef<{pointer:number;origin:number[];points:number[];mode:SketchTool;margin:number;ink:Ink}|undefined>(undefined);
  const [draft,setDraft]=useState<{points:number[];ink:Ink}>();
  const strokes=value.strokes??[],styles=value.strokeStyles??strokes.map(()=>({width:3}));
  const lines=draft?[...strokes,draft.points]:strokes;
  const inks=draft?[...styles,draft.ink]:styles;
  function update(points:number[][],pens:Ink[]){
    // A plain, medium-weight sketch still fits the original tool format.
    change({...value,strokes:points.length?points:undefined,
      strokeStyles:pens.some(s=>s.color||s.width!==3)?pens:undefined});
  }
  function draw(e:Drawing){
    const current=pen.current;
    if(!current||current.pointer!==e.pointerId)return;
    const cursor=coordinates(e,current.margin);
    const points=sketchStroke(current.mode,current.origin,cursor,current.margin,current.points);
    if(current.points===points)return;
    current.points=points;
    setDraft({points,ink:current.ink});
  }
  function discard(e:Drawing){
    if(pen.current?.pointer!==e.pointerId)return;
    pen.current=undefined;setDraft(undefined);
  }
  return <div className="tool-sketch">
    <svg aria-label="手绘图标画布" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round"
      strokeLinejoin="round" onPointerDown={e=>{
        if(pen.current||strokes.length>=64||e.button!==0||!e.isPrimary)return;
        e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
        const margin=Math.ceil(strokeWidths[width-1]/2),origin=coordinates(e,margin),ink={color:colors[slot],width};
        pen.current={pointer:e.pointerId,mode,margin,ink,origin,points:origin};
        setDraft({points:origin,ink});
      }} onPointerMove={draw} onPointerUp={e=>{
        if(pen.current?.pointer!==e.pointerId)return;
        draw(e);update([...strokes,pen.current.points],[...styles,pen.current.ink]);discard(e);
      }} onPointerCancel={discard} onLostPointerCapture={discard}>
      <ToolStrokes lines={lines} styles={inks}/>
    </svg>
    <div className="sketch-controls">
      <div role="group" className="pen-mode" aria-label="绘制方式">
        {sketchTools.map(([id,label,help,path])=>
          <button key={id} type="button" aria-pressed={mode===id} onClick={()=>setMode(id)} aria-label={label} title={label+' | '+help}>
            <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" aria-hidden="true"><path d={path}/></svg>
          </button>)}
      </div>
      <div role="group" className="pen-width" aria-label="笔画粗细">
        {strokeWidths.map((w,i)=><button key={i} type="button" aria-pressed={width===i+1} onClick={()=>setWidth(i+1)}
          title={'粗细 '+(i+1)} aria-label={'笔画粗细 '+(i+1)}><i style={{height:w/5}}/></button>)}
      </div>
      <div role="group" className="pen-colors" aria-label="笔画颜色">
        <button type="button" aria-pressed={slot===-1} onClick={()=>setSlot(-1)}>跟随界面</button>
        {colors.map((color,i)=><button key={i} type="button" aria-pressed={slot===i} title={color} aria-label={'笔画颜色 '+(i+1)}
          style={{backgroundColor:color}} onClick={()=>setSlot(i)}/>)}
      </div>
    </div>
    <div className="sketch-actions">
      <span><ToolIcon kind="personal" strokes={lines} strokeStyles={inks}/>工具栏预览</span>
      <button type="button" className="subtle" disabled={!strokes.length} onClick={()=>update(strokes.slice(0,-1),styles.slice(0,-1))}><Icon name="undo" size={15}/>撤销一笔</button>
      <button type="button" className="subtle" disabled={!strokes.length} onClick={()=>update([],[])}><Icon name="trash" size={15}/>清空图标</button>
      {strokes.length>=64&&<small>已达 64 笔上限</small>}
    </div>
  </div>;
}

type Fields={
  installed:readonly PersonalTool[];tool?:PersonalTool;
  value:ToolPresentation;change(value:ToolPresentation):void;
};
export function ToolProfileFields({installed,tool,value,change}:Fields){
  const list=useId();
  const parents=installed.filter(t=>t!==tool&&!t.presentation?.overload);
  const labels=new Set(['个人',...groups.map(([id,label])=>id==='sphereGeometry'?sphereProfileLabel:
    id==='polytopes'?polytopesProfileLabel:label),...installed.flatMap(t=>t.presentation?.group??[])]);
  const parent=parents.find(t=>t.library.package===value.overload);
  const hasBranches=tool&&installed.some(t=>t.presentation?.overload===tool.library.package);
  return <div className="tool-profile">
    <label>显示名称<input aria-label="显示名称" maxLength={48} value={value.name??''} placeholder={tool?.library.alias??'默认使用调用名'}
      onChange={e=>change({...value,name:e.currentTarget.value})}/></label>
    <label>文字说明<textarea aria-label="文字说明" rows={2} maxLength={480} placeholder="说明工具的用途和输入顺序" value={value.description??''}
      onChange={e=>change({...value,description:e.currentTarget.value})}/></label>
    <label>工具分组<input aria-label="工具分组" maxLength={24} list={list} value={value.group??''} placeholder="个人"
      onChange={e=>change({...value,group:e.currentTarget.value})}/></label>
    <datalist id={list}>{[...labels].map(label=><option key={label} value={label}/>)}</datalist>
    <small>选择已有分组, 或输入新组名.</small>
    <div className="tool-library-select">重载到<ToolSelect label="重载到" value={value.overload??''} disabled={hasBranches&&!value.overload}
      change={overload=>change({...value,overload:overload||undefined})}
      options={[{value:'',label:'独立工具'},...value.overload&&!parent?[{value:value.overload,label:'主工具不可用'}]:[],
        ...parents.map(t=>toolOption(t))]}/></div>
    <small>{hasBranches?'要更换主工具, 请先移出下方的重载作法.':parent?
      '同时导入两者后, 使用主工具的分组与图标. 也可用各自的调用名.':'将不同输入类型或数量的作法合并到同一工具.'}</small>
    <details className="tool-sketch-panel">
      <summary>手绘图标 <ToolIcon kind="personal" strokes={value.strokes} strokeStyles={value.strokeStyles}/></summary>
      <Sketch value={value} change={change}/>
    </details>
  </div>;
}

export type ToolManagementProps={
  installed:PersonalTool[];imports:readonly LibraryImport[];disabled:boolean;
  create():void;install():void;share():void;download(tool:PersonalTool):void;
  downloadGroup(name:string,source:string):void;
  save(tool:PersonalTool,value:ToolPresentation):void;
  onImport(imports:LibraryImport[]):void;
};

function Editor({tool,installed,imports,disabled,save,onImport,download,select}:ToolManagementProps&{
  tool:PersonalTool;select(tool:PersonalTool):void;
}){
  const [profile,setProfile]=useState<ToolPresentation>(tool.presentation??{});
  const [error,setError]=useState(''),[saved,setSaved]=useState(false);
  const initial=suggestedAlias(tool,imports);
  const [alias,setAlias]=useState(initial);
  const used=imports.some(i=>sameLibrary(i,tool.library));
  const branches=installed.filter(t=>t.presentation?.overload===tool.library.package);
  const parent=installed.find(t=>t.library.package===profile.overload);
  const dirty=JSON.stringify(profile)!==JSON.stringify(tool.presentation??{});
  function run(action:()=>void){
    setError('');setSaved(false);
    try{action();}catch(e){setError(e instanceof Error?e.message:'无法修改工具');}
  }
  return <section className="preference-card tool-editor">
    <header><h3><ToolIcon kind="personal" strokes={profile.strokes} strokeStyles={profile.strokeStyles}/>{profile.name||tool.library.alias}</h3>
      <button type="button" title={dirty?'请先保存修改':'导出工具文件'} disabled={dirty} onClick={()=>download(tool)}><Icon name="export" size={15}/>导出</button>
    </header>
    <p title={tool.library.package}>{tool.library.alias} ({signature(tool)}) → {tool.outputs.map(id=>kindNames[tool.nodes[Number(id)-tool.args.length].kind]).join(', ')}</p>
    <form className="tool-import" onSubmit={e=>{e.preventDefault();run(()=>{
      onImport(importPersonal(tool,imports,alias.trim()));setAlias(alias.trim());
    });}}>
      <label>当前绘图调用名<input aria-label="当前绘图调用名" required maxLength={40} value={alias} onChange={e=>setAlias(e.currentTarget.value)}/></label>
      <button type="submit" className="subtle" disabled={disabled||used&&alias===initial}>{used?'修改调用名':'导入当前绘图'}</button>
      {used&&<button type="button" className="subtle" disabled={disabled} onClick={()=>run(()=>{
        const rest=imports.filter(i=>!sameLibrary(i,tool.library));
        onImport(rest);setAlias(suggestedAlias(tool,rest));
      })}>移出绘图</button>}
    </form>
    <form onSubmit={e=>{e.preventDefault();run(()=>{save(tool,profile);setProfile(toolPresentation(profile)??{});setSaved(true);});}}>
      <ToolProfileFields installed={installed} tool={tool} value={profile} change={value=>{setProfile(value);setSaved(false);setError('');}}/>
      {parent&&(!used||!imports.some(i=>sameLibrary(i,parent.library)))&&
        <p>请在当前绘图中导入此工具和 {displayName(parent)} 以启用重载.</p>}
      {branches.length>0&&<div className="tool-branches">重载作法
        {branches.map(t=><button className="subtle" type="button" disabled={dirty} key={t.library.package}
          onClick={()=>select(t)}>{optionName(t)}<Icon name="right" size={13}/></button>)}
      </div>}
      {error&&<p role="alert">{error}</p>}
      <footer>{saved&&<span role="status">已保存</span>}
        <button type="button" className="subtle" disabled={!dirty} onClick={()=>{setProfile(tool.presentation??{});setError('');}}>还原</button>
        <button className="accent" disabled={disabled||!dirty}>保存工具设置</button>
      </footer>
    </form>
  </section>;
}

export function ToolManagement(props:ToolManagementProps){
  const {installed,create,install,share,disabled,imports}=props;
  const groups=useMemo(()=>[...installedGroups(installed)],[installed]);
  const [id,setId]=useState<string>();
  const [error,setError]=useState('');
  const current=installed.find(t=>t.library.package===id)??installed[0];
  const [group,members]=groups.find(([,items])=>items.includes(current))??['',[]];
  const select=(t:PersonalTool)=>{setId(t.library.package);setError('');};
  function applyGroup(share:boolean){
    setError('');
    try{
      if(share)props.downloadGroup(group,encodeToolBundle(drawingDependencies(installed,members.map(t=>t.library),[])));
      else props.onImport(importGroup(members,imports));
    }catch(e){setError(e instanceof Error?e.message:'无法处理工具组');}
  }
  return <div className="tool-management">
    <div className="tool-library-actions">
      <button className="subtle" disabled={disabled} onClick={create}><Icon name="plus" size={16}/>新建个人工具</button>
      <button className="subtle" disabled={disabled} onClick={install}><Icon name="import" size={16}/>安装工具文件</button>
      <button className="subtle" disabled={disabled} onClick={share}><Icon name="library" size={16}/>绘图所需工具库</button>
    </div>
    {current?<><div className="tool-library-select">已安装工具
      <ToolSelect label="已安装工具" value={current.library.package} change={id=>{setError('');setId(id);}}
        options={groups.flatMap(([group,tools])=>tools.map(t=>toolOption(t,group)))}/>
    </div>
    <div className="tool-library-actions">
      <span>{group}组</span>
      <button className="subtle" disabled={disabled||members.every(t=>imports.some(i=>sameLibrary(i,t.library)))}
        onClick={()=>applyGroup(false)}>整组导入</button>
      <button className="subtle" disabled={disabled} onClick={()=>applyGroup(true)}>导出整组</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    <Editor {...props} tool={current} select={select} key={current.library.package}/></>:
      <p>指定绘图中的输入和输出即可新建工具, 也可以安装已有的工具文件.</p>}
  </div>;
}
