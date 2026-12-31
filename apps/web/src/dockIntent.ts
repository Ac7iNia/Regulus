import {arrangeDock,dockIds,dockSide,moveDock,pruneDock,restoreDock,seedDock,vacantFor,
  type DockNode,type DockSide} from './workspaceDock.ts';
import {dropSeed,isSide} from './windowLayout.ts';
import type {Desktop} from '@projective3d/document';
import type {WindowRect} from './workspaceLayout.ts';

export type DockTarget={id:string;rect:WindowRect;tabs?:boolean};
export type DockIntent={source:string;target:string;side:DockSide;scope?:'workspace'|'return'};
export type DockPlan={root:DockNode;rect:WindowRect;temporary:boolean};

// Test the initial pane rectangles, front to back. Moving the drag source
// cannot obscure a target or change its edge. The 3-4px divider itself is
// also a valid hit: choose the nearest edge only when no pane covers it.
export function dockIntent(source:string,area:WindowRect,targets:DockTarget[],vacant:WindowRect|undefined,
  x:number,y:number,keys:{altKey:boolean;ctrlKey:boolean;shiftKey:boolean}):DockIntent|undefined{
  if(keys.altKey||keys.ctrlKey||x<area.left||y<area.top||x>area.left+area.width||y>area.top+area.height)return;
  const outer=keys.shiftKey&&dockSide(area,x,y);
  if(outer)return {source,target:source,side:outer,scope:'workspace'};
  const home=vacant&&dockSide(vacant,x,y);
  if(home)return {source,target:source,side:home,scope:'return'};
  let nearest=Infinity,seam:DockIntent|undefined;
  for(const {id:target,rect,tabs} of targets){
    const px=Math.max(rect.left,Math.min(x,rect.left+rect.width));
    const py=Math.max(rect.top,Math.min(y,rect.top+rect.height));
    const distance=Math.abs(px-x)+Math.abs(py-y);
    if(!distance){
      const side=dockSide(rect,x,y);
      return side?{source,target,side:tabs?'center':side}:undefined;
    }
    if(distance<nearest&&distance<=4&&(px===x||py===y)){
      nearest=distance;
      seam={source,target,side:tabs?'center':px>x?'left':px<x?'right':py>y?'top':'bottom'};
    }
  }
  return seam;
}

// Preview and commit use exactly the same tree and room. A command strip
// newly included in that tree must no longer reserve a second strip below it.
export function planDock(desk:Desktop,move:DockIntent,frame:WindowRect,room:WindowRect,
  hideSidebar=false,sourceRect?:WindowRect):DockPlan|undefined{
  const {source,target,side,scope}=move;
  let root:DockNode;
  if(scope==='return'){
    if(!desk.root||!vacantFor(desk.root,source))return;
    root=restoreDock(desk.root,source);
  }else if(scope==='workspace'){
    const rest=pruneDock(desk.root,k=>k!==source),single=seedDock([source],source);
    const before=side==='left'||side==='top',horizontal=side==='left'||side==='right';
    const dim=horizontal?'width':'height';
    const portion=Math.min(.5,Math.max(.04,(sourceRect?.[dim]??frame[dim]/2)/Math.max(1,frame[dim])));
    root=rest?{kind:'split',axis:horizontal?'x':'y',fraction:before?portion:1-portion,
      first:before?single:rest,second:before?rest:single}:single;
  }else{
    const seed=dropSeed(desk,source,target);
    root=moveDock(seed,source,target,side);
    if(seed===root)return;
  }
  const projected=hideSidebar?pruneDock(root,k=>!isSide(k)):root;
  if(!projected)return;
  const area=dockIds(root).includes('command')||desk.floating.command?frame:room;
  const slot=arrangeDock(projected,area,source).slots.get(source);
  if(!slot)return;
  return {root,rect:slot.rect,temporary:slot.mode==='tabs'&&side!=='center'};
}
