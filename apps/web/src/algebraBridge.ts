import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {ConstructionDocument} from '@projective3d/document';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets.ts';
import {plotDefinitions} from './algebraPlot.ts';
import {pullCommand} from './algebraGeometry.ts';
import {validateBridge} from './algebraBridgeGraph.ts';
import {algebraCells,insertAlgebraCell} from './algebraCells.ts';

export function pullIntoSheet(sheet:AlgebraSheet,d:Definition){
  if(sheet.running)throw new Error('请等待工作表计算');
  const {edit,notebook}=sheet.snapshot();
  if(edit||notebook)throw new Error('请先结束工作表编辑');
  if(!d.name||!sheet.drawing?.definitions.some(item=>item.id===d.id&&item.name===d.name))
    throw new Error('请重新选择已命名对象');
  const prefix=d.kind==='point'?'p':d.kind==='matrix'?'M':d.kind==='scalar'?'t':
    ['curve','circle','line'].includes(d.kind)?'C':'f';
  const input=pullCommand(d,sheet.suggest(prefix));
  if(!input)throw new Error('无法拉入此对象');
  const error=sheet.record({format:'text',value:input},true);
  if(error)throw new Error(error);
  return sheet.snapshot().rows.at(-1)!.id;
}

export function plotRow(doc:ConstructionDocument,sheet:AlgebraSheet,row:string){
  if(!sheet.book?.sheets.includes(sheet)||doc.editing||sheet.drawing?.pending)
    throw new Error('请等待绘图更新');
  const items=plotDefinitions(sheet,row,doc.definitions,doc.imports);
  if(!items.length)throw new Error('没有可投射的对象');
  const plots=items.map((d,slot)=>({...d,worksheet:{row,slot,total:items.length}}));
  validateBridge(sheet.book,[...doc.definitions,...plots]);
  doc.add(plots);
  return plots;
}

// Keep only the constructed mathematical definition from the current source.
// Appearance, public identity, labels and other user settings belong to the plot.
export function plotUpdates(book:AlgebraBook,doc:ConstructionDocument){
  const defs=doc.definitions;
  if(!defs.some(d=>d.worksheet))return;
  const owners=new Map<string,AlgebraSheet>();
  for(const sheet of book.sheets)for(const row of sheet.snapshot().rows)owners.set(row.id,sheet);
  const computed=new Map<string,readonly Definition[]>();
  const next=defs.map(d=>{
    if(!d.worksheet)return d;
    const {row,slot,total,unavailable}=d.worksheet;
    const sheet=owners.get(row);
    if(sheet?.running)return d;
    if(!computed.has(row)){
      let outputs:readonly Definition[]=[];
      if(sheet){
        try{outputs=plotDefinitions(sheet,row,defs,doc.imports,true);}
        catch{/* A temporarily degenerate source retains its plot and its ID. */}
        // Accessing the scope can start a worker on a newly reopened sheet.
        if(sheet.running)return d;
      }
      computed.set(row,outputs);
    }
    const outputs=computed.get(row)!,current=outputs[slot];
    if(outputs.length!==total||!current||current.kind!==d.kind)
      return unavailable?d:{...d,worksheet:{row,slot,total,unavailable:true as const}};
    const {tool,inputs,parameters}=current;
    if(!unavailable&&JSON.stringify([tool,inputs,parameters])===JSON.stringify([d.tool,d.inputs,d.parameters]))return d;
    return {...d,tool,inputs,parameters,worksheet:{row,slot,total}};
  });
  if(next.every((d,i)=>d===defs[i]))return;
  validateBridge(book,next);
  return next;
}

export function insertSummary(sheet:AlgebraSheet){
  const definitions=sheet.drawing?.definitions??[];
  const names=new Map(definitions.filter(d=>!d.internal).map(d=>[d.id,d.name]));
  const rows=definitions.filter(d=>!d.internal).map(d=>{
    const args=[...d.inputs.map((id,i)=>{
      const member=d.parameters.inputMembers?.[i];
      return (names.get(id)??'内部输入')+(member?'.'+member:'');
    }),...d.parameters.scalars??d.parameters.coordinates??[]];
    return ((d.name||'未命名')+' = '+d.tool.name+'('+args.join(', ')+')').replace(/[\n\r]/g,' ');
  });
  if(!rows.length)throw new Error('绘图中没有可记录的构造');
  const source=['## 几何构造摘要','', '```',...rows,'```'].join('\n');
  return insertAlgebraCell(sheet,algebraCells(sheet).length,'markdown',source);
}
