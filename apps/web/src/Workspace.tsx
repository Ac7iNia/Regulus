import {PaneHeader} from './ViewHeader';
import {commandRect,headerHeight,suggestionsPlacement} from './commandPlacement';
import type {useCommandWindow} from './CommandWindow';
import type {Desktop} from '@projective3d/document';
import {hoverSelect} from './wheelSelect';
import {algebraTitle,alongside,applyDrop,auxiliaryRect,changeWindow,closeWindow,dockSheet,dockSidebar,dropSeed,editorTypes,floatWindow,hasWindow,isSide,isWorkspaceView,openAuxiliaryWindow,panelNames,permanent,removeWindow,restoreWindow,syncWindows} from './windowLayout';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type PointerEvent,type KeyboardEvent} from 'react';
import {Icon,windowIcon} from './Icon';
import {defaultTreeRatio,initialAlgebra,treeRatio,type FloatingPane,planePlacement,arrangeEditors,toolBounds,sheetSpace,splitFraction,splitKey,type TileDirection,type TileSplit,type Arrangement} from './workspaceLayout';
import {WorkspaceTabs} from './WorkspaceTabs';
import {useDockControls,type DockDrag} from './DockControls';
import {planDock} from './dockIntent';
import {activateDock,arrangeDock,moveDock,pruneDock,reconcileDock,resizeDock,seedDock,vacantFor,type DockNode,type DockSlot} from './workspaceDock';
import type {ViewLayout} from './workspaceViews';
import {startupWorkspace} from './workspacePresets';
import {adjustWindow,fitWindow,type Available,type Pane,type WindowRect,compactQuery,defaultLayout,dividerWidth,layoutKey,minObjects,readLayout,splitSize,type Dock,type WorkspaceLayout} from './workspaceLayout';

export function useWorkspaceLayout(){
  const [local,setLayout]=useState(()=>{
    try{return readLayout(window.localStorage.getItem(layoutKey));}catch{return defaultLayout;}
  });
  // Opening a drawing must not overwrite the browser's preferred layout.
  const [opened,setOpened]=useState<ViewLayout|undefined>(()=>startupWorkspace(local));
  const layout=opened?{...local,...opened,dockTree:opened.dockTree,desktop:opened.desktop}:local;
  function updateViews(next:ViewLayout){
    if(opened)setOpened(next);
    else setLayout(last=>({...last,...next}));
  }
  const host=useRef<HTMLElement>(null);
  const [front,setFront]=useState('view'),[active,setActive]=useState('view');
  // Switching to the algebra tab must not replace the last drawing camera.
  const [algebraActive,setAlgebraActive]=useState(false);
  const lastDrawing=useRef('view');
  const lastWorkspace=useRef('view');
  const openSheet=useRef<(id:string)=>void>(null);
  const closeView=useRef<()=>void>(null);
  const raise=useCallback((id:string)=>{
    setFront(id);
    if(id==='view'||id.startsWith('camera-')||id.startsWith('plane-'))lastDrawing.current=id;
    if(isSide(id)||id==='command')return;
    if(isWorkspaceView(id))lastWorkspace.current=id;
    setAlgebraActive(id==='algebra');
    if(id!=='algebra')setActive(id);
  },[]);
  const [maximized,maximize]=useState<string>();
  const [compact,setCompact]=useState(()=>window.matchMedia(compactQuery).matches);
  const [drawerOpen,setDrawerOpen]=useState(false);
  useEffect(()=>{
    const media=window.matchMedia(compactQuery);
    const update=()=>{setCompact(media.matches);setDrawerOpen(false);};
    media.addEventListener('change',update);
    return()=>media.removeEventListener('change',update);
  },[]);
  useEffect(()=>{
    try{window.localStorage.setItem(layoutKey,JSON.stringify(local));}
    catch{/* Keep the session usable with browser storage disabled. */}
  },[local]);
  const reveal=useRef<(key:Pane)=>void>(null);
  const setCollapsed=useCallback((collapsed:boolean)=>{
    if(window.matchMedia(compactQuery).matches)setDrawerOpen(!collapsed);
    else{
      if(!collapsed)reveal.current?.('objects');
      else maximize(undefined);
      setLayout(last=>last.collapsed===collapsed?last:{...last,collapsed});
    }
  },[]);
  function dockAt(dock:Dock){
    maximize(undefined);
    setOpened(last=>last&&{...last,desktop:dockSidebar(last.desktop,dock)});
    setLayout(last=>({...last,dock,desktop:dockSidebar(last.desktop,dock),objects:undefined,collapsed:false}));
    if(compact)setDrawerOpen(true);
  }
  function showWindow(key:Pane){
    maximize(undefined);
    if(isSide(key)){
      setLayout(last=>last.collapsed?{...last,collapsed:false}:last);
      if(compact)setDrawerOpen(true);
    }
    reveal.current?.(key);
  }
  function reset(){
    maximize(undefined);
    setOpened(previous=>previous&&{arrangement:'windows',view:undefined});
    setLayout(defaultLayout);
    setDrawerOpen(false);
  }
  return {layout,compact,host,front,active,algebraActive,raise,maximized,maximize,showWindow,reveal,lastDrawing,lastWorkspace,openSheet,closeView,collapsed:compact?!drawerOpen:layout.collapsed,setCollapsed,dockAt,reset,
    restore:(views:ViewLayout|undefined,id:string)=>{
      lastDrawing.current='view';
      lastWorkspace.current='view';
      maximize(undefined);setOpened(views??{arrangement:local.arrangement,view:local.view});raise(id);
    },
    applyLayout:(next:WorkspaceLayout)=>{
      maximize(undefined);setOpened(undefined);setLayout(next);setDrawerOpen(false);
    },
    setDesktop:(desktop:Desktop)=>updateViews({arrangement:layout.arrangement,view:undefined,dockTree:undefined,desktop}),
    setDockTree:(dockTree:DockNode)=>updateViews({arrangement:layout.arrangement,view:layout.view,dockTree}),
    arrange:(arrangement:Arrangement)=>{maximize(undefined);updateViews({arrangement,view:layout.view,dockTree:undefined,desktop:undefined});},
    splitTree:(treeRatio?:number)=>setLayout(last=>({...last,treeRatio})),
    setTileFraction:(fraction:number,algebra:boolean)=>setLayout(last=>algebra?{...last,algebraFraction:fraction}:{...last,tileFraction:fraction}),
    setTileDirection:(tileDirection:TileDirection)=>setLayout(last=>({...last,tileDirection})),
    resize:(width?:number)=>setLayout(last=>({...last,width}))};
}

