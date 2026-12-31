import {normalizeExpression} from '@projective3d/basic/algebra';
import {revealRow,type FormulaRow} from './algebraDocument.ts';
import type {AlgebraSheet} from './algebraSheets.ts';

type Cell=NonNullable<FormulaRow['cell']>;
export interface AlgebraCell {
  id:string;
  kind:Cell['kind'];
  collapsed:boolean;
  rows:FormulaRow[];
  source:string;
}

// Legacy rows gain a block identity without rewriting the manuscript.
export function algebraCells(sheet:AlgebraSheet):AlgebraCell[]{
  const cells:AlgebraCell[]=[];
  for(const row of sheet.snapshot().rows){
    const id=row.cell?.id??row.id,last=cells.at(-1);
    if(last?.id===id)last.rows.push(row);
    else cells.push({
      id,kind:row.cell?.kind??(row.heading||row.layout==='prose'?'markdown':'math'),
      collapsed:!!(row.heading?row.collapsed:row.cell?.collapsed),rows:[row],source:''
    });
  }
  for(const cell of cells)cell.source=cell.rows.map(row=>row.draft.value).join('\n');
  return cells;
}

function position(cells:AlgebraCell[],index:number){
  if(!Number.isInteger(index)||index<0||index>cells.length)throw new Error('块位置无效');
  return cells.slice(0,index).reduce((count,cell)=>count+cell.rows.length,0);
}

function locate(cells:AlgebraCell[],id:string){
  const index=cells.findIndex(cell=>cell.id===id);
  if(index<0)throw new Error('找不到指定的块');
  return {cell:cells[index],index,start:position(cells,index)};
}

function descriptor({id,kind,collapsed}:AlgebraCell):Cell{
  return collapsed?{id,kind,collapsed:true}:{id,kind};
}

function validateText(value:string){
  if(!value.trim())throw new Error('块内容不能为空');
  if(value.includes('\0')||value.length>65536)throw new Error('内容无效或过长');
}

// Match declarations and unchanged anonymous statements before considering
// positional edits. An insertion must not inherit the ID of its neighbour.
function matchRows(old:FormulaRow[],values:string[]){
  function key(value:string){
    const text=normalizeExpression(value),at=text.indexOf(':=');
    return at<0?text:text.slice(0,at).trim()+':=';
  }
  const byKey=new Map<string,FormulaRow[]>();
  for(let i=old.length-1;i>=0;i--){
    const name=key(old[i].draft.value),list=byKey.get(name)??[];
    list.push(old[i]);
    byKey.set(name,list);
  }
  const matches=values.map(value=>byKey.get(key(value))?.pop());
  // Only pair changed statements inside the same two anchors. The total
  // number of lines can also stay constant after an unrelated add + delete.
  const positions=new Map(old.map((row,i)=>[row,i]));
  const used=new Set(matches);
  for(let i=0;i<matches.length;){
    if(matches[i]){i++;continue;}
    const start=i;
    while(i<matches.length&&!matches[i])i++;
    const first=start?positions.get(matches[start-1]!)!+1:0;
    const end=i<matches.length?positions.get(matches[i]!)!:old.length;
    if(end-first!==i-start||old.slice(first,end).some(row=>used.has(row)))continue;
    for(let j=start;j<i;j++)matches[j]=old[first+j-start];
  }
  return matches;
}

function mathRows(sheet:AlgebraSheet,cell:AlgebraCell,start:number,source:string){
  if(sheet.stale)throw new Error('请先重新计算当前工作表');
  if(cell.rows.some(row=>row.link||row.referenceId))throw new Error('请先解除引用');
  const lines=source.split(/\r\n?|\n/).flatMap((text,i)=>text.trim()?[{value:text.trim(),number:i+1}]:[]);
  if(!lines.length)throw new Error('数学块不能为空');
  const old=matchRows(cell.rows,lines.map(line=>line.value));
  const meta=descriptor(cell);
  const rows=old.map((row):FormulaRow=>{
    if(row)return row.cell?row:{...row,cell:meta};
    return {id:crypto.randomUUID(),cell:meta,draft:{format:'text',value:''}};
  });
  // Place empty slots at the actual insertion point, so numbered references
  // and % see precisely the intended preceding rows. Only the scratch sheet
  // receives intermediate edits, including automatic matrix naming.
  const work=sheet.forkForCells(),staged=sheet.snapshot().rows.slice();
  staged.splice(start,cell.rows.length,...rows);
  work.revise(staged,true);
  for(const [i,row] of rows.entries()){
    const {value,number}=lines[i];
    if(row.draft.value.trim()===value)continue;
    try{
      validateText(value);
      work.edit(row);
      const failure=work.record({format:row.draft.format,value});
      if(failure)throw new Error(failure);
    }catch(error){
      throw new Error('第 '+number+' 行: '+(error instanceof Error?error.message:'语句无效'));
    }
  }
  const scope=work.scope;
  for(const [i,row] of rows.entries()){
    const result=scope.results.get(row.id);
    if(result?.error||(!result?.value&&!result?.equation)){
      throw new Error('第 '+lines[i].number+' 行: '+(result?.error??'请输入完整的数学语句'));
    }
  }
  sheet.keepCalculation(scope);
  return work.snapshot().rows.slice(start,start+rows.length);
}

