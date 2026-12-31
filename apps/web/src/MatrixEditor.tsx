import {Formula,RootDefinition} from './Formula';
import {rootScope} from './isolatedRoot';
import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {ExactComplexInput,MatrixValue} from '@projective3d/contracts';
import {splitArguments} from '@projective3d/basic';
import {Icon} from './Icon';
import {ToolHeader} from './ToolWindow';
import {ToolSelect} from './ToolSelect';
import {mathLimits} from '@projective3d/contracts';

export function exactNumber(z:ExactComplexInput){
  if(typeof z==='string')return z;
  const [re,im]=z;
  if(im==='0')return re;
  const negative=/^-\d+(?:\/\d+)?$/.test(im);
  const part=negative?im.slice(1):im;
  const factor=part==='1'?'':/^\d+(?:\/\d+)?$/.test(part)?part:'('+part+')';
  return (re==='0'?(negative?'-':''):re+(negative?' - ':' + '))+factor+'i';
}
type Position={row:number;col:number};
const pageSize=mathLimits.compactMatrixAxis;
function page(rows:number,cols:number,at:Position|undefined,go:(position:Position)=>void){
  const offset=(x:number,n:number)=>Math.floor(Math.min(x,Math.max(0,n-1))/pageSize)*pageSize;
  const row=offset(at?.row??0,rows),col=offset(at?.col??0,cols);
  return {row,col,rows,cols,go};
}
type Page=ReturnType<typeof page>;
function Navigation({view}:{view:Page}){
  if(view.rows<=pageSize&&view.cols<=pageSize)return null;
  function axis(horizontal:boolean){
    const {rows,cols,row,col,go}=view;
    const start=horizontal?col:row,total=horizontal?cols:rows,label=horizontal?'列':'行';
    if(total<=pageSize)return null;
    const move=(delta:number)=>go(horizontal?{row,col:col+delta}:{col,row:row+delta});
    return <div>
      <button type="button" className="icon-button" aria-label={'上一组'+label} disabled={!start}
        onClick={()=>move(-pageSize)}><Icon name={horizontal?'left':'up'} size={15}/></button>
      <span aria-live="polite">{label} {start+1}–{Math.min(start+pageSize,total)} / {total}</span>
      <button type="button" className="icon-button" aria-label={'下一组'+label} disabled={start+pageSize>=total}
        onClick={()=>move(pageSize)}><Icon name={horizontal?'right':'down'} size={15}/></button>
    </div>;
  }
  return <div className="matrix-size" style={{flexWrap:'wrap',gap:6}}>{axis(false)}{axis(true)}</div>;
}

type MatrixPage={matrix:MatrixValue;view:Page;visible:MatrixValue['entries'];basis?:MatrixPage;radical?:MatrixPage};
export function MatrixTable({matrix}:{matrix:MatrixValue}){
  const [positions,setPositions]=useState<Record<string,Position>>({});
  // The particular solution and its bases share one scope for every
  // displayed algebraic root. Off-screen cells keep their exact data.
  const sources:string[]=[];
  function visit(m:MatrixValue,key:string):MatrixPage{
    const view=page(m.sparse?.rows??m.entries.length,m.sparse?.columns??m.entries[0]?.length??0,positions[key],
      p=>setPositions(prev=>({...prev,[key]:p})));
    const {row,col}=view;
    const visible=m.sparse?Array.from({length:Math.min(pageSize,view.rows-row)},()=>
      Array<ExactComplexInput>(Math.min(pageSize,view.cols-col)).fill('0')):
      m.entries.slice(row,row+pageSize).map(line=>line.slice(col,col+pageSize));
    if(m.sparse)for(const [i,j,z] of m.sparse.entries)
      if(i>row&&i<=row+visible.length&&j>col&&j<=col+pageSize)visible[i-row-1][j-col-1]=z;
    sources.push(visible.join());
    return {matrix:m,view,visible,basis:m.basis&&visit(m.basis,key+'b'),radical:m.radical&&visit(m.radical,key+'r')};
  }
  const current=visit(matrix,'m'),source=sources.join();
  const scope=rootScope(source);
  return <><Entries current={current} format={scope.format}/><RootDefinition source={source}/></>;
}
function Entries({current,format}:{current:MatrixPage;format:(s:string)=>string}){
  const {matrix,view,visible}=current;
  const solution=matrix.linear?.kind==='solution';
  if(matrix.emptyColumns&&matrix.quadricRole==='singular')return <div>无奇点</div>;
  if(matrix.emptyColumns)return <div>{matrix.linear?.kind==='kernel'?'核空间仅含零向量':view.rows+' × 0 空矩阵'}</div>;
  return <>
    {matrix.quadricRole==='dual'&&<div>切平面条件 <Formula>p^T G p = 0</Formula></div>}
    {matrix.quadricRole==='contact'&&<div>{['','切点','切触直线的基','切触平面的基'][matrix.entries[0].length]}</div>}
    {matrix.quadricRole==='singular'&&<div>奇异子空间的基</div>}
    {solution&&<div>{matrix.basis?<>特解 <Formula>X_0</Formula></>:'唯一解'}</div>}
    {matrix.linear?.kind==='kernel'&&<div>核空间的维数为 {matrix.linear.free.length}. 下方矩阵的各列是一组基.</div>}
    <Navigation view={view}/>
    <div className="matrix-result"><table aria-label="矩阵元素" aria-rowcount={view.rows} aria-colcount={view.cols}><tbody>
    {visible.map((row,i)=><tr key={i} aria-rowindex={view.row+i+1}>{row.map((z,j)=>
      <td key={j} aria-colindex={view.col+j+1}><Formula>{format(exactNumber(z))}</Formula></td>)}</tr>)}
  </tbody></table></div>
    {current.radical&&<><div>且 <Formula>K^T p = 0</Formula></div><Entries current={current.radical} format={format}/></>}
    {current.basis&&matrix.basis&&<><div>通解 <Formula>X = X_0 + K T</Formula></div>
      <div>第 {matrix.linear?.free.join(', ')} 行对应自由变量. 下方是核空间的基矩阵 <Formula>K</Formula>.</div>
      <Entries current={current.basis} format={format}/>
      <div><Formula>T</Formula> 可以是任意 <Formula>{current.basis.view.cols+' × '+view.cols}</Formula> 矩阵.</div></>}
  </>;
}

