import type {LineFamilyData as Family,ExactComplexInput as E} from '@projective3d/contracts';
import {chartBasis,chartShift} from './specialCharts.ts';
import {minors} from './lineSpaceMath.ts';

const symbols=['₁','₂','₃','₄'];
const indices=[0,1,2,3];
const zero=(v:E)=>typeof v==='string'?v==='0':v[0]==='0'&&v[1]==='0';

// Describe the ordered basis chosen in atlas.rs. The coefficient of u^v
// is a single Plücker minor only if the projected w has no u component.
// Otherwise show the two starting directions, not a guessed denominator.
export function describeChart(f:Family,slot:number){
  const k=chartShift(slot);
  if(k&&(f.type==='special'||f.type==='complex'))return {label:'换基 k = '+k};
  if(f.type==='special'){
    const [a,,c]=chartBasis(slot);
    return {label:'轴上基点 '+a+', 横向 '+c};
  }
  const h=f.constraints[0];
  if(f.type!=='complex'||h?.length!==6)return {label:''};
  const entry=(a:number,b:number)=>h[minors.indexOf(''+(Math.min(a,b)+1)+(Math.max(a,b)+1))];
  const i=slot%4,j=indices.find(k=>i!==k&&!zero(entry(i,k)));
  if(j===undefined)return {label:''};
  const other=indices.filter(k=>k!==i&&k!==j);
  const [v,w]=slot<4?other:other.reverse();
  const direction='起始方向 e'+symbols[i]+' 和 e'+symbols[v];
  if(!zero(entry(j,w)))return {label:direction};
  const minor='p'+symbols[Math.min(i,v)]+symbols[Math.max(i,v)];
  return {label:'从 e'+symbols[i]+' 开始, 按 '+minor+' 缩放',minor};
}
