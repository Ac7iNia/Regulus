import type {ToolGroup} from '@projective3d/basic';

export const sphereGeometryLabel='Mobius/Lie 球几何';
export const polytopesLabel='多边形/多面体';
// Personal tool profiles only allow letters, digits, spaces, '_' and '-'.
export const sphereProfileLabel='球几何';
export const polytopesProfileLabel='多边形与多面体';

// Default dividers mark changes of family. A custom order does not change
// a tool's color, library or group.
export const groups=[
  ['point','点','point'],['line','线','point'],['plane','平面','point'],['intersection','求交','point'],
  ['circle','圆','curve'],['conic','圆锥曲线','curve'],['spaceCurve','空间曲线','curve'],['twistedCubic','扭三次曲线','curve'],['ellipticQuartic','椭圆四次曲线','curve'],
  ['sphere','球','curve'],['quadric','二次曲面','curve'],['cubic','三次曲面','curve'],['quartic','四次曲面','curve'],
  ['triangle','三角形','plane'],['polyhedron','四面体','plane'],['polytopes',polytopesLabel,'plane'],
  ['numeric','数值','quantity'],['linear','线性代数','quantity'],
  ['equation','方程','form'],['differential','微分几何','form'],
  ['symmetry','对称','symmetry'],
  ['projective','射影','projective'],['lineGeometry','直线几何','projective'],
  ['sphereGeometry',sphereGeometryLabel,'projective']
] as const satisfies readonly (readonly [ToolGroup,string,string])[];
export type RailGroup=typeof groups[number][0]|'personal'|`personal:${string}`|'text'|'camera';
export function personalGroup(label?:string):RailGroup{
  if(label==='曲面')return 'quadric';
  if(label===sphereProfileLabel)return 'sphereGeometry';
  if(label===polytopesProfileLabel)return 'polytopes';
  return !label||label==='个人'?'personal':groups.find(([,name])=>name===label)?.[0]??`personal:${label}`;
}
function customGroup(id:string):id is `personal:${string}`{
  return /^personal:[\p{L}\p{N} _-]{1,24}$/u.test(id);
}
const inks=new Map<string,string>(groups.map(([group,,ink])=>[group,ink]));
export function toolInk(group:string){
  if(customGroup(group))return 'personal';
  if(group==='tetrahedron'||group==='tetraTransform')return 'plane';
  return inks.get(group)??group;
}
export function startsFamily(current:string,previous?:string){
  return previous!==undefined&&toolInk(current)!==toolInk(previous);
}
export const tetraAnchor='[点] × 4 或 [四面体]';
// The UI keeps its original identifier. Documents store only the final
// construction (including the ordered-points or existing-map overload).
export const specialPicker={
  id:'SpecialTetrahedron',label:'特殊四面体',signature:'[点] × 3',
  description:'依次选择三个底面顶点, 选取四面体类型. 拖动第四顶点查看约束轨迹或切换镜像解.'
};
export const centerPicker={
  id:'TetrahedronCenter',label:'四面体特征对象',
  description:'选四个顶点或一个四面体, 再选特征点, 曲面, 曲线或线丛. 也可选已有的等度共轭作枢点七次曲线.',
  signature:tetraAnchor+' 或 [等度共轭]'
};
// Entries in each tab are ordered by degree. Map-only picks retain the
// original involution workflow, without asking for a second frame.
export const mapLoci=['PivotSeptic'] as const;
export const movedQuartic=(id:string|null)=>id==='PivotQuartic'||id==='ComplexQuartic';
export const tetraLoci=['SimsonWallace','PedalVolumeCubic','SteinerQuartic',
  'DesmicQuartic','ReflectionSphereQuintic','PedalSphereTangentOctic','SteinerInversePedal','SimsonEnvelope',
  'PedalOrthocentricQuartic','PivotSeptic','ReyeComplex'] as const;
