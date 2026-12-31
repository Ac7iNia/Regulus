export type PanelPoint={x:number;y:number};

// Coordinates are local to the drawing stage. Leave its left tool strip
// clickable and keep the header in reach if the viewport is split or resized.
export function linePanelPosition(stage:{clientWidth:number;clientHeight:number},
  panel:{offsetWidth:number;offsetHeight:number},target:PanelPoint):PanelPoint{
  const x=Math.max(0,stage.clientWidth-panel.offsetWidth-8);
  const y=Math.max(0,stage.clientHeight-panel.offsetHeight-8);
  return {x:Math.min(x,Math.max(50,target.x)),y:Math.min(y,Math.max(8,target.y))};
}
