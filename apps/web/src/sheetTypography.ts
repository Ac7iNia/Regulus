import type {PlaneLabelStyle,PlaneTypography} from '@projective3d/contracts';

export function setSheetTypography(current:PlaneTypography,ids:readonly string[],patch:Partial<Omit<PlaneLabelStyle,'id'>>){
  const map=new Map(current.overrides?.map(s=>[s.id,s]));
  for(const id of ids){
    const entry={...map.get(id),id,...patch};
    if(entry.visible===undefined&&entry.size===undefined)map.delete(id);
    else map.set(id,entry);
  }
  return {...current,overrides:[...map.values()]};
}

export function selectedTypography(typography:PlaneTypography,ids:readonly string[]){
  const selected=new Set(ids),values=typography.overrides?.filter(s=>selected.has(s.id))??[];
  if(values.length!==selected.size||!values.length)return {};
  const first=values[0];
  return {size:values.every(s=>s.size===first.size)?first.size:undefined,
    visible:values.every(s=>s.visible===first.visible)?first.visible:undefined};
}