export function needsLocusInput(id:string){
  return movedQuartic(id)||mapLoci.some(name=>name===id)||id==='SteinerQuartic'||id==='ReflectionSphereQuintic'||id==='PedalSphereTangentOctic';
}
export type TetraLocus=typeof tetraLoci[number];
export function isTetraLocus(id:string|null):id is TetraLocus{
  return tetraLoci.some(command=>command===id);
}
const keys:RailGroup[]=['personal',...groups.map(([key])=>key),'text','camera'];
const boundaries=keys.filter((group,i)=>startsFamily(keys[i+1]??group,group));
export const shelfKey='projective3d.tools.v1';
export const lineShelfKey='projective3d.line-tools.v1';
export const sphereShelfKey='projective3d.sphere-tools.v1';
export type ToolList=RailGroup|'all';
export type Layout={order:string[];after:string[]};
export type ToolShelf={
  layoutVersion:3;
  recent:Partial<Record<RailGroup,string>>;
  favorites:RailGroup[];
  members:string[];
  layouts:Partial<Record<ToolList,Layout>>;
  only:boolean;hidden:boolean;
};
export const defaultShelf:ToolShelf={layoutVersion:3,recent:{},favorites:[],members:[],layouts:{},only:false,hidden:false};

// The old chart shelf allowed individual pins on grouped entries. A single
// action now has a group star only, so promote those pins to removable stars.
export function chartFavorites(state:ToolShelf):ToolShelf{
  const target:Record<string,RailGroup>={
    LinePencil:'line',PencilLines:'line',OppositeRegulus:'conic',LineSpan:'conic',
    LineSpan2:'quadric',LineSpan3:'lineGeometry',LineSpan1:'personal:span',LineSpan4:'personal:span',
    LineSpan5:'personal:span','@LineSpan':'personal:span',MemberCheck:'personal:check',FamilyNullLine:'personal:polar',
    Axis:'linear',RingMember:'linear',MemberLine:'linear',MemberOnLine:'linear',GridMember:'linear',PlaneMember:'linear',
    Transversals:'intersection',Regulus:'intersection',SpecialComplex:'intersection',
    LineCongruence:'intersection',IntersectFamilies:'intersection'
  };
  const favorites=new Set(state.favorites.filter(g=>g!=='plane'&&g!=='personal:field'&&g!=='personal:info'));
  const members=state.members.filter(id=>{
    if(Object.hasOwn(target,id)){favorites.add(target[id]);return false;}
    return !['LineStar','LineField','QuadricRegulus','MemberThrough'].includes(id);
  });
  return {...state,favorites:[...favorites],members,only:state.only&&!!(favorites.size||members.length)};
}

function validIds(value:unknown){
  if(!Array.isArray(value))return [];
  return [...new Set(value.filter((id):id is string=>typeof id==='string'&&id.length>0&&id.length<512))];
}
// Older favorites, dividers and recently used tools follow the combined entries.
export const lineEntry=(id:string)=>['LineCongruence','Regulus','SpecialComplex','IntersectFamilies'].includes(id)?'Transversals':
  ['LineStar','LineField','PencilLines'].includes(id)?'LinePencil':id==='AssociatedComplex'?'LineComplex':id;
export const spherePickers=new Map<string,readonly string[]>([
  ['FlipSphere',['OrientedSphere']],
  ['SphereSeries',['OppositeSphereSeries']],
  ['AsSphere',['AsPlane']]
]);
export const formerPickers=new Map<string,readonly string[]>([
  ...spherePickers,
  ['AutoIntersect',['AutoIntersectPoint','AutoIntersectCurve']],
  ['AutoQuadric',['QuadricPoints','QuadricLines']]
]);
function currentEntry(id:string){
  for(const [picker,ids] of formerPickers)if(ids.includes(id))return picker;
  if(['MapApply','MapOperations','MapCompare'].includes(id))return 'MapCreate';
  if(id==='Isoconjugation')return 'Cremona';
  if(id==='CubicIdealPoint')return 'IdealPoint';
  if(id==='DihedralAngle')return 'Angle';
  if(id==='TriangleCubic')return 'TriangleCenter';
  if(movedQuartic(id))return 'TetrahedronQuartics';
  if(isTetraLocus(id))return centerPicker.id;
  return lineEntry(id);
}

