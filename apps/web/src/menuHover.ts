export interface HoverRegion{contains(node:Node|null):boolean;}

// The examples submenu is a fixed popup inside the file popup. Moving between its trigger and the panel crosses a thin strip owned by the popup container.
export function shouldDismissExamplesSubmenu(target:unknown,anchor:HoverRegion,panel:HoverRegion,container:Node){
  if(target===null||target===undefined)return false;
  if(target===container)return false;
  return !anchor.contains(target as Node)&&!panel.contains(target as Node);
}
