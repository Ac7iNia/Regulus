type Size={width:number;height:number};
type Rect=Size&{left:number;top:number};
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(v,max));

// Menus opened from the header leave their trigger visible. Menus opened
// from a rail use the side with room, keeping close to the selected group.
export function toolPopup(anchor:Rect,content:Size,screen:Size,mode:'header'|'rail'|'tip'){
  const margin=6,space=mode==='tip'?10:6;
  const below=anchor.top+anchor.height+4;
  const down=screen.height-below-margin,up=anchor.top-margin-4;
  const right=anchor.left+anchor.width+space,left=anchor.left-content.width-space;
  const canUseSide=right+content.width<=screen.width-margin||left>=margin;
  const vertical=mode==='header'||(mode==='tip'&&!canUseSide);
  const above=vertical&&down<content.height&&up>down;
  const maxHeight=vertical?Math.max(0,above?up:down):Math.max(0,screen.height-2*margin);
  const height=Math.min(maxHeight,content.height);
  const x=vertical?anchor.left:right+content.width<=screen.width-margin?right:left;
  const y=vertical?(above?anchor.top-4-height:below):anchor.top-(mode==='tip'?0:5);
  return {
    left:clamp(x,margin,screen.width-margin-content.width),
    top:clamp(y,margin,screen.height-margin-height),
    maxHeight
  };
}

export function placeToolPopup(target:HTMLElement,box:HTMLElement,mode:'header'|'rail'|'tip'){
  const content={width:box.offsetWidth,height:box.scrollHeight+box.offsetHeight-box.clientHeight};
  const row=target.getBoundingClientRect(),rail=mode==='tip'?target.closest('.tool-overlay[data-columns="2"]')?.getBoundingClientRect():undefined;
  const anchor=rail?{top:row.top,height:row.height,left:rail.left,width:rail.width}:row;
  const rect=toolPopup(anchor,content,{width:innerWidth,height:innerHeight},mode);
  Object.assign(box.style,{left:rect.left+'px',top:rect.top+'px',maxHeight:rect.maxHeight+'px'});
}

// Reserve both columns from the first frame. Opening a submenu must never
// push the row out from under the pointer, including in a right-hand pane.
export function cascadeColumns(anchor:Rect,width:number){
  const margin=6,room=width-2*margin;
  const indexWidth=Math.min(224,Math.floor(room*.48)),subWidth=Math.min(242,room-indexWidth);
  const right=width-margin-indexWidth-subWidth;
  const left=margin+subWidth;
  const openLeft=anchor.left>right&&anchor.left-right>left-anchor.left;
  const indexLeft=openLeft?clamp(anchor.left,left,width-margin-indexWidth):clamp(anchor.left,margin,right);
  return {indexWidth,indexLeft,subWidth,subLeft:openLeft?indexLeft-subWidth:indexLeft+indexWidth};
}

export function placeToolCascade(button:HTMLElement,index:HTMLElement,sub?:HTMLElement|null,row?:HTMLElement|null){
  const {indexWidth,indexLeft,subWidth,subLeft}=cascadeColumns(button.getBoundingClientRect(),innerWidth);
  index.dataset.side=subLeft<indexLeft?'left':'right';
  index.style.width=indexWidth+'px';
  placeToolPopup(button,index,'header');
  index.style.left=indexLeft+'px';
  if(!sub||!row)return;
  sub.style.width=subWidth+'px';
  placeToolPopup(row,sub,'rail');
  sub.style.left=subLeft+'px';
}
