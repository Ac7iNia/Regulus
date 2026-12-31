import type {Appearance,ConstructionDefinition as Definition,PlaneLabelOffset} from '@projective3d/contracts';

export function readPlaneLabels(value:unknown,allowed=false):Appearance['planeLabels']{
  if(value===undefined)return;
  if(!allowed||!Array.isArray(value))throw Error('平面标签布局无效');
  const seen=new Set<string>();
  const labels:PlaneLabelOffset[]=value.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))throw Error('平面标签记录无效');
    const {id,direction,offset}=item;
    if(typeof id!=='string'||!id.length||id.length>4096||
      direction!==undefined&&direction!=='T'&&direction!=='N'&&direction!=='B')throw Error('平面标签标识无效');
    if(!Array.isArray(offset)||offset.length!==2||!offset.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=100000))
      throw Error('平面标签位置无效');
    const key=(direction??'-')+id;
    if(seen.has(key))throw Error('平面标签重复');
    seen.add(key);
    return {id,...direction&&{direction},offset:[offset[0],offset[1]]};
  });
  return labels.length?labels:undefined;
}

export function checkPlaneLabelRefs(defs:readonly Definition[],lookup?:{get(id:string):Definition|undefined}){
  for(const d of defs){
    if(!d.appearance?.planeLabels)continue;
    if(d.kind!=='plane'&&d.kind!=='triangle'&&d.kind!=='polygon')throw Error('标签布局只能保存在平面, 三角形或多边形上');
    lookup??=new Map(defs.map(item=>[item.id,item]));
    for(const entry of d.appearance.planeLabels){
      const owner=lookup.get(entry.id);
      if(!owner||owner.internal)throw Error('平面标签引用的对象不存在');
      if(entry.direction&&owner.kind!=='movingFrame')throw Error('方向标签需要活动标架');
    }
  }
}

export function remapPlaneLabels(d:Definition,map:(id:string)=>string|undefined):Definition{
  const old=d.appearance?.planeLabels;
  if(!old)return d;
  const seen=new Set<string>();
  const kept=old.flatMap(entry=>{
    const id=map(entry.id);
    if(id===undefined)return [];
    const key=(entry.direction??'-')+id;
    if(seen.has(key))return [];
    seen.add(key);
    return [id===entry.id?entry:{...entry,id}];
  });
  if(kept.length===old.length&&kept.every((entry,i)=>entry===old[i]))return d;
  return {...d,appearance:{...d.appearance,planeLabels:kept.length?kept:undefined}};
}
