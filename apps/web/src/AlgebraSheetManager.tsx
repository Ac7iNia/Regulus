import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChapterDialog} from './AlgebraChapters';
import {RemovalDetails,Sharing} from './AlgebraSharing.tsx';
import type {Removal} from './algebraSharing';
import {Icon} from './Icon';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets';
import './algebraSheetManager.css';

export type StudyPanel='templates'|'geometry'|'calculus'|'intrinsic';
type Props={openStudy:(panel:StudyPanel)=>void;book:AlgebraBook;sheet:AlgebraSheet;select:(next:AlgebraSheet)=>void};

export function AlgebraSheetManager({book,sheet,select,openStudy}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [heading,setHeading]=useState(false);
  const [mode,setMode]=useState<'actions'|'rename'|'remove'|'sharing'>('actions');
  const [error,setError]=useState('');
  const index=book.sheets.indexOf(sheet);
  useLayoutEffect(()=>{
    if(mode==='rename')dialog.current?.querySelector('input')?.select();
    if(mode==='remove')dialog.current?.querySelector('button')?.focus();
  },[mode]);
  function finish(next:AlgebraSheet){
    dialog.current?.close();
    select(next);
  }
  function history(redo=false){
    try{finish(redo?book.redo():book.undo());}
    catch(e){setError(e instanceof Error?e.message:'当前无法执行撤销或重做');}
  }
  function study(panel:StudyPanel){dialog.current?.close();openStudy(panel);}
  return <>
    <button className="algebra-manage" title="管理工作表" aria-label="管理工作表" aria-haspopup="dialog"
      onClick={()=>dialog.current?.showModal()}><Icon name="more" size={17}/></button>
    {heading&&createPortal(<ChapterDialog sheet={sheet} close={()=>setHeading(false)}/>,document.body)}
    {typeof document!=='undefined'&&createPortal(<dialog className="algebra-sheet-manager" aria-label="管理工作表" ref={dialog}
      onClose={()=>{setMode('actions');setError('');}}
      onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}
      onClick={e=>{e.stopPropagation();if(e.target===e.currentTarget)dialog.current?.close();}}>
      {mode==='sharing'?<Sharing book={book} close={()=>dialog.current?.close()}/>:mode==='actions'?<div>
        <strong>{sheet.name}</strong>
        <button onClick={()=>{dialog.current?.close();setHeading(true);}}><Icon name="plus"/>新建章节</button>
        <button onClick={()=>{setError('');setMode('rename');}}><Icon name="edit"/>重命名工作表</button>
        <button onClick={()=>finish(book.duplicate())}><Icon name="copy"/>复制工作表</button>
        <button disabled={index===0} onClick={()=>finish(book.move(-1))}><Icon name="up"/>前移工作表</button>
        <button disabled={index===book.sheets.length-1} onClick={()=>finish(book.move(1))}><Icon name="down"/>后移工作表</button>
        <button className="danger" disabled={book.sheets.length===1} onClick={()=>setMode('remove')}><Icon name="trash"/>删除工作表</button>
        <hr/>
        <div className="algebra-book-history">
          <button disabled={!book.history.canUndo} onClick={()=>history()}>撤销工作簿操作</button>
          <button disabled={!book.history.canRedo} onClick={()=>history(true)}>重做</button>
        </div>
        <button aria-pressed={sheet.manual} onClick={()=>{setError('');sheet.setManual(!sheet.manual);}}><Icon name={sheet.manual?'play':'pause'}/>{sheet.manual?'恢复自动计算':'手动计算'}</button>
        {(sheet.manual||sheet.running||sheet.needsWorker())&&<button onClick={()=>{
          setError('');
          if(sheet.running)sheet.cancelCalculation();
          else void sheet.recalculate().catch(e=>{
            if(book.active===sheet&&dialog.current?.open)setError(e instanceof Error?e.message:'工作表计算失败');
          });
        }}>{sheet.running?'取消计算':'重新计算'}</button>}
        <button onClick={()=>setMode('sharing')}><Icon name="pin"/>全局对象与固定</button>
        <button aria-label="关联几何点" onClick={()=>study('geometry')}><Icon name="link"/>关联几何点</button>
        <button aria-label="关联度量或张量" onClick={()=>study('intrinsic')}><Icon name="frame"/>关联度量或张量</button>
        <button aria-label="研究模板" onClick={()=>study('templates')}><Icon name="templates"/>研究模板</button>
        <button aria-label="符号计算" onClick={()=>study('calculus')}><Icon name="formula"/>符号计算</button>
        {error&&<p role="alert">{error}</p>}
        <footer><button onClick={()=>dialog.current?.close()}>关闭</button></footer>
      </div>:<form onSubmit={e=>{
        e.preventDefault();
        if(mode==='remove'){
          try{return finish(book.remove((new FormData(e.currentTarget).get('mode')??'private') as Removal));}
          catch(reason){return setError(reason instanceof Error?reason.message:'删除失败');}
        }
        const message=book.rename(String(new FormData(e.currentTarget).get('name')));
        if(message)setError(message);
        else finish(sheet);
      }}>
        {mode==='rename'?<>
          <label>工作表名称<input name="name" defaultValue={sheet.name} aria-invalid={!!error} onChange={()=>setError('')}/></label>
          {error&&<span role="alert">{error}</span>}
        </>:<><p>确认删除工作表 "{sheet.name}"?</p><RemovalDetails book={book}/>{error&&<span role="alert">{error}</span>}</>}
        <footer>
          <button type="button" onClick={()=>dialog.current?.close()}>取消</button>
          <button type="submit" className={mode==='remove'?'danger':'accent'}>{mode==='remove'?'确认删除':'确定'}</button>
        </footer>
      </form>}
    </dialog>,document.body)}
  </>;
}
