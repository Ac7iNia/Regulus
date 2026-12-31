import {createContext,useContext,useLayoutEffect,type RefObject} from 'react';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {DocumentSession,SessionState} from '@projective3d/document';
import {plotDiagnostic,plotLabel} from './algebraPlot';
import {insertSummary,pullIntoSheet,plotUpdates} from './algebraBridge';
import {validateBridge} from './algebraBridgeGraph';
import {pullOperation} from './algebraPull';
import type {FormulaRow} from './algebraDocument';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets';
import {Icon} from './Icon';

export const AlgebraBridgeContext=createContext<{
  disabled:boolean;
  plot(sheet:AlgebraSheet,row:string):void;
  error(message:string):void;
}|null>(null);

export function useWorksheetBridge(book:AlgebraBook,state:SessionState,session:RefObject<DocumentSession|null>,error:(s:string)=>void){
  useLayoutEffect(()=>{
    const model=session.current;
    if(!model)return;
    const doc=model.document;
    let alive=true,queued=false;
    function schedule(){
      if(queued||!doc.definitions.some(d=>d.worksheet))return;
      queued=true;
      queueMicrotask(()=>{
        queued=false;
        if(!alive||!model||session.current!==model||model.state.pending||model.state.error||
          model.state.definitions!==doc.definitions||book.active.drawing?.definitions!==doc.definitions)return;
        // Even an empty session.change publishes state. Skip it when the
        // plotted definitions are already up to date.
        try{
          const next=plotUpdates(book,doc);
          if(next)model.change(current=>current.refreshWorksheet(next),doc.editing);
        }
        catch(e){error(e instanceof Error?e.message:'投射更新失败');}
      });
    }
    doc.worksheetGuard=next=>validateBridge(book,next);
    book.setDrawing(state);
    const dispose=book.watchContent(schedule);
    schedule();
    return ()=>{alive=false;dispose();doc.worksheetGuard=undefined;};
  },[book,state,session,error]);
  // Background projections can use any sheet and must survive redraws.
  useLayoutEffect(()=>()=>book.cancelCalculations(),[book]);
}

export function AlgebraPullAction({book,d,disabled,reveal,error}:{book:AlgebraBook;d:ConstructionDefinition;
  disabled:boolean;reveal():void;error(message:string):void}){
  if(!pullOperation(d))return null;
  return <button className="apply-button" aria-label="拉入工作表" disabled={disabled} onClick={()=>{
    try{
      const id=pullIntoSheet(book.active,d);
      book.browse('algebra',id);
      reveal();
    }catch(e){error(e instanceof Error?e.message:'无法拉入工作表');}
  }}><Icon name="pullToSheet"/>拉入工作表</button>;
}

export function AlgebraPlotAction({sheet,row}:{sheet:AlgebraSheet;row:FormulaRow}){
  const bridge=useContext(AlgebraBridgeContext);
  if(!bridge||sheet.running||sheet.stale)return null;
  const label=plotLabel(sheet,row.id);
  if(!label){
    const result=sheet.scope.results.get(row.id);
    if(sheet.running||result?.error||result?.value?.kind!=='projectiveSet')return null;
    const reason=plotDiagnostic(sheet,row.id);
    if(!reason)return null;
    return <button aria-label="查看无法投射的原因" title={reason}
      onClick={()=>bridge.error(reason)}><Icon name="projectiveHidden" size={16}/></button>;
  }
  return <button aria-label="投射到 3D" title={label} disabled={bridge.disabled}
    onClick={()=>bridge.plot(sheet,row.id)}><Icon name="projective" size={16}/></button>;
}

export function AlgebraSummaryAction({sheet}:{sheet:AlgebraSheet}){
  const bridge=useContext(AlgebraBridgeContext);
  if(!bridge)return null;
  return <button aria-label="插入当前几何构造摘要块" title="插入当前几何构造摘要块" disabled={bridge.disabled}
    onClick={()=>{
      try{insertSummary(sheet);}
      catch(e){bridge.error(e instanceof Error?e.message:'插入摘要失败');}
    }}><Icon name="summary" size={16}/></button>;
}
