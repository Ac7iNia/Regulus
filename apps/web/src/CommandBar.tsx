import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {RefObject} from 'react';
import {MathInput,type MathDraft,type MathInputHandle} from './MathInput';
import {favoritesGroup,type Completion} from './commandCatalog';
import {activeCall,favoriteKey,readFavorites,remember} from './commandEditing';
import {useCommandCompletion} from './CommandCompletion';
import {CommandProgramEditor,type ProgramHandle,type RunProgram} from './CommandProgramEditor';
import type {ProgramMode} from './ProgramWindow';
import {Icon} from './Icon';

type Props={
  input:RefObject<MathInputHandle|null>;value:string;onChange(s:string):void;disabled:boolean;
  onEnter():boolean;catalog:Completion[];onRun:RunProgram;
  host:RefObject<HTMLElement|null>;mode:ProgramMode;setMode(mode:ProgramMode):void;
  insert:RefObject<((name:string)=>void)|null>;picking:boolean;canPick:boolean;onPick(active:boolean):void;
};
export function CommandBar({input,value,onChange,disabled,onEnter,catalog,onRun,insert,picking,canPick,onPick,host,mode,setMode}:Props){
  const root=useRef<HTMLFormElement>(null);
  const program=mode==='embedded',editor=useRef<ProgramHandle>(null);
  const [pickProgram,targetProgram]=useState(false);
  const programTarget=program||mode==='floating'&&pickProgram;
  function togglePick(forProgram:boolean){
    close();targetProgram(forProgram);lastInserted.current=null;
    onPick(!picking||programTarget!==forProgram);
  }
  const [favorites,setFavorites]=useState<MathDraft[]>(()=>{
    try{return readFavorites(localStorage.getItem(favoriteKey));}catch{return [];}
  });
  const saved=favorites.some(d=>d.value===value);
  const history=useRef<readonly MathDraft[]>([]),cursor=useRef(-1),draft=useRef<MathDraft|null>(null);
  const lastInserted=useRef<string|null>(null);
  const fillingTemplate=useRef(false);
  const {open,id,browse,toggle,showFavorites,key,clear,close,typing,caret,setFocus,popup}=useCommandCompletion({
    input,value,catalog,disabled,program,favorites,recall,
    insert(item,replace,favorite){
      if(program)editor.current?.insert(item.template);
      else if(favorite&&!value.trim())input.current?.restore(favorite);
      else{
        input.current?.insert(item.template,replace);
        fillingTemplate.current=item.group!==favoritesGroup&&item.template.includes('(');
      }
      resetHistory();
    }
  });
  function resetHistory(){cursor.current=-1;draft.current=null;}
  function toggleFavorite(){
    const current=input.current?.getDraft();
    if(!current?.value.trim()){showFavorites();return;}
    const next=saved?favorites.filter(d=>d.value!==current.value):[current,...favorites];
    setFavorites(next);
    try{localStorage.setItem(favoriteKey,JSON.stringify(next));}catch{/* Session only */}
  }
  function run(){
    if(program||disabled)return;
    const current=input.current?.getDraft();
    clear();onPick(false);fillingTemplate.current=false;
    if(onEnter()&&current){history.current=remember(history.current,current);resetHistory();}
  }
  function recall(up:boolean){
    const field=input.current;
    if(!field||field.beforeCursor()===undefined||!history.current.length)return false;
    if(!up&&cursor.current===-1)return false;
    if(cursor.current===-1)draft.current=field.getDraft();
    cursor.current=Math.max(-1,Math.min(history.current.length-1,cursor.current+(up?1:-1)));
    field.restore(cursor.current<0?draft.current!:history.current[cursor.current]);
    clear();lastInserted.current=null;fillingTemplate.current=false;
    return true;
  }
  useLayoutEffect(()=>{
    if(!picking)return;
    insert.current=name=>{
      if(programTarget)editor.current?.insert(name,true);
      else{
        const left=input.current?.beforeCursor();
        const comma=!!left&&left===lastInserted.current&&!/[(,]\s*$/.test(left)&&!!activeCall(left);
        fillingTemplate.current=input.current?.insertObject(name,comma,fillingTemplate.current)??false;
        lastInserted.current=input.current?.beforeCursor()??null;
        caret();resetHistory();
      }
      close();
    };
    return()=>{insert.current=null;};
  },[picking,insert,input,programTarget]);
  useEffect(()=>{
    if(picking)return;
    lastInserted.current=null;
  },[picking]);
  useEffect(()=>{
    if(!open)return;
    const dismiss=(e:PointerEvent)=>{
      if(!root.current?.closest('.command-window')?.contains(e.target as Node))close();
    };
    document.addEventListener('pointerdown',dismiss);
    return()=>document.removeEventListener('pointerdown',dismiss);
  },[open]);
  function toggleProgram(){close();setMode(program?'closed':'embedded');setFocus(false);}
  return <form className="command-bar" data-editor-scope="commands" ref={root} onKeyDownCapture={key} onSubmit={e=>{e.preventDefault();run();}}
    onBlur={e=>{if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget as Node))close();}}>
    <button className="command-nav" type="button" title="命令导航" aria-label="命令导航" aria-expanded={browse} aria-controls={open?id:undefined}
      disabled={disabled} onClick={toggle}><Icon name="library" size={16}/></button>
    <button className="command-nav" type="button" title="编程区" aria-label="编程区" aria-pressed={program}
      onClick={toggleProgram}><Icon name="code" size={16}/></button>
    <button className="command-nav" type="button" title="点选插入对象 (Esc 退出)" aria-label="点选插入对象" aria-pressed={picking&&programTarget===program}
      disabled={disabled||!canPick} onClick={()=>togglePick(program)}><Icon name="pickTarget" size={16}/></button>
    <div hidden={program} className="command-entry" onPointerDown={close}
      onFocus={()=>{setFocus(true);caret();}} onBlur={()=>setFocus(false)}>
      <MathInput ref={input} label="命令输入" command value={value} onChange={onChange} onCaret={caret}
        onTyping={()=>{resetHistory();lastInserted.current=null;fillingTemplate.current=false;typing();}}
        disabled={disabled} onEnter={run}/>
    </div>
    <button className="command-nav" type="button" hidden={program} title={saved?'取消收藏':value.trim()?'收藏公式':'查看收藏公式'}
      aria-label="收藏公式" aria-pressed={saved} disabled={disabled} onClick={toggleFavorite}><Icon name="star" size={16}/></button>
    <button className="run-command" hidden={program} aria-label="执行命令" title="执行命令 (Enter)" disabled={disabled}><Icon name="enter" size={16}/></button>
    <CommandProgramEditor ref={editor} mode={mode} host={host} disabled={disabled} catalog={catalog} onRun={onRun} setMode={setMode}
      picking={picking&&programTarget} canPick={canPick} onPick={()=>togglePick(true)}
      onRemember={lines=>{for(const line of lines)history.current=remember(history.current,{value:line.text,format:'text'});resetHistory();}}/>
    {popup}
  </form>;
}
