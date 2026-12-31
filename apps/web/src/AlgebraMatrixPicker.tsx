import {useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {mathLimits} from '@projective3d/contracts';
import {placeToolPopup} from './toolPopup';
import {gridSize,matrixTemplate} from './algebraMatrix';
import {domains,type AlgebraSheet} from './algebraSheets';
import {Icon} from './Icon';
import './algebraMatrix.css';

const cells=Array.from({length:gridSize**2},(_,i)=>[Math.floor(i/gridSize)+1,i%gridSize+1]);
type Props={sheet:AlgebraSheet;anchor:HTMLElement;close:()=>void;insert:(template:string)=>void};

export function AlgebraMatrixPicker({anchor,close,insert,sheet}:Props){
  const {rows:lines,edit}=useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const scope=sheet.scope;
  const fields:string[]=[];
  for(const line of lines){
    if(line.id===edit?.id)break;
    const object=scope.objects.get(line.id);
    if(object?.value.kind==='field'&&['R','Q','C','prime'].includes(String(object.value.family)))fields.push(object.name);
  }
  const [field,setField]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const [rows,setRows]=useState('2'),[columns,setColumns]=useState('2');
  const r=Number(rows),c=Number(columns),template=matrixTemplate(r,c);
  const active=r>=1&&r<=gridSize&&c>=1&&c<=gridSize&&Number.isInteger(r)&&Number.isInteger(c)?(r-1)*gridSize+c-1:0;
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    function position(){
      placeToolPopup(anchor,el,anchor.closest('.tool-overlay')?'rail':'header');
    }
    position();
    el.querySelector<HTMLElement>('[tabindex="0"]')?.focus({preventScroll:true});
    window.addEventListener('resize',position);
    return ()=>{window.removeEventListener('resize',position);el.close();};
  },[anchor]);
  function choose(i:number){
    const [row,col]=cells[i];
    setRows(String(row));setColumns(String(col));
  }
  function submit(value?:string){
    if(!value)return;
    dialog.current?.close();
    close();
    insert(field?'\\operatorname{FieldMatrix}('+field+','+value+')':value);
  }
  function cellAt(x:number,y:number){
    const target=document.elementFromPoint(x,y)?.closest<HTMLElement>('[data-cell]');
    if(target&&dialog.current?.contains(target))return Number(target.dataset.cell);
  }
  return createPortal(<dialog ref={dialog} className="popup algebra-matrix" aria-label="插入矩阵"
    onCancel={close} onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}
    onPointerDown={e=>{
      e.stopPropagation();
      if(e.target===e.currentTarget)close();
    }}>
    <form onSubmit={e=>{e.preventDefault();submit(template);}}>
      <label className="matrix-field">基域<select aria-label="矩阵基域" value={field} onChange={e=>setField(e.target.value)}>
        <option value="">工作表数域 {domains[sheet.domain].symbol}</option>
        {fields.map(name=><option key={name} value={name}>{name}</option>)}
      </select></label>
      <div className="matrix-grid" role="group" aria-label="矩阵大小"
        onPointerDown={e=>{
          if(e.button!==0)return;
          const i=cellAt(e.clientX,e.clientY);
          if(i===undefined)return;
          choose(i);e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e=>{
          const i=cellAt(e.clientX,e.clientY);
          if(i!==undefined)choose(i);
        }}
        onPointerUp={e=>{
          if(!e.currentTarget.hasPointerCapture(e.pointerId))return;
          const i=cellAt(e.clientX,e.clientY);
          if(i!==undefined)submit(matrixTemplate(cells[i][0],cells[i][1]));
        }}>
        {cells.map(([row,col],i)=><button type="button" key={i} data-cell={i}
          tabIndex={i===active?0:-1} data-filled={row<=r&&col<=c||undefined} aria-label={row+' 行 '+col+' 列'}
          onClick={()=>submit(matrixTemplate(row,col))}
          onKeyDown={e=>{
            const offset=e.key==='ArrowLeft'&&col>1?-1:e.key==='ArrowRight'&&col<gridSize?1:
              e.key==='ArrowUp'&&row>1?-gridSize:e.key==='ArrowDown'&&row<gridSize?gridSize:0;
            if(!offset)return;
            e.preventDefault();choose(i+offset);
            dialog.current?.querySelector<HTMLElement>('[data-cell="'+(i+offset)+'"]')?.focus();
          }}/>)}
      </div>
      <footer>
        <label>行<input type="number" min="1" required aria-label="矩阵行数" value={rows} onChange={e=>setRows(e.target.value)}/></label>
        <label>列<input type="number" min="1" required aria-label="矩阵列数" value={columns} onChange={e=>setColumns(e.target.value)}/></label>
        <button className="accent" aria-label="插入矩阵" title="插入矩阵" disabled={!template}><Icon name="enter" size={16}/></button>
      </footer>
      {template&&r*c>1024&&<div>
        <button type="button" onClick={()=>submit(template)}>零矩阵 Matrix({r},{c})</button>
        {r===c&&<button type="button" onClick={()=>submit('\\operatorname{Matrix}('+r+')')}>单位矩阵 Matrix({r})</button>}
      </div>}
      {rows&&columns&&!template&&<div role="alert">{r>0&&c>0&&Number.isInteger(r)&&Number.isInteger(c)?
        '大矩阵行列数不能超过 '+mathLimits.matrixAxis:'行列数须为正整数'}</div>}
    </form>
  </dialog>,document.body);
}
