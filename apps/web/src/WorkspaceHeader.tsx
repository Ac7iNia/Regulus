import type {Arrangement,Dock,Pane,TileDirection,WorkspaceLayout} from './workspaceLayout';
import type {DraftEntry} from './drafts';
import type {useAppearance} from './useAppearance';
import {Suspense,useEffect,useRef,useLayoutEffect,useState} from 'react';
import {PersonalLibraries,type PersonalMenuProps} from './PersonalLibraries';
import type {SessionState} from '@projective3d/document';
import {surfaceRimEnabled,type ViewOptions,type ViewportStatus} from '@projective3d/contracts';
import {Icon,windowIcon,type IconName} from './Icon';
import {algebraTitle,panelNames} from './windowLayout';
import {HelpMenu,ReferenceDialog} from './HelpMenu';
import type {CameraStudy} from './CanvasControls';
import type {ViewTools} from './viewToolState';
import type {ProgramMode} from './ProgramWindow';
import {shouldDismissExamplesSubmenu} from './menuHover';

function ExamplesMenu({disabled,open,left}:{disabled:boolean;open:()=>void;left:number}){
  const [shown,show]=useState(false);
  const button=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    if(!shown)return;
    const anchor=button.current!,box=panel.current!,parent=anchor.parentElement!;
    const place=()=>{
      const r=parent.getBoundingClientRect(),a=anchor.getBoundingClientRect();
      const w=box.offsetWidth,h=box.offsetHeight;
      const x=r.right+w<=innerWidth-4?r.right-1:r.left-w>=4?r.left-w+1:a.left;
      const y=x===a.left?a.bottom-1:a.top-4;
      box.style.left=Math.max(4,Math.min(x,innerWidth-w-4))+'px';
      box.style.top=Math.max(4,Math.min(y,innerHeight-h-4))+'px';
    };
    const leave=(e:Event)=>{
      const target=e.type==='pointerleave'?(e as PointerEvent).relatedTarget:e.target;
      if(shouldDismissExamplesSubmenu(target,anchor,box,parent))show(false);
    };
    place();
    parent.addEventListener('pointerover',leave);parent.addEventListener('focusin',leave);parent.addEventListener('pointerleave',leave);
    parent.addEventListener('scroll',place);window.addEventListener('resize',place);
    return()=>{
      parent.removeEventListener('pointerover',leave);parent.removeEventListener('focusin',leave);parent.removeEventListener('pointerleave',leave);
      parent.removeEventListener('scroll',place);window.removeEventListener('resize',place);
    };
  },[left,shown]);
  return <>
    <button ref={button} className="menu-item" disabled={disabled} aria-controls="examples-list" aria-expanded={shown}
      onPointerEnter={e=>{if(!disabled&&e.pointerType==='mouse')show(true);}}
      onClick={()=>{show(true);requestAnimationFrame(()=>panel.current?.querySelector('button')?.focus());}}>
      <Icon name="sparkles"/>演示工程<Icon name="right" size={14}/>
    </button>
    <section className="popup examples-list" id="examples-list" aria-label="选择示例" ref={panel} hidden={!shown}
      onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))show(false);}}>
      <button className="menu-item" disabled={disabled} onClick={open}><Icon name="sphere"/>Grace 球</button>
    </section>
  </>;
}

export function ProjectNameDialog({title,initial,close,confirm,label='工程名称',fallback='无法保存工程',icon='save'}:{title:string;initial:string;close():void;confirm(name:string):void;label?:string;fallback?:string;icon?:IconName}){
  const ref=useRef<HTMLDialogElement>(null),field=useRef<HTMLInputElement>(null);
  const [error,warn]=useState('');
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();field.current?.select();
    return ()=>dialog.close();
  },[]);
  return <dialog ref={ref} aria-label={title} className="project-name-dialog" onCancel={close}>
    <form onSubmit={e=>{
      e.preventDefault();
      try{confirm(field.current!.value);}catch(err){warn(err instanceof Error?err.message:fallback);}
    }}>
      <header><Icon name={icon}/>{title}</header>
      <label>{label}<input ref={field} required autoComplete="off" defaultValue={initial} aria-invalid={!!error} onChange={()=>warn('')}/></label>
      {error&&<div role="alert">{error}</div>}
      <footer>
        <button type="button" className="subtle" onClick={close}>取消</button>
        <button type="submit" className="accent">{icon==='edit'?'重命名':'保存'}</button>
      </footer>
    </form>
  </dialog>;
}

