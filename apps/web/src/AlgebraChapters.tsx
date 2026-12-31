import {useLayoutEffect,useRef,useState} from 'react';
import type {AlgebraSheet} from './algebraSheets';
import type {FormulaRow,HeadingLevel} from './algebraDocument';
import {Icon} from './Icon';
import './algebraChapters.css';

export function ChapterDialog({sheet,row,close}:{
  sheet:AlgebraSheet;row?:FormulaRow;close:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [level,setLevel]=useState<HeadingLevel>(1);
  const [title,setTitle]=useState(row?.draft.value??'');
  const action=row?'重命名章节':'新建章节';
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    el.querySelector('input')?.select();
    return ()=>el.close();
  },[]);
  return <dialog ref={dialog} className="options-dialog algebra-chapter-dialog" aria-label={action}
    aria-modal="true" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
    <form onSubmit={e=>{
      e.preventDefault();
      const name=title.trim();
      if(!name)return;
      if(row)sheet.renameHeading(row.id,name);
      else sheet.addHeading(name,level);
      close();
    }}>
      <header className="options-heading">{action}
        <button type="button" className="icon-button" aria-label="关闭" onClick={close}><Icon name="close"/></button>
      </header>
      {!row&&<select aria-label="章节级别" value={level} onChange={e=>setLevel(Number(e.target.value) as HeadingLevel)}>
        <option value={1}>一级标题</option>
        <option value={2}>二级标题</option>
        <option value={3}>三级标题</option>
      </select>}
      <input aria-label="章节标题" maxLength={80} value={title} onChange={e=>setTitle(e.target.value)}/>
      <footer>
        <button type="button" onClick={close}>取消</button>
        <button className="accent" disabled={!title.trim()}>{row?'确定':'新建'}</button>
      </footer>
    </form>
  </dialog>;
}

export function Chapter({row,sheet}:{row:FormulaRow;sheet:AlgebraSheet}){
  const [renaming,setRenaming]=useState(false);
  const name=row.draft.value;
  return <div className="algebra-chapter" data-level={row.heading}>
    <div role="heading" aria-level={row.heading}>
      <button aria-expanded={!row.collapsed} onClick={()=>sheet.toggleHeading(row.id)}>
        <Icon name={row.collapsed?'right':'down'} size={16}/><span>{name}</span>
      </button>
    </div>
    <button aria-label={'重命名章节 '+name} title="重命名章节" onClick={()=>setRenaming(true)}><Icon name="edit" size={15}/></button>
    <button aria-label={'移除章节标题 '+name} title="移除标题, 保留内容" onClick={()=>sheet.remove(row.id)}><Icon name="trash" size={16}/></button>
    {renaming&&<ChapterDialog sheet={sheet} row={row} close={()=>setRenaming(false)}/>}
  </div>;
}

export function ManuscriptHistory({sheet,restore,error}:{
  sheet:AlgebraSheet;restore:(direction:'undo'|'redo')=>void;error?:string;
}){
  return <div className="algebra-session">
    {error&&<span role="alert" className="algebra-reference-error">{error}</span>}
    <button title="撤销文稿操作" aria-label="撤销文稿操作" disabled={!sheet.canUndo} onClick={()=>restore('undo')}><Icon name="undo" size={16}/></button>
    <button title="重做文稿操作" aria-label="重做文稿操作" disabled={!sheet.canRedo} onClick={()=>restore('redo')}><Icon name="redo" size={16}/></button>
  </div>;
}
