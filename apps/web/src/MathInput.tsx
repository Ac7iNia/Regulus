import {useEffect,useImperativeHandle,useRef,useState} from 'react';
import type {Ref} from 'react';
import * as MathLive from 'mathlive';
import type {MathfieldElement} from 'mathlive';
import 'mathlive/static.css';
import {formulaText,splitArguments} from '@projective3d/basic';
import {wordBefore} from './commandCatalog';
import {cycleSuggestion} from './latexSuggestions';
import {mathPrefix,nextArgument,plainOperators} from './commandEditing';
import {Icon} from './Icon';
import {tools} from './toolkit';
// Keep MathLive from creating tens of thousands of DOM atoms on a paste.
// The text editor preserves the full source and accepts the same commands.
const typesetLimit=4096;
const commands=[...new Set([...tools.map(t=>t.command),'Bind','Intersections','Complex','Volume','Detach','Transform','WorldTransform','BaryTransform','WorldProjectiveMap','WorldMatrix','BaryMatrix','WorldPlucker','BaryPlucker','Determinant'])];
function latexValue(source:string,convert:(source:string)=>string,command:boolean):string{
  if(source.includes('\\'))return source;
  // AsciiMath interprets braces as visible delimiters and "or" as logic.
  const render=(text:string)=>convert(text.replace(/_\{([A-Za-z0-9]+)\}/g,'_($1)')
    .replace(/\b([A-Z][A-Za-z0-9]*)_([A-Za-z0-9]+(?:_[A-Za-z0-9]+)*)\b/g,(_,base,sub)=>base+'_('+sub.replaceAll('_',',')+')')
    .replace(/\b(theta|alpha|c)_([A-D]{2,3})\b/g,'$1_($2)')).replace(/V_\{\\lor\s*\}/g,'V_{or}');
  const call=command&&/^(?:([^=(),\s]+)\s*=\s*)?([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)?\s*\((.*)\)$/.exec(source.trim());
  if(call){
    const[,name,tool,args]=call;
    // sin(x)+cos(y) and sums of tuples are not single calls.
    let parts:string[],separator=',';
    try{
      if((!tool||tool==='Point')&&splitArguments(args,':').length===4)separator=':';
      parts=splitArguments(args,separator);
    }catch{return render(source);}
    return(name?render(name)+'=':'')+(tool?'\\operatorname{'+tool+'}':'')+'\\left('+parts.map(arg=>render(arg.replace(/^"(.*)"$/,'$1'))).join(separator)+'\\right)';}
  return render(source);
}
export type MathDraft={value:string;format:'text'|'latex'|'source'};
function leftOf(mf:MathfieldElement,end:number,source:string){
  const partial=plainOperators(mf.getValue(0,end,'latex'));
  if(!source.includes('\\left(')||end===mf.lastOffset)return partial;
  const branch=source.startsWith('\\left(',partial.length)&&mf.getElementInfo(end)?.latex==='';
  return mathPrefix(source,partial,branch);
}
export interface MathInputHandle{
  getValue():string;getDraft():MathDraft;prefix():string;insert(template:string,replace:string,format?:'latex'):void;
  beforeCursor():string|undefined;restore(draft:MathDraft):void;mark(offset:number,length:number):void;
  insertObject(name:string,comma:boolean,template:boolean):boolean;
}
export function MathInput({ref,value,onChange,onTyping,onCaret,label,disabled=false,onEnter,command=false,initialFormat}:{initialFormat?:MathDraft['format'];ref?:Ref<MathInputHandle>;value:string;onChange(value:string):void;onTyping?():void;onCaret?():void;label:string;disabled?:boolean;onEnter?():void;command?:boolean}){
  const host=useRef<HTMLDivElement>(null),field=useRef<MathfieldElement|null>(null),last=useRef(value),callback=useRef(onChange),enter=useRef(onEnter);
  const typing=useRef(onTyping);
  const caret=useRef(onCaret),focusAfterSwitch=useRef(false);
  caret.current=onCaret;
  typing.current=onTyping;
  callback.current=onChange;enter.current=onEnter;
  const latest=useRef({value,disabled});latest.current={value,disabled};
  const [plain,setPlain]=useState(initialFormat==='text'||value.length>typesetLimit);
  const initialLatex=useRef(initialFormat==='latex');
  const plainInput=useRef<HTMLInputElement>(null);
  const convertRef=useRef<(text:string)=>string>(text=>text);
  useImperativeHandle(ref,()=>{
    const getValue=()=>plain?plainInput.current?.value??latest.current.value:plainOperators(field.current?.getValue('latex')??latest.current.value);
    function prefix(){
      const input=plainInput.current,mf=field.current;
      if(input)return input.selectionStart===input.selectionEnd?wordBefore(input.value.slice(0,input.selectionStart??0)):'';
      if(!mf||mf.mode==='latex'||!mf.selectionIsCollapsed)return '';
      // MathLive offsets count atoms. An inline shortcut can be one atom.
      const end=mf.position;
      const text=plainOperators(mf.getValue(Math.max(0,end-48),end,'latex'));
      const operator=/\\operatorname\{(\w+)\}$/.exec(text);
      if(operator)return operator[1];
      return wordBefore(text.replace(/\\(?:left|right)\b/g,'').replace(/\\([a-z]+)\s*$/i,'$1'));
    }
    function insert(template:string,replace:string,format?:'latex'){
      const input=plainInput.current,mf=field.current;
      // Worksheet templates carry MathLive placeholders, not command arguments.
      const arg=format==='latex'?null:/\(([^(),]+)/.exec(template);
      const select=arg?arg.index+1:template.length;
      if(input){
        const from=Math.max(0,(input.selectionStart??0)-replace.length);
        input.setRangeText(template,from,input.selectionEnd??from,'end');
        input.focus();input.setSelectionRange(from+select,from+select+(arg?.[1].length??0));
        callback.current(input.value);
      }else if(mf){
        mf.focus();
        const end=mf.position;
        if(replace){
          const prev=mf.getValue(Math.max(0,end-1),end,'latex').trim();
          const length=prev==='\\operatorname{'+replace+'}'||prev==='\\'+replace?1:replace.length;
          mf.selection={ranges:[[Math.max(0,end-length),end]]};
        }
        const start=Math.min(...mf.selection.ranges[0]);
        if(/^(import|del) /.test(template)){
          const left=mf.getValue(0,start,'latex'),right=mf.getValue(Math.max(...mf.selection.ranges[0]),mf.lastOffset,'latex');
          callback.current(left+template+right);setPlain(true);
          requestAnimationFrame(()=>plainInput.current?.focus());
          return;
        }
        const latex=format==='latex'?template:latexValue(template,convertRef.current,true);
        mf.insert(latex,{format:'latex',insertionMode:'replaceSelection',selectionMode:format==='latex'?'placeholder':'after'});
        // Select the example argument only when the atom boundaries match.
        if(arg){
          const target=convertRef.current(arg[1]).trim();
          for(let i=start+1;i<mf.position;i++){
            if(mf.getValue(i,i+1,'latex').trim()===target){
              mf.selection={ranges:[[i,i+1]]};break;
            }
          }
        }
        last.current=getValue();callback.current(last.current);
      }
    }
    function beforeCursor(){
      const input=plainInput.current,mf=field.current;
      if(input)return input.value.slice(0,input.selectionStart??0);
      if(mf&&mf.mode!=='latex')return leftOf(mf,Math.min(...mf.selection.ranges[0]),getValue());
    }
    function restore(draft:MathDraft){
      const text=draft.value,isText=draft.format==='text'||text.length>typesetLimit,mf=field.current;
      if(isText!==plain){
        focusAfterSwitch.current=true;
        initialLatex.current=draft.format==='latex';
        setPlain(isText);
      }else if(mf){
        mf.setValue(draft.format==='latex'?text:latexValue(text,convertRef.current,command),{format:'latex'});
        mf.position=mf.lastOffset;
        mf.focus();last.current=text;
      }else if(plainInput.current){
        plainInput.current.focus();
        plainInput.current.value=text;
        plainInput.current.setSelectionRange(text.length,text.length);
      }
      callback.current(text);
    }
    function mark(offset:number,length:number){
      const input=plainInput.current,mf=field.current;
      if(input){input.focus();input.setSelectionRange(offset,offset+length);}
      else if(mf){
        // MathLive offsets count atoms. Highlight a token only if its LaTeX
        // boundaries can be identified without selecting a different term.
        const source=getValue();
        const boundary=(end:number)=>{
          if(!end)return 0;
          if(end===source.length)return mf.lastOffset;
          for(let i=1;i<mf.lastOffset;i++)if(leftOf(mf,i,source)===source.slice(0,end))return i;
        };
        const from=boundary(offset),to=boundary(offset+length);
        if(from!==undefined&&to!==undefined){mf.focus();mf.selection={ranges:[[from,to]]};}
      }
    }
    function insertObject(name:string,comma:boolean,template:boolean){
      const input=plainInput.current,mf=field.current;
      const range=mf?.selection.ranges[0];
      const selected=input?input.selectionStart!==input.selectionEnd:!!range&&range[0]!==range[1];
      insert((comma&&!selected?',':'')+name,'');
      if((template||mf)&&selected){
        const left=beforeCursor(),next=left&&nextArgument(getValue(),left.length);
        if(next){mark(next.start,next.length);return true;}
      }
      return false;
    }
    return {getValue,prefix,insert,insertObject,beforeCursor,restore,mark,getDraft:()=>({value:getValue(),format:plain?'text':field.current?'latex':'source'})};
  },[plain]);
  useEffect(()=>{
    if(plain&&focusAfterSwitch.current){
      focusAfterSwitch.current=false;const input=plainInput.current;
      if(input){input.focus();input.setSelectionRange(input.value.length,input.value.length);}
    }
    if(plain||!host.current)return;
    let alive=true,mf:MathfieldElement|undefined;
    // The Node entry point only exposes static typesetting. Read the browser
    // element from the shared module in the effect, after the host is mounted.
    queueMicrotask(()=>{
      if(!alive||!host.current)return;
      const {MathfieldElement,convertAsciiMathToLatex}=MathLive;
      MathfieldElement.fontsDirectory=null;MathfieldElement.soundsDirectory=null;MathfieldElement.computeEngine=null;
      convertRef.current=convertAsciiMathToLatex;
      mf=new MathfieldElement();field.current=mf;
      mf.setAttribute('aria-label',label);mf.setAttribute('autocomplete','off');mf.setAttribute('spellcheck','false');
      host.current.append(mf);
      mf.mathVirtualKeyboardPolicy='manual';mf.smartFence=true;mf.readOnly=latest.current.disabled;
      mf.inlineShortcuts={...mf.inlineShortcuts,...Object.fromEntries(commands.map(c=>[c,'\\operatorname{'+c+'}']))};
      if(command)mf.setAttribute('placeholder','\\text{输入命令}');
      const current=latest.current.value;
      if(current.length>typesetLimit){setPlain(true);return;}
      // A restored MathLive draft is already LaTeX. Sending t^{2} through
      // AsciiMath again turns its grouping braces into visible delimiters.
      mf.setValue(initialLatex.current?current:latexValue(current,convertAsciiMathToLatex,command));
      initialLatex.current=false;
      if(focusAfterSwitch.current){focusAfterSwitch.current=false;mf.position=mf.lastOffset;mf.focus();}
      last.current=current;
      const publish=()=>{if(!alive)return;last.current=plainOperators(mf!.getValue('latex'));callback.current(last.current);};
      mf.addEventListener('input',e=>{if(e.composedPath()[0]===mf){publish();typing.current?.();}});
      if(command)mf.addEventListener('selection-change',()=>caret.current?.());
      mf.addEventListener('change',publish);mf.addEventListener('focusout',publish);
      // Parse each call argument independently. A whole-call AsciiMath parser
      // can otherwise consume parameter commas into a fraction denominator.
      mf.addEventListener('paste',(e:ClipboardEvent)=>{
        const text=e.clipboardData?.getData('text/plain');
        if(!text||!mf||mf.readOnly)return;
        e.preventDefault();e.stopImmediatePropagation();
        const [a,b]=mf.selection.ranges[0],start=Math.min(a,b),end=Math.max(a,b);
        const whole=start===0&&end===mf.lastOffset;
        const source=whole?'':plainOperators(mf.getValue('latex'));
        const remaining=whole?0:source.length-mf.getValue(start,end,'latex').length;
        // A pasted call can itself be an argument. Keep the enclosing atoms
        // and let MathLive replace the selection and record the edit.
        if(text.length+remaining<=typesetLimit&&!(command&&/^(import|del)\s/.test(text))){
          try{
            const latex=latexValue(text,convertAsciiMathToLatex,command);
            mf.insert(latex,{format:'latex',insertionMode:'replaceSelection'});
            publish();return;
          }catch{/* Keep the surrounding source in the text editor. */}
        }
        const left=whole?'':leftOf(mf,start,source);
        const prefix=whole?'':leftOf(mf,end,source);
        const right=source.startsWith(prefix)?source.slice(prefix.length):plainOperators(mf.getValue(end,mf.lastOffset,'latex'));
        alive=false;
        callback.current(left+text+right);
        setPlain(true);
        requestAnimationFrame(()=>{
          const input=plainInput.current;
          if(input){input.focus();input.setSelectionRange(left.length+text.length,left.length+text.length);}
        });
      },true);
      mf.addEventListener('keydown',(e:KeyboardEvent)=>cycleSuggestion(mf!,e),true);
      mf.addEventListener('keydown',(e:KeyboardEvent)=>{if(e.key==='Enter'&&!e.defaultPrevented&&mf!.mode!=='latex'&&enter.current){e.preventDefault();e.stopPropagation();enter.current();}});
    });
    return()=>{alive=false;mf?.remove();field.current=null;};
  },[plain]);
  useEffect(()=>{
    if(!plain&&value.length>typesetLimit){focusAfterSwitch.current=!!field.current?.hasFocus();setPlain(true);return;}
    if(field.current){field.current.readOnly=disabled;if(value!==last.current){field.current.setValue(value,{format:value.includes('\\')?'latex':'ascii-math'});last.current=value;}}},[value,disabled,plain]);
  return <div className={'math-input'+(command?' command-math':'')}>
    {plain?<input placeholder={command?'输入命令':undefined} ref={plainInput} aria-label={label} value={value} disabled={disabled} onSelect={onCaret} onChange={e=>{onChange(e.target.value);if(!(e.nativeEvent as InputEvent).isComposing)onTyping?.();}} onCompositionEnd={onTyping} onKeyDown={e=>{if(e.key==='Enter'&&onEnter&&!e.nativeEvent.isComposing){e.preventDefault();onEnter();}}}/>:<div className="math-input-host" ref={host}/>}
    <button type="button" className="math-mode" aria-label={plain?'切换公式输入':'切换文本输入'} disabled={value.length>typesetLimit} title={value.length>typesetLimit?'长公式使用文本输入':plain?'公式输入':'文本输入'} onClick={()=>{if(!plain){const current=plainOperators(field.current?.getValue('latex')??value);try{onChange(formulaText(current,false));}catch{onChange(current);}}setPlain(!plain);}}><Icon name={plain?'formula':'text'} size={17}/></button>
  </div>;
}