const sizes=Array.from({length:mathLimits.matrixDenseAxisLimit},(_,i)=>i+1);
const sizeOptions=sizes.map(n=>({value:String(n),label:String(n),formula:true}));
const invalidMessage='请在每格输入一个完整的表达式';
function validCell(s:string){
  try{return !!s.trim()&&splitArguments(s).length===1;}catch{return false;}
}
type Props={headerAction?:ReactNode;initial?:string[][];disabled?:boolean;onApply(rows:string[]):void;onCancel?():void};
export function MatrixEditor({headerAction,initial,disabled,onApply,onCancel}:Props){
  const [rows,setRows]=useState(initial?.length??3),[cols,setCols]=useState(initial?.[0].length??3);
  // Draft edits survive paging and temporary size changes. Untouched
  // cells need neither a mounted input nor a copy in the draft.
  const [source]=useState(initial);
  const [draft,setDraft]=useState<Map<number,string>>(()=>new Map());
  const [at,go]=useState<Position>();
  const [issue,setIssue]=useState<Position>();
  const invalid=useRef<HTMLInputElement>(null);
  const view=page(rows,cols,at,go);
  const key=(i:number,j:number)=>i*mathLimits.matrixDenseAxisLimit+j;
  const cell=(i:number,j:number)=>draft.get(key(i,j))??source?.[i]?.[j]??(!source&&i===j?'1':'0');
  useLayoutEffect(()=>{
    if(!issue||!invalid.current)return;
    invalid.current.setCustomValidity(invalidMessage);
    invalid.current.focus();
    invalid.current.reportValidity();
  },[issue]);
  const size=(name:string,value:number,change:(n:number)=>void)=><div>{name}
    <ToolSelect label={'矩阵'+name} value={String(value)} disabled={disabled} options={sizeOptions} change={v=>change(Number(v))}/>
  </div>;
  const editor=<>
    <div className="matrix-size">{size('行数',rows,setRows)}{size('列数',cols,setCols)}</div>
    <Navigation view={view}/>
    <div className="matrix-inputs" style={{gridTemplateColumns:'repeat('+Math.min(cols-view.col,pageSize)+', minmax(46px, 1fr))'}}>
      {sizes.slice(view.row,Math.min(view.row+pageSize,rows)).map(r=>
        sizes.slice(view.col,Math.min(view.col+pageSize,cols)).map(c=>
        <input key={key(r-1,c-1)} aria-label={'第 '+r+' 行第 '+c+' 列'} value={cell(r-1,c-1)} disabled={disabled} required
          ref={issue?.row===r-1&&issue.col===c-1?invalid:undefined}
          autoComplete="off" spellCheck={false} onFocus={e=>e.currentTarget.select()} onChange={e=>{
            const value=e.currentTarget.value;
            e.currentTarget.setCustomValidity(validCell(value)?'':invalidMessage);
            setIssue(undefined);
            setDraft(prev=>new Map(prev).set(key(r-1,c-1),value));
          }}/>))}
    </div>
  </>;
  return <form className={onCancel?'tool-window tool-parameters matrix-editor':'matrix-editor'} onSubmit={event=>{
    event.preventDefault();
    // Native form validation sees the current page only.
    const result:string[]=[],checked=new Set<string>();
    for(let i=0;i<rows;i++){
      const row:string[]=[];
      for(let j=0;j<cols;j++){
        const value=cell(i,j);
        if(!checked.has(value)&&!validCell(value)){
          const position={row:i,col:j};
          go(position);setIssue(position);
          return;
        }
        checked.add(value);row.push(value);
      }
      result.push('('+row.join(',')+')');
    }
    onApply(result);
  }}>
    {onCancel?<>
      <ToolHeader tool="Matrix" kind="linear" title="矩阵" close={onCancel} closeLabel="取消作图">{headerAction}</ToolHeader>
      <div className="tool-window-body">{editor}</div>
      <footer><button disabled={disabled} className="accent"><Icon name="check" size={16}/>完成</button></footer>
    </>:<>{editor}<button disabled={disabled} className="apply-button">应用参数</button></>}
  </form>;
}