// A saved order includes every group, even if only an unrelated row moved.
// Move the former standalone cubic block once, leaving custom placements alone.
function migrateGroups({order,after}:Layout):Layout{
  const cubic=order.indexOf('twistedCubic');
  const previous=order[cubic-1],next=order[cubic+1];
  if(cubic>0&&order.includes('quadric')&&(previous==='lineGeometry'||previous==='projective')&&
    (!next||next==='text')&&after.includes(previous)&&after.includes('twistedCubic')){
    order.splice(cubic,1);
    order.splice(order.indexOf('quadric')+1,0,'twistedCubic');
    after=after.filter(id=>id!=='quadric');
  }
  const symmetry=order.indexOf('symmetry');
  if(symmetry>=0&&order[symmetry+1]==='projective'&&!after.includes('symmetry'))after.push('symmetry');
  return {order,after};
}

// Replace only an intact default block. Otherwise retain every user-ordered
// row, extending the old surface block before its trailing separator.
function splitSurfaces(layouts:ToolShelf['layouts']){
  const menu=layouts.quadric;
  if(menu?.order.includes('WeddleQuartic')){
    const index=menu.order.indexOf('WeddleQuartic');
    menu.order.splice(index,1);
    if(menu.after.includes('WeddleQuartic')){
      menu.after=menu.after.filter(id=>id!=='WeddleQuartic');
      const previous=menu.order[index-1];
      if(previous&&!menu.after.includes(previous))menu.after.push(previous);
    }
    if(!menu.order.length)delete layouts.quadric;
  }
  const all=layouts.all;
  if(!all||!all.order.includes('quadric')||all.order.includes('cubic')||all.order.includes('quartic'))return;
  const {order,after}=all;
  const old=['circle','sphere','conic','quadric','twistedCubic'];
  const start=order.indexOf('circle'),quadric=order.indexOf('quadric');
  const anchor=order[quadric+1]==='twistedCubic'&&!after.includes('quadric')?'twistedCubic':'quadric';
  if(old.every((id,i)=>order[start+i]===id)&&old.slice(0,-1).every(id=>!after.includes(id))){
    order.splice(start,old.length,'circle','conic','twistedCubic','sphere','quadric','cubic','quartic');
  }else order.splice(order.indexOf(anchor)+1,0,'cubic','quartic');
  all.after=after.map(id=>id===anchor?'quartic':id);
}

