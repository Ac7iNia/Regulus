/** Sparse per-view presentation. Missing fields inherit the object style. */
export type PlaneLabelStyle={id:string;visible?:boolean;size?:number};
export type PlaneTypography={size?:number;overrides?:readonly PlaneLabelStyle[]};
export function readPlaneTypography(value:unknown):PlaneTypography|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const {size,overrides}=value as PlaneTypography;
  const valid=(n?:number)=>n===undefined||Number.isFinite(n)&&n>=6&&n<=128;
  if(!valid(size)||overrides!==undefined&&(!Array.isArray(overrides)||overrides.length>10000))return;
  const ids=new Set<string>(),styles:PlaneLabelStyle[]=[];
  for(const row of overrides??[]){
    if(!row||typeof row.id!=='string'||!row.id||row.id.length>4096||ids.has(row.id)||!valid(row.size)||
      row.visible!==undefined&&typeof row.visible!=='boolean')return;
    ids.add(row.id);
    if(row.size!==undefined||row.visible!==undefined)
      styles.push({id:row.id,...row.size!==undefined&&{size:row.size},...row.visible!==undefined&&{visible:row.visible}});
  }
  return {...size!==undefined&&{size},...styles.length&&{overrides:styles}};
}
