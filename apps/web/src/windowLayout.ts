import type {Desktop,DockNode} from '@projective3d/document';
import {activateDock,detachDock,dockIds,mapDock,moveDock,pruneDock,reconcileDock,restoreDock,seedDock,vacantFor} from './workspaceDock.ts';
import {fitWindow,type Available,type Dock,type Pane,type WindowRect} from './workspaceLayout.ts';

export const panelNames={view:'3D 视图',objects:'对象',properties:'属性'};
export const algebraTitle='代数视图';
type EditorChoice={id:string;title:string;camera?:boolean};
/** The type picker is independent of open order, visibility and layout.
 * Extra cameras and plane views retain their individual names and keys. */
export function editorTypes(sheets:readonly EditorChoice[]) {
  return [
    {id:'view',title:panelNames.view},
    ...sheets.filter(s=>s.camera||s.id.startsWith('camera-')),
    ...sheets.filter(s=>s.id.startsWith('plane-')),
    {id:'algebra',title:algebraTitle},
    {id:'line-space',title:'直线空间'},
    {id:'sphere-space',title:'球空间'},
    {id:'program',title:'编程区'},
    {id:'dependencies',title:'依赖关系'},
    {id:'projective-ball',title:'无穷远平面'},
    {id:'objects',title:panelNames.objects},
    {id:'properties',title:panelNames.properties},
    {id:'command',title:'命令'},
  ];
}
export const permanent=(id:string):id is Pane=>Object.hasOwn(panelNames,id);
export const isSide=(id:string)=>id==='properties'||id==='objects';
export const isWorkspaceView=(id:string)=>id==='view'||id.startsWith('camera-')||id.startsWith('plane-')||id==='algebra'||id==='line-space'||id==='sphere-space';
export const hasWindow=(desk:Desktop,id:string)=>!!desk.floating[id]||!!desk.root&&dockIds(desk.root).includes(id);

export function alongside(main:DockNode|undefined,sidebar:DockNode|undefined,dock:Dock,ratio:number):DockNode|undefined{
  if(!main||!sidebar)return main??sidebar;
  return {kind:'split',axis:'x',fraction:dock==='left'?ratio:1-ratio,
    first:dock==='left'?sidebar:main,second:dock==='left'?main:sidebar};
}

// Move the existing inspector column, including any reserved slots. A command
// strip spanning the whole desk keeps its own split and height.
export function dockSidebar(desk:Desktop|undefined,dock:Dock):Desktop|undefined{
  if(!desk?.root)return desk;
  const strip=(node:DockNode)=>node.kind==='vacant'?node.id==='command':
    node.kind==='tabs'&&node.ids.length===1&&node.active==='command';
  function place(node:DockNode):DockNode{
    if(node.kind==='split'&&node.axis==='y'){
      if(strip(node.first))return {...node,second:place(node.second)};
      if(strip(node.second))return {...node,first:place(node.first)};
    }
    const main=pruneDock(node,id=>!isSide(id));
    if(!main||main===node)return node;
    const peers=pruneDock(node,id=>id!=='objects');
    if(node.kind==='split'&&node.axis==='x'){
      // If properties were moved away, objects may still have a column.
      const left=main===node.second||peers===node.second;
      const right=main===node.first||peers===node.first;
      if(left||right){
        if(dock==='left'?left:right)return node;
        return {...node,first:node.second,second:node.first,fraction:1-node.fraction};
      }
    }
    // A mixed tab group or independently docked properties panel is a
    // custom layout. Extract only the objects tab, leaving its peers in place.
    if(!dockIds(node).includes('objects'))return node;
    return alongside(peers,seedDock(['objects'],'objects'),dock,.27)!;
  }
  const root=place(desk.root);
  return root===desk.root?desk:{...desk,root};
}

