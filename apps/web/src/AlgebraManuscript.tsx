import {WritingTools,Prose} from './AlgebraWritingTools';
import {ambiguity} from './algebraFragments';
import {classicalText,drawingOnly} from './algebraCompute';
import {normalizeExpression} from '@projective3d/basic/algebra';
import {Fragment,type ReactNode,type RefObject,useMemo,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useAlgebraCompletion} from './AlgebraCompletion';
import {algebraCells,type AlgebraCell} from './algebraCells';
import {InsertCells,NotebookCell} from './AlgebraNotebookCell';
import {NotebookEditor} from './AlgebraNotebookEditor';
import {AlgebraFormulaRow} from './AlgebraFormulaRow';
import {brokenReferences,visibleRows,type NotebookDraft} from './algebraDocument';
import {Chapter,ManuscriptHistory} from './AlgebraChapters';
import {AlgebraSheetManager,type StudyPanel} from './AlgebraSheetManager';
import {EditorHeader} from './ViewHeader';
import {Icon} from './Icon';
import {MathInput,type MathDraft,type MathInputHandle} from './MathInput';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets';

export function AlgebraHeader({book,sheet,select,children,openStudy}:{openStudy:(panel:StudyPanel)=>void;children:ReactNode;book:AlgebraBook;sheet:AlgebraSheet;select:(sheet:AlgebraSheet)=>void}){
  const list=useRef<HTMLDivElement>(null);
  const sheets=book.sheets;
  useLayoutEffect(()=>{
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({inline:'nearest',block:'nearest'});
  },[sheet,sheet.name,sheets.indexOf(sheet)]);
  return <EditorHeader className="pane-title algebra-header">
    {children}
    <div className="algebra-switcher">
      <div className="algebra-tabs" role="tablist" aria-label="代数工作表" ref={list} onKeyDown={e=>{
        if(!['Home','End','ArrowLeft','ArrowRight'].includes(e.key))return;
        e.preventDefault();e.stopPropagation();
        const i=e.key==='Home'?0:e.key==='End'?sheets.length-1:
          (sheets.indexOf(sheet)+(e.key==='ArrowRight'?1:-1)+sheets.length)%sheets.length;
        select(sheets[i]);
        e.currentTarget.querySelectorAll('button')[i].focus();
      }}>
        {sheets.map(item=><button key={item.id} role="tab" id={'tab-'+item.id}
          aria-controls={item===sheet?'algebra-document':undefined} aria-selected={item===sheet}
          tabIndex={item===sheet?0:-1} title={item.name} onClick={()=>select(item)}><span>{item.name}</span></button>)}
      </div>
      <select aria-label="切换工作表" value={sheets.indexOf(sheet)} onChange={e=>select(sheets[Number(e.target.value)])}>
        {sheets.map((item,i)=><option key={item.id} value={i}>{item.name}</option>)}
      </select>
      <button className="algebra-add" title="新建工作表" aria-label="新建工作表" onClick={()=>select(book.add())}><Icon name="plus" size={17}/></button>
      <AlgebraSheetManager openStudy={openStudy} book={book} sheet={sheet} select={select}/>
    </div>
  </EditorHeader>;
}

// MathLive schedules its own focus later. Delegate synchronously before the
// next keystroke can reach a previously focused command field.
function focusField(editor:HTMLElement){
  if(editor.shadowRoot?.delegatesFocus)HTMLElement.prototype.focus.call(editor,{preventScroll:true});
  else editor.focus({preventScroll:true});
}

// MathLive escapes a typed percent. Percentages in expressions stay literal.
function previousToken(draft:MathDraft){
  const value=draft.value.trim();
  return value==='%'||draft.format==='latex'&&value==='\\%';
}