export type WorkspaceSheet={id:string;title:string;camera?:boolean;close():void;content:ReactNode;rect?:WindowRect;saveRect?(rect?:WindowRect):void};
type WorkspaceProps={
  sheets?:WorkspaceSheet[];
  command?:{model:ReturnType<typeof useCommandWindow>;content:ReactNode};
  algebra?:{content:ReactNode;close():void;hidden?:boolean};
  tools?:ReactNode;
  panes:ReturnType<typeof useWorkspaceLayout>;
  objects:ReactNode;
  properties:ReactNode;
  onLineSpace?():void;onSphereSpace?():void;onDependencyWindow?():void;onProjectiveBall?():void;onAlgebra():void;onProgram():void;
  children:ReactNode;
};

// Docking never replaces the editor or WebGPU canvas. Commit geometry only
// when the pointer is released, independently of drawing history.
export function Workspace({panes,objects,properties,children,tools,algebra:algebraPane,onLineSpace,onSphereSpace,onDependencyWindow,onProjectiveBall,onAlgebra,onProgram,command,sheets=[]}:WorkspaceProps){
  const algebra=algebraPane?.hidden?undefined:algebraPane;
  const {layout,collapsed,compact,host,maximized}=panes;
  const {dock,width:preferred,dockTree}=layout;
  const [frame,setRoom]=useState(()=>({width:window.innerWidth,height:window.innerHeight}));
  const [fraction,setFraction]=useState<number>();
  const [sizing,stage]=useState<{path:string;fraction:number}>();
  const [temporary,remember]=useState(()=>new Map<string,string>());
  const [moving,move]=useState<{id:string;rect:WindowRect}>();
  const wideRatio=useRef(.24);
  useLayoutEffect(()=>{
    const node=host.current!;
    const update=()=>{
      const width=node.clientWidth;
      if(width>minObjects+dividerWidth&&!window.matchMedia(compactQuery).matches)
        wideRatio.current=splitSize(width,preferred).width/(width-dividerWidth);
      setRoom({width,height:node.clientHeight});
    };
    const observer=new ResizeObserver(update);
    observer.observe(node);update();
    return()=>observer.disconnect();
  },[preferred]);

  const commandLayout=command?.model.layout;
  const showCommand=!!commandLayout&&!commandLayout.collapsed;
  const inTree=layout.desktop&&hasWindow(layout.desktop,'command');
  const strip=showCommand&&!inTree&&!commandLayout.floating;
  const commandHeight=strip?Math.min(commandLayout.dockHeight,Math.max(39,Math.floor(frame.height*.35))):0;
  const dockHeight=sizing?.path==='command'?Math.round(frame.height*(1-sizing.fraction)):commandHeight;
  const room=useMemo(()=>({width:frame.width,height:Math.max(1,frame.height-dockHeight)}),[frame,dockHeight]);
  // Keep automatic layouts responsive until a user moves or replaces an
  // editor. Materialize the visible split ratios only on that first edit.
  const {width,max}=splitSize(room.width,sizing?.path==='width'?
    (dock==='left'?sizing.fraction:1-sizing.fraction)*(room.width-dividerWidth):preferred);
  const sideWidth=compact?Math.min(312,Math.round(room.width*.87)):width;
  const sideVisible=!collapsed;
  const side=compact||!sideVisible||layout.objects?0:width+dividerWidth;
  const sideX=dock==='left'?0:room.width-sideWidth;
  const sideArea=layout.objects&&!compact?fitWindow('objects',layout.objects,room):
    {left:sideX,top:0,width:sideWidth,height:room.height};
  const ratio=(layout.treeRatio??defaultTreeRatio)/100;
  const sidebar:DockNode={kind:'split',axis:'y',fraction:ratio,first:seedDock(['objects'],'objects'),second:seedDock(['properties'],'properties')};
  const besideAlgebra=!!algebra&&!sheets.length;
  const preferredSplit=besideAlgebra?layout.algebraFraction:layout.tileFraction;
  const sheetsAndAlgebra=algebra?[...sheets,{id:'algebra',title:algebraTitle,close:algebra.close}]:sheets;
  const tabs=[...sheetsAndAlgebra,...(['objects','properties'] as const).map(id=>({id,title:panelNames[id],close:()=>close(id)}))];
  const commandEntry={id:'command',title:'命令',close:()=>command?.model.close()};
  const editors=[{id:'view',title:panelNames.view},...tabs,...showCommand?[commandEntry]:[]];
  const viewIds=['view',...sheetsAndAlgebra.map(s=>s.id)];
  const ids=editors.map(e=>e.id).filter(id=>id!=='command'||inTree);
  const drawing=sheets.some(s=>s.id===panes.active)?panes.active:'view';
  const active=algebra&&panes.algebraActive?'algebra':drawing;
  const focused=isSide(panes.front)||panes.front==='command'?panes.front:active;
  const area=toolBounds(room,side,dock),whole={left:0,top:0,...room};
  const defaults:Record<string,WindowRect>={};
  const placement=(i:number)=>planePlacement(room,side,dock,i,!layout.view);
  if(layout.view&&!compact)defaults.view=layout.view;
  sheets.forEach((sheet,i)=>{defaults[sheet.id]=sheet.rect??(sheet.id==='projective-ball'?auxiliaryRect(area,room):placement(i).rect);});
  if(algebra)defaults.algebra=layout.algebra??initialAlgebra(room,side,dock);
  if(showCommand&&commandLayout.floating&&!inTree){
    const legacyRect=commandRect({...frame,height:frame.height+headerHeight},commandLayout.rect);
    defaults.command={...legacyRect,top:legacyRect.top-headerHeight};
  }
  const desktop=layout.desktop&&syncWindows(layout.desktop,ids,defaults,focused);
  // The default stacked sidebar remains a drawer on compact screens, even
  // after closing the drawing has materialized the desktop. Custom groups
  // and floating panels retain their own placement.
  const outer=desktop?.root;
  const stack=outer?.kind==='split'&&outer.axis==='x'?(dock==='left'?outer.first:outer.second):undefined;
  const tucked=compact&&stack?.kind==='split'&&stack.axis==='y'&&
    stack.first.kind==='tabs'&&stack.first.ids.length===1&&stack.first.active==='objects'&&
    stack.second.kind==='tabs'&&stack.second.ids.length===1&&stack.second.active==='properties';
  const sideTree=tucked?stack:sidebar;
  const sideSlots=arrangeDock(sizing?.path==='sidebar'?resizeDock(sideTree,'',sizing.fraction):sideTree,sideArea,panes.front);
  const drawer=compact&&(!desktop||tucked||!!desktop.floating.objects&&!!desktop.floating.properties);
  const legacy=!desktop&&dockTree?activateDock(reconcileDock(dockTree,viewIds),active):undefined;
  const tree=desktop?(tucked||collapsed&&!compact?pruneDock(desktop.root,id=>!isSide(id)):desktop.root):legacy;
  const targetArea=desktop?whole:area;
  const free=tree?arrangeDock(sizing&&/^[01]*$/.test(sizing.path)?resizeDock(tree,sizing.path,sizing.fraction):tree,targetArea,desktop?focused:active,temporary):undefined;
  const group=desktop||free?undefined:arrangeEditors(layout.arrangement??'windows',sheets.length+1,!!algebra,
    room,side,dock,fraction??preferredSplit,
    !algebra&&sheets.length===1&&['line-space','sphere-space','dependencies','projective-ball'].includes(sheets[0].id)&&(!layout.tileDirection||layout.tileDirection==='auto')?'columns':layout.tileDirection);
  const reserved=!desktop&&!free&&!group&&sheets.length&&sheets[0].id!=='projective-ball'?sheetSpace(placement(0),sheets[0].rect):0;
  const slots=free?.slots??new Map<string,DockSlot>();
  if(!desktop){
    if(group)viewIds.forEach((id,i)=>slots.set(id,{mode:group.mode,rect:group.slots[i],hidden:group.mode==='tabs'&&active!==id}));
    else if(!free&&!defaults.view)slots.set('view',{mode:'tile',rect:toolBounds(room,side,dock,undefined,reserved),hidden:false});
  }
  if(!desktop||tucked)for(const [id,slot] of sideSlots.slots)slots.set(id,slot);
  if(strip)slots.set('command',{mode:'tile',rect:{left:0,top:room.height,width:room.width,height:dockHeight},hidden:false});
  const floats=desktop?{...desktop.floating,...defaults.command&&{command:defaults.command}}:
    Object.fromEntries(Object.entries(defaults).filter(([id])=>!slots.has(id)));
  const paneKind=(id:string):FloatingPane=>permanent(id)?id:id==='command'?'command':id==='algebra'?'algebra':'view';
  const typeChoices=editorTypes(sheets);
  const switchChoices=typeChoices.filter(item=>!isSide(item.id)&&item.id!=='command');
  const sideRatio=width/Math.max(width+1,room.width-dividerWidth);
  const drawingTree=()=>legacy??(group?seedDock(viewIds,active,group.mode==='tile'?group.slots:undefined):
    !defaults.view?seedDock(['view'],'view'):undefined);
  function snapshot(closingView=false):Desktop{
    if(desktop)return desktop;
    const main=drawingTree()??(closingView?{kind:'vacant' as const,id:'view'}:undefined);
    const floating={...floats};
    // A transient drawer or collapsed sidebar is not a pair of user floats.
    const independent=!!layout.objects||!closingView&&(compact||collapsed);
    if(independent)for(const [id,slot] of sideSlots.slots)floating[id]=slot.rect;
    return {root:alongside(main,independent?undefined:sidebar,dock,compact?wideRatio.current:sideRatio),floating,closed:[]};
  }
  function commandDesk(desk:Desktop){
    if(!showCommand||hasWindow(desk,'command'))return desk;
    if(floats.command)return floatWindow(desk,'command',floats.command);
    const bottom=seedDock(['command'],'command');
    return {...desk,root:desk.root?{kind:'split' as const,axis:'y' as const,
      fraction:room.height/Math.max(room.height+1,frame.height),first:desk.root,second:bottom}:bottom};
  }
  function save(desk:Desktop,id?:string){
    panes.maximize(undefined);panes.setDesktop(desk);
    if(id)panes.raise(id);
  }
  function close(id:string){
    panes.maximize(undefined);
    if(id==='command')command?.model.close();
    else if(permanent(id))save(closeWindow(snapshot(id==='view'),id));
    else sheetsAndAlgebra.find(s=>s.id===id)?.close();
  }
  function switchType(source:string,target:string){
    // The command editor owns one persistent program buffer. Its floating
    // portal has no desktop slot to exchange with the invoking window.
    if(target==='program'){onProgram();return;}
    if(target==='projective-ball'){
      if(!viewIds.includes(target))onProjectiveBall?.();
      else{panes.maximize(undefined);panes.raise(target);}
      return;
    }
    if(target==='dependencies'&&!viewIds.includes(target)){onDependencyWindow?.();return;}
    if(target==='dependencies'&&desktop?.floating.dependencies){
      panes.maximize(undefined);panes.raise(target);return;
    }
    const desk=source==='command'||target==='command'?commandDesk(snapshot()):snapshot();
    if(target==='command'&&!showCommand)command?.model.reveal();
    if(target==='line-space'&&!viewIds.includes(target))onLineSpace?.();
    if(target==='sphere-space'&&!viewIds.includes(target))onSphereSpace?.();
    if(target==='algebra'&&!algebra)onAlgebra();
    if(!hasWindow(desk,target)&&!permanent(source))close(source);
    save(changeWindow(desk,source,target),target);
  }
  function reveal(key:Pane){
    if(desktop?.closed.includes(key)){
      if(key==='view'){panes.openSheet.current?.(key);return;}
      const next=removeWindow(desktop,key);
      if(!next.root)next.root=seedDock([key],key);
      else{
        const other=key==='properties'?'objects':'properties';
        const peer=hasWindow(next,other)&&!next.floating[other];
        if(peer)next.root=moveDock(dropSeed(next,key,other),key,other,key==='properties'?'bottom':'top');
        else next.root=alongside(next.root,seedDock([key],key),dock,.27);
      }
      save(next,key);
    }else panes.raise(key);
  }
  useLayoutEffect(()=>{
    if(panes.reveal)panes.reveal.current=reveal;
    panes.closeView.current=()=>close('view');
    panes.openSheet.current=id=>{
      if(id==='dependencies'||id==='projective-ball'){
        save(openAuxiliaryWindow(snapshot(),id,area,room),id);
        return;
      }
      const previous=panes.lastWorkspace.current;
      const target=viewIds.includes(previous)&&previous!==id?previous:active;
      // Keep the responsive sidebar and the compact drawer independent until
      // the user actually moves a tool window or mixes floats with docks.
      if(!desktop&&viewIds.every(key=>slots.has(key))){
        const next=dockSheet({root:drawingTree(),closed:[],floating:{}},id,target,dock,sideRatio);
        panes.setDockTree(next.root!);
      }else save(dockSheet(snapshot(),id,target,dock,sideRatio),id);
    };
    if(drawing!==panes.active||desktop?.closed.includes('view')&&drawing==='view'&&sheets.length){
      panes.raise(sheets[0]?.id??'view');
      if(active==='algebra')panes.raise(active);
    }
    if(desktop&&desktop!==layout.desktop)panes.setDesktop(desktop);
    if(legacy&&legacy!==dockTree)panes.setDockTree(legacy);
  });
  const bars=[...free?.bars??[],...(!desktop||tucked)&&sideVisible?sideSlots.bars:[]];
  useLayoutEffect(()=>{
    const main=free?.bars??[];
    if(main.length!==temporary.size||main.some(b=>temporary.get(b.path)!==b.active))
      remember(new Map(main.map(b=>[b.path,b.active])));
  },[free,temporary]);
  const {drag:transfer,overlay}=useDockControls(editors.filter(e=>!permanent(e.id)||!desktop?.closed.includes(e.id)),free?.vacant,
    intent=>{
      const {source,target,scope}=intent;
      const desk=source==='command'||target==='command'||scope==='workspace'?commandDesk(snapshot()):snapshot();
      return planDock(desk,intent,{left:0,top:0,...frame},whole,collapsed&&!compact,slots.get(source)?.rect??floats[source]);
    },(root,id)=>save(applyDrop(snapshot(),root),id));

  function windowPane(id:string,content:ReactNode,hidden=false){
    const slot=slots.get(id),pane=paneKind(id);
    const off=hidden||permanent(id)&&!!desktop?.closed.includes(id)||isSide(id)&&collapsed&&(drawer||!compact);
    const blocked=!!maximized&&maximized!==id||!isSide(id)&&drawer&&!collapsed;
    const floating=floats[id];
    const size=id==='command'||maximized===id?frame:room;
    const rect=moving?.id===id?moving.rect:floating?fitWindow(pane,floating,size):slot?.rect??whole;
    return <WindowPane key={id} id={id} pane={pane} panes={panes} room={size} slot={slot} rect={rect}
      floating={!!floating} moving={moving?.id===id} hidden={off} blocked={blocked} transfer={transfer}
      title={typeChoices.find(e=>e.id===id)!.title} choices={switchChoices}
      camera={!!sheets.find(s=>s.id===id)?.camera}
      canDock={editors.some(e=>e.id!==id&&(!permanent(e.id)||!desktop?.closed.includes(e.id)))}
      change={target=>switchType(id,target)} close={()=>close(id)}
      preview={rect=>move(rect?{id,rect}:undefined)}
      returnToDock={desktop&&vacantFor(desktop.root,id)?()=>save(restoreWindow(desktop,id),id):undefined}
      detach={rect=>save(floatWindow(id==='command'?commandDesk(snapshot()):snapshot(),id,rect),id)}>{content}</WindowPane>;
  }
  const current=slots.get(drawing);
  const bounds=maximized===drawing?{...frame,left:0,top:0}:moving?.id===drawing?moving.rect:
    current?.rect??(floats[drawing]?fitWindow('view',floats[drawing],room):area);
  const hideTools=drawing==='projective-ball'||!!current?.hidden||drawing==='view'&&!!desktop?.closed.includes('view')||!!maximized&&maximized!==drawing;
  const disabled=drawer&&!collapsed||!!maximized;
  return <main ref={host} className="workspace" data-dock={dock} data-drawer={drawer||undefined}>
    {drawer&&!collapsed&&<button className="drawer-backdrop" aria-label="关闭侧栏" onClick={()=>panes.setCollapsed(true)}/>}
    {group?.mode==='tabs'&&<WorkspaceTabs bar={group.bar} active={active} sheets={sheetsAndAlgebra}
      choose={panes.raise} drag={transfer} inert={disabled}/>}
    {bars.map((bar,i)=><WorkspaceTabs key={i} bar={bar.bar} members={bar.ids} active={bar.active}
      sheets={[...tabs,commandEntry]} choose={panes.raise} drag={transfer} inert={disabled&&!bar.ids.some(isSide)}/>)}
    {command&&windowPane('command',command.content,!showCommand)}
    {strip&&frame.height>116&&<TileDivider label="命令窗口高度" target="command" disabled={disabled} reverse
      reset={()=>command?.model.setLayout(prev=>({...prev,dockHeight:39}))}
      split={{vertical:false,span:frame.height,min:frame.height-Math.min(214,Math.floor(frame.height*.35)),max:frame.height-39,
        size:room.height,rect:{left:0,top:room.height-2,width:frame.width,height:3}}}
      preview={value=>stage(value===undefined?undefined:{path:'command',fraction:value})}
      commit={value=>command?.model.setLayout(prev=>({...prev,dockHeight:Math.max(39,Math.min(214,Math.round(frame.height*(1-value))))}))}/>}
    {windowPane('objects',objects)}
    {windowPane('properties',properties)}
    {windowPane('view',<div className="viewport-content">{children}</div>)}
    {sheets.map(sheet=>windowPane(sheet.id,<div className="viewport-content">{sheet.content}</div>))}
    {algebraPane&&windowPane('algebra',algebraPane.content,!!algebraPane.hidden)}
    {!desktop&&sideVisible&&sideSlots.dividers.map(({split})=><TileDivider key="sidebar" split={split}
      label="对象窗口高度" target="objects-pane" disabled={!!maximized}
      preview={value=>stage(value===undefined?undefined:{path:'sidebar',fraction:value})}
      commit={value=>panes.splitTree(treeRatio(value*100))}/>)}
    {!desktop&&!!side&&<TileDivider split={{vertical:true,span:room.width-dividerWidth,
      min:dock==='left'?minObjects:room.width-dividerWidth-max,max:dock==='left'?max:room.width-dividerWidth-minObjects,
      size:dock==='left'?width:room.width-side,rect:{top:0,height:room.height,left:dock==='left'?width:room.width-side,width:dividerWidth}}}
      label="对象栏宽度" target="objects-pane" disabled={disabled} reverse={dock==='right'} reset={()=>panes.resize()}
      preview={value=>stage(value===undefined?undefined:{path:'width',fraction:value})}
      commit={value=>panes.resize(Math.round((dock==='left'?value:1-value)*(room.width-dividerWidth)))}/>}
    {group?.mode==='tile'&&group.divider&&<TileDivider split={group.divider} disabled={disabled}
      preview={setFraction} commit={value=>panes.setTileFraction(value,besideAlgebra)}/>}
    {free&&tree&&free.dividers.map(({path,id,split})=><TileDivider key={path} split={split} disabled={disabled}
      target={permanent(id)?id+'-pane':id} label={(editors.find(item=>item.id===id)?.title??'窗口')+(split.vertical?'分区宽度':'分区高度')}
      preview={value=>stage(value===undefined?undefined:{path,fraction:value})}
      commit={value=>{
        const next=resizeDock(tree,path,value);
        if(desktop)save({...desktop,root:tucked&&outer?.kind==='split'?
          {...outer,[dock==='left'?'second':'first']:next}:next});else panes.setDockTree(next);
      }}/>)}
    <div className="workspace-tools" hidden={hideTools} style={{...bounds,zIndex:maximized===drawing?10:floats[drawing]?panes.front===drawing?7:5:2}}
      inert={disabled&&!maximized}>{tools}</div>
    {overlay}
  </main>;
}

