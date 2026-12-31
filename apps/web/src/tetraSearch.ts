import {descriptor,tetraCenters} from './toolkit.ts';
import {mapLoci,tetraLoci} from './toolShelf.ts';

export const tetraTabs=[
  {id:'point',label:'特征点',placeholder:'搜索名称, 如内心或 Monge'},
  {id:'surface',label:'曲面',placeholder:'搜索名称, 如垂足或 Steiner'},
  {id:'curve',label:'曲线',placeholder:'搜索名称, 如垂足或枢点'},
  {id:'lineFamily',label:'线丛',placeholder:'搜索名称, 如 Reye'}
] as const;
export const mapTabs=tetraTabs.slice(2,3);
type Category=typeof tetraTabs[number]['id'];
const points=tetraCenters.filter(t=>t.id===t.command).map(t=>({
  index:t.command,name:t.label,detail:t.description?.replace(/^依次选择四点, 或选择一个四面体\. /,'')??'',source:undefined
}));
const loci:Record<typeof mapLoci[number],{target:string;meaning:string}>={
  PivotSeptic:{target:'一个点作为枢点',meaning:'曲线上每对不同共轭点的连线都经过枢点. 枢点与其共轭点重合时, 轨迹退化为七条直线.'}
};
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s/g,'');

export function searchTetra(text:string,category:Category,fromMap:boolean){
  const entries=category==='point'?fromMap?[]:points:tetraLoci.flatMap(index=>{
    const tool=descriptor(index)!;
    if(tool.kind!==category)return [];
    if(!Object.hasOwn(loci,index)){
      return fromMap?[]:[{index,name:tool.label,detail:tool.description!,source:undefined}];
    }
    const {target,meaning}=loci[index as keyof typeof loci];
    const next=fromMap?'选择':'先选一个不在任何面上的不动点, 再选';
    return [{index,name:tool.label,detail:next+target+'. '+meaning,source:undefined}];
  });
  const query=normalize(text);
  const named=entries.filter(row=>normalize(row.name).includes(query)||normalize(row.index).includes(query));
  const rows=named.length?named:entries.filter(row=>normalize(row.detail).includes(query));
  return {rows,current:rows.length?0:-1};
}
