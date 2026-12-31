import type {DockNode} from '@projective3d/document';
import {dividerWidth,minObjects,minViewport,tabHeight,type WindowRect,type TileSplit} from './workspaceLayout.ts';
export {readDock,type DockNode} from '@projective3d/document';

export type DockSide='left'|'right'|'top'|'bottom'|'center';
type TabGroup=Extract<DockNode,{kind:'tabs'}>;
type Vacant=Extract<DockNode,{kind:'vacant'}>;
type Split=Extract<DockNode,{kind:'split'}>;
const tabs=(ids:string[],active=ids[0]):TabGroup=>({kind:'tabs',ids,active});
export function dockIds(node:DockNode):string[]{
  if(node.kind==='vacant')return [];
  return node.kind==='tabs'?node.ids:[...dockIds(node.first),...dockIds(node.second)];
}
export const utilityPane=(id:string)=>id==='objects'||id==='properties'||id==='command'||id==='projective-ball';
function everySlot(node:DockNode,test:(id:string)=>boolean):boolean{
  if(node.kind==='split')return everySlot(node.first,test)&&everySlot(node.second,test);
  return node.kind==='vacant'?test(node.id):node.ids.every(test);
}

// The first drop converts the current grid to splits. Use the actual gaps,
// including a separate algebra column and incomplete last rows.
export function seedDock(ids:string[],active:string,slots?:WindowRect[]):DockNode{
  if(slots&&ids.length>1){
    for(const axis of ['x','y'] as const){
      const pos=axis==='x'?'left':'top',size=axis==='x'?'width':'height';
      const end=(s:WindowRect)=>s[pos]+s[size];
      const order=slots.map((_,i)=>i).sort((i,j)=>slots[i][pos]-slots[j][pos]);
      let boundary=end(slots[order[0]]);
      for(let j=1;j<order.length;j++){
        const start=slots[order[j]][pos];
        if(boundary<start){
          const a=order.slice(0,j),b=order.slice(j);
          const w=boundary-slots[a[0]][pos],v=Math.max(...b.map(i=>end(slots[i])))-start;
          const build=(part:number[])=>seedDock(part.map(i=>ids[i]),active,part.map(i=>slots[i]));
          return {kind:'split',axis,fraction:w/(w+v),first:build(a),second:build(b)};
        }
        boundary=Math.max(boundary,end(slots[order[j]]));
      }
    }
  }
  return tabs(ids,ids.includes(active)?active:ids[0]);
}

function visit(node:DockNode,leaf:(group:TabGroup)=>DockNode|undefined,
  vacancy:(slot:Vacant)=>DockNode|undefined=slot=>slot):DockNode|undefined{
  if(node.kind==='tabs')return leaf(node);
  if(node.kind==='vacant')return vacancy(node);
  const first=visit(node.first,leaf,vacancy),second=visit(node.second,leaf,vacancy);
  if(!first||!second)return first??second;
  return first===node.first&&second===node.second?node:{...node,first,second};
}

function retain(group:TabGroup,keep:(id:string)=>boolean){
  const ids=group.ids.filter(keep);
  if(!ids.length)return;
  if(ids.length===group.ids.length)return group;
  const previous=group.ids.slice(0,group.ids.indexOf(group.active)).findLast(keep);
  return tabs(ids,ids.includes(group.active)?group.active:previous??ids[0]);
}

// Closing a window removes its slot, never its siblings. New editors join
// the main tab group until moved, or the first dock when 3D floats.
export function pruneDock(node:DockNode|undefined,keep:(id:string)=>boolean){
  return node&&visit(node,g=>retain(g,keep),v=>keep(v.id)?v:undefined);
}
export function mapDock(node:DockNode,rename:(id:string)=>string){
  return visit(node,g=>tabs(g.ids.map(rename),rename(g.active)),v=>({...v,id:rename(v.id)}))!;
}

