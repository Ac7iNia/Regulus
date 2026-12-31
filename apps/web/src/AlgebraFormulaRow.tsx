import {parts,expandPart} from './algebraFragments';
import {memo,useId,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import type {FormulaRow} from './algebraDocument';
import {dependentRows} from './algebraDag';
import type {AlgebraBook,AlgebraSheet} from './algebraSheets';
import {formulaLatex,formulaTemplate} from './formulaMath';
import {Icon} from './Icon';
import {placeToolPopup} from './toolPopup';
import {ValueLabel} from './AlgebraGlyph';
import {Formula} from './Formula';
import {AlgebraPlotAction} from './AlgebraPlotAction';
import {AlgebraEvidence} from './AlgebraEvidence';
import {classicalValue,displayNotation,objectResult,mathName,definitionLatex} from './algebraNotation';
import './algebraFormula.css';

function latexFor({draft}:FormulaRow){
  const latex=draft.format==='latex'?draft.value:formulaLatex(draft.value);
  return latex&&definitionLatex(latex);
}

const RecordedFormula=memo(function RecordedFormula({row,math}:{row:FormulaRow;math?:string}){
  const html=formulaTemplate(math??latexFor(row),true)?.innerHTML;
  return html?<span className="formula" role="math" aria-label={math??row.draft.value} dangerouslySetInnerHTML={{__html:html}}/>:<code>{row.draft.value}</code>;
});

type RowProps={
  row:FormulaRow;sheet:AlgebraSheet;book:AlgebraBook;number:number;source?:number;
  insert:(text:string)=>void;broken:boolean;editing:boolean;numbered:boolean;focusEditor:()=>void;
  frame?:(content:ReactNode,rowClass:string)=>ReactNode;editBlock?:()=>void;
};

export function AlgebraFormulaRow({row,sheet,book,number,source,broken,editing,numbered,focusEditor,insert,frame,editBlock}:RowProps){
  const [anchor,setAnchor]=useState<HTMLButtonElement>();
  const reference=row.referenceId;
  const stale=sheet.stale;
  const result=(stale?sheet.lastResults:sheet.scope.results).get(row.id);
  const object=objectResult(row,sheet.scope);
  const display=object??result?.value?.display;
  const math=displayNotation(row,sheet.scope);
  const computed=!stale&&!broken&&display&&(!!object||display!==row.draft.value.trim());
  const output=computed&&(object?<Formula>{mathName(object)}</Formula>:<ValueLabel value={result!.value!} scope={sheet.scope}/>);
  function activate(){
    if(row.link){book.browse('algebra',row.id);return;}
    if(reference){
      sheet.reveal(reference);
      requestAnimationFrame(()=>{
        const target=document.getElementById('formula-'+reference);
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'nearest'});
      });
    }else if(editBlock)editBlock();
    else{
      sheet.edit(row);
      focusEditor();
    }
  }
  const wrap=row.layout==='wrap'||!row.layout&&!classicalValue(result?.value)&&result?.value?.kind!=='polynomial'&&display&&display.length>44;
  const rowClass=wrap?'algebra-row algebra-wrap':'algebra-row';
  const content=<>
    {numbered&&<span className="algebra-number">{number}</span>}
    <button id={'formula-'+row.id} className="algebra-expression" disabled={editing||broken} onClick={activate}
      aria-label={broken?'引用失效':row.link?'查看全局引用 '+row.link.name:reference?'定位来源公式 '+source:'编辑公式 '+number}>
      {broken?<span className="invalid">引用失效</span>:<>
        {reference&&<span className="algebra-source" title={'定位来源公式 '+source}><Icon name="link" size={14}/>{source}</span>}
        <RecordedFormula row={row} math={math}/>
      </>}
    </button>
    {stale&&<span className="algebra-evaluation stale">{result?.value?.display} (已过期)</span>}
    {!stale&&!broken&&result?.error&&<span className="algebra-evaluation invalid" role="alert">{result.error}</span>}
    {computed&&row.layout==='collapsed'&&<button aria-label="展开结果" onClick={()=>layout(sheet,row,undefined)}>...</button>}
    {computed&&row.layout!=='hidden'&&row.layout!=='collapsed'&&(result?.name?<button className="algebra-evaluation" title={display} aria-label={'查看代数对象 '+result.name}
      onClick={()=>book.browse('algebra',row.id)}>{wrap?display:output}</button>:<output className="algebra-evaluation" title={display}>{wrap?display:output}</output>)}
    {!stale&&!broken&&!result?.error&&result?.value&&row.layout!=='hidden'&&row.layout!=='collapsed'&&
      <AlgebraEvidence number={number} value={result.value}/>}
    {!editing&&<>
      <AlgebraPlotAction sheet={sheet} row={row}/>
      <button className="algebra-more" title="公式操作" aria-label={'公式操作 '+number} aria-haspopup="dialog"
        onClick={e=>setAnchor(e.currentTarget)}><Icon name="more" size={17}/></button>
      <RemoveFormula sheet={sheet} row={row} number={number}/>
      {anchor&&<FormulaActions anchor={anchor} insert={insert} number={number} row={row} sheet={sheet} broken={broken}
        close={()=>setAnchor(undefined)} focusEditor={focusEditor}/>}
    </>}
  </>;
  return frame?frame(content,rowClass):<div className={rowClass}>{content}</div>;
}

