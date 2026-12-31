import type {ConstructionDefinition as Definition} from '@projective3d/contracts';

// A formula-controlled path parameter is not an additional degree of
// freedom. Its inputs (including the carrier's own drivers) are still visited.
function driver(d:Definition){
  if(d.tool.package!=='projective3d.basic')return false;
  if(d.tool.name==='Slider')return d.kind==='scalar';
  if(d.kind!=='point'||d.inputs.length!==1||d.parameters.expressions)return false;
  return ['PointOnLine','PointOnCircle','PointOnCurve','CubicPoint','CubicPointPair'].includes(d.tool.name);
}

export function locusDrivers(point:Definition,definitions:readonly Definition[]){
  const byId=new Map(definitions.map(d=>[d.id,d]));
  const candidates:Definition[]=[];
  const pending=new Set(point.inputs);
  for(const id of pending){
    const d=byId.get(id);
    if(!d)continue;
    if(driver(d))candidates.push(d);
    for(const parent of d.inputs)pending.add(parent);
  }
  return candidates;
}

export function locusInputs(inputs:readonly Definition[],definitions:readonly Definition[]){
  const [point,choice]=inputs;
  if(point?.kind!=='point'||inputs.length>2)throw new Error('请先选择要绘制轨迹的点');
  const candidates=locusDrivers(point,definitions);
  if(!candidates.length)throw new Error('此点没有可用的上游滑动条或单参数附着点');
  const selected=choice?candidates.find(d=>d.id===choice.id):candidates[0];
  if(!selected)throw new Error('请选择此点上游的滑动条或单参数附着点');
  if(!choice&&candidates.length>1)throw new Error('有多个驱动对象. 请用 Locus('+point.name+','+selected.name+') 指定其中一个');
  return {name:selected.kind==='scalar'?'LocusSlider':'Locus',inputs:[point.id,selected.id]};
}