export function readShelf(raw:string|null,key=shelfKey):ToolShelf{
  try{
    const data=JSON.parse(raw??'null');
    // The line-space shelf still exposes individual tools that merged into
    // a single dispatcher in the 3D workspace.
    const entry=key===lineShelfKey?(id:string)=>id:currentEntry;
    const migrated=(ids:string[])=>[...new Set(ids.map(entry))];
    const recent:ToolShelf['recent']={};
    const custom=validIds([...Object.keys(data?.recent??{}),...Object.keys(data?.layouts??{}),...validIds(data?.favorites),
      ...validIds(data?.layouts?.all?.order)]).filter(customGroup);
    const all=[...keys,...custom];
    for(const group of all){
      const id=data?.recent?.[group];
      if(typeof id==='string'&&id.length<512)recent[group]=group==='personal'?id:entry(id);
    }
    // v1 stored centers and isogonal conjugation as separate groups.
    const old=data?.recent;
    if(recent.polyhedron==='Cremona'||old?.tetraTransform==='Isoconjugation'){
      recent.projective??='Cremona';
      if(recent.polyhedron==='Cremona')delete recent.polyhedron;
    }
    if(recent.twistedCubic==='EllipticQuartic'){recent.ellipticQuartic??=recent.twistedCubic;delete recent.twistedCubic;}
    if(recent.twistedCubic==='Asymptote'){recent.spaceCurve??=recent.twistedCubic;delete recent.twistedCubic;}
    if(recent.twistedCubic==='IdealPoint'){recent.projective??='IdealPoint';delete recent.twistedCubic;}
    if(recent.point==='SectionPoint'){recent.intersection??='SectionPoint';delete recent.point;}
    if(recent.polyhedron==='TetrahedronQuartics'||movedQuartic(old?.tetraTransform)){
      recent.quartic??='TetrahedronQuartics';
      if(recent.polyhedron==='TetrahedronQuartics')delete recent.polyhedron;
    }
    if(!recent.polyhedron){
      if(isTetraLocus(old?.tetraTransform))recent.polyhedron=centerPicker.id;
      else if(old?.tetraTransform==='Isogonal')recent.polyhedron='Isogonal';
      else if(typeof old?.tetrahedron==='string')recent.polyhedron=centerPicker.id;
    }
    const saved=validIds(data?.favorites);
    const split=key!==lineShelfKey&&data?.layoutVersion!==3;
    if(split){
      if(saved.includes('quadric')&&!validIds(data?.layouts?.all?.order).includes('spaceSurface'))saved.push('quartic');
      if(recent.quadric==='WeddleQuartic'){
        recent.quartic??='WeddleQuartic';
        delete recent.quadric;
      }
      if(old?.spaceSurface==='WeddleQuartic')recent.quartic??='WeddleQuartic';
    }
    const favorites=all.filter(key=>saved.includes(key)||key==='polyhedron'&&
      (saved.includes('tetrahedron')||saved.includes('tetraTransform')));
    const members=migrated(validIds(data?.members));
    if(saved.includes('spaceSurface')&&!members.includes('WeddleQuartic'))members.push('WeddleQuartic');
    if(saved.includes('polarity')&&!members.includes('Polarity'))members.push('Polarity');
    if(typeof old?.polarity==='string'||recent.twistedCubic==='NullPolarity')recent.projective??='Polarity';
    if(recent.twistedCubic==='NullPolarity')delete recent.twistedCubic;
    if(recent.twistedCubic==='Tangent'||recent.twistedCubic==='OsculatingPlane'){
      recent.differential??=recent.twistedCubic;
      delete recent.twistedCubic;
    }
    const layouts:ToolShelf['layouts']={};
    for(const list of ['all',...all] as const){
      const saved=data?.layouts?.[list];
      if(!Array.isArray(saved?.order)||!Array.isArray(saved?.after))continue;
      const order=validIds(saved.order).filter(id=>list!=='all'||all.includes(id as RailGroup));
      const after=validIds(saved.after).filter(id=>order.includes(id));
      if(list==='all'&&saved.after.includes('spaceSurface')){
        const before=validIds(saved.order).slice(0,saved.order.indexOf('spaceSurface')).findLast(id=>order.includes(id));
        if(before&&!after.includes(before))after.push(before);
      }
      if(order.length)layouts[list]=list==='all'||list==='personal'?{order,after}:{order:migrated(order),after:migrated(after)};
    }
    if(layouts.all&&data.layoutVersion===undefined)layouts.all=migrateGroups(layouts.all);
    if(split)splitSurfaces(layouts);
    const legacy=layouts.polyhedron,id='TetrahedronQuartics';
    if(legacy?.order.includes(id)){
      const at=legacy.order.indexOf(id);
      const [moved]=legacy.order.splice(at,1);
      const target=layouts.quartic??={order:['WeddleQuartic'],after:[]};
      if(!target.order.includes(moved))target.order.unshift(moved);
      if(legacy.after.includes(id)){
        legacy.after=legacy.after.filter(key=>key!==id);
        if(!target.after.includes(id))target.after.push(id);
      }
      if(!legacy.order.length)delete layouts.polyhedron;
    }
    return {layoutVersion:3,recent,favorites,members,layouts,only:!!(favorites.length||members.length)&&data?.only===true,hidden:data?.hidden===true};
  }catch{return defaultShelf;}
}

