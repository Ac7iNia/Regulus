import {catalogNumber,centers,cubics,namedFeatures,type Entry} from '@projective3d/basic/triangle';

const key=(s:string)=>s.normalize('NFKD').toLowerCase().replace(/[\p{M}\s'’()._-]/gu,'');
type SearchEntry=Omit<Entry,'index'>&{index:number|string};
const searchable=<T extends SearchEntry>(rows:T[])=>rows.map(row=>({row,names:[row.name,...row.aliases??[]].map(key),description:key(row.detail)}));
const lists=[searchable(centers),searchable(cubics)];
const named=searchable(namedFeatures.map(({command,name,kind,detail,aliases})=>({
  index:command,name,kind,detail,aliases:[command,...aliases]
})));

function matching<T>(list:{row:T;names:string[];description:string}[],query:string){
  const q=key(query);
  if(!q||/^[xk]\(?\d+\)?$/i.test(query))return [];
  const rank=({names,description}:typeof list[number])=>names.includes(q)?0:names.some(n=>n.startsWith(q))?1:
    names.some(n=>n.includes(q))?2:description.includes(q)?3:4;
  return list.map(item=>({row:item.row,rank:rank(item)})).filter(r=>r.rank<4).sort((a,b)=>a.rank-b.rank).map(r=>r.row);
}

// A number is a permanent identifier. Only a name search or explicit navigation
// may pick a partial match. Return never replaces a missing number with a neighbor.
export function searchTriangle(text:string,cubic:boolean){
  const list=lists[Number(cubic)],query=text.trim().normalize('NFKC'),number=catalogNumber(query,cubic);
  if(!query)return {rows:list.map(x=>x.row),current:0};
  if(number!==undefined){
    const raw=query.replace(/\D/g,'');
    const rows=list.filter(({row})=>row.index===number||String(row.index).startsWith(raw)||
      cubic&&String(row.index).padStart(3,'0').startsWith(raw)).map(x=>x.row);
    return {rows,current:rows.findIndex(r=>r.index===number)};
  }
  const rows=matching(list,query);
  return {rows,current:rows.length?0:-1};
}

export const triangleCategories={point:'点',line:'线',other:'圆',cubic:'三次曲线'};
export type TriangleCategory=keyof typeof triangleCategories;
export function searchFeatures(text:string,category:TriangleCategory):{rows:SearchEntry[];current:number}{
  if(category==='point'||category==='cubic')return searchTriangle(text,category==='cubic');
  const query=text.trim().normalize('NFKC');
  const items=named.filter(item=>item.row.kind===(category==='line'?'line':'circle'));
  const rows=query?matching<SearchEntry>(items,query):items.map(item=>item.row);
  return {rows,current:rows.length?0:-1};
}

/** Preserve the anchor overload chosen before the catalog opened. */
export function featureChoice(id:string,category:TriangleCategory,index:number|string){
  const frame=id==='TriangleCenterFrame'?'Frame':'';
  if(typeof index==='string')return {tool:'Triangle'+index+frame,values:[]};
  return {tool:category==='cubic'?'TriangleCubic'+frame:id,values:[String(index)]};
}
