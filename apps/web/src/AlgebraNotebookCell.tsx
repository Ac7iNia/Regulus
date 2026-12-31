import {type ReactNode,useRef,useState} from 'react';
import {deleteAlgebraCell,moveAlgebraCell,toggleAlgebraCell,type AlgebraCell} from './algebraCells';
import type {AlgebraSheet} from './algebraSheets';
import type {NotebookDraft} from './algebraDocument';
import {AlgebraMarkdown} from './AlgebraMarkdown';
import {AlgebraSummaryAction} from './AlgebraPlotAction';
import {Icon} from './Icon';
import './algebraNotebook.css';

type Insert=(draft:NotebookDraft)=>void;

export function InsertCells({sheet,open,position}:{sheet:AlgebraSheet;open:Insert;position?:{first:true}|{after:string}}){
  const prefix=position?'first' in position?'在上方':'在下方':'';
  const math=prefix+'插入数学块',markdown=prefix+'插入 Markdown 块';
  return <>
    <button aria-label={math} title={math} onClick={()=>open({...position,kind:'math',source:''})}><Icon name="formula" size={16}/></button>
    <button aria-label={markdown} title={markdown} onClick={()=>open({...position,kind:'markdown',source:''})}><Icon name="text" size={16}/></button>
    {!position&&<AlgebraSummaryAction sheet={sheet}/>}
  </>;
}

type CellProps={
  cell:AlgebraCell;sheet:AlgebraSheet;open:Insert;editing:boolean;
  index:number;last:number;children?:ReactNode;rowClass?:string;
};
export function NotebookCell({cell,sheet,open,editing,index,last,children,rowClass}:CellProps){
  const el=useRef<HTMLDivElement>(null);
  const [error,setError]=useState('');
  const {id,kind,rows,source,collapsed}=cell;
  const heading=rows[0].heading;
  const canEdit=!heading&&!rows.some(row=>row.referenceId||row.link);
  const dragType='application/x-regulus-cell-'+sheet.id;
  function run(action:()=>unknown){
    try{setError('');action();}
    catch(e){setError(e instanceof Error?e.message:'无法更新块');}
  }
  function move(from:string,to:number){
    if(to<0||to>last)return;
    run(()=>{
      moveAlgebraCell(sheet,from,to);
      requestAnimationFrame(()=>{
        const paper=el.current?.closest('.algebra-paper');
        const button=paper?.querySelector<HTMLButtonElement>('[data-cell-id="'+CSS.escape(from)+'"] .algebra-cell-grip');
        button?.focus({preventScroll:true});
        button?.scrollIntoView({block:'nearest'});
      });
    });
  }
  function edit(){open({target:id,kind,source});}
  const toggle=collapsed?'展开块':'折叠块';
  const folded=collapsed&&!heading;
  return <div ref={el} className={'algebra-cell'+(rowClass&&!folded?' '+rowClass:'')}
    data-cell-id={id} data-cell-kind={kind} data-collapsed={collapsed||undefined}
    onDragOver={e=>{
      if(editing||!e.dataTransfer.types.includes(dragType))return;
      e.preventDefault();
      e.dataTransfer.dropEffect='move';
      e.currentTarget.dataset.drop='true';
    }}
    onDragLeave={e=>{
      if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))delete e.currentTarget.dataset.drop;
    }}
    onDrop={e=>{
      delete e.currentTarget.dataset.drop;
      const from=e.dataTransfer.getData(dragType);
      if(!from||editing)return;
      e.preventDefault();
      if(from!==id)move(from,index);
    }}
    onKeyDown={e=>{
      if(editing||!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key)||e.nativeEvent.isComposing||e.defaultPrevented)return;
      if((e.target as HTMLElement).closest('dialog'))return;
      e.preventDefault();
      move(id,index+(e.key==='ArrowUp'?-1:1));
    }}>
    {!editing&&<>
      <div className="algebra-cell-rail">
        {!heading&&<button title={toggle} aria-label={toggle} aria-expanded={!collapsed}
          onClick={()=>run(()=>toggleAlgebraCell(sheet,id))}><Icon name={collapsed?'right':'down'} size={15}/></button>}
        <button className="algebra-cell-grip" draggable aria-label="移动块" title="移动块 (Alt+↑/↓)"
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          onDragStart={e=>{
            e.dataTransfer.effectAllowed='move';
            e.dataTransfer.setData(dragType,id);
            e.dataTransfer.setDragImage(el.current!,10,20);
          }}
          onClick={e=>e.currentTarget.focus()}><Icon name="grip" size={14}/></button>
      </div>
      {!index&&<div className="algebra-cell-actions first"><InsertCells sheet={sheet} open={open} position={{first:true}}/></div>}
      <div className="algebra-cell-actions">
        <InsertCells sheet={sheet} open={open} position={{after:id}}/>
        {canEdit&&<button title="编辑块" aria-label="编辑块" onClick={edit}><Icon name="edit" size={15}/></button>}
        {!heading&&<button title="删除块" aria-label="删除块" onClick={()=>run(()=>deleteAlgebraCell(sheet,id))}><Icon name="trash" size={15}/></button>}
      </div>
    </>}
    {folded?<button className="algebra-cell-preview" disabled={editing} onClick={()=>run(()=>toggleAlgebraCell(sheet,id))}>
      <span>{source.trimStart().split('\n',1)[0]}</span>
    </button>:children??<div className="algebra-cell-markdown" onDoubleClick={editing?undefined:edit}><AlgebraMarkdown source={source}/></div>}
    {error&&<span role="alert" className="algebra-reference-error">{error}</span>}
  </div>;
}