// Closing the last drawing must not hand its area to the inspectors. Keep
// the primary view's slot, never the identity of a deleted plane or camera.
function pruneWindows(desk:Desktop,keep:(id:string)=>boolean){
  const {root}=desk;
  if(!root)return;
  const next=pruneDock(root,keep);
  if(!next||next===root)return next;
  const remaining=dockIds(next);
  if(!remaining.length)return;
  if(vacantFor(next,'view'))return next;
  const last=dockIds(root).findLast(id=>isWorkspaceView(id)&&!keep(id))??
    Object.keys(desk.floating).find(id=>isWorkspaceView(id)&&vacantFor(root,id)&&!keep(id));
  if(!last||last!=='view'&&!desk.closed.includes('view')&&!desk.floating.view)return next;
  const saved=pruneDock(root,id=>id===last||keep(id))!;
  const empty=vacantFor(saved,last)?saved:detachDock(saved,last);
  if(!empty||!vacantFor(empty,last))return next;
  return last==='view'?empty:mapDock(empty,id=>id===last?'view':id);
}

// Closing, detaching and switching type change only placement. Each editor
// keeps its own React key, canvas, draft and undo history.
export function removeWindow(desk:Desktop,id:string):Desktop{
  const floating={...desk.floating};
  delete floating[id];
  return {root:pruneDock(desk.root,k=>k!==id),floating,closed:desk.closed.filter(k=>k!==id)};
}
export function closeWindow(desk:Desktop,id:string):Desktop{
  if(permanent(id)&&desk.closed.includes(id))return desk;
  const next=removeWindow(desk,id);
  if(isWorkspaceView(id))next.root=pruneWindows(desk,key=>key!==id);
  else if(next.root&&!dockIds(next.root).length)next.root=undefined;
  if(permanent(id))next.closed.push(id);
  return next;
}
export function floatWindow(desk:Desktop,id:string,rect:WindowRect):Desktop{
  const root=desk.root&&detachDock(desk.root,id);
  return {root,floating:{...desk.floating,[id]:rect},closed:desk.closed.filter(k=>k!==id)};
}
export function auxiliaryRect(area:WindowRect,room:Available):WindowRect{
  const width=Math.min(area.width,Math.max(540,area.width*.76));
  const height=Math.min(area.height,Math.max(360,area.height*.8));
  const rect={width,height,left:area.left+(area.width-width)/2,top:area.top+(area.height-height)/2};
  return fitWindow('view',rect,room);
}
// New direction sheets open on the right without replacing a camera or
// moving an existing dock. Restored panes keep their saved slot.
export function infinityRect(area:WindowRect,room:Available):WindowRect{
  const width=Math.min(area.width,Math.max(390,area.width*.51));
  return fitWindow('view',{width,height:area.height,left:area.left+area.width-width,top:area.top},room);
}
export function openAuxiliaryWindow(desk:Desktop,id:'dependencies'|'projective-ball',area:WindowRect,room:Available):Desktop{
  if(hasWindow(desk,id))return desk;
  return floatWindow(desk,id,id==='projective-ball'?infinityRect(area,room):auxiliaryRect(area,room));
}
export function openDependencyWindow(desk:Desktop,area:WindowRect,room:Available):Desktop{
  return openAuxiliaryWindow(desk,'dependencies',area,room);
}
export function restoreWindow(desk:Desktop,id:string):Desktop{
  if(!desk.root||!vacantFor(desk.root,id))return desk;
  return applyDrop(desk,restoreDock(desk.root,id));
}
function fillWorkspace(root:DockNode,id:string){
  const restored=restoreDock(root,'view');
  return id==='view'?restored:mapDock(restored,key=>key==='view'?id:key);
}
// Only explicit creation invokes this. Restoring a drawing or focusing an
// existing view keeps the saved placement, including floating rectangles.
export function dockSheet(desk:Desktop,id:string,active:string,dock:Dock,sideRatio:number):Desktop{
  if(hasWindow(desk,id))return desk;
  if(desk.root&&desk.closed.includes('view')&&vacantFor(desk.root,'view'))
    return applyDrop(desk,fillWorkspace(desk.root,id));
  const target=isWorkspaceView(active)&&hasWindow(desk,active)?active:'view';
  const next=restoreWindow(desk,target);
  const ids=next.root?dockIds(next.root):[];
  const first=ids.find(isWorkspaceView);
  if(ids.includes(target))return applyDrop(next,moveDock(dropSeed(next,id,target),id,target,'right'));
  if(next.floating[target]){
    // A previously floating view has no surrounding tree to split. Return
    // the view and the requested sheet together, leaving the tools in place.
    if(first){
      const cameras=applyDrop(next,moveDock(dropSeed(next,target,first),target,first,'right'));
      return applyDrop(cameras,moveDock(dropSeed(cameras,id,target),id,target,'right'));
    }
    const pair=moveDock(seedDock([target,id],target),id,target,'right');
    return applyDrop(next,alongside(pair,next.root,dock,sideRatio)!);
  }
  if(first)return applyDrop(next,moveDock(dropSeed(next,id,first),id,first,'right'));
  return applyDrop(next,alongside(seedDock([id],id),next.root,dock,sideRatio)!);
}
export function changeWindow(desk:Desktop,source:string,target:string):Desktop{
  if(source===target)return desk;
  const replace=(id:string)=>id===source?target:id===target?source:id;
  const floating=Object.fromEntries(Object.entries(desk.floating).map(([id,rect])=>[replace(id),rect]));
  const closed=desk.closed.filter(k=>k!==target);
  if(permanent(source)&&!hasWindow(desk,target))closed.push(source);
  // Switching a floating editor to the closed primary view can reclaim
  // the blank slot. Never rename that slot to a now-absent editor.
  let root=desk.root;
  if(target==='view'&&desk.closed.includes(target)&&vacantFor(root,target)){
    if(desk.floating[source]&&!vacantFor(root,source))return {closed,floating,root};
    root=pruneDock(root,id=>id!==target);
  }
  return {closed,floating,root:root&&activateDock(mapDock(root,replace),target)};
}

