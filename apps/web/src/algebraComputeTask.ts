import {withRingBudget} from '@projective3d/library';
import {AlgebraSheet} from './algebraSheets.ts';
import {editAlgebraCell,insertAlgebraCell} from './algebraCells.ts';
import {evaluateRows} from './algebraScope.ts';
import type {AlgebraTask,AlgebraReply} from './algebraCompute.ts';

// A request shares a single ring budget, including binding, all statements
// of a block and certification. No executable or cache enters the workbook.
export function runAlgebraTask(task:AlgebraTask):AlgebraReply{
  const {rows,domain,drawing,linked,previous,mutation,project,sheetId,revision}=task;
  const version={project,sheetId,revision};
  try{
    return withRingBudget(()=>{
      const sheet=mutation?AlgebraSheet.forCalculation(task):undefined;
      let cell:string|undefined;
      if(sheet&&mutation){
        if(mutation.kind==='record'){
          const failure=sheet.record(mutation.draft,mutation.preserve);
          if(failure)throw new Error(failure);
        }else if(mutation.kind==='insert')cell=insertAlgebraCell(sheet,mutation.index,'math',mutation.source);
        else cell=editAlgebraCell(sheet,mutation.target,mutation.source);
      }
      const evaluated=sheet?.scope??evaluateRows(rows,domain,previous,drawing,linked);
      const {names,objects,results}=evaluated;
      const initial=new Set(rows),unchanged:string[]=[],reused:string[]=[];
      for(const row of evaluated.rows){
        if(sheet&&initial.has(row))unchanged.push(row.id);
        if(previous?.results.has(row.id)&&previous.results.get(row.id)===results.get(row.id))reused.push(row.id);
      }
      return {...version,scope:{names,objects,results},saved:sheet?.snapshot(),selected:sheet?.selectedId,cell,unchanged,reused};
    });
  }catch(reason){
    return {...version,error:reason instanceof Error?reason.message:'重算失败'};
  }
}
