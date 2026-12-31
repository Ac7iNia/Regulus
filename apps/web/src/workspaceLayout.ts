import {readDock,readDesktop,type DockNode,type Desktop} from '@projective3d/document';

export type Dock='left'|'right';
export type Arrangement='windows'|'tabs'|'tile';
export type TileDirection='auto'|'columns'|'rows';
export type Pane='objects'|'properties'|'view';
export type FloatingPane=Pane|'algebra'|'command';
export type WindowRect={left:number;top:number;width:number;height:number};
export type Available=Pick<WindowRect,'width'|'height'>;
export interface WorkspaceLayout {
  readonly desktop?:Desktop;
  readonly dockTree?:DockNode;
  readonly arrangement?:Arrangement;
  readonly objects?:WindowRect;
  readonly algebra?:WindowRect;
  readonly view?:WindowRect;
  readonly dock:Dock;
  readonly width?:number;
  readonly treeRatio?:number;
  readonly tileFraction?:number;
  readonly algebraFraction?:number;
  readonly tileDirection?:TileDirection;
  readonly collapsed:boolean;
}

export const layoutKey='projective3d.workspace.v1';
export const defaultLayout:WorkspaceLayout={dock:'right',collapsed:false};
export const compactQuery='(max-width: 620px)';
export const dividerWidth=3;
export const minViewport=360;
export const minObjects=248;
export const defaultTreeRatio=48;
export function treeRatio(percent:number){
  return Number.isFinite(percent)?Math.min(85,Math.max(15,Math.round(percent))):defaultTreeRatio;
}
export function readRect(v:unknown):WindowRect|undefined{
  if(!v||typeof v!=='object')return;
  const {left,top,width,height}=v as WindowRect;
  if([left,top,width,height].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1e6)&&width>0&&height>0)return {left,top,width,height};
}

// A new plane sheet initially sits next to the drawing. Its preferred
// rectangle follows the actual workspace until the user moves it.
export function planePlacement(room:Available,side:number,dock:Dock,offset:number,canTile:boolean){
  const free=room.width-side;
  const tile=canTile&&!offset&&free>=2*minViewport+24;
  const width=tile?Math.min(720,Math.round((free-24)/2)):Math.min(580,Math.max(390,Math.round(free*.48)));
  const margin=12+offset*22;
  const rect=fitWindow('view',{left:dock==='left'?room.width-width-margin:margin,
    top:margin,width,height:tile?room.height-24:Math.min(620,room.height-24)},room);
  return {rect,tile};
}

// Local defaults. Saved drawing views can override the main window and arrangement.
export function readLayout(raw:string|null):WorkspaceLayout{
  if(!raw)return defaultLayout;
  try{
    const value=JSON.parse(raw);
    if(!value||!['left','right'].includes(value.dock)||typeof value.collapsed!=='boolean')return defaultLayout;
    const width=Number.isSafeInteger(value.width)&&value.width>=minObjects?value.width:undefined;
    const windows:Partial<Record<FloatingPane,WindowRect>>={};
    for(const key of ['objects','view','algebra'] as const){
      const rect=readRect(value[key]);
      if(rect)windows[key]=rect;
    }
    const arrangement=value.arrangement==='tabs'||value.arrangement==='tile'?{arrangement:value.arrangement}:{};
    const tree=treeRatio(value.treeRatio)===value.treeRatio?{treeRatio:value.treeRatio}:{};
    const f=value.tileFraction,g=value.algebraFraction;
    const split=Number.isFinite(f)&&f>0&&f<1?{tileFraction:f}:{};
    const algebraSplit=Number.isFinite(g)&&g>0&&g<1?{algebraFraction:g}:{};
    const direction=value.tileDirection==='rows'||value.tileDirection==='columns'?{tileDirection:value.tileDirection}:{};
    const dockTree=readDock(value.dockTree),desktop=readDesktop(value.desktop);
    return {dock:value.dock,collapsed:value.collapsed,width,...windows,...arrangement,...tree,...split,...algebraSplit,...direction,...dockTree&&{dockTree},...desktop&&{desktop}};
  }catch{return defaultLayout;}
}