function RemoveFormula({sheet,row,number}:Pick<RowProps,'sheet'|'row'|'number'>){
  const [hover,setHover]=useState(false),[focus,setFocus]=useState(false);
  const id=useId(),rows=sheet.snapshot().rows,show=hover||focus;
  const impact=useMemo(()=>{
    if(!show)return;
    const affected=dependentRows(rows,[row.id]);
    affected.delete(row.id);
    if(!affected.size)return;
    const labels:string[]=[];
    let n=0;
    for(const item of rows){
      if(item.heading||item.layout==='prose')continue;
      n++;
      if(affected.has(item.id))labels.push('#'+n);
      if(labels.length===6)break;
    }
    return '影响公式 '+labels.join(', ')+(affected.size>labels.length?' 等 '+affected.size+' 条':'');
  },[show,rows,row.id]);
  return <button className="algebra-remove" aria-label={'删除公式 '+number} aria-describedby={impact?id:undefined}
    title={impact?'删除公式, '+impact:'删除公式'} onClick={()=>sheet.remove(row.id)}
    onPointerEnter={()=>setHover(true)} onPointerLeave={()=>setHover(false)}
    onFocus={()=>setFocus(true)} onBlur={()=>setFocus(false)}>
    <Icon name="trash" size={16}/>
    {impact&&<span className="algebra-delete-tip" role="tooltip" id={id}>{impact}</span>}
  </button>;
}

function layout(sheet:AlgebraSheet,row:FormulaRow,layout:FormulaRow['layout']){
  sheet.revise(sheet.snapshot().rows.map(r=>r===row?{...r,layout}:r));
}
function FormulaActions({anchor,row,sheet,broken,close,focusEditor,insert,number}:Pick<RowProps,'insert'|'number'|'row'|'sheet'|'broken'|'focusEditor'>&{
  anchor:HTMLElement;close:()=>void;
}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [error,setError]=useState('');
  const candidates=row.fixed||row.expression||row.referenceId?[]:parts(row.draft.value);
  function run(fn:()=>void){
    try{fn();close();}catch(e){setError((e as Error).message);}
  }
  const [manual,setManual]=useState(false);
  const latex=displayNotation(row,sheet.scope)??latexFor(row);
  useLayoutEffect(()=>{
    const box=dialog.current!;
    box.showModal();
    function position(){placeToolPopup(anchor,box,'header');}
    position();
    window.addEventListener('resize',position);
    return ()=>{window.removeEventListener('resize',position);box.close();};
  },[anchor]);
  function append(mode:'reference'|'copy'){
    run(()=>{if(sheet.appendFrom(row.id,mode))focusEditor();});
  }
  async function copyLatex(){
    if(!latex)return;
    try{
      await navigator.clipboard.writeText(latex);
      close();
    }catch{
      setManual(true);
    }
  }
  return createPortal(<dialog ref={dialog} className="popup algebra-formula-actions" aria-label="公式操作"
    onCancel={close} onPointerDown={e=>{e.stopPropagation();if(e.target===e.currentTarget)close();}}>
    {!broken&&<>
      <button className="menu-item" onClick={()=>append('reference')}><Icon name="link"/>追加动态引用</button>
      <button className="menu-item" onClick={()=>append('copy')}><Icon name="copy"/>追加独立副本</button>
      {latex&&<button className="menu-item" onClick={copyLatex}><Icon name="formula"/>复制 LaTeX</button>}
    </>}
    {row.referenceId&&<button className="menu-item" onClick={()=>{sheet.detach(row.id);close();}}>
      <Icon name="detach"/>{broken?'从上次内容恢复独立公式':'解除引用'}
    </button>}
    <label>结果排版 <select aria-label="结果排版" value={row.layout??''} onChange={e=>{layout(sheet,row,e.target.value as FormulaRow['layout']||undefined);close();}}>
      <option value="">自动</option><option value="scroll">横向滚动</option><option value="wrap">换行</option>
      <option value="hidden">隐藏</option><option value="collapsed">折叠</option>
    </select></label>
    {!broken&&!sheet.stale&&candidates.map(p=>{
      const pick='Pick'+p.role+'(#'+number+')';
      return <div className="algebra-part" key={p.role}><div>{p.label} <code>{p.text}</code></div>
        <button onClick={()=>{close();requestAnimationFrame(()=>insert(pick));}}>插入引用</button>
        <button onClick={()=>run(()=>{
          const message=sheet.record({format:'text',value:sheet.suggest('u')+':='+pick},true);
          if(message)throw new Error(message);
          focusEditor();
        })}>提取对象</button>
        <button onClick={()=>run(()=>{
          const scope=sheet.scope;
          const value=expandPart(row.draft.value,p.role,name=>scope.results.get(row.bindings?.[name]??'')?.value,sheet.domain);
          const body=value.slice(value.indexOf(':=')<0?0:value.indexOf(':=')+2);
          const message=sheet.record({format:'text',value:sheet.suggest('u')+':='+body},true);
          if(message)throw new Error(message);
          focusEditor();
        })}>展开{p.label}</button></div>;
    })}
    {error&&<span role="alert">{error}</span>}
    {manual&&<textarea readOnly autoFocus onFocus={e=>e.target.select()} value={latex} aria-label="手动复制 LaTeX"/>}
  </dialog>,document.body);
}
