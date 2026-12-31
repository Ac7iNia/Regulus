import {useImperativeHandle,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import type {NotebookDraft} from './algebraDocument';
import type {AlgebraSheet} from './algebraSheets';
import type {MathInputHandle} from './MathInput';
import {wordBefore} from './commandCatalog';
import {nextArgument,templateArgument} from './commandEditing';
import {useAlgebraCompletion} from './AlgebraCompletion';
import {editAlgebraCell,editAlgebraCellAsync,insertAlgebraCell,insertAlgebraCellAsync,type AlgebraCell} from './algebraCells';
import {Icon} from './Icon';

type EditorProps={
  sheet:AlgebraSheet;field:RefObject<MathInputHandle|null>;
  draft:NotebookDraft;
  cells:readonly AlgebraCell[];close:(id?:string)=>void;
};

// The plain multiline editor shares the same command navigation and argument
// selection contract as MathInput. Markdown has no command field at all.
function MathBlock({sheet,field,draft,change}:{sheet:AlgebraSheet;field:EditorProps['field'];draft:NotebookDraft;change:(source:string)=>void}){
  const input=useRef<HTMLTextAreaElement>(null);
  const completion=useAlgebraCompletion(sheet,field,{format:'text',value:draft.source});
  useImperativeHandle(field,()=>{
    const el=input.current!;
    const beforeCursor=()=>el.value.slice(0,el.selectionStart);
    function mark(start:number,length:number){
      el.focus();
      el.setSelectionRange(start,start+length);
    }
    function insert(template:string,replace:string,format?:'latex'){
      const start=Math.max(0,el.selectionStart-replace.length);
      el.setRangeText(template,start,el.selectionEnd,'end');
      const arg=format==='latex'?undefined:templateArgument(template,template.indexOf('('),true);
      mark(start+(arg?.start??template.length),arg?.length??0);
      change(el.value);
    }
    return {
      getValue:()=>el.value,getDraft:()=>({format:'text',value:el.value}),
      beforeCursor:()=>{
        const left=beforeCursor();
        return left.slice(left.lastIndexOf('\n')+1);
      },insert,mark,
      prefix:()=>el.selectionStart===el.selectionEnd?wordBefore(beforeCursor()):'',
      restore(next){el.value=next.value;mark(el.value.length,0);change(el.value);},
      insertObject(name,comma,template){
        const selected=el.selectionStart!==el.selectionEnd;
        insert((comma&&!selected?',':'')+name,'');
        const arg=template&&selected&&nextArgument(el.value,el.selectionStart);
        if(arg)mark(arg.start,arg.length);
        return !!arg;
      }
    };
  });
  return <div className="algebra-writing" {...completion.events}>
    <textarea aria-label="数学块" rows={4} spellCheck={false} ref={input} value={draft.source}
      onSelect={completion.caret} onCompositionEnd={completion.typing}
      onChange={e=>{
        change(e.target.value);
        if(!(e.nativeEvent as InputEvent).isComposing)completion.typing();
      }}/>
    {completion.menu}
  </div>;
}

export function NotebookEditor({sheet,field,draft,cells,close}:EditorProps){
  const editor=useRef<HTMLDivElement>(null);
  const [error,setError]=useState('');
  const [submitting,setSubmitting]=useState(false);
  useLayoutEffect(()=>{
    const el=editor.current!.querySelector('textarea')!;
    const caret=draft.caret??el.value.length;
    el.focus();
    el.setSelectionRange(caret,caret);
    el.scrollIntoView({block:'nearest'});
  },[]);
  function change(source:string){
    if(sheet.snapshot().notebook!==draft)return;
    if(source.length>65536||source.includes('\0')){
      setError('笔记本草稿无效或超过 65536 个字符');
      return;
    }
    setError('');
    sheet.notebook({...draft,source,caret:editor.current?.querySelector('textarea')?.selectionStart});
  }
  async function submit(){
    if(submitting||!draft.source.trim())return;
    setError('');
    try{
      const index=draft.first?0:draft.after?cells.findIndex(cell=>cell.id===draft.after)+1:cells.length;
      if(draft.after&&!index)throw new Error('插入位置已失效');
      let id:string|undefined;
      if(draft.kind==='math'&&sheet.needsWorker(draft.source)){
        setSubmitting(true);
        id=await (draft.target?editAlgebraCellAsync(sheet,draft.target,draft.source):insertAlgebraCellAsync(sheet,index,draft.kind,draft.source));
      }else id=draft.target?editAlgebraCell(sheet,draft.target,draft.source):insertAlgebraCell(sheet,index,draft.kind,draft.source);
      if(id&&sheet.snapshot().notebook===draft)close(id);
    }catch(e){
      if(sheet.snapshot().notebook===draft)setError(e instanceof Error?e.message:'无法提交块');
    }finally{setSubmitting(false);}
  }
  function cancel(){
    if(!submitting){close();return;}
    sheet.cancelCalculation();
    editor.current?.querySelector('textarea')?.focus();
  }
  return <div className="algebra-cell-editor" ref={editor} aria-busy={submitting} onKeyDown={e=>{
    if(e.defaultPrevented||e.nativeEvent.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();cancel();}
    else if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();void submit();}
  }}>
    {draft.kind==='math'?<MathBlock sheet={sheet} field={field} draft={draft} change={change}/>:
      <textarea aria-label="Markdown 块" rows={5} value={draft.source} onChange={e=>change(e.target.value)}/>}
    <div className="algebra-cell-submit">
      {error&&<span className="algebra-reference-error" role="alert">{error}</span>}
      <button title="提交块 (Ctrl+Enter)" aria-label="提交块" disabled={submitting||!draft.source.trim()} onClick={submit}><Icon name="check" size={17}/></button>
      <button title={submitting?'取消计算 (Esc)':'取消编辑 (Esc)'} aria-label={submitting?'取消计算':'取消编辑'}
        onClick={cancel}><Icon name="close" size={16}/></button>
    </div>
  </div>;
}
