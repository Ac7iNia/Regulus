import {useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type Ref,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {useProgramWindow,type ProgramMode} from './ProgramWindow';
import {activeCall,commandLines,describeError,nextArgument,programHints,programTokens,type CommandLine,type Diagnostic} from './commandEditing';
import {completions,wordBefore,type Completion} from './commandCatalog';
import {Icon} from './Icon';

export type RunProgram=(lines:readonly CommandLine[],signal?:AbortSignal)=>Promise<Diagnostic|undefined>;
export type ProgramHandle={insert(text:string,object?:boolean):void};
type Props={
  ref:Ref<ProgramHandle>;mode:ProgramMode;disabled:boolean;catalog:readonly Completion[];
  host:RefObject<HTMLElement|null>;picking:boolean;canPick:boolean;onPick():void;
  onRun:RunProgram;setMode(value:ProgramMode):void;onRemember(lines:readonly CommandLine[]):void;
};
type Position={line:number;column:number;selected:boolean;before:string;after:string};

export function CommandProgramEditor({ref,mode,host,disabled,catalog,onRun,setMode,onRemember,picking,canPick,onPick}:Props){
  const floating=mode==='floating',pane=useProgramWindow(host,floating);
  const selection=useRef({start:0,end:0,top:0,left:0});
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  useEffect(()=>{if(mode==='closed')pending.current?.abort();},[mode]);
  const onClose=()=>{pending.current?.abort();setMode('closed');};
  const editor=useRef<HTMLTextAreaElement>(null),numbers=useRef<HTMLDivElement>(null);
  const code=useRef<HTMLPreElement>(null),suggestions=useRef<HTMLDivElement>(null);
  const [text,setText]=useState(''),[running,setRunning]=useState(false);
  const [message,setMessage]=useState(''),[error,setError]=useState<Diagnostic>();
  const [position,setPosition]=useState<Position>({line:1,column:1,selected:false,before:'',after:''});
  const lastObject=useRef<number|undefined>(undefined);
  const templateArgument=useRef<{start:number;end:number}|undefined>(undefined);
  const [prefix,suggest]=useState(''),[choice,setChoice]=useState(0);
  const tokens=useMemo(()=>programTokens(text),[text]);
  const lines=useMemo(()=>text.split('\n').length,[text]);
  const {slot,hints}=useMemo(()=>programHints(catalog,position.before,position.after),[catalog,position.before,position.after]);
  const options=useMemo(()=>completions(catalog,prefix),[catalog,prefix]);
  const current=Math.min(choice,options.length-1);
  useEffect(()=>{
    if(current>=0)suggestions.current?.children[current]?.scrollIntoView({block:'nearest'});
  },[current,options]);
  function syncScroll(el:HTMLTextAreaElement){
    selection.current.top=el.scrollTop;selection.current.left=el.scrollLeft;
    if(numbers.current)numbers.current.scrollTop=el.scrollTop;
    if(code.current){code.current.scrollTop=el.scrollTop;code.current.scrollLeft=el.scrollLeft;}
  }
  // A template selects its example for replacement, not for execution.
  function manualSelection(el:HTMLTextAreaElement){
    const arg=templateArgument.current;
    return el.selectionStart!==el.selectionEnd&&(!arg||el.selectionStart!==arg.start||el.selectionEnd!==arg.end);
  }
  function updatePosition(){
    const el=editor.current;
    if(!el)return;
    selection.current.start=el.selectionStart;selection.current.end=el.selectionEnd;
    const source=el.value.slice(0,el.selectionStart);
    const before=source.slice(source.lastIndexOf('\n')+1);
    const end=el.value.indexOf('\n',el.selectionStart);
    const after=el.value.slice(el.selectionStart,end<0?undefined:end);
    const selected=manualSelection(el);
    if(selected||el.selectionStart===el.selectionEnd)templateArgument.current=undefined;
    if(el.selectionStart!==el.selectionEnd||wordBefore(before)!==prefix)suggest('');
    setPosition({line:source.split('\n').length,column:before.length+1,selected,before,after});
  }
  function change(value:string,typing=false,automatic=false){
    setText(value);setError(undefined);setMessage('');lastObject.current=undefined;
    const el=editor.current!;
    templateArgument.current=automatic?{start:el.selectionStart,end:el.selectionEnd}:undefined;
    updatePosition();
    const left=value.slice(0,el.selectionStart).split('\n').at(-1)!;
    const word=wordBefore(left);
    suggest(typing&&!left.trimStart().startsWith('//')&&!left.includes('#')&&word.length>=2?word:'');
    setChoice(0);
  }
  function complete(item:Completion){
    const el=editor.current!;
    const start=el.selectionStart-prefix.length;
    if(start<0||el.value.slice(start,el.selectionStart)!==prefix)return;
    el.setRangeText(item.template,start,el.selectionEnd,'end');
    const arg=/\(([^(),]+)/.exec(item.template);
    if(arg)el.setSelectionRange(start+arg.index+1,start+arg.index+1+arg[1].length);
    el.focus();change(el.value,false,!!arg);
  }
  useImperativeHandle(ref,()=>({
    insert(value,object){
      const el=editor.current;
      if(!el||disabled||running)return;
      const selected=el.selectionEnd>el.selectionStart;
      const start=el.selectionStart;
      const comma=object&&!selected&&el.selectionStart===lastObject.current&&!!activeCall(el.value.slice(0,el.selectionStart));
      el.setRangeText((comma?',':'')+value,el.selectionStart,el.selectionEnd,'end');
      const next=object&&selected&&templateArgument.current&&nextArgument(el.value,el.selectionEnd);
      const arg=!object&&/\(([^(),]+)/.exec(value);
      if(next)el.setSelectionRange(next.start,next.start+next.length);
      else if(arg)el.setSelectionRange(start+arg.index+1,start+arg.index+1+arg[1].length);
      el.focus();change(el.value,false,!!next||!!arg);
      if(object)lastObject.current=el.selectionEnd;
    }
  }));
  useLayoutEffect(()=>{
    const el=editor.current;
    if(!el){suggest('');return;}
    const {start,end,top,left}=selection.current;
    el.focus({preventScroll:true});el.setSelectionRange(start,end);
    el.scrollTop=top;el.scrollLeft=left;syncScroll(el);
  },[mode]);
  async function run(all:boolean){
    const el=editor.current;
    if(!el||running||disabled)return;
    const batch=all?commandLines(el.value):commandLines(el.value,el.selectionStart,manualSelection(el)?el.selectionEnd:el.selectionStart);
    setError(undefined);suggest('');
    if(!batch.length){setMessage('请选择要执行的命令');return;}
    const controller=new AbortController();
    pending.current=controller;
    setRunning(true);setMessage('正在执行…');
    try{
      const failure=await onRun(batch,controller.signal);
      if(failure){
        setMessage('');setError(failure);
        selection.current.start=failure.offset;selection.current.end=failure.offset+failure.length;
        const target=editor.current;
        if(target){
          target.focus();target.setSelectionRange(failure.offset,failure.offset+failure.length);
          target.scrollTop=Math.max(0,(failure.line-1)*parseFloat(getComputedStyle(target).lineHeight)-target.clientHeight/2);
          updatePosition();
        }
      }else{
        setMessage('已执行 '+batch.length+' 行');onRemember(batch);
      }
    }catch(e){setMessage(e instanceof Error?e.message:String(e));}
    finally{pending.current=null;setRunning(false);}
  }
  if(mode==='closed')return null;
  const actions=<>
    <button type="button" className="program-run" disabled={disabled||running}
      title="运行选区或当前行 (Ctrl+Enter)" onClick={()=>void run(false)}>
      <Icon name="play" size={15}/>{position.selected?'运行选区':'运行当前行'}
    </button>
    {running?<button type="button" className="program-run" onClick={()=>pending.current?.abort()}>停止执行</button>:
      <button type="button" className="program-run" title="运行全部 (Ctrl+Shift+Enter)"
        disabled={disabled} onClick={()=>void run(true)}>运行全部</button>}
  </>;
  const panel=<>
      <div className="program-editor">
        <div aria-hidden="true" className="program-numbers" ref={numbers}>
          {Array.from({length:lines},(_,i)=><div key={i} data-error={i+1===error?.line||undefined}
            data-current={i+1===position.line||undefined}>{i+1}</div>)}
        </div>
        <div className="program-source">
        <pre ref={code} aria-hidden="true">{tokens.map((t,i)=>t.kind?<span key={i} data-token={t.kind}>{t.text}</span>:t.text)}{'\n'}</pre>
        <textarea ref={editor} value={text} aria-label="多行命令" aria-invalid={!!error} readOnly={running}
          spellCheck={false} wrap="off" autoCapitalize="off" autoComplete="off" placeholder="输入命令或脚本"
          onPointerDown={()=>{templateArgument.current=undefined;}} onPointerUp={updatePosition}
          onChange={e=>change(e.target.value,!(e.nativeEvent as InputEvent).isComposing)} onSelect={updatePosition}
          onScroll={e=>syncScroll(e.currentTarget)} onBlur={()=>suggest('')}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return;
            if(running){
              if(e.key==='Escape'){e.preventDefault();e.stopPropagation();pending.current?.abort();}
              return;
            }
            if(options.length&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){
              if(e.key==='Tab'||e.key==='ArrowUp'||e.key==='ArrowDown'||e.key==='Escape'){
                e.preventDefault();e.stopPropagation();
                if(e.key==='Escape')suggest('');
                else if(e.key==='Tab')complete(options[current]);
                else setChoice((current+options.length+(e.key==='ArrowUp'?-1:1))%options.length);
                return;
              }
            }
            if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){
              e.preventDefault();e.stopPropagation();void run(e.shiftKey);
            }else if(e.key==='Enter'&&!e.altKey&&!e.shiftKey){
              const field=e.currentTarget;
              const left=field.value.slice(0,field.selectionStart).split('\n').at(-1)!;
              const indent=left.match(/^[ \t]*/)?.[0]??'';
              const block=/^\s*(?:for|if|elif|else|def)\b.*:\s*(?:#.*)?$/.test(left);
              if(block||indent){
                e.preventDefault();
                field.setRangeText('\n'+indent+(block?'    ':''),field.selectionStart,field.selectionEnd,'end');
                change(field.value);
              }
            }else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose();}
          }}/>
        </div>
        {!!options.length&&<div className="command-list program-suggestions" ref={suggestions} role="listbox" aria-label="编程区联想"
          onMouseDown={e=>e.preventDefault()}>
          {options.map((item,i)=><button type="button" key={i} role="option" aria-selected={current===i}
            onClick={()=>complete(item)}><code>{item.template}</code><span>{item.label}</span></button>)}
        </div>}
      </div>
      {error?<div className="program-error" role="alert">{describeError(error)}</div>:
        <div role="status" className="program-status">{message||(hints.length?
          <>正在输入第 {slot+1} 个参数 | {hints.map(h=>h.label+' ('+h.parameters.join(', ')+')').join(' / ')}</>:
          'Ctrl+Enter 运行选区或当前行 | Ctrl+Shift+Enter 运行全部')}</div>}
  </>;
  const close=<button type="button" className="window-close" aria-label="关闭编程区" title="关闭编程区" onClick={onClose}><Icon name="close" size={15}/></button>;
  const positionText=<span>第 {position.line} 行, 第 {position.column} 列</span>;
  if(floating&&host.current)return createPortal(
    <section className="program-floating program-panel" data-floating data-maximized={pane.maximized||undefined}
      role="dialog" data-editor-scope="commands" tabIndex={-1} aria-label="编程区" style={pane.rect}>
      <header className="pane-title" {...pane.bar} tabIndex={0} aria-label="移动编程区">
        <Icon name="code" size={16}/>编程区<span className="pane-space"/>
        <div className="pane-actions">{pane.toggle}{close}</div>
      </header>
      <div className="program-actions">
        <button type="button" aria-label="编程区点选插入对象" aria-pressed={picking} disabled={disabled||!canPick||running}
          title="点选插入对象 (Esc 退出)" onClick={onPick}><Icon name="pickTarget" size={16}/></button>
        {positionText}{actions}
      </div>
      {panel}{pane.resize}
    </section>,host.current);
  return <div className="program-mode">
    {actions}
    <section className="command-popup program-panel" aria-label="编程区">
      <div className="command-head">
        <strong>编程区</strong>{positionText}
        <button type="button" aria-label="浮动编程区" title="独立浮动" onClick={()=>setMode('floating')}><Icon name="floatWindow" size={15}/></button>
        {close}
      </div>
      {panel}
    </section>
  </div>;
}
