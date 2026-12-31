import {useRef,type ReactNode} from 'react';
import type {SessionState} from '@projective3d/document';
import type {MatrixDraft} from './projectiveActions';
import {MatrixTable} from './MatrixEditor';
import {NumericMatrix} from './NumericMatrix';
import {ToolSelect} from './ToolSelect';

export type {MatrixDraft};

const sizes=Array.from({length:16},(_,i)=>({label:String(i+2),value:String(i+2),formula:true}));
const kleinSizes=sizes.filter(o=>o.value==='4'||o.value==='6');
function initial(rows:number,cols=rows):MatrixDraft{
  return {rows,cols,cells:Array.from({length:rows*cols},(_,i)=>rows===1||i%cols===Math.floor(i/cols)?'1':'0')};
}
export function matrixDraft(variant='entries'){
  if(variant==='weights')return initial(1,3);
  if(variant==='liftCollineation'||variant==='liftCorrelation')return initial(6);
  if(variant==='planeDualMatrix'||variant==='planeDualBetween')return initial(3);
  return initial(['oneBasis','twoBases','unitBasis','unitBases','twistedMatrix','twistedMatrixBetween','coefficients','bound'].includes(variant)?2:4);
}

type Props={
  variant:string;selector:ReactNode;value:string;draft:MatrixDraft;change(draft:MatrixDraft):void;state:SessionState;
};
export function MapMatrixInput({variant,selector,value,draft,change,state}:Props){
  const {rows,cols,cells}=draft;
  // Resizing down and back up should not discard temporarily hidden entries.
  const cache=useRef<{variant:string;cells:string[][]}>({variant,cells:[]});
  function resize(r:number,c:number){
    if(cache.current.variant!==variant)cache.current={variant,cells:[]};
    const saved=cache.current.cells;
    cells.forEach((cell,i)=>(saved[Math.floor(i/cols)]??=[])[i%cols]=cell);
    const next=initial(r,c);
    change({...next,cells:next.cells.map((cell,i)=>saved[Math.floor(i/c)]?.[i%c]??cell)});
  }
  const result=state.results.get(value);
  if(value)return <>{selector}
    {result?.status==='valid'?result.value.matrix?<MatrixTable matrix={result.value.matrix}/>:
      result.value.previewMatrix&&<><span>≈</span><NumericMatrix rows={result.value.previewMatrix.entries} label="近似矩阵"/></>:
      result&&<div role="alert">{result.reason}</div>}
  </>;
  return <>{selector}
    {(variant==='coefficients'||variant==='bound')&&<div className="matrix-size">
      <div>行数<ToolSelect label="矩阵行数" options={sizes} value={String(rows)} change={v=>resize(+v,cols)}/></div>
      <div>列数<ToolSelect label="矩阵列数" options={sizes} value={String(cols)} change={v=>resize(rows,+v)}/></div>
    </div>}
    {variant==='kleinMatrix'&&<div className="map-field">阶数
      <ToolSelect label="矩阵阶数" options={kleinSizes} value={String(rows)} change={v=>resize(+v,+v)}/>
    </div>}
    <div className="map-cells" role="group" aria-label="变换矩阵">
      <div className="matrix-inputs" style={{gridTemplateColumns:'repeat('+cols+',minmax(36px,1fr))'}}>
        {cells.map((cell,i)=><input key={i} aria-label={'矩阵第 '+(1+Math.floor(i/cols))+' 行第 '+(1+i%cols)+' 列'}
          autoComplete="off" spellCheck={false} value={cell} onFocus={e=>e.currentTarget.select()}
          onChange={e=>change({...draft,cells:cells.with(i,e.target.value)})}/>)}
      </div>
      <button type="button" onClick={()=>{cache.current.cells=[];change(initial(rows,cols));}}>
        {rows===1?'重置为等权重':rows===cols?'重置为单位矩阵':'重置矩阵'}
      </button>
    </div>
  </>;
}