// A temporary constraint (e.g. a narrower browser) must not overwrite the
// requested width. Without a preference follow the original responsive layout.
export function splitSize(available:number,preferred?:number){
  const max=Math.max(minObjects,Math.floor(available)-minViewport-dividerWidth);
  const auto=available<=796?minObjects:available<=1020?266:Math.round(Math.max(284,Math.min(340,available*.24)));
  const width=Math.max(minObjects,Math.min(max,Math.round(preferred??auto)));
  return {width,max};
}

export function movedWidth(available:number,dock:Dock,start:number,dx:number){
  return splitSize(available,start+(dock==='left'?dx:-dx)).width;
}

export const tabHeight=36;
// An editor has one header in all layouts. Its overlay uses the same outer
// rectangle, with --view-head positioning both the canvas and the controls.
export function toolBounds(room:Available,side:number,dock:Dock,placement?:WindowRect,reserved=0){
  return placement?fitWindow('view',placement,room):
    {top:0,left:dock==='left'?side:reserved,width:Math.max(0,room.width-side-reserved),height:room.height};
}

// Keep primary overlays aligned with the canvas when the first secondary
// window reserves one side of the workspace for automatic placement.
export function sheetSpace(first:ReturnType<typeof planePlacement>|undefined,custom?:WindowRect){
  return first?.tile&&!custom?first.rect.width+24:0;
}
export function tabKey(index:number,count:number,key:string,repeat:boolean){
  if(key==='Delete')return index===0||repeat?{kind:'block' as const}:{kind:'close' as const,index:index-1};
  const next=key==='ArrowLeft'?(index+count-1)%count:key==='ArrowRight'?(index+1)%count:
    key==='Home'?0:key==='End'?count-1:-1;
  if(next>=0)return {kind:'focus' as const,index:next};
}
// A temporarily narrow workspace falls back to tabs. Keep the user's layout
// preference and all floating rectangles for when the original space returns.
export function arrangeViews(mode:Arrangement,count:number,room:Available,side:number,dock:Dock,fraction=.5,direction:TileDirection='auto'){
  if(mode==='windows'||count<2)return;
  const width=Math.max(0,room.width-side),height=room.height,left=dock==='left'?side:0;
  const gap=4;
  if(mode==='tile'){
    const maxCols=Math.min(count,Math.floor((width+gap)/(minViewport+gap)));
    const maxRows=Math.floor((height+gap)/(290+gap));
    if(maxCols*maxRows>=count){
      const cols=Math.max(Math.ceil(count/maxRows),Math.min(maxCols,Math.round(Math.sqrt(count*width/(1.4*height)))));
      if(count===2){
        const vertical=direction==='columns'?maxCols>=2:direction==='rows'?maxRows<2:cols===2;
        const min=vertical?minViewport:290;
        const span=(vertical?width:height)-gap,max=span-min;
        const size=clamp(span*fraction,min,max);
        const slots=vertical?[{left,top:0,width:size,height},{left:left+size+gap,top:0,width:span-size,height}]
          :[{left,top:0,width,height:size},{left,top:size+gap,width,height:span-size}];
        const rect=vertical?{left:left+size,top:0,width:gap,height}:{left,top:size,width,height:gap};
        const divider=max>min?{vertical,min,max,span,size,rect}:undefined;
        return {mode:'tile' as const,slots,divider};
      }
      const rows=Math.ceil(count/cols);
      const slots=Array.from({length:count},(_,i)=>{
        const r=Math.floor(i/cols),c=i%cols,n=Math.min(cols,count-r*cols);
        const x=(j:number)=>Math.round(j*(width+gap)/n),y=(j:number)=>Math.round(j*(height+gap)/rows);
        return {left:left+x(c),top:y(r),width:x(c+1)-x(c)-gap,height:y(r+1)-y(r)-gap};
      });
      return {mode:'tile' as const,slots,divider:undefined};
    }
  }
  const slot={left,top:tabHeight,width,height:Math.max(0,height-tabHeight)};
  return {mode:'tabs' as const,bar:{left,top:0,width,height:tabHeight},slots:Array<WindowRect>(count).fill(slot)};
}

