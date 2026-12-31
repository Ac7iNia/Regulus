import {readDock,readDesktop,type DockNode} from '@projective3d/document';
import {readLayout,readRect,defaultLayout,type WorkspaceLayout,type WindowRect} from './workspaceLayout.ts';
import {commandDefault,readCommandPlacement,type CommandPlacement} from './commandPlacement.ts';
import {cameraWindow,type CameraWindow} from './workspaceCameras.ts';
import {dockIds,reconcileDock} from './workspaceDock.ts';
import {changeWindow,dockSheet,hasWindow,isWorkspaceView} from './windowLayout.ts';
import {maxExtraCameras,maxPlaneWindows,type ViewLayout} from './workspaceViews.ts';

type Slot={id:string;rect?:WindowRect};
export type PresetLayout={
  layout:WorkspaceLayout;command:CommandPlacement;active:string;algebra:boolean;
  lineSpace?:boolean;
  sphereSpace?:boolean;
  dependencies?:boolean;
  projectiveBall?:boolean;
  cameras:readonly Slot[];planes:readonly Slot[];
};
export type WorkspacePreset=PresetLayout&{name:string};
export const presetKey='projective3d.workspacePresets.v1';
export const maxName=48;

const tabs=(id:string):DockNode=>({kind:'tabs',ids:[id],active:id});
export const sideBySide=(other:string,fraction:number):DockNode=>({
  kind:'split',axis:'x',fraction,first:tabs('view'),second:tabs(other)
});
// On a blank launch keep local tool placement, but never reopen an editor
// belonging to the previous drawing. Saved files and presets bypass this.
export function startupWorkspace(local:WorkspaceLayout):ViewLayout{
  const {view,arrangement,dockTree,dock}=local;
  const live=new Set(['view']);
  let desktop=local.desktop;
  if(!desktop)return {view,arrangement,dockTree:readDock(dockTree,live)};
  if(!hasWindow(desktop,'view')){
    // The type picker may have put algebra in the main view's former slot.
    const other=desktop.root&&dockIds(desktop.root).find(isWorkspaceView);
    if(other)desktop=changeWindow(desktop,other,'view');
    else desktop=dockSheet(desktop,'view','view',dock,.27);
  }
  return {view,arrangement,desktop:readDesktop(desktop,live)};
}

const basic={active:'view',command:commandDefault,planes:[],cameras:[],algebra:false};
export const builtInPresets:WorkspacePreset[]=[
  {...basic,name:'空间作图',layout:{...defaultLayout,arrangement:'tabs'}},
  {...basic,name:'双 3D 视图',cameras:[{id:'camera-2'}],layout:{...defaultLayout,dockTree:sideBySide('camera-2',.5)}},
  {...basic,name:'代数研究',algebra:true,layout:{...defaultLayout,dockTree:sideBySide('algebra',.62)}}
];

function presetName(name:string){
  const value=name.trim();
  if(!value||value.length>maxName)throw new Error('请输入 1 到 '+maxName+' 个字符的名称');
  return value;
}

// A preset contains no pose, formula, tool, selection or visibility data.
// Validate on both capture and read so additional fields never leak into it.
export function capturePreset(name:string,current:PresetLayout):WorkspacePreset{
  const {layout,command,active,algebra}=current;
  if(!layout||!['left','right'].includes(layout.dock)||typeof layout.collapsed!=='boolean'||
     typeof algebra!=='boolean'||!command||typeof command.floating!=='boolean'||
     current.projectiveBall!==undefined&&typeof current.projectiveBall!=='boolean')throw new Error('工作区布局无效');
  const live=new Set(['view']);
  if(algebra)live.add('algebra');
  if(current.lineSpace===true)live.add('line-space');
  if(current.sphereSpace===true)live.add('sphere-space');
  if(current.dependencies===true)live.add('dependencies');
  if(current.projectiveBall===true)live.add('projective-ball');
  function slots(list:readonly Slot[],camera:boolean){
    if(!Array.isArray(list)||list.length>(camera?maxExtraCameras:maxPlaneWindows))throw new Error('窗口清单无效');
    return list.map(({id,rect}:Slot)=>{
      const key=camera?id:'plane-'+id;
      if(typeof id!=='string'||!id||id.length>4096||live.has(key)||
        camera&&!/^camera-([2-9]|[1-9]\d{1,3})$/.test(id))throw new Error('窗口标识无效');
      live.add(key);
      const bounds=readRect(rect);
      return bounds?{id,rect:bounds}:{id};
    });
  }
  const cameras=slots(current.cameras,true),planes=slots(current.planes,false);
  const dockTree=readDock(layout.dockTree,live);
  const desktop=readDesktop(layout.desktop,live);
  if(layout.dockTree&&!dockTree)throw new Error('分割布局无效');
  return {
    name:presetName(name),algebra,active:live.has(active)?active:'view',cameras,planes,
    ...current.lineSpace===true&&{lineSpace:true},
    ...current.sphereSpace===true&&{sphereSpace:true},
    ...current.dependencies===true&&{dependencies:true},
    ...current.projectiveBall===true&&{projectiveBall:true},
    command:readCommandPlacement(JSON.stringify(command)),
    layout:readLayout(JSON.stringify({...layout,dockTree,desktop}))
  };
}

