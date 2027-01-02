import type {ConstructionDefinition} from '@projective3d/contracts';
import type {ObjectCollection} from './collections.ts';

/** Presentation-only bindings. The object or collection id is stable across renames.
 * A pad updates two fixed integer grids, never mathematical coordinates. */
export type CanvasWidget=(
  |{readonly kind:'toggle';readonly target:string}
  |{readonly kind:'pad';readonly x:string;readonly y:string}
)&{readonly position?:readonly [number,number]};

export const widgetKey=(w:CanvasWidget)=>w.kind==='toggle'?'toggle:'+w.target:JSON.stringify([w.x,w.y]);
export function hasDrawing(kind:ConstructionDefinition['kind']){
  return !['quadricSystem','tensor','scalar','matrix','list','projectiveMap','isoconjugation','lineFamily','kleinQuadric'].includes(kind);
}
function bindings(definitions:readonly ConstructionDefinition[],groups:readonly ObjectCollection[]){
  const targets=new Set(groups.map(g=>g.id)),sliders=new Set<string>();
  for(const d of definitions){
    if(d.internal)continue;
    const slider=d.kind==='scalar'&&d.tool.package==='projective3d.basic'&&d.tool.name==='Slider';
    if(slider||hasDrawing(d.kind))targets.add(d.id);
    if(slider&&!d.inputs.length)sliders.add(d.id);
  }
  return (w:CanvasWidget)=>w.kind==='toggle'?targets.has(w.target):w.x!==w.y&&sliders.has(w.x)&&sliders.has(w.y);
}

export function readCanvasWidgets(raw:unknown,definitions:readonly ConstructionDefinition[],groups:readonly ObjectCollection[]):readonly CanvasWidget[]{
  if(raw===undefined)return [];
  if(!Array.isArray(raw)||raw.length>10000)throw new Error('画布控件列表无效');
  if(!raw.length)return [];
  const valid=bindings(definitions,groups),seen=new Set<string>();
  return raw.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('画布控件无效');
    const {kind,target,x,y,position}=item;
    const fields=kind==='toggle'?['kind','target','position']:['kind','x','y','position'];
    if(Object.keys(item).some(k=>!fields.includes(k))||kind!=='toggle'&&kind!=='pad')throw new Error('画布控件类型无效');
    if(position!==undefined&&(!Array.isArray(position)||position.length!==2||
      ![position[0],position[1]].every(n=>Number.isFinite(n)&&n>=0&&n<=1)))throw new Error('画布控件位置无效');
    const w:CanvasWidget={...kind==='toggle'?{kind,target}:{kind,x,y},...position&&{position:[position[0],position[1]] as const}};
    if(!valid(w))throw new Error('画布控件引用无效');
    const key=widgetKey(w);
    if(seen.has(key))throw new Error('画布控件重复');
    seen.add(key);
    return w;
  });
}

export function retainCanvasWidgets(widgets:readonly CanvasWidget[],definitions:readonly ConstructionDefinition[],groups:readonly ObjectCollection[]){
  if(!widgets.length)return widgets;
  const kept=widgets.filter(bindings(definitions,groups));
  return kept.length===widgets.length?widgets:kept;
}