// When possible, give algebra a tall column. Drawing slots retain their
// ordinary layout algorithm and minimum size. The fallback shares one tab bar.
export function arrangeEditors(mode:Arrangement,drawings:number,algebra:boolean,room:Available,side:number,dock:Dock,fraction?:number,direction:TileDirection='auto'){
  const width=room.width-side,left=dock==='left'?side:0,gap=4;
  if(mode==='tile'&&algebra&&drawings===1&&direction==='rows'&&room.height>=584)
    return arrangeViews(mode,2,room,side,dock,fraction,direction);
  if(mode==='tile'&&algebra&&width>=760&&room.height>=290){
    const span=width-gap,max=span-296;
    const column=drawings===1&&fraction!==undefined?span-clamp(span*fraction,minViewport,max):clamp(width*.32,296,432);
    const drawingWidth=span-column;
    const group=drawings===1?{
      mode:'tile',slots:[{left,top:0,width:drawingWidth,height:room.height}],
      divider:{vertical:true,min:minViewport,max,span,size:drawingWidth,rect:{left:left+drawingWidth,top:0,width:gap,height:room.height}}
    }:arrangeViews(mode,drawings,{width:room.width-column-gap,height:room.height},side,dock,fraction,direction);
    if(group?.mode==='tile'){
      const slot={left:left+drawingWidth+gap,top:0,width:column,height:room.height};
      return {mode:'tile' as const,slots:[...group.slots,slot],divider:group.divider};
    }
  }
  return arrangeViews(mode,drawings+(algebra?1:0),room,side,dock,fraction,direction);
}

export type TileSplit=NonNullable<NonNullable<ReturnType<typeof arrangeViews>>['divider']>;
export function splitFraction(split:TileSplit,offset:number){
  return clamp(split.size+offset,split.min,split.max)/split.span;
}
export function splitKey(split:TileSplit,key:string,fine:boolean){
  const step=fine?1:12;
  if(key==='Home')return split.min/split.span;
  if(key==='End')return split.max/split.span;
  if(key==='Enter')return .5;
  if(key===(split.vertical?'ArrowLeft':'ArrowUp'))return splitFraction(split,-step);
  if(key===(split.vertical?'ArrowRight':'ArrowDown'))return splitFraction(split,step);
}

const clamp=(n:number,min:number,max:number)=>Math.min(max,Math.max(min,Math.round(n)));

// Limit only the displayed rectangle. Browser resizes leave the preferred
// position in storage intact. Resizing holds the opposite corner fixed.
export function fitWindow(pane:FloatingPane,rect:WindowRect,room:Available):WindowRect{
  const width=clamp(rect.width,pane==='objects'||pane==='properties'?minObjects:pane==='command'?328:pane==='algebra'?284:minViewport,room.width);
  const height=clamp(rect.height,pane==='command'?41:pane==='algebra'?220:pane==='view'?290:156,room.height);
  return {width,height,left:clamp(rect.left,0,room.width-width),top:clamp(rect.top,0,room.height-height)};
}
export function initialWindow(pane:Pane,layout:WorkspaceLayout,room:Available){
  const split=splitSize(room.width,layout.width).width;
  const side=layout.collapsed?0:split+dividerWidth;
  const width=pane!=='view'?Math.max(288,split):Math.max(minViewport,room.width-side-32);
  const left=pane!=='view'?16:room.width-width-16;
  return fitWindow(pane,{left:layout.dock==='left'?left:room.width-width-left,top:16,width,height:room.height-32},room);
}
export function initialAlgebra(room:Available,side:number,dock:Dock){
  const free=room.width-side;
  const width=Math.min(392,Math.max(296,Math.round(free*.38)));
  const height=Math.min(540,room.height-58);
  // Leave the dock, editor header and vertical drawing tools accessible.
  const left=dock==='right'?free-width-12:Math.min(side+54,room.width-width);
  return fitWindow('algebra',{left,top:44,width,height},room);
}
export function adjustWindow(pane:FloatingPane,rect:WindowRect,room:Available,resize:boolean,dx:number,dy:number){
  const {left,top,width,height}=rect;
  return fitWindow(pane,resize?
    {left,top,width:Math.min(width+dx,room.width-left),height:Math.min(height+dy,room.height-top)}:
    {...rect,left:left+dx,top:top+dy},room);
}
