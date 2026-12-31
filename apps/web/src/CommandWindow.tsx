import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {Icon} from './Icon';
import {MathText} from './Formula';
import {EditorHeader} from './ViewHeader';
import {commandDefault,commandKey,readCommandPlacement} from './commandPlacement';

export function useCommandWindow(){
  const root=useRef<HTMLDivElement>(null);
  const [layout,setLayout]=useState(()=>{
    try{return readCommandPlacement(localStorage.getItem(commandKey));}catch{return commandDefault;}
  });
  useEffect(()=>{
    try{localStorage.setItem(commandKey,JSON.stringify(layout));}catch{/* session only */}
  },[layout]);
  const pendingFocus=useRef(false);
  function focus(){
    const editor=root.current?.querySelector<HTMLElement>('.command-entry:not([hidden]) :is(input,math-field),.program-mode:not([hidden]) textarea');
    if(!editor)return;
    // Native focus delegation reaches the editor synchronously. MathLive's
    // focus() schedules a later transfer that can drop the first typed key.
    if(editor.shadowRoot?.delegatesFocus)HTMLElement.prototype.focus.call(editor,{preventScroll:true});
    else editor.focus({preventScroll:true});
  }
  function reveal(){
    if(!layout.collapsed){focus();return;}
    pendingFocus.current=true;
    setLayout(prev=>({...prev,collapsed:false}));
  }
  useLayoutEffect(()=>{
    if(pendingFocus.current&&!layout.collapsed){pendingFocus.current=false;focus();}
  },[layout.collapsed]);
  function close(){setLayout(prev=>({...prev,collapsed:true}));}
  return {root,layout,setLayout,reveal,close,reset:()=>setLayout(commandDefault)};
}

type Props={model:ReturnType<typeof useCommandWindow>;error?:string;children:ReactNode};
// Use the common frame even for the single-line strip. Changing placement
// keeps the same MathLive instance, composition and unsubmitted command.
export function CommandWindow({model,error,children}:Props){
  return <EditorHeader className="command-strip" fallback="命令">
    <div className="command-area" ref={model.root}>{children}</div>
    {error&&<div className="inline-error" role="alert"><Icon name="warning" size={16}/><MathText>{error}</MathText></div>}
  </EditorHeader>;
}