export function readPresets(source:string|null):WorkspacePreset[]{
  if(!source)return [];
  const data:unknown=JSON.parse(source);
  if(!Array.isArray(data))throw new Error('本机预设清单无效');
  const names=new Set(builtInPresets.map(p=>p.name));
  return data.map(item=>{
    const preset=capturePreset(item.name,item);
    if(names.has(preset.name))throw new Error('工作区名称重复');
    names.add(preset.name);
    return preset;
  });
}

export function editPresets(list:readonly WorkspacePreset[],index:number,next?:WorkspacePreset){
  const copy=list.slice();
  if(index<0||index>list.length||!next&&index===list.length)throw new Error('请选择工作区预设');
  if(!next)copy.splice(index,1);
  else{
    const name=presetName(next.name);
    if(builtInPresets.some(p=>p.name===name)||list.some((p,i)=>i!==index&&p.name===name))
      throw new Error('工作区名称已使用');
    copy[index]=capturePreset(name,next);
  }
  return copy;
}

// Match existing camera IDs first, then reuse unmatched cameras before
// cloning the current pose. A plane is only reopened on its own carrier.
export function arrangePreset(preset:WorkspacePreset,current:readonly CameraWindow[],open:readonly string[],
  carriers:ReadonlySet<string>,pose:Pick<CameraWindow,'projection'|'camera'>|undefined){
  const cameras=current.slice(),mapped=new Map<string,string>();
  const spare=cameras.filter(c=>!preset.cameras.some(p=>p.id===c.id));
  for(const slot of preset.cameras){
    let camera=current.find(c=>c.id===slot.id)??spare.shift();
    if(!camera){
      // A preset may list camera-3 before camera-2. Taking the first free
      // number here would swap their positions the next time it is applied.
      camera=cameraWindow(slot.id,pose?.projection,pose?.camera,cameras);
      cameras.push(camera);
    }
    mapped.set(slot.id,camera.id);
    const {closed:_,...rest}=camera;
    cameras[cameras.indexOf(camera)]={...rest,rect:slot.rect};
  }
  const planes=preset.planes.filter(s=>carriers.has(s.id));
  const wanted=new Set(['view',...mapped.values(),...planes.map(s=>'plane-'+s.id)]);
  if(preset.algebra)wanted.add('algebra');
  if(preset.lineSpace)wanted.add('line-space');
  if(preset.sphereSpace)wanted.add('sphere-space');
  if(preset.dependencies)wanted.add('dependencies');
  if(preset.projectiveBall)wanted.add('projective-ball');
  const extra=[...open.map(id=>'plane-'+id),...cameras.filter(c=>!c.closed).map(c=>c.id)].filter(id=>!wanted.has(id));
  const map=(id:string)=>mapped.get(id)??id;
  function replace(node:DockNode):DockNode{
    if(node.kind==='split')return {...node,first:replace(node.first),second:replace(node.second)};
    if(node.kind==='vacant')return {...node,id:map(node.id)};
    return {...node,active:map(node.active),ids:node.ids.map(map)};
  }
  // Keep other windows accessible as tabs. Never destroy them just to match
  // a preset created on a different drawing.
  const tree=preset.layout.dockTree;
  const matched=tree&&readDock(replace(tree),wanted);
  const active=map(preset.active);
  const layout={...preset.layout,dockTree:matched&&reconcileDock(matched,[...wanted,...extra])};
  const desktop=preset.layout.desktop;
  if(desktop)layout.desktop=readDesktop({
    ...desktop,root:desktop.root&&replace(desktop.root),
    floating:Object.fromEntries(Object.entries(desktop.floating).map(([id,r])=>[map(id),r]))
  },wanted);
  if(!matched&&extra.length&&wanted.size===1)layout.arrangement='tabs';
  return {layout,cameras,planes,command:preset.command,algebra:preset.algebra,active:wanted.has(active)?active:'view',
    ...preset.dependencies&&{dependencies:true},
    ...preset.projectiveBall&&{projectiveBall:true},
    ...preset.sphereSpace&&{sphereSpace:true},
    ...preset.lineSpace&&{lineSpace:true}};
}