// Include the two windows involved in a drop, leaving other floats alone.
export function dropSeed(desk:Desktop,source:string,target:string){
  const root=pruneDock(desk.root,id=>!(desk.floating[id]&&(id===source||id===target)));
  const ids=new Set(root?dockIds(root):[]);
  ids.add(target);ids.add(source);
  return root?reconcileDock(root,[...ids]):seedDock([...ids],target);
}
export function applyDrop(desk:Desktop,root:DockNode):Desktop{
  const placed=new Set(dockIds(root));
  const floating=Object.fromEntries(Object.entries(desk.floating).filter(([id])=>!placed.has(id)));
  return {root,closed:desk.closed.filter(id=>!placed.has(id)),floating};
}

// Opening a sheet or restoring an old layout must never leave a live editor
// unplaced. Prune missing plane carriers without touching surviving siblings.
export function syncWindows(desk:Desktop,ids:string[],fallback:Record<string,WindowRect>,active:string):Desktop{
  const visible=new Set(ids.filter(id=>!permanent(id)||!desk.closed.includes(id)));
  const vacant=desk.closed.includes('view')&&vacantFor(desk.root,'view');
  let root=pruneWindows(desk,id=>visible.has(id)||vacant&&id==='view');
  const docked=new Set(root?dockIds(root):[]);
  if(!docked.size)root=undefined;
  const floating={...desk.floating};
  let changed=root!==desk.root;
  for(const id of Object.keys(floating)){
    if(!visible.has(id)){delete floating[id];changed=true;}
  }
  for(const id of visible){
    if(docked.has(id)||floating[id])continue;
    changed=true;
    if(root&&isWorkspaceView(id)&&desk.closed.includes('view')&&vacantFor(root,'view')){
      root=fillWorkspace(root,id);
      docked.add(id);
    }else if(fallback[id]&&(!root||!permanent(id)))floating[id]=fallback[id];
    else docked.add(id);
  }
  if(docked.size)root=root?reconcileDock(root,[...docked]):seedDock([...docked],active);
  if(root)root=activateDock(root,active);
  return !changed&&root===desk.root?desk:{root,floating,closed:desk.closed};
}
