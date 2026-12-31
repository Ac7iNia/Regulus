import {hasTensorUnits,type AlgebraValue as Value} from '@projective3d/basic/algebra';
import {append,type FormulaRow} from './algebraDocument.ts';
import {bindInput} from './algebraInput.ts';
import {bindFormula,evaluateRows} from './algebraScope.ts';
import type {AlgebraSheet} from './algebraSheets.ts';

type Arrow={command:string;label:string;symbol:string;component?:number};
type LimitMap=Arrow&{name:string;key:string};
const pair=(command:string,label:string,symbol:string):Arrow[]=>
  [1,2].map(component=>({command,label:'第 '+component+' '+label,symbol,component}));

export function tensorArrows(a:Value,b:Value){
  const arrows:Arrow[]=[{command:'TensorMap',label:'典范双线性映射',symbol:'τ'}];
  if(hasTensorUnits(a,b))arrows.push(...pair('TensorMap','因子同态','ι'));
  return arrows;
}

function arrows(id:string,a:Value,b?:Value):Arrow[]{
  switch(id){
    case 'Substructure':return [{command:'Inclusion',label:'包含映射',symbol:'ι'}];
    case 'Quotient':return [{command:'Projection',label:'自然投影',symbol:'π'}];
    case 'ProductOf':return pair('FactorProjection','分量投影','π');
    case 'Coproduct':return pair('Coprojection','典范映射','ι');
    case 'DirectSum':return [...pair('Injection','分量嵌入','ι'),...pair('FactorProjection','分量投影','π')];
    case 'TensorProduct':if(b&&['space','module','algebra'].includes(a.kind))return tensorArrows(a,b);
  }
  return [];
}

// Reserve the full set so toggling a checkbox cannot rename the other arrows.
export function limitMaps(id:string,a:Value|undefined,b:Value|undefined,label:string,names:ReadonlyMap<string,string>):LimitMap[]{
  if(!a)return [];
  const items=arrows(id,a,b);
  const taken=(name:string)=>name===label||names.has(name)||names.has(name.replaceAll('_',''));
  // Keep the first index equal to the factor, even on a crowded worksheet.
  const candidate=({symbol,component}:Arrow,n:number)=>symbol+(component?'_'+component:'')+(n?'_'+n:'');
  let batch=0;
  while(items.some(item=>item.component&&taken(candidate(item,batch))))batch=batch?batch+1:2;
  return items.map(arrow=>{
    const {command,component}=arrow;
    let index=component?batch:0;
    while(taken(candidate(arrow,index)))index++;
    return {...arrow,key:command+(component??''),name:candidate(arrow,index)};
  });
}

// Validate against a provisional sheet. Every map binds to the new row ID,
// and a failed arrow never publishes part of the construction or its history.
export function recordLimit(sheet:AlgebraSheet,definition:string,maps:readonly LimitMap[]){
  const draft={format:'text' as const,value:definition};
  if(!maps.length)return sheet.record(draft,true);
  if(sheet.stale)return '请先重新计算当前工作表';
  if(sheet.snapshot().edit)return '请先结束公式编辑';
  let bound:ReturnType<typeof bindInput>;
  try{bound=bindInput(sheet,definition);}
  catch(error){return error instanceof Error?error.message:'公式引用无效';}
  const {entry,extra}=bound;
  if(entry.error||!entry.name||!entry.value)return entry.error??'需要有效的具名定义';
  const main:FormulaRow={id:crypto.randomUUID(),draft,bindings:entry.bindings,...extra};
  const rows=append(sheet.snapshot().rows,main);
  const current=sheet.scope;
  const scope=evaluateRows(rows,sheet.domain,current,sheet.drawing,current.linked);
  const added:FormulaRow[]=[];
  const names=new Set<string>();
  for(const {name,command,component,label} of maps){
    const value=name+':='+command+'('+entry.name+(component?','+component:'')+')';
    const result=bindFormula(value,scope);
    if(result.error)return label+' | '+result.error;
    if(result.name!==name||names.has(name)||result.value?.kind!=='map'||result.bindings?.[entry.name]!==main.id)
      return '无法创建'+label;
    names.add(name);
    added.push({id:crypto.randomUUID(),draft:{format:'text',value},bindings:result.bindings});
  }
  sheet.revise([...rows,...added]);
  sheet.selectedId=main.id;
}
