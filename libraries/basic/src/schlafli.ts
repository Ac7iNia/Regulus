import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';

function pair(kernel:KernelPort,u:GeometryValue,v:GeometryValue){
  return compute(kernel,geometryRequest('Klein:KleinPair',[u,v])) as {meet:boolean;same:boolean};
}

function transversals(kernel:KernelPort,lines:GeometryValue[]){
  const family=(compute(kernel,geometryRequest('Klein:Transversals',lines)) as GeometryValue).lineFamily!;
  if(family.membersUnsupported)throw new Error('公共截线超出当前支持的精确数域');
  if(family.dimension>0)throw new RangeError('直线组有无穷多条公共截线, 无法确定双六');
  if(family.members.some(m=>m.multiplicity!==1))throw new RangeError('公共截线出现重根, 无法补全双六');
  return family.members.map(({plucker}):GeometryValue=>({
    ...compute(kernel,geometryRequest('PluckerLine',[],plucker)) as GeometryValue,extent:'line'
  }));
}

/** The hub is b6. Retain the original order of the other five inputs as a1..a5. */
export function doubleSix(values:readonly GeometryValue[],kernel:KernelPort):{lines:GeometryValue[];inputs:number[]}{
  if(values.length!==6||values.some(v=>v.kind!=='line'&&v.kind!=='segment'))
    throw new RangeError('双六需要六条直线');
  if(values.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'||v.points.length!==2))
    throw new Error('双六需要六条精确直线');

  const degree=values.map(()=>0);
  for(let i=0;i<6;i++)for(let j=0;j<i;j++){
    const {meet,same}=pair(kernel,values[i],values[j]);
    if(same)throw new RangeError('输入直线重合, 请选择六条不同直线');
    if(meet){degree[i]++;degree[j]++;}
  }
  const hub=degree.indexOf(5);
  if(hub<0||degree.some((n,i)=>i!==hub&&n!==1))
    throw new RangeError('需要一条直线与其余五条两两异面的直线相交');
  const b6=values[hub],a=values.filter((_,i)=>i!==hub);

  // Each Klein section cut out by four a-lines must consist of b6 and
  // exactly one other line. The order of the two roots has no meaning.
  const b=a.map((line,i)=>{
    const candidates=transversals(kernel,a.filter((_,j)=>i!==j));
    const other=candidates.filter(v=>!pair(kernel,v,b6).same);
    if(candidates.length!==2||other.length!==1)throw new RangeError('无法唯一确定另一条公共截线');
    if(pair(kernel,line,other[0]).meet)throw new RangeError('双六退化, 五条直线的公共截线不唯一');
    return other[0];
  });
  const last=transversals(kernel,b);
  if(last.length!==1)throw new RangeError('双六退化, 无法唯一确定第六条直线');
  const lines=[...a,last[0],...b,b6];

  // The 15 original pairs and the first five diagonals were checked above.
  // Certify all remaining pairs, including intersections at infinity.
  for(let i=0;i<11;i++)for(let j=i+1;j<12;j++){
    if(i<5&&(j<5||j===11||i===j-6))continue;
    const {meet,same}=pair(kernel,lines[i],lines[j]);
    if(same)throw new RangeError('双六退化, 补出的直线重合');
    if(meet!==(i<6&&j>=6&&i!==j-6))throw new RangeError('双六退化, 直线间的关联不符合双六条件');
  }
  return {lines,inputs:values.map((_,i)=>i===hub?11:i<hub?i:i-1)};
}