// Only a neighbouring work area may grow when a view leaves its tile.
// Keep a blank slot next to inspectors, even when the last 3D view floats.
export function detachDock(tree:DockNode,id:string){
  function detach(node:DockNode,peer?:DockNode):DockNode|undefined{
    if(node.kind==='vacant')return node;
    if(node.kind==='tabs'){
      const kept=retain(node,k=>k!==id);
      if(kept)return kept;
      if(peer&&(utilityPane(id)||!everySlot(peer,k=>!utilityPane(k))))return {kind:'vacant',id};
      return;
    }
    const first=detach(node.first,node.second),second=detach(node.second,node.first);
    if(!first||!second)return first??second;
    return first===node.first&&second===node.second?node:{...node,first,second};
  }
  const next=detach(tree);
  return next&&dockIds(next).length?next:undefined;
}
export function vacantFor(node:DockNode|undefined,id:string):boolean{
  return !!node&&(node.kind==='split'?vacantFor(node.first,id)||vacantFor(node.second,id):node.kind==='vacant'&&node.id===id);
}
export function restoreDock(node:DockNode,id:string){
  return visit(node,g=>g,v=>v.id===id?tabs([id]):v)!;
}
export function reconcileDock(node:DockNode,ids:readonly string[]):DockNode{
  const live=new Set(ids),missing=new Set(ids);
  const tree=visit(node,group=>{
    for(const id of group.ids)missing.delete(id);
    return retain(group,id=>live.has(id));
  });
  if(!tree||!dockIds(tree).length)return tabs([...ids]);
  if(!missing.size)return tree;
  const primary=live.has('view')&&!missing.has('view')?'view':dockIds(tree)[0];
  return visit(tree,g=>g.ids.includes(primary)?tabs([...g.ids,...missing],g.active):g)!;
}

export function activateDock(node:DockNode,id:string){
  return visit(node,g=>g.active!==id&&g.ids.includes(id)?{...g,active:id}:g)!;
}

export function moveDock(node:DockNode,source:string,target:string,side:DockSide):DockNode{
  // Allow dragging the selected tab to an edge of its own group.
  let moved=false;
  const rest=visit(node,g=>{
    if(!g.ids.includes(source))return g;
    const other=retain(g,id=>id!==source);
    if(source===target&&other)target=other.active;
    moved=true;
    return other;
  });
  if(!moved||!rest)return node;
  let placed=false;
  const next=visit(rest,g=>{
    if(!g.ids.includes(target))return g;
    placed=true;
    if(side==='center'){
      const ids=[...g.ids];
      ids.splice(ids.indexOf(target)+1,0,source);
      return tabs(ids,source);
    }
    const before=side==='left'||side==='top',single=tabs([source]);
    return {kind:'split',axis:side==='left'||side==='right'?'x':'y',fraction:.5,
      first:before?single:g,second:before?g:single};
  });
  return placed?next!:node;
}

export function resizeDock(node:DockNode,path:string,fraction:number):DockNode{
  if(node.kind!=='split'||!(fraction>0&&fraction<1))return node;
  if(!path)return {...node,fraction};
  const key=path[0]==='0'?'first':'second';
  return {...node,[key]:resizeDock(node[key],path.slice(1),fraction)};
}