export function TileDivider({split,disabled,preview,commit,label,target,reverse,reset}:{
  split:TileSplit;disabled:boolean;preview:(value?:number)=>void;commit:(value:number)=>void;label?:string;target?:string;reverse?:boolean;reset?():void;
}){
  const drag=useRef<{id:number;start:number;split:TileSplit}|null>(null);
  const {vertical,min,max,span,size,rect}=split;
  const value=reverse?span-size:size;
  function cancel(){if(drag.current){drag.current=null;preview();}}
  useEffect(()=>{
    window.addEventListener('blur',cancel);
    return()=>{window.removeEventListener('blur',cancel);cancel();};
  },[vertical,span,disabled]);
  const axis=(e:PointerEvent)=>vertical?e.clientX:e.clientY;
  function move(e:PointerEvent,finish:boolean){
    const d=drag.current;
    if(d?.id!==e.pointerId)return;
    const next=splitFraction(d.split,axis(e)-d.start);
    if(!finish){preview(next);return;}
    if(next!==d.split.size/d.split.span)commit(next);
    cancel();
  }
  return <div className="tile-divider" role="separator" style={rect} tabIndex={0} inert={disabled}
    aria-label={label??(vertical?'主视图宽度':'主视图高度')} aria-controls={!target||target==='view'?'view-pane':target} aria-orientation={vertical?'vertical':'horizontal'}
    aria-valuemin={reverse?span-max:min} aria-valuemax={reverse?span-min:max} aria-valuenow={value} aria-valuetext={value+' 像素'}
    title={'拖动或用方向键调整, 双击'+(reset?'复位':'等分')} onDoubleClick={reset??(()=>commit(.5))}
    onPointerDown={e=>{
      if(!e.isPrimary||e.button!==0||drag.current)return;
      e.preventDefault();e.currentTarget.focus({preventScroll:true});
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={id:e.pointerId,start:axis(e),split};
    }}
    onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)} onLostPointerCapture={cancel} onPointerCancel={cancel}
    onKeyDown={e=>{
      if(drag.current){
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel();}
        return;
      }
      if(e.ctrlKey||e.altKey||e.metaKey)return;
      if(reset&&e.key==='Enter'){e.preventDefault();reset();return;}
      const key=reverse&&e.key==='Home'?'End':reverse&&e.key==='End'?'Home':e.key;
      const next=splitKey(split,key,e.shiftKey);
      if(next===undefined)return;
      e.preventDefault();e.stopPropagation();commit(next);
    }}/>;
}