export function toggleFavorite(prev:ToolShelf,key:RailGroup){
  const favorites=prev.favorites.includes(key)?prev.favorites.filter(g=>g!==key):[...prev.favorites,key];
  return {...prev,favorites,only:prev.only&&!!(favorites.length||prev.members.length)};
}

export function toggleMember(prev:ToolShelf,id:string){
  const members=prev.members.includes(id)?prev.members.filter(t=>t!==id):[...prev.members,id];
  return {...prev,members,only:prev.only&&!!(members.length||prev.favorites.length)};
}

// Keep unavailable libraries, other panes' tools and personal packages in
// the underlying order. Dragging only permutes the visible slots.
export function toolLayout(state:ToolShelf,list:ToolList,defaults:string[]=[]):Layout{
  const saved=state.layouts[list];
  const custom=defaults.filter(customGroup);
  const order=list==='all'?[keys[0],...custom,...keys.slice(1)]:defaults;
  const after=list==='all'&&custom.length?boundaries.map(id=>id==='personal'?custom.at(-1)!:id):boundaries;
  // Extend the visible families without rewriting older saved
  // layouts. A subsequent manual reorder persists the new position.
  if(list==='all'&&saved){
    const copy=[...saved.order];
    let markers=saved.after;
    const cubic=copy.indexOf('twistedCubic');
    if(cubic>=0&&!copy.includes('spaceCurve'))copy.splice(cubic,0,'spaceCurve');
    if(cubic>=0&&!copy.includes('ellipticQuartic')){
      copy.splice(copy.indexOf('twistedCubic')+1,0,'ellipticQuartic');
      markers=markers.map(id=>id==='twistedCubic'?'ellipticQuartic':id);
    }
    for(const [previous,added] of [['lineGeometry','sphereGeometry'],['polyhedron','polytopes']]){
      if(!copy.includes(previous)||copy.includes(added))continue;
      copy.splice(copy.indexOf(previous)+1,0,added);
      markers=markers.map(id=>id===previous?added:id);
    }
    return {order:[...new Set([...copy,...order])],after:markers};
  }
  return {order:[...new Set([...(saved?.order??[]),...order])],
    after:saved?.after??(list==='all'?after:[])};
}

export function ordered<T>(layout:Layout,items:T[],key:(item:T)=>string){
  const byId=new Map(items.map(item=>[key(item),item]));
  return layout.order.flatMap(id=>byId.has(id)?[byId.get(id)!]:[]);
}

// Collapse separators around hidden rows. A group's separator follows every
// member promoted from that group, including in the favorites-only view.
function gap(layout:Layout,from:string,to:string){
  return layout.order.slice(layout.order.indexOf(from),layout.order.indexOf(to));
}
export function separated(layout:Layout,from?:string,to?:string){
  return !!from&&!!to&&gap(layout,from,to).some(id=>layout.after.includes(id));
}
export function changeLayout(state:ToolShelf,list:ToolList,layout:Layout,from:string,to:string,action:'move'|'divider',visible?:readonly string[]){
  const order=[...layout.order],a=order.indexOf(from),b=order.indexOf(to);
  if(a===-1||b===-1||a===b)return state;
  let after=layout.after;
  if(action==='move'){
    const shown=new Set(visible??[from,to]);
    const slots=order.flatMap((id,i)=>shown.has(id)?[i]:[]);
    const start=slots.indexOf(a),end=slots.indexOf(b);
    if(start<0||end<0)return state;
    const step=start<end?1:-1;
    for(let i=start;i!==end;i+=step)order[slots[i]]=order[slots[i+step]];
    order[b]=from;
  }
  else if(separated(layout,from,to)){
    const remove=gap(layout,from,to);
    after=after.filter(id=>!remove.includes(id));
  }else after=[...after,from];
  return {...state,layouts:{...state.layouts,[list]:{order,after}}};
}

// Restrict stored preferences to the imported choices in this drawing.
export function preferred<T extends {id:string}>(entries:T[],active:string|null,recent?:string){
  return entries.find(t=>t.id===active)??entries.find(t=>t.id===recent)??entries[0];
}
