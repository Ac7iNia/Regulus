import {specialKinds,specialKind,type SpecialKind} from '@projective3d/basic';
import type {ConstructionDefinition} from '@projective3d/contracts';

const entries={
  orthocentric:['垂心四面体','三组对棱分别垂直, 等价于三组对棱的平方和相等. 第四顶点在过底面垂心且垂直于底面的直线上.','M2 12H14M8 2V12M8 8H12V12'],
  equifacial:['等面四面体','三组对棱分别等长, 四个面全等. 底面须为锐角三角形. 第四顶点投影是垂心关于外心的对称点, 拖动可在两个镜像解之间切换.','M2 5H14M2 11H14M6 3V7M10 9V13'],
  circumscriptible:['构架四面体','三组对棱的长度和相等, 六条棱与同一球相切. 顶点轨迹为与底面 Soddy 点相关的圆锥曲线或直线, 只取切长为正且不共面的部分.','M8 1L1 14H15ZM12 10A4 4 0 1 1 4 10A4 4 0 1 1 12 10'],
  isodynamic:['等力四面体','三组对棱的长度乘积相等. 第四顶点在经过底面两个等力点的圆上, 等边底面时改为过中心的垂线.','M3 3L13 13M13 3L3 13M14 8A6 6 0 1 1 2 8A6 6 0 1 1 14 8'],
  isogonic:['等角四面体','内切球与各面的切点都是该面的内费马点, 各顶点与对面切点的连线共点. 底面各角须小于 120 度. 顶点沿以底面内费马点为顶点的双曲线一支移动, 等边时为垂线.','M8 1V8L2 11.5M8 8L14 11.5M11 8A3 3 0 0 1 6.5 10.6'],
  trirectangular:['三直角四面体','从第四顶点出发的三条棱两两垂直. 底面须为锐角三角形. 第四顶点投影是底面垂心, 拖动可切换到另一个镜像解.','M8 1V8L2 12M8 8L14 12M5 10V6L8 4M8 4L11 6V10'],
} as const;
export function apexLabel(d:ConstructionDefinition){
  const kind=specialKind(d);
  if(kind)return entries[kind][0]+'顶点';
}
export function specialSearch(text:string){
  const query=text.trim().toLowerCase();
  const rows=specialKinds.map(index=>{
    const [name,detail]=entries[index];
    return {index,name,detail,source:undefined};
  }).filter(row=>[row.index,row.name,row.detail].some(s=>s.toLowerCase().includes(query)));
  return {rows,current:rows.length?0:-1};
}
export function tetraBadge(d:ConstructionDefinition,byId:ReadonlyMap<string,ConstructionDefinition>){
  if(d.kind!=='tetrahedron'||d.tool.package!=='projective3d.basic')return;
  if(d.tool.name==='RegularTetrahedron')return {name:'正四面体',path:'M8 1L1 14H15ZM8 1V9L1 14M8 9L15 14'};
  let kind:SpecialKind|undefined;
  if(d.tool.name==='Tetrahedron'){
    const apex=byId.get(d.inputs[3]);
    if(apex&&apex.inputs.every((id,i)=>id===d.inputs[i]))kind=specialKind(apex);
  }else kind=specialKinds.find(k=>k+'tetrahedron'===d.tool.name.toLowerCase());
  if(kind)return {name:entries[kind][0],path:entries[kind][2]};
}