// The imported automatic layout uses a 3px sidebar seam and an inset
// separator at the top edge of the command strip. Preserve those dimensions.
function seam(n:Split){
  const strip=n.second.kind==='vacant'?n.second.id==='command':
    n.second.kind==='tabs'&&n.second.ids.length===1&&n.second.ids[0]==='command';
  if(n.axis==='y'&&strip)return 0;
  if(n.axis==='x'&&(everySlot(n.first,utilityPane)||everySlot(n.second,utilityPane)))return dividerWidth;
  return 4;
}
// The tree describes preferences. Only the resulting rectangles are constrained
// by screen size. Narrow branches temporarily share a tab strip.
function measure(node:DockNode):{width:number;height:number;minWidth:number;minHeight:number}{
  if(node.kind==='vacant')return measure(tabs([node.id]));
  if(node.kind==='tabs'){
    if(node.ids.length===1&&node.ids[0]==='command')
      return {width:328,height:39,minWidth:328,minHeight:39};
    if(node.ids.every(id=>id==='objects'||id==='properties'))
      return {width:minObjects,height:132,minWidth:minObjects,minHeight:132};
    const algebra=node.ids.length===1&&node.ids[0]==='algebra';
    const width=algebra?296:minViewport,height=algebra?220:290;
    return {width,height,minWidth:width,minHeight:height};
  }
  const a=measure(node.first),b=measure(node.second),gap=seam(node);
  return {
    width:node.axis==='x'?a.width+gap+b.width:Math.max(a.width,b.width),
    height:node.axis==='y'?a.height+gap+b.height:Math.max(a.height,b.height),
    minWidth:Math.max(a.minWidth,b.minWidth),minHeight:Math.max(a.minHeight,b.minHeight)
  };
}
export type DockSlot={mode:'tile'|'tabs';rect:WindowRect;hidden:boolean};
export function arrangeDock(tree:DockNode,room:WindowRect,active:string,temporary?:ReadonlyMap<string,string>){
  const slots=new Map<string,DockSlot>();
  const vacant=new Map<string,WindowRect>();
  const bars:{path:string;bar:WindowRect;ids:string[];active:string}[]=[];
  const dividers:{path:string;split:TileSplit;id:string}[]=[];
  function layout(n:DockNode,rect:WindowRect,path:string){
    const {top,left,width,height}=rect;
    if(n.kind==='vacant'){vacant.set(n.id,rect);return;}
    if(n.kind==='split'){
      const gap=seam(n),vertical=n.axis==='x',span=(vertical?width:height)-gap;
      const a=measure(n.first),b=measure(n.second);
      const full=vertical?'width':'height',compact=vertical?'minWidth':'minHeight';
      // Keep the outer split steady when an extra view needs to become a tab.
      const outer=everySlot(n.first,utilityPane)!==everySlot(n.second,utilityPane);
      const dim=!outer&&a[full]+b[full]<=span?full:compact;
      // Empty work areas can shrink below the canvas minimum. Do not
      // collapse the remaining tools into full-screen tabs on narrow screens.
      const tight=a[dim]+b[dim]>span;
      const min=tight&&n.first.kind==='vacant'&&n.first.id==='view'?1:a[dim];
      const max=span-(tight&&n.second.kind==='vacant'&&n.second.id==='view'?1:b[dim]);
      if(max>=min){
        const size=Math.max(min,Math.min(max,Math.round(span*n.fraction)));
        const splitRect=vertical?{...rect,left:left+size,width:gap}:{...rect,top:top+size-(gap?0:2),height:gap||3};
        const id=dockIds(n.first)[0];
        if(max>min&&id&&dockIds(n.second).length)dividers.push({path,id,split:{vertical,span,size,min,max,rect:splitRect}});
        layout(n.first,vertical?{...rect,width:size}:{...rect,height:size},path+'0');
        layout(n.second,vertical?{...rect,left:left+size+gap,width:span-size}:{...rect,top:top+size+gap,height:span-size},path+'1');
        return;
      }
    }
    const ids=dockIds(n),grouped=ids.length>1;
    if(!ids.length)return;
    const remembered=n.kind==='tabs'?n.active:temporary?.get(path);
    const shown=ids.includes(active)?active:remembered&&ids.includes(remembered)?remembered:ids[0];
    if(grouped)bars.push({path,bar:{...rect,height:tabHeight},ids,active:shown});
    const pane=grouped?{...rect,top:top+tabHeight,height:Math.max(0,height-tabHeight)}:rect;
    for(const id of ids)slots.set(id,{mode:grouped?'tabs':'tile',rect:pane,hidden:id!==shown});
  }
  layout(tree,room,'');
  return {slots,bars,dividers,vacant};
}

// A floating editor can still move freely between its dock targets.
export function dockSide(rect:WindowRect,x:number,y:number):DockSide|undefined{
  const dx=x-rect.left,dy=y-rect.top;
  const distances=[dx,rect.width-dx,dy,rect.height-dy];
  const nearest=Math.min(...distances);
  if(nearest<0||nearest>6)return;
  return (['left','right','top','bottom'] as const)[distances.indexOf(nearest)];
}