const menus={file:'文件',edit:'编辑',view:'视图',windows:'窗口',library:'工具库',help:'帮助'};
const keys=Object.keys(menus) as (keyof typeof menus)[];
export type HeaderMenu=keyof typeof menus|'all'|null;
type HeaderProps=PersonalMenuProps&{
  title:string;appearance:ReturnType<typeof useAppearance>;
  projects?:readonly {id:string;title:string;dirty:boolean}[];
  activeProjectId?:string;projectsDisabled?:boolean;
  onSelectProject?(id:string):void;onCloseProject?(id:string):void;
  localGrid?:CameraStudy['grid'];
  view3D?:boolean;sphereFrames?:ReturnType<ViewTools['sphereFrames']>;
  drafts:readonly DraftEntry[];draftWarning:string;onRestore:(key:string)=>void;
  state:SessionState;status:ViewportStatus;ready:boolean;dragging:boolean;tetraEnabled:boolean;
  onCommand:()=>void;programMode?:ProgramMode;onProgram?(mode:ProgramMode):void;
  lineSpace?:boolean;onLineSpace?():void;sphereSpace?:boolean;onSphereSpace?():void;algebra:boolean;onAlgebra:()=>void;
  onCloseView():void;
  sheets?:readonly {id:string;title:string;camera?:boolean;close():void}[];
  onPlane?():void;
  dependencies?:boolean;onDependencyWindow?():void;
  projectiveBall?:boolean;onProjectiveBall?():void;
  storedCameras?:readonly {id:string;title:string}[];reopenCamera?:(id:string)=>void;
  cameraSources?:readonly {id:string;title:string}[];onCopyCamera?(source:string):void;
  onPublish?:()=>void;onBackup?:()=>void;
  windows?:WorkspaceLayout;onShowWindow:(pane:Pane)=>void;
  arrangement?:Arrangement;onArrange(mode:Arrangement):void;
  onPresets():void;customLayout:boolean;
  pair?:{direction:TileDirection;set(value:TileDirection):void};
  dock:Dock;onDock:(dock:Dock)=>void;onLayoutReset:()=>void;
  menu:HeaderMenu;setMenu:(name:HeaderMenu)=>void;
  view:ViewOptions;onView:(options:ViewOptions)=>void;
  onNewCollection?:()=>void;onCleanup?:()=>void;
  onUndo:()=>void;onRedo:()=>void;onSave:(as?:boolean)=>void;onRenameProject?(id:string):void;onOpen:()=>void;
  onNew():void;onGrace():void;onStartup?():void;onSaveTemplate?():void;
  onExchange?(kind:'ggb'|'latex'):void;
  editActions:Partial<Record<'copy'|'cut'|'paste'|'rebind'|'pasteDirect'|'selectAll',()=>void>>;
  onFrame:(id?:string)=>void;onClear:()=>void;onSettings:()=>void;
};
const layers=[
  ['axes','坐标轴','axes'],['plane','xy 参考网格','grid'],['faces','面','faces'],['hiddenLines','遮挡部分显示为虚线','hiddenLines'],
  ['lineGaps','线条交叉留白','lineGaps'],['labels','标签','tag'],['idealMarkers','无穷远点标记','infinity']
] as const;
const visualLayers=[
  ['complexGuides','虚对象辅助','complexGuides'],
  ['multiplicityMarkers','交点重数','multipleRoot'],['surfaceTexture','母线网与 Hessian 截线','surfaceTexture'],
  ['twoSidedColor','曲面正反双色','twoSided'],['surfaceRim','曲面轮廓增强','surfaceRim'],
  ['protectContrast','画布对比度保护','contrast']
] as const;
export function WorkspaceHeader({onExchange,editActions,onNew,onGrace,onStartup,onSaveTemplate,localGrid,view3D=true,sphereFrames,pair,storedCameras,reopenCamera,cameraSources,onCopyCamera,title,projects,activeProjectId,projectsDisabled,onSelectProject,onCloseProject,appearance,onPublish,onBackup,arrangement,onArrange,windows,onShowWindow,onCloseView,sheets,onPlane,lineSpace,onLineSpace,sphereSpace,onSphereSpace,dependencies,onDependencyWindow,projectiveBall,onProjectiveBall,algebra,onAlgebra,dock,onDock,onCommand,programMode='closed',onProgram,onLayoutReset,onPresets,customLayout,onManageTools,onShare,waiting,onMigrate,onInstall,onExport,personal,libraryWarning,onPersonal,drafts,draftWarning,onRestore,state,status,ready,dragging,tetraEnabled,menu,setMenu,view,onView,onUndo,onRedo,onSave,onRenameProject,onOpen,onFrame,onNewCollection,onCleanup,onClear,onSettings,onImport}:HeaderProps){
  const spheres=view3D?sphereFrames:undefined;
  const viewOpen=!windows?.desktop?.closed.includes('view');
  const programOpen=programMode!=='closed';
  const group=useRef<HTMLElement>(null);
  const popup=useRef<HTMLDivElement>(null);
  const projectTabs=useRef<HTMLDivElement>(null);
  const [overflow,setOverflow]=useState(false);
  const projectIndex=projects?.findIndex(project=>project.id===activeProjectId)??-1;
  useLayoutEffect(()=>{
    const list=projectTabs.current;
    if(!list)return;
    const measure=()=>{
      // Compare with the whole strip, including any navigation buttons.
      setOverflow(list.scrollWidth>list.parentElement!.clientWidth);
      list.querySelector<HTMLElement>('.project-tab[data-active]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    };
    const observer=new ResizeObserver(measure);
    observer.observe(list);
    measure();
    return()=>observer.disconnect();
  },[projects?.length,activeProjectId,overflow]);
  const unsaved=<span className="project-tab-dirty" role="img" aria-label="有未保存的修改"/>;
  const expandedButton=()=>Array.from(group.current?.querySelectorAll<HTMLButtonElement>(
    '.header-button[aria-expanded=true]')??[]).find(button=>button.offsetWidth);
  const jump=useRef<'first'|'last'|keyof typeof menus|null>(null);
  function items(){
    return Array.from(popup.current?.querySelectorAll<HTMLElement>('button:not(:disabled),summary,input:not(:disabled)')??[])
      .filter(b=>b.getClientRects().length);
  }
  function navigate(to:HeaderMenu,focus:'first'|'last'|keyof typeof menus='first'){
    jump.current=focus;setMenu(to);
  }
  useLayoutEffect(()=>{
    const where=jump.current;
    jump.current=null;
    if(!menu||!where)return;
    const choices=items();
    const target=where==='first'?choices[0]:where==='last'?choices.at(-1):choices[keys.indexOf(where)];
    (target??expandedButton())?.focus();
  },[menu]);
  useEffect(()=>{document.title=title?title+' - Regulus':'Regulus';},[title]);
  const [left,setLeft]=useState(0);
  const [reference,showReference]=useState(false);
  useLayoutEffect(()=>{
    if(!menu)return;
    function reposition(){
      const node=group.current,box=popup.current;
      if(!node||!box)return;
      const anchor=expandedButton();
      const x=node.getBoundingClientRect().left;
      setLeft(Math.max(4-x,Math.min(anchor?.offsetLeft??0,innerWidth-4-box.offsetWidth-x)));
    }
    reposition();
    window.addEventListener('resize',reposition);
    return()=>window.removeEventListener('resize',reposition);
  },[menu]);
  useEffect(()=>{
    if(!menu)return;
    const outside=(e:Event)=>{if(!group.current?.contains(e.target as Node))setMenu(null);};
    const keydown=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
      const compact=!!expandedButton()?.classList.contains('compact-menu');
      if(menu==='file'&&document.activeElement?.closest('#examples-list')&&(e.key==='ArrowLeft'||e.key==='Escape')){
        e.preventDefault();e.stopPropagation();
        popup.current?.querySelector<HTMLButtonElement>('[aria-controls="examples-list"]')?.focus();return;
      }
      if(menu==='file'&&e.key==='ArrowRight'&&document.activeElement instanceof HTMLButtonElement&&
        document.activeElement.getAttribute('aria-controls')==='examples-list'){
        e.preventDefault();document.activeElement.click();return;
      }
      if(menu==='help'){
        const trigger=popup.current?.querySelector<HTMLButtonElement>('[aria-controls="help-keys"]');
        const inKeys=document.activeElement?.id==='help-keys';
        if(e.key==='ArrowRight'&&document.activeElement===trigger){e.preventDefault();trigger?.click();return;}
        if(inKeys){
          if(e.key==='ArrowLeft'||e.key==='Escape'){
            e.preventDefault();e.stopPropagation();
            trigger?.focus();
          }
          return;
        }
      }
      if(e.key==='Escape'){
        e.preventDefault();e.stopPropagation();
        if(compact&&menu!=='all')navigate('all',menu);
        else {expandedButton()?.focus();setMenu(null);}
        return;
      }
      if(e.target instanceof HTMLSelectElement||(e.target instanceof HTMLInputElement&&e.target.type!=='checkbox'))return;
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        e.preventDefault();
        if(menu==='all'){
          if(e.key==='ArrowRight'&&e.target instanceof HTMLButtonElement&&popup.current?.contains(e.target))e.target.click();
        }else if(compact) {
          if(e.key==='ArrowLeft')navigate('all',menu);
        }else navigate(keys[(keys.indexOf(menu)+(e.key==='ArrowRight'?1:-1)+keys.length)%keys.length]);
      }else if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
        const buttons=items();
        if(!buttons.length)return;
        e.preventDefault();
        const i=buttons.indexOf(document.activeElement as HTMLElement),down=e.key==='ArrowDown';
        if(e.key==='Home'||e.key==='End')buttons[e.key==='Home'?0:buttons.length-1].focus();
        else buttons[i<0?down?0:buttons.length-1:(i+(down?1:-1)+buttons.length)%buttons.length].focus();
      }
    };
    window.addEventListener('keydown',keydown,true);
    window.addEventListener('pointerdown',outside);
    window.addEventListener('focusin',outside);
    return()=>{window.removeEventListener('keydown',keydown,true);window.removeEventListener('pointerdown',outside);window.removeEventListener('focusin',outside);};
  },[menu,setMenu]);
  return <header className="topbar">
    {reference&&<Suspense fallback={null}><ReferenceDialog close={()=>showReference(false)}/></Suspense>}
    <div className="brand" title="Regulus" aria-label="Regulus"><Icon name="brand" size={22}/></div>
    <nav className="header-menu" aria-label="主菜单" ref={group}
      onKeyDown={e=>{
        if(menu||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||!(e.target instanceof HTMLButtonElement))return;
        const id=e.target.dataset.id as keyof typeof menus|undefined;
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();navigate(id??'all',e.key==='ArrowDown'?'first':'last');
        }else if(id&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){
          e.preventDefault();
          const next=keys[(keys.indexOf(id)+(e.key==='ArrowRight'?1:-1)+keys.length)%keys.length];
          group.current?.querySelector<HTMLElement>('[data-id="'+next+'"]')?.focus();
        }
      }}>
      <button className="header-button compact-menu" aria-label="主菜单" aria-expanded={!!menu} onClick={()=>setMenu(menu?null:'all')}><Icon name="menu"/></button>
      {keys.map(id=>
        <button key={id} data-id={id} className="header-button" aria-expanded={menu===id} onClick={()=>setMenu(menu===id?null:id)}
          onPointerEnter={e=>{if(e.pointerType==='mouse'&&menu)setMenu(id);}}>{menus[id]}</button>)}
      {menu&&<div ref={popup} key={menu} style={{left}} className={'popup header-popover '+menu+'-panel'}>
        {menu!=='all'&&<button className="menu-item menu-return" aria-label="返回主菜单" onClick={()=>navigate('all',menu)}><Icon name="left"/>{menus[menu]}</button>}
        {menu==='all'?keys.map(id=><button key={id} className="menu-item" onClick={()=>navigate(id)}>{menus[id]}<Icon name="right" size={14}/></button>):
        menu==='edit'?<>
          <button className="menu-item" disabled={!state.canUndo||dragging} onClick={()=>{onUndo();setMenu(null);}}><Icon name="undo"/>撤销<kbd>Ctrl+Z</kbd></button>
          <button className="menu-item" disabled={!state.canRedo||dragging} onClick={()=>{onRedo();setMenu(null);}}><Icon name="redo"/>重做<kbd>Ctrl+Y</kbd></button>
          <hr/>
          {(['cut','copy','paste','selectAll'] as const).map((op,i)=>
            <button className="menu-item" key={op} disabled={!editActions[op]} onClick={editActions[op]}
              title={op==='cut'?'剪切所选对象及依赖它们的构造':undefined}>
              <Icon name={op}/>{['剪切','复制','粘贴','全选'][i]}<kbd>Ctrl+{'XCVA'[i]}</kbd>
            </button>)}
          <hr/>
          <button className="menu-item" disabled={!editActions.rebind} onClick={editActions.rebind}><Icon name="rebind"/>重新选择根输入</button>
          <button className="menu-item" disabled={!onNewCollection} onClick={()=>{setMenu(null);onNewCollection?.();}}><Icon name="layers"/>新建集合</button>
          <button className="menu-item" disabled={!onCleanup||dragging} onClick={()=>{setMenu(null);onCleanup?.();}}><Icon name="broom"/>清理悬空辅助对象</button>
          <button className="menu-item" onClick={onSettings}><Icon name="options"/>选项</button>
          <button className="menu-item danger" disabled={dragging||!state.definitions.length&&!state.pageTexts?.length&&!state.collections?.length} onClick={onClear}><Icon name="trash"/>清空对象</button>
        </>:menu==='help'?<>
          <HelpMenu anchorLeft={left} open={()=>{expandedButton()?.focus();setMenu(null);showReference(true);}}/>
        </>:menu==='file'?<>
          <button className="menu-item" disabled={dragging} onClick={onNew}><Icon name="filePlus"/>新建</button>
          <button className="menu-item" title="打开工程或历史备份 (Ctrl+O)" disabled={dragging} onClick={onOpen}><Icon name="open"/>打开工程<kbd aria-hidden="true">Ctrl+O</kbd></button>
          <button className="menu-item" title="保存工程 (Ctrl+S)" disabled={dragging} onClick={()=>onSave()}><Icon name="save"/>保存工程<kbd aria-hidden="true">Ctrl+S</kbd></button>
          <button className="menu-item" disabled={dragging} onClick={()=>onSave(true)}><Icon name="saveAs"/>另存为<kbd aria-hidden="true">Ctrl+Shift+S</kbd></button>
          <button className="menu-item" aria-haspopup="dialog" disabled={!onBackup}
            title={onBackup?'选择本绘图的撤销和重做范围':'需先完成作图并有可保存的历史'}
            onClick={()=>{expandedButton()?.focus();onBackup?.();}}><Icon name="history"/>保存历史备份</button>
          <button className="menu-item" aria-haspopup="dialog" title={onPublish?'渲染当前构图':'请先完成作图并等待视图就绪'}
            disabled={!onPublish} onClick={()=>{
              expandedButton()?.focus();
              onPublish?.();
            }}><Icon name="image"/>渲染</button>
          {onExchange&&<>
            <hr/>
            <button className="menu-item" aria-haspopup="dialog" disabled={dragging||!ready||state.pending}
              onClick={()=>{expandedButton()?.focus();setMenu(null);onExchange('ggb');}}><Icon name="import"/>导入 GeoGebra</button>
            <button className="menu-item" aria-haspopup="dialog" disabled={dragging||!ready||state.pending}
              onClick={()=>{expandedButton()?.focus();setMenu(null);onExchange('latex');}}><Icon name="formula"/>从 LaTeX 建图</button>
          </>}
          {(onStartup||onSaveTemplate)&&<hr/>}
          {onStartup&&<button className="menu-item" aria-haspopup="dialog" disabled={dragging} onClick={()=>{expandedButton()?.focus();setMenu(null);onStartup();}}><Icon name="templates"/>启动窗口与模板</button>}
          {onSaveTemplate&&<button className="menu-item" aria-haspopup="dialog" disabled={dragging||!ready} onClick={()=>{expandedButton()?.focus();setMenu(null);onSaveTemplate();}}><Icon name="templateAdd"/>存为启动模板</button>}
          <hr/>
          <ExamplesMenu disabled={dragging||!ready} open={onGrace} left={left}/>
          <details className="draft-list">
            <summary className="menu-item"><Icon name="draftRestore"/>恢复本机草稿<Icon name="down" size={14}/></summary>
            {drafts.length===0&&!draftWarning&&<div className="draft-empty">没有可恢复的草稿</div>}
            {drafts.map(d=><button key={d.key} className="draft-entry" disabled={dragging||!ready} onClick={()=>onRestore(d.key)}>
              <time dateTime={new Date(d.time).toISOString()}>{new Date(d.time).toLocaleString('zh-CN',{hour12:false})}</time><span>{d.names}</span>
            </button>)}
          </details>
          {draftWarning&&<div role="alert" className="draft-warning">{draftWarning}</div>}
        </>:menu==='view'?<>
          {layers.map(([key,name,icon])=>{
            if(key==='lineGaps'&&!view3D)return null;
            const local=key==='plane'?localGrid:undefined;
            return <label className="menu-item layer-row" key={key}><Icon name={icon}/>{local?.label??name}
              <input type="checkbox" checked={local?.visible??view[key]??(key!=='hiddenLines'&&key!=='lineGaps')}
                onChange={local?.toggle??(e=>onView({...view,[key]:e.target.checked}))}/></label>;
          })}
          {view3D&&<>
            <hr/>
            {visualLayers.map(([key,name,icon])=><label key={key} className="menu-item layer-row">
              <Icon name={icon}/>{name}
              <input type="checkbox" checked={key==='surfaceRim'?surfaceRimEnabled(view):view[key]??(key==='protectContrast')}
                onChange={e=>onView({...view,[key]:e.target.checked})}/>
            </label>)}
            <hr/>
            {(['focus','frame'] as const).map(value=><label key={value} className="menu-item layer-row">
              <Icon name={value==='focus'?'fadeFocus':'fadeTetra'}/>{value==='focus'?'随焦点淡出':'随四面体淡出'}
              <input type="checkbox" checked={view.fadeCenter===value}
                onChange={e=>onView({...view,fadeCenter:e.target.checked?value:undefined})}/>
            </label>)}
          </>}
          {state.frameId&&<>
            <hr/>
            <div className="notation-row">
              四面体符号
              <div className="notation-switch" role="group" aria-label="四面体符号">
                {(['letters','numbers'] as const).map(n=><button key={n} disabled={dragging} aria-pressed={(view.frameNotation??'letters')===n}
                  onClick={()=>onView({...view,frameNotation:n})}>{n==='letters'?'字母':'数字'}</button>)}
              </div>
            </div>
          </>}
        </>:menu==='windows'?<>
          <button className="menu-item" disabled={dragging||!ready} aria-haspopup="dialog"
            onClick={()=>{expandedButton()?.focus();onPresets();}}><Icon name="dockView"/>工作区预设</button>
          <hr/>
          <button className="menu-item" disabled={dragging} aria-pressed={viewOpen} onClick={viewOpen?onCloseView:()=>onShowWindow('view')}>
            <Icon name="cube"/>{viewOpen?'关闭 3D 视图':panelNames.view}</button>
          {sheets?.map(sheet=><button key={sheet.id} className="menu-item" disabled={dragging} aria-pressed="true"
            onClick={()=>{setMenu(null);sheet.close();}}><Icon name={windowIcon(sheet.id,sheet.camera)}/>关闭{sheet.title}</button>)}
          {onPlane&&<button className="menu-item" disabled={dragging} onClick={()=>{setMenu(null);onPlane();}}>
            <Icon name="planeView"/>平面视图</button>}
          <button className="menu-item" disabled={dragging} aria-pressed={algebra} onClick={onAlgebra}>
            <Icon name="formula"/>{algebra?'关闭'+algebraTitle:algebraTitle}</button>
          {onLineSpace&&<button className="menu-item" disabled={dragging} aria-pressed={lineSpace} onClick={onLineSpace}><Icon name="projective"/>{lineSpace?'关闭直线空间':'直线空间'}</button>}
          {onSphereSpace&&<button className="menu-item" disabled={dragging} aria-pressed={sphereSpace} onClick={onSphereSpace}><Icon name="sphereSpace"/>{sphereSpace?'关闭球空间':'球空间'}</button>}
          <hr/>
          {onProgram&&<button className="menu-item" disabled={dragging} aria-pressed={programOpen}
            onClick={()=>onProgram(programOpen?'closed':'floating')}>
            <Icon name="code"/>{programOpen?'关闭编程窗口':'编程窗口'}</button>}
          {onDependencyWindow&&<button className="menu-item" title="对象依赖图" disabled={dragging} aria-pressed={dependencies} onClick={onDependencyWindow}>
            <Icon name="dependencies"/>{dependencies?'关闭依赖窗口':'依赖窗口'}</button>}
          {onProjectiveBall&&<button className="menu-item" disabled={dragging} aria-pressed={projectiveBall} onClick={onProjectiveBall}>
            <Icon name={windowIcon('projective-ball')}/>{projectiveBall?'关闭无穷远平面':'无穷远平面'}</button>}
          <hr/>
          {(['objects','properties'] as const).map(key=><button className="menu-item" key={key}
            disabled={dragging} onClick={()=>onShowWindow(key)}><Icon name={windowIcon(key)}/>{panelNames[key]}</button>)}
          <button className="menu-item" disabled={dragging} onClick={onCommand}><Icon name="commands"/>命令<kbd aria-hidden="true">/</kbd></button>
          {!!storedCameras?.length&&<label className="notation-row">打开摄像机
            <select aria-label="打开摄像机" disabled={dragging} value="" onChange={e=>reopenCamera?.(e.target.value)}>
              <option value="" disabled>选择摄像机</option>
              {storedCameras.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}
            </select></label>}
          {!!cameraSources?.length&&<label className="notation-row" title="将其他视图的相机位置与投影套用到当前视图">套用机位
            <select aria-label="套用机位" value="" disabled={dragging||status.state!=='ready'} onChange={e=>onCopyCamera?.(e.target.value)}>
              <option value="" disabled>选择来源</option>
              {cameraSources.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>}
          {arrangement&&<div className="notation-row" title="切换视图 (Alt+PageUp / Alt+PageDown)">{customLayout?'自由布局':'视图排列'}
            <div className="notation-switch" role="group" aria-label="视图排列">
              {([['windows','窗口'],['tile','平铺'],['tabs','标签页']] as const).map(([id,label])=>
                <button key={id} disabled={dragging} aria-pressed={!customLayout&&arrangement===id} onClick={()=>onArrange(id)}>{label}</button>)}
            </div>
          </div>}
          {!customLayout&&pair&&arrangement==='tile'&&<div className="notation-row" title="空间不足时自动调整">分屏方向
            <div className="notation-switch" role="group" aria-label="分屏方向">
              {([['auto','自动'],['columns','左右'],['rows','上下']] as const).map(([id,label])=>
                <button key={id} disabled={dragging} aria-pressed={pair.direction===id} onClick={()=>pair.set(id)}>{label}</button>)}
            </div>
          </div>}
          <div className="notation-row">对象栏
            <div className="notation-switch" role="group" aria-label="对象栏停靠位置">
              {(['left','right'] as const).map(side=>{
                const label=side==='left'?'左侧':'右侧';
                return <button key={side} aria-pressed={!windows?.objects&&dock===side} aria-label={'对象栏停靠在'+label}
                  disabled={dragging} onClick={()=>onDock(side)}><Icon name={side==='left'?'dockLeft':'dockRight'} size={15}/>{label}</button>;
              })}
            </div>
          </div>
          <button className="menu-item" title="还原窗口布局, 保留已打开的视图和机位" disabled={dragging} onClick={onLayoutReset}><Icon name="refresh"/>恢复默认布局</button>
        </>:<>
          <PersonalLibraries disabled={dragging||!ready} definitions={state.definitions} imports={state.imports??[]}
            {...{onShare,waiting,onMigrate,onInstall,onExport,onPersonal,onImport,personal,libraryWarning,onManageTools}}/>
        </>}
      </div>}
    </nav>
    <div className="history-controls">
      <button className="icon-button" aria-label="撤销" title="撤销 (Ctrl+Z)" disabled={!state.canUndo||dragging} onClick={onUndo}><Icon name="undo"/></button>
      <button className="icon-button" aria-label="重做" title="重做 (Ctrl+Y)" disabled={!state.canRedo||dragging} onClick={onRedo}><Icon name="redo"/></button>
    </div>
    {projects&&projects.length>=2?<div className="project-strip">
      {overflow&&<button className="icon-button" aria-label="上一工程" title="上一工程" disabled={projectsDisabled||projectIndex<=0}
        onClick={()=>onSelectProject?.(projects[projectIndex-1].id)}><Icon name="left"/></button>}
      <div className="project-tabs" role="tablist" aria-label="打开的工程" ref={projectTabs}
      onKeyDown={e=>{
        if(!onSelectProject||!projects.length||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
        e.preventDefault();
        const current=Math.max(0,projectIndex);
        const next=e.key==='Home'?0:e.key==='End'?projects.length-1:(current+(e.key==='ArrowRight'?1:-1)+projects.length)%projects.length;
        onSelectProject(projects[next].id);
        requestAnimationFrame(()=>document.getElementById('project-tab-'+projects[next].id)?.focus());
      }}>
      {projects.map(project=><div key={project.id} className="project-tab" data-active={project.id===activeProjectId||undefined}>
        <button type="button" role="tab" id={'project-tab-'+project.id} aria-selected={project.id===activeProjectId}
          tabIndex={project.id===activeProjectId?0:-1} disabled={projectsDisabled} title={project.title}
          onClick={()=>onSelectProject?.(project.id)} onDoubleClick={()=>onRenameProject?.(project.id)}>
          {project.dirty&&unsaved}
          <span className="project-tab-title">{project.title}</span>
        </button>
        {onCloseProject&&<button type="button" className="project-tab-close" aria-label={'关闭工程 '+project.title}
          title="关闭工程" disabled={projectsDisabled} onClick={()=>onCloseProject(project.id)}><Icon name="close" size={12}/></button>}
      </div>)}
      </div>
      {overflow&&<button className="icon-button" aria-label="下一工程" title="下一工程" disabled={projectsDisabled||projectIndex>=projects.length-1}
        onClick={()=>onSelectProject?.(projects[projectIndex+1].id)}><Icon name="right"/></button>}
    </div>:<span className="drawing-title" onDoubleClick={()=>activeProjectId&&onRenameProject?.(activeProjectId)} title={title||undefined}>
      {projects?.[0]?.dirty&&unsaved}<span className="project-tab-title">{title||'未命名工程'}</span>
    </span>}
    <div className="header-end">
      {(tetraEnabled||state.frameId||!!spheres?.choices.length)&&<label className="frame-picker" title="坐标标架">
        <Icon name={spheres?.current?'globe':'frame'} size={17}/><span>坐标标架</span>
        <select aria-label="坐标标架" value={spheres?.current??state.frameId??''} disabled={dragging} onChange={e=>onFrame(e.target.value||undefined)}>
          <option value="">世界</option>{state.definitions.filter(d=>d.kind==='tetrahedron').map(d=><option key={d.id} value={d.id} disabled={!tetraEnabled||state.results.get(d.id)?.status!=='valid'}>{d.name}</option>)}
          {spheres?.choices.map(d=><option key={d.id} value={d.id} disabled={d.disabled||!ready}>球面 {d.name}</option>)}
        </select>
      </label>}
      <div className="tone-controls">
        {(['shell','canvas'] as const).map(key=>{
          const name=key==='shell'?'界面':'画布',dark=appearance.tones[key]==='dark';
          return <button key={key} aria-label={name+'深色模式'} role="switch" aria-checked={dark} title={'切换'+name+'到'+(dark?'浅色':'深色')} onClick={()=>appearance.toggle(key)}>
            <Icon name={dark?'moon':'sun'} size={15}/><span>{name}</span>
          </button>;
        })}
      </div>
      <span className={'backend-status '+status.state} role="status" title={status.state==='ready'?status.adapter:undefined}><i/>{status.state==='ready'?state.pending?'计算中':'WebGPU':status.state==='error'?'视图不可用':'初始化'}</span>
      <button className="icon-button settings-button" aria-label="选项" title="选项" onClick={onSettings}><Icon name="options" size={21}/></button>
    </div>
  </header>;
}
