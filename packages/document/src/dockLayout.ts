// Only editor identities and geometry belong in this part of the file.
// A layout may refer to existing views. It cannot create a camera or plane.
export type DockNode =
  | {kind:'tabs';ids:string[];active:string}
  // A floating editor or a closed primary view can leave its slot empty.
  | {kind:'vacant';id:string}
  | {kind:'split';axis:'x'|'y';fraction:number;first:DockNode;second:DockNode};

export type Desktop={
  root?:DockNode;
  floating:Record<string,{left:number;top:number;width:number;height:number}>;
  closed:('view'|'objects'|'properties')[];
};
const paneId=(id:string,panels:boolean)=>id.length<=4102&&(
  id==='view'||id==='algebra'||id==='line-space'||id==='sphere-space'||id==='dependencies'||id==='projective-ball'||panels&&(id==='objects'||id==='properties'||id==='command')||
  /^camera-([2-9]|[1-9]\d{1,3})$/.test(id)||id.startsWith('plane-')&&id.length>6);

// Main view, eight cameras, 96 planes, line and sphere spaces, two auxiliary windows and algebra.
const maxViews=1+8+96+5;
const maxPanes=maxViews+3; // Objects, properties and command.
function validCounts(ids:ReadonlySet<string>){
  let planes=0,cameras=0;
  for(const id of ids){
    if(id.startsWith('plane-'))planes++;
    if(id.startsWith('camera-'))cameras++;
  }
  return planes<=96&&cameras<=8;
}
export function readDock(value:unknown,live?:ReadonlySet<string>,panels=false):DockNode|undefined{
  const limit=panels?maxPanes:maxViews;
  const seen=new Set<string>();
  let nodes=0,invalid=false;
  function visit(raw:unknown):DockNode|undefined{
    if(invalid||++nodes>2*limit-1||!raw||typeof raw!=='object'||Array.isArray(raw)){
      invalid=true;return;
    }
    const n=raw as Record<string,unknown>;
    if(panels&&n.kind==='vacant'&&typeof n.id==='string'&&paneId(n.id,true)&&!seen.has(n.id)){
      seen.add(n.id);
      return !live||live.has(n.id)?{kind:'vacant',id:n.id}:undefined;
    }
    if(n.kind==='split'&&(n.axis==='x'||n.axis==='y')&&typeof n.fraction==='number'&&n.fraction>0&&n.fraction<1){
      const first=visit(n.first),second=visit(n.second);
      if(!first||!second)return first??second;
      return {kind:'split',axis:n.axis,fraction:n.fraction,first,second};
    }
    if(n.kind!=='tabs'||!Array.isArray(n.ids)||!n.ids.length||n.ids.length+seen.size>limit||
       typeof n.active!=='string'||!n.ids.includes(n.active)){
      invalid=true;return;
    }
    const ids:string[]=[];
    for(const id of n.ids){
      if(typeof id!=='string'||seen.has(id)||!paneId(id,panels)){
        invalid=true;return;
      }
      seen.add(id);
      if(!live||live.has(id))ids.push(id);
    }
    if(ids.length)return {kind:'tabs',ids,active:ids.includes(n.active)?n.active:ids[0]};
  }
  const tree=visit(value);
  return invalid||!validCounts(seen)?undefined:tree;
}

// A freely arranged workspace can have no docked windows. Only the three
// persistent editors can be closed without removing their session state.
export function readDesktop(raw:unknown,live?:ReadonlySet<string>):Desktop|undefined{
  if(!raw||typeof raw!=='object')return;
  const {root,floating,closed}=raw as Desktop;
  if(!Array.isArray(closed)||closed.length>3||!floating||typeof floating!=='object'||Array.isArray(floating))return;
  const seen=new Set<string>();
  const result:Desktop={closed:[],floating:{}};
  for(const id of closed){
    if(!['objects','properties','view'].includes(id)||seen.has(id))return;
    seen.add(id);result.closed.push(id);
  }
  const allowed=live&&new Set([...live,'objects','properties','command']);
  for(const [id,r] of Object.entries(floating)){
    if(!paneId(id,true)||seen.has(id)||seen.size>=maxPanes||!r)return;
    const {left,top,width,height}=r;
    if(![left,top,width,height].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1e6)||width<=0||height<=0)return;
    seen.add(id);
    if(!allowed||allowed.has(id))result.floating[id]={left,top,width,height};
  }
  if(root!==undefined){
    const tree=readDock(root,undefined,true);
    if(!tree)return;
    const unique=(node:DockNode):boolean=>node.kind==='split'?unique(node.first)&&unique(node.second):
      node.kind==='vacant'?Object.hasOwn(floating,node.id)||node.id==='view'&&result.closed.includes('view'):
      node.ids.every(id=>!seen.has(id)&&seen.add(id));
    if(!unique(tree)||seen.size>maxPanes)return;
    result.root=allowed?readDock(tree,allowed,true):tree;
  }
  return validCounts(seen)?result:undefined;
}