function contents(sheet:AlgebraSheet,cell:AlgebraCell,start:number,source:string):FormulaRow[]{
  if(cell.kind==='math')return mathRows(sheet,cell,start,source);
  validateText(source);
  const row=cell.rows[0],draft={format:'text' as const,value:source};
  if(row)return [{...row,draft}];
  return [{id:crypto.randomUUID(),layout:'prose',cell:descriptor(cell),draft}];
}

export function insertAlgebraCell(sheet:AlgebraSheet,index:number,kind:Cell['kind'],source:string){
  const start=position(algebraCells(sheet),index),id=crypto.randomUUID();
  const next=sheet.snapshot().rows.slice();
  next.splice(start,0,...contents(sheet,{id,kind,collapsed:false,rows:[],source},start,source));
  sheet.revise(revealRow(next,start));
  return id;
}

export function editAlgebraCell(sheet:AlgebraSheet,id:string,source:string){
  const {cell,start}=locate(algebraCells(sheet),id);
  if(source===cell.source)return id;
  const replacement=contents(sheet,cell,start,source);
  const kept=new Set(replacement.map(row=>row.id));
  const removed=cell.rows.filter(row=>!kept.has(row.id)).map(row=>row.id);
  if(removed.length&&sheet.book?.confirmImpact(sheet,removed)===false)return;
  const next=sheet.snapshot().rows.slice();
  next.splice(start,cell.rows.length,...replacement);
  sheet.revise(next);
  return id;
}

export async function insertAlgebraCellAsync(sheet:AlgebraSheet,index:number,kind:Cell['kind'],source:string){
  if(kind!=='math'||!sheet.needsWorker(source))return insertAlgebraCell(sheet,index,kind,source);
  return sheet.submitCell({kind:'insert',index,source});
}

export async function editAlgebraCellAsync(sheet:AlgebraSheet,id:string,source:string){
  const {cell}=locate(algebraCells(sheet),id);
  if(cell.kind!=='math'||!sheet.needsWorker(source))return editAlgebraCell(sheet,id,source);
  return sheet.submitCell({kind:'edit',target:id,source});
}

export function toggleAlgebraCell(sheet:AlgebraSheet,id:string){
  const {cell,start}=locate(algebraCells(sheet),id);
  if(cell.rows[0].heading)sheet.toggleHeading(id);
  else{
    const meta=descriptor({...cell,collapsed:!cell.collapsed});
    const next=sheet.snapshot().rows.slice();
    cell.rows.forEach((row,i)=>{next[start+i]={...row,cell:meta};});
    sheet.revise(next);
  }
  return id;
}

export function moveAlgebraCell(sheet:AlgebraSheet,id:string,target:number){
  const cells=algebraCells(sheet),{cell,index,start}=locate(cells,id);
  if(index===target)return id;
  cells.splice(index,1);
  const at=position(cells,target),next=sheet.snapshot().rows.slice();
  next.splice(start,cell.rows.length);
  next.splice(at,0,...cell.rows);
  sheet.revise(revealRow(next,at));
  return id;
}

export function deleteAlgebraCell(sheet:AlgebraSheet,id:string){
  const {cell,start}=locate(algebraCells(sheet),id);
  if(sheet.book?.confirmImpact(sheet,cell.rows.map(row=>row.id))===false)return;
  const next=sheet.snapshot().rows.slice();
  next.splice(start,cell.rows.length);
  sheet.revise(next);
  return id;
}