function WindowPane({id,pane,title,panes,room,slot,rect,children,transfer,choices,blocked,hidden,
  floating,moving,preview,detach,returnToDock,change,close,camera,canDock}:{
  id:string;pane:FloatingPane;title:string;panes:WorkspaceProps['panes'];room:Available;
  slot?:DockSlot;rect:WindowRect;transfer:DockDrag;choices:{id:string;title:string}[];
  children:ReactNode;blocked:boolean;hidden:boolean;floating:boolean;moving:boolean;camera:boolean;canDock:boolean;
  preview(rect?:WindowRect):void;detach(rect:WindowRect):void;change(id:string):void;close():void;
  returnToDock?():void;
}){
  const {front,raise,maximize,maximized}=panes;
  const sidebar=isSide(id),command=id==='command',algebra=id==='algebra',view=id==='view',full=maximized===id;
  const Tag=sidebar?'aside':'section';
  const focus=()=>raise(id);
  const drag=useRef<{pointer:number;start:WindowRect;x:number;y:number;resize:boolean;moved:boolean}|null>(null);
  const stop=()=>{if(drag.current){drag.current=null;preview();}};
  function cancel(){stop();transfer.cancel();}
  useEffect(()=>{
    function escape(e:globalThis.KeyboardEvent){if(e.key==='Escape'&&drag.current)cancel();}
    window.addEventListener('blur',stop);
    window.addEventListener('keydown',escape);
    return()=>{window.removeEventListener('blur',stop);window.removeEventListener('keydown',escape);stop();};
  },[full,room,hidden]);
  function detached(){
    const width=Math.min(rect.width,Math.round(room.width*.72));
    const height=Math.min(rect.height,Math.round(room.height*.78));
    return fitWindow(pane,{width,height,left:rect.left+16,top:rect.top+18},room);
  }
  function begin(e:PointerEvent<HTMLElement>,resize:boolean){
    if(full||!e.isPrimary||e.button!==0||drag.current)return;
    if(!resize&&(e.target as HTMLElement).closest('button,select,input,textarea,a,label,summary,.command-area,[role="button"]'))return;
    e.preventDefault();
    let start=rect;
    if(!floating){
      const header=e.currentTarget.getBoundingClientRect();
      const grip=(e.clientX-header.left)/Math.max(1,header.width);
      const small=detached();
      start={...small,left:Math.round(rect.left+grip*(rect.width-small.width)),top:rect.top};
    }
    drag.current={pointer:e.pointerId,start,x:e.clientX,y:e.clientY,resize,moved:false};
    if(resize)e.currentTarget.setPointerCapture(e.pointerId);
    else transfer.start(e,id,stop);
  }
  function update(e:PointerEvent<HTMLElement>,finish:boolean){
    const d=drag.current;
    if(d?.pointer!==e.pointerId)return;
    const dx=e.clientX-d.x,dy=e.clientY-d.y;
    if(Math.hypot(dx,dy)>(d.resize?0:5))d.moved=true;
    if(!d.resize&&transfer.update(e,finish)){stop();return;}
    if(!d.moved){if(finish)stop();return;}
    const next=adjustWindow(pane,d.start,room,d.resize,dx,dy);
    if(finish){stop();detach(next);}
    else preview(next);
  }
  function arrows(e:KeyboardEvent,resize:boolean){
    if(!floating||full||!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const step=e.shiftKey?1:12;
    detach(adjustWindow(pane,rect,room,resize,
      e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,
      e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0));
  }
  const toggleMax=()=>{focus();maximize(full?undefined:id);};
  const controls={
    onPointerMove:(e:PointerEvent<HTMLElement>)=>update(e,false),onPointerUp:(e:PointerEvent<HTMLElement>)=>update(e,true),
    onPointerCancel:cancel,onLostPointerCapture:cancel,
  };
  const caption=<><Icon name={windowIcon(id,camera)} size={16}/><span>{title}</span></>;
  const header={
    drag:{...controls,onPointerDown:(e:PointerEvent<HTMLElement>)=>begin(e,false),
      onDoubleClick:(e:React.MouseEvent)=>{
        if((e.target as HTMLElement).closest('button,select,label,input,.command-area'))return;
        if(e.ctrlKey&&returnToDock)returnToDock();else toggleMax();
      }},
    title:!isWorkspaceView(id)?<h2 className="pane-type" aria-label={title}>{caption}</h2>:
    <label className="pane-type" title="更改窗口类型">
      {caption}<Icon name="down" size={12}/>
      <select ref={hoverSelect} value={id} aria-label={'窗口类型 | '+title} onChange={e=>{
        const next=e.target.value;
        if(next==='dock')transfer.open(id,e.currentTarget);
        else if(next==='restore')returnToDock?.();
        else if(next==='float')detach(detached());
        else if(next!==id)change(next);
      }}>
        {choices.map(item=><option key={item.id} value={item.id} data-click-only={!isWorkspaceView(item.id)||undefined}>{item.title}</option>)}
        {(!floating||canDock||returnToDock)&&<optgroup label="排列">
          {!floating&&<option value="float" data-click-only>独立浮动</option>}
          {returnToDock&&<option value="restore" data-click-only>停回原位</option>}
          {canDock&&<option value="dock" data-click-only>停靠到...</option>}
        </optgroup>}
      </select>
    </label>,
    actions:<>
      <button type="button" className="window-max" aria-label={(full?'还原':'最大化')+title} title={full?'还原':'最大化'} onClick={toggleMax}>
        <Icon name={full?'restoreWindow':'maximize'} size={15}/>
      </button>
      <button type="button" className="window-close" aria-label={'关闭'+title} title="关闭" onClick={close}><Icon name="close" size={16}/></button>
    </>
  };
  const elevated=floating||moving;
  const suggestions=command&&suggestionsPlacement({...room,height:room.height+headerHeight},
    {...rect,top:(full?0:rect.top)+headerHeight,height:39});
  const style=full?{...room,left:0,top:0,zIndex:9}:{...rect,zIndex:moving?8:command&&front===id?7:elevated?front===id?6:4:command?2:undefined};
  return <Tag data-dock-target={id} data-current={panes.active===id||undefined} id={permanent(id)?id+'-pane':id}
    aria-label={view?'三维绘图区':title} tabIndex={-1}
    role={slot?.mode==='tabs'?'tabpanel':algebra?'dialog':undefined} data-arranged={elevated?undefined:slot?.mode}
    data-maximized={full||undefined} data-floating={elevated||undefined}
    data-down={suggestions&&suggestions.down||undefined}
    className={command?'command-window':algebra?'algebra-window':sidebar?'sidebar':view?'viewport-panel':
      'viewport-panel '+(camera?'camera-window':id==='dependencies'?'dependency-window':id==='projective-ball'?'projective-ball-window':'plane-window')}
    hidden={hidden} inert={blocked||hidden||slot?.hidden} onPointerDownCapture={focus} onFocusCapture={focus}
    style={{...style,...suggestions&&{'--command-list-height':suggestions.maxHeight+'px'},position:'absolute',visibility:slot?.hidden?'hidden':undefined}}>
    <PaneHeader value={header}>
      {children}
    </PaneHeader>
    {floating&&!full&&<button className="pane-resize" aria-label={'调整'+title+'大小'} title="拖动或用方向键调整大小"
      {...controls} onPointerDown={e=>begin(e,true)} onKeyDown={e=>arrows(e,true)}><Icon name="resize" size={15}/></button>}
  </Tag>;
}
