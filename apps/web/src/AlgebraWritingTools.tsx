import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {algebraCommands,worksheetLatex} from './algebraCommandCatalog';
import {commandExample,searchCommands} from './commandCatalog';
import type {MathInputHandle} from './MathInput';
import type {AlgebraSheet} from './algebraSheets';
import type {FormulaRow} from './algebraDocument';
import {Icon} from './Icon';
import {declareSymbols} from './algebraPublishing';
import {parts,expandPart} from './algebraFragments';

type Props={sheet:AlgebraSheet;field:RefObject<MathInputHandle|null>};
export function WritingTools({sheet,field}:Props){
  const [open,setOpen]=useState(false);
  return <>
    <button title="输入与文稿" aria-label="输入与文稿" onClick={()=>setOpen(true)}><Icon name="more" size={17}/></button>
    {open&&<WritingDialog sheet={sheet} field={field} close={()=>setOpen(false)}/>}
  </>;
}
export function Prose({sheet,row}:{sheet:AlgebraSheet;row:FormulaRow}){
  const [open,setOpen]=useState(false);
  return <div className="algebra-prose"><button aria-label="编辑正文" onClick={()=>setOpen(true)}>{row.draft.value}</button>
    <button aria-label="删除正文" onClick={()=>sheet.remove(row.id)}><Icon name="trash" size={16}/></button>
    {open&&<WritingDialog sheet={sheet} row={row} close={()=>setOpen(false)}/>}</div>;
}
function WritingDialog({sheet,row,field,close}:{sheet:AlgebraSheet;row?:FormulaRow;field?:Props['field'];close:()=>void}){
  const [mode,setMode]=useState(row?'正文':'命令');
  const [text,setText]=useState(row?.draft.value??'');
  const [error,setError]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const {edit,pending,rows}=sheet.snapshot();
  const draft=edit?.draft??pending;
  const candidates=parts(draft.value);
  function run(fn:()=>void){
    try{fn();close();}catch(e){setError((e as Error).message);}
  }
  function insert(sample:string,latex:string){
    close();
    requestAnimationFrame(()=>{
      if(field?.current?.getDraft().format==='text')field.current.insert(sample,'');
      else field?.current?.insert(latex,'','latex');
    });
  }
  function save(){
    if(!text.trim())throw new Error('请输入内容');
    if(mode==='批量声明')return declareSymbols(sheet,text);
    const item:FormulaRow={id:row?.id??crypto.randomUUID(),layout:'prose',draft:{format:'text',value:text}};
    sheet.revise(row?rows.map(r=>r===row?item:r):[...rows,item]);
  }
  return createPortal(<dialog className="algebra-writing-tools popup" aria-label="输入与文稿" ref={dialog}
    onCancel={close} onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <nav>{(row?['正文']:['命令','局部推导','批量声明','正文']).map(label=>
      <button key={label} aria-pressed={mode===label} onClick={()=>{setMode(label);setText('');setError('');}}>{label}</button>)}
      <button aria-label="关闭" onClick={close}><Icon name="close" size={16}/></button></nav>
    {mode==='命令'?<>
      <input autoFocus aria-label="查找命令" placeholder="中文或英文命令" value={text} onChange={e=>setText(e.target.value)}/>
      <nav>{[['分数','(a)/(b)','\\frac{\\placeholder{}}{\\placeholder{}}'],['根式','sqrt(x)','\\sqrt{\\placeholder{}}'],
        ['幂','^(n)','^{\\placeholder{}}'],['属于','∈','\\in '],['不等于','!=','\\ne '],['求和','Sum(x,x,1,3)','\\sum_{\\placeholder{}}^{\\placeholder{}}']].map(([label,sample,latex])=>
        <button key={label} onClick={()=>insert(sample,latex)}>{label}</button>)}</nav>
      <div>{searchCommands(algebraCommands,text).map((item,i)=>
        <button key={i} className="menu-item" onClick={()=>insert(item.template,worksheetLatex(item))}>
          {item.label} {commandExample(item)}<code>{item.template}</code></button>
      )}</div>
    </>:mode==='局部推导'?<div>
      {!candidates.length&&'请先输入含运算的公式'}
      {candidates.map(p=><button className="menu-item" key={p.role} onClick={()=>run(()=>{
        if(sheet.stale)throw new Error('请先重新计算当前工作表');
        const scope=sheet.scope;
        const value=expandPart(draft.value,p.role,name=>scope.objects.get(scope.names.get(name)??'')?.value,sheet.domain);
        field?.current?.restore({format:'text',value});
        sheet.draft({format:'text',value});
      })}>展开{p.label} <code>{p.text}</code></button>)}
    </div>:<>
      <textarea maxLength={65536} autoFocus aria-label={mode} value={text} placeholder={mode==='正文'?'正文':'x, y, z'} onChange={e=>setText(e.target.value)}/>
      <button className="accent" onClick={()=>run(save)}>{mode==='正文'?'保存正文':'声明符号'}</button>
    </>}
    {error&&<span role="alert">{error}</span>}
  </dialog>,document.body);
}