export function AlgebraManuscript({sheet,field,book}:{sheet:AlgebraSheet;field:RefObject<MathInputHandle|null>;book:AlgebraBook}){
  const [failure,setFailure]=useState<{input:string;message:string;id?:string}>();
  const {rows,pending,edit,notebook:draft}=useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const [historyError,setHistoryError]=useState<{rows:typeof rows;message:string}>();
  function restore(direction:'undo'|'redo'){
    try{sheet[direction]();setHistoryError(undefined);}
    catch(e){setHistoryError({rows,message:e instanceof Error?e.message:'无法恢复文稿'});}
  }
  const paper=useRef<HTMLDivElement>(null);
  const current=edit?.draft??pending;
  const completion=useAlgebraCompletion(sheet,field,current);
  const {cells,visible,broken,numbers,numbered,previous}=useMemo(()=>{
    const numbers=new Map<string,number>();
    for(const row of rows)if(!row.heading&&row.layout!=='prose')numbers.set(row.id,numbers.size+1);
    return {cells:algebraCells(sheet),visible:new Set(visibleRows(rows)),previous:rows.findLast(row=>!row.heading&&row.layout!=='prose'),broken:brokenReferences(rows),numbers,numbered:rows.some(row=>row.referenceId)};
  },[sheet,rows]);
  const invalidPrevious=!edit&&previousToken(current)&&(!previous||broken.has(previous.id));
  useLayoutEffect(()=>{
    const el=paper.current!;
    if(!sheet.snapshot().notebook)el.scrollTop=sheet.scrollTop;
    return ()=>{sheet.scrollTop=el.scrollTop;};
  },[sheet]);
  function focusEditor(){
    requestAnimationFrame(()=>{
      const editor=paper.current?.querySelector<HTMLElement>('.algebra-writing :is(math-field,.math-input input,textarea)');
      if(editor)focusField(editor);
      editor?.scrollIntoView({block:'nearest'});
    });
  }
  const [choice,setChoice]=useState<{draft:MathDraft;options:NonNullable<ReturnType<typeof ambiguity>>;chosen:Set<string>}>();
  const [submitting,setSubmitting]=useState(false);
  function record(){void submit(field.current?.getDraft()??current,new Set());}
  async function submit(draft:MathDraft,chosen:Set<string>){
    if(submitting||!draft.value.trim())return;
    setFailure(undefined);
    try{
      if(!edit&&previousToken(draft)){
        if(!sheet.recordPrevious())return;
      }else{
        const worker=sheet.needsWorker(draft.value);
        // Indeterminates in a ring or chart belong to the command's typed
        // arguments. A worksheet product suggestion could rewrite them.
        const scoped=worker&&(classicalText(draft.value)||drawingOnly(draft.value)||
          /\b(?:Polynomial|Ideal|Element)\s*\(/.test(normalizeExpression(draft.value)));
        const options=!scoped&&ambiguity(draft.value,sheet.scope.names,chosen);
        if(options){setChoice({draft,options,chosen});return;}
        setChoice(undefined);
        if(worker){completion.close();setSubmitting(true);}
        const message=worker?await sheet.recordAsync(draft):sheet.record(draft);
        if(book.active!==sheet||message==='计算已取消')return;
        if(message){setFailure({input:current.value,message,id:edit?.id});return;}
        const id=edit?.id??sheet.snapshot().rows.at(-1)?.id;
        if(id&&sheet.scope.objects.has(id))book.browse('algebra',id);
      }
      focusEditor();
    }catch(e){
      setFailure({input:current.value,message:e instanceof Error?e.message:'工作表计算失败',id:edit?.id});
    }finally{setSubmitting(false);}
  }
  function cancel(){
    if(submitting)sheet.cancelCalculation();
    else{setChoice(undefined);sheet.edit(undefined);}
    focusEditor();
  }
  function change(value:string){
    // Removing a focused field can publish one last change after Enter.
    const next=sheet.snapshot();
    if(next.notebook||next.edit?.id!==edit?.id||next.rows.length!==rows.length)return;
    if(value!==current.value)setChoice(undefined);
    sheet.draft({value,format:field.current?.getDraft().format??current.format});
  }
  function open(next:NotebookDraft){
    completion.close();
    setChoice(undefined);
    if(edit)sheet.edit(undefined);
    sheet.notebook(next);
  }
  function finish(id?:string){
    if(id&&draft?.fromPending)sheet.draft({...pending,value:''});
    sheet.notebook();
    if(!id){focusEditor();return;}
    requestAnimationFrame(()=>{
      const el=paper.current?.querySelector<HTMLElement>('.algebra-writing :is(math-field,.math-input input)');
      if(el)focusField(el);
      paper.current?.querySelector('[data-cell-id="'+CSS.escape(id)+'"]')?.scrollIntoView({block:'nearest'});
    });
  }
  function multiline(text:string){
    const value=field.current?.getValue()??current.value;
    const input=document.activeElement;
    // MathLive positions count atoms. Only split the LaTeX when its reported
    // prefix is an exact source boundary, otherwise keep the formula intact.
    const left=field.current?.beforeCursor();
    const from=left!==undefined&&value.startsWith(left)?left.length:value.length;
    const to=input instanceof HTMLInputElement?input.selectionEnd??from:from;
    const target=edit&&cells.find(cell=>cell.rows.some(row=>row.id===edit.id))?.id;
    const source=value.slice(0,from)+text+value.slice(to);
    if(source.length>65536){
      setFailure({input:current.value,message:'笔记本草稿不能超过 65536 个字符',id:edit?.id});
      return;
    }
    open({kind:'math',source,caret:from+text.length,target,...!edit&&{fromPending:true}});
  }
  const editor=<div className="algebra-writing" key={edit?.id??'new-'+rows.length} aria-busy={submitting} {...completion.events} onPasteCapture={e=>{
    const text=e.clipboardData.getData('text/plain');
    if(!text.includes('\n')||!(e.target as HTMLElement).matches('math-field,.math-input input'))return;
    if((e.target as HTMLElement).matches('math-field')&&(field.current?.getValue()||text.includes('\\begin{')))return;
    e.preventDefault();e.stopPropagation();
    multiline(text.replaceAll('\r\n','\n'));
  }} onPointerDownCapture={e=>{
    if(e.target instanceof HTMLElement&&e.target.matches('math-field')&&document.activeElement!==e.target)focusField(e.target);
  }}>
    <MathInput label="工作表公式" ref={field} initialFormat={current.format} value={current.value}
      onChange={change} onEnter={record} onTyping={completion.typing} onCaret={completion.caret}/>
    {completion.menu}
    <WritingTools sheet={sheet} field={field}/>
    {choice&&<div className="algebra-choice" role="group" aria-label="选择表达式">
      <button onClick={()=>submit(choice.draft,choice.chosen.add(choice.options.word))}>对象 {choice.options.word}</button>
      {choice.options.products.map(product=><button key={product} onClick={()=>submit({format:'text',value:choice.options.replace(product)},choice.chosen)}>乘积 {product}</button>)}
    </div>}
    {submitting?<button title="取消计算 (Esc)" aria-label="取消计算" onClick={cancel}><Icon name="close" size={16}/></button>:
    <button aria-label={edit?'更新公式':'记录公式'} title={edit?'更新公式':'记录公式 (Enter)'}
      disabled={!current.value.trim()||invalidPrevious} onClick={record}><Icon name={edit?'check':'enter'} size={18}/></button>}
    {edit&&!submitting&&<button aria-label="取消编辑" title="取消编辑" onClick={cancel}><Icon name="close" size={16}/></button>}
  </div>;
  const editing=!!edit||!!draft;
  const block=draft&&<NotebookEditor sheet={sheet} field={field} draft={draft} cells={cells} close={finish}/>;
  function renderCell(cell:AlgebraCell,index:number){
    const first=cell.rows[0];
    if(draft?.target===cell.id)return block;
    if(first.id===edit?.id)return editor;
    const frame=(content?:ReactNode,rowClass?:string)=><NotebookCell cell={cell} sheet={sheet} open={open}
      editing={editing} index={index} last={cells.length-1} rowClass={rowClass}>{content}</NotebookCell>;
    if(first.heading)return frame(<Chapter row={first} sheet={sheet}/>);
    if(cell.kind==='markdown')return frame(first.id===cell.id?<Prose sheet={sheet} row={first}/>:undefined);
    const single=cell.rows.length===1;
    function formula(row:typeof first){
      return <AlgebraFormulaRow key={row.id} row={row} sheet={sheet} book={book} number={numbers.get(row.id)!}
        source={row.referenceId?numbers.get(row.referenceId):undefined} broken={broken.has(row.id)}
        frame={single?frame:undefined} editBlock={single&&row.id===cell.id?undefined:()=>open({target:cell.id,kind:cell.kind,source:cell.source})}
        insert={value=>current.format==='text'?field.current?.insert(value,''):field.current?.insert(value.replace(/^([a-zA-Z]+)/,'\\operatorname{$1}').replace('#','\\#'),'','latex')}
        numbered={numbered} editing={editing} focusEditor={focusEditor}/>;
    }
    return single?formula(first):frame(cell.rows.map(formula));
  }
  const anchored=draft&&cells.some(cell=>visible.has(cell.rows[0])&&(cell.id===draft.target||cell.id===draft.after));
  return <div className="algebra-paper" ref={paper} onKeyDownCapture={e=>{
    if(submitting&&e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();cancel();return;}
    if(!draft&&e.key==='Enter'&&!e.nativeEvent.isComposing&&(e.target as HTMLElement).matches('math-field,.math-input input')){
      if(e.shiftKey){e.preventDefault();e.stopPropagation();multiline('\n');return;}
      if(e.ctrlKey||e.metaKey){e.preventDefault();e.stopPropagation();record();return;}
    }
    if(!(e.ctrlKey||e.metaKey)||e.altKey||e.nativeEvent.isComposing||e.defaultPrevented)return;
    const key=e.key.toLowerCase();
    if(!['z','y'].includes(key))return;
    // Preserve native undo during typing, including the chapter name dialog.
    if((e.target as HTMLElement).closest('dialog')||current.value||editing)return;
    e.preventDefault();e.stopPropagation();
    restore(key==='y'||e.shiftKey?'redo':'undo');
  }} onKeyDown={e=>{
    if(edit&&e.key==='Escape'&&!e.nativeEvent.isComposing&&!e.defaultPrevented)cancel();
    if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='s')e.stopPropagation();
  }}>
    {draft?.first&&block}
    {cells.map((cell,i)=>visible.has(cell.rows[0])&&<Fragment key={cell.id}>
      {renderCell(cell,i)}
      {draft?.after===cell.id&&block}
    </Fragment>)}
    {draft?!draft.first&&!anchored&&block:(!edit||!cells.some(cell=>cell.rows[0].id===edit.id&&visible.has(cell.rows[0])))&&editor}
    {!draft&&invalidPrevious&&<span role="alert" className="algebra-reference-error">没有可引用的上一条公式</span>}
    {!draft&&failure&&failure.id===edit?.id&&failure.input===current.value&&<span role="alert" className="algebra-reference-error">{failure.message}</span>}
    {!editing&&<div className="algebra-cell-add"><InsertCells sheet={sheet} open={open}/></div>}
    <ManuscriptHistory sheet={sheet} restore={restore} error={historyError?.rows===rows?historyError.message:undefined}/>
  </div>;
}
