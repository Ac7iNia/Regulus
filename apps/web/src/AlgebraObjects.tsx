import {hoverSelect} from './wheelSelect';
import {Fragment,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import type {ConstructionDefinition} from '@projective3d/contracts';
import type {AlgebraBook} from './algebraSheets';
import type {AlgebraObject} from './algebraScope';
import {algebraTree,memberTool,ownerId,type AlgebraBranch} from './algebraTree';
import {algebraLabels,deleteAlgebra,editAlgebra,locateAlgebra,toggleId} from './algebraObjectActions';
import {mapEndpoints,mathName} from './algebraNotation';
import {Formula} from './Formula';
import {AlgebraGlyph} from './AlgebraGlyph';
import {EditorHeader} from './ViewHeader';
import {Icon} from './Icon';
import './algebraObjects.css';

export {ObjectProperties} from './AlgebraProperties';

type DrawingObjects={definitions:readonly ConstructionDefinition[];selectMatrix:(id:string)=>void;reveal?:()=>void};
function AlgebraList({book,query,clearQuery,ordered,definitions,selectMatrix,reveal}:DrawingObjects&{
  book:AlgebraBook;query:string;clearQuery:()=>void;ordered:boolean;
}){
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const tree=useRef<HTMLDivElement>(null);
  const [folded,setFolded]=useState(new Set<string>());
  const [collapsed,setCollapsed]=useState(new Set<string>());
  const scope=sheet.scope;
  const revision=book.snapshot();
  const owner=sheet.selectedId&&ownerId(scope.objects.get(sheet.selectedId),scope.objects);
  const hidden=!!owner&&collapsed.has(owner);
  function expand(id:string,open:boolean){
    setCollapsed(previous=>{
      if(previous.has(id)!==open)return previous;
      const next=new Set(previous);
      if(open)next.delete(id);else next.add(id);
      return next;
    });
  }
  useLayoutEffect(()=>{
    if(owner)expand(owner,true);
  },[sheet.selectedId,owner,scope,revision]);
  useLayoutEffect(()=>{
    const target=tree.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const folder=target?.closest('details');
    if(folder)folder.open=true;
    target?.scrollIntoView({block:'nearest'});
  },[sheet.selectedId,query,scope,ordered,hidden,revision]);
  const matrices=definitions.filter(d=>!d.internal&&d.kind==='matrix'&&('绘图矩阵 '+d.name).toLowerCase().includes(query.trim().toLowerCase()));
  const entries=algebraTree(scope.objects,sheet.pinned,algebraLabels,query,ordered);
  function branch({object,children}:AlgebraBranch){
    const {id,name}=object;
    const open=!!children?.length&&(!!query.trim()||!collapsed.has(id));
    const action=(open?'收起':'展开')+name+' 的元素';
    return <Fragment key={id}>
      {row(object,undefined,children&&<button className="algebra-branch-toggle" disabled={!children.length||!!query.trim()}
        aria-expanded={open} aria-label={action} title={action} onClick={()=>expand(id,!open)}>
        <Icon name="right" size={13}/>
      </button>)}
      {open&&<div className="algebra-elements" data-owner-id={id} role="group" aria-label={name+' 的元素'}>
        {children.map(child=>row(child,id))}
      </div>}
    </Fragment>;
  }
  function sourceSheet(id:string){
    return book.sheets.find(s=>s!==sheet&&s.snapshot().rows.some(r=>r.id===id));
  }
  function visit(id:string){
    const target=scope.objects.has(id)?sheet:sourceSheet(id);
    if(!target)return;
    if(query.trim())clearQuery();
    if(target!==sheet)book.active=target;
    locateAlgebra(book,id);
    requestAnimationFrame(()=>document.querySelector<HTMLElement>('.algebra-tree .card-toggle[aria-current=true]')?.focus({preventScroll:true}));
  }
  function row(object:AlgebraObject,parent?:string,toggle?:ReactNode){
    const {id,name,value}=object;
    const selected=sheet.selection.size?sheet.selection.has(id):sheet.selectedId===id;
    const pin=sheet.pinned.has(id);
    const ends=mapEndpoints(value,scope,key=>sourceSheet(key)?.scope.objects.get(key));
    function select(extend:boolean){
      if(!extend)return locateAlgebra(book,id);
      sheet.drawingMatrix=undefined;
      if(!sheet.selection.size&&sheet.selectedId&&sheet.scope.objects.has(sheet.selectedId))sheet.selection.add(sheet.selectedId);
      toggleId(sheet.selection,id);
      sheet.selectedId=Array.from(sheet.selection).at(-1);
      book.notify();
    }
    return <div key={id} className={'object-row'+(selected?' selected':'')} data-algebra-id={id} data-owner-id={parent}>
      {toggle}
      <button className="card-toggle algebra-object" aria-label={'选择代数对象 '+name} title={value.family==='abstract'||value.formal||value.kind==='map'?name:name+' = '+value.display}
        aria-pressed={selected} aria-current={sheet.selectedId===id} onClick={e=>select(sheet.multiple||e.ctrlKey||e.metaKey)}
        onDoubleClick={()=>{reveal?.();editAlgebra(book,object);}}>
        <AlgebraGlyph kind={value.homomorphism?'homomorphism':value.kind} tool={memberTool.get(object.type)} object size={16}/>
        <span className="object-name"><Formula>{mathName(name)}</Formula></span>
      </button>
      {ends&&<span className="algebra-map-ends" onClick={e=>select(sheet.multiple||e.ctrlKey||e.metaKey)}>
        {ends.map((end,i)=>{
          const last=i===ends.length-1;
          const role=last?'陪域':ends.length===2?'定义域':'定义域第 '+(i+1)+' 因子';
          const label=name+' 的'+role+' '+end.name;
          return <Fragment key={i}>
            {i>0&&<Formula>{last?'\\to':'\\times'}</Formula>}
            <button type="button" title={label} aria-label={'选择 '+label}
              onClick={e=>{e.stopPropagation();visit(end.id);}}>
              <Formula>{mathName(end.name)}</Formula>
            </button>
          </Fragment>;
        })}
      </span>}
      <button className="row-pin" aria-pressed={pin} aria-label={pin?'取消置顶':'置顶对象'} title={pin?'取消置顶':'置顶对象'}
        onClick={()=>{toggleId(sheet.pinned,id);book.notify();}}><Icon name="pin" size={14}/></button>
      {selected&&<button className="row-rename" title="编辑定义" aria-label={'编辑定义 '+name} disabled={!!sheet.snapshot().edit}
        onClick={()=>{reveal?.();editAlgebra(book,object);}}><Icon name="edit" size={13}/></button>}
    </div>;
  }
  return <div ref={tree} className="object-scroll algebra-tree" onKeyDown={e=>{
    if(e.nativeEvent.isComposing)return;
    if(e.key==='Delete'&&sheet.selectedId)deleteAlgebra(book,sheet.selectedId);
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault();if(e.shiftKey)sheet.redo();else sheet.undo();
    }
    const target=e.target as HTMLElement;
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      const current=target.closest<HTMLElement>('[data-algebra-id]');
      const parent=current?.closest('.algebra-elements')?.previousElementSibling;
      const toggle=current?.querySelector<HTMLButtonElement>('.algebra-branch-toggle');
      if(parent){
        e.preventDefault();
        if(e.key==='ArrowLeft')parent.querySelector<HTMLElement>('.card-toggle')?.focus();
        return;
      }
      if(toggle&&(e.key==='ArrowRight'||!toggle.disabled&&toggle.ariaExpanded==='true')){
        e.preventDefault();
        if(e.key==='ArrowRight'&&toggle.ariaExpanded==='true'){
          current?.nextElementSibling?.querySelector<HTMLElement>('.card-toggle')?.focus();
        }else toggle.click();
        return;
      }
      const folder=target.closest('details');
      if(!folder)return;
      e.preventDefault();
      if(e.key==='ArrowLeft'&&!target.matches('summary'))folder.querySelector('summary')?.focus();
      else if(e.key==='ArrowRight'&&folder.open)folder.querySelector<HTMLElement>('.card-toggle')?.focus();
      else folder.open=e.key==='ArrowRight';
    }
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    const nodes=Array.from(e.currentTarget.querySelectorAll<HTMLElement>('summary,.card-toggle')).filter(el=>el.getClientRects().length);
    e.preventDefault();
    const card=target.closest('.object-row')?.querySelector<HTMLElement>('.card-toggle')??target;
    const index=e.key==='Home'?0:e.key==='End'?nodes.length-1:nodes.indexOf(card)+(e.key==='ArrowUp'?-1:1);
    nodes[index]?.focus();
  }}>
    {!entries.length&&!matrices.length&&query&&<div className="no-match">没有匹配的对象</div>}
    <div className="object-list" aria-label={sheet.name+'的代数对象'}>
      {!!matrices.length&&<details className="tree-folder" open>
        <summary><Icon name="right" size={13}/><Icon name="folder" size={15}/>绘图矩阵</summary>
        {matrices.map(d=><div key={d.id} className={'object-row'+(sheet.drawingMatrix===d.id?' selected':'')} data-drawing-matrix={d.id}>
          <button className="card-toggle algebra-object" aria-label={'选择绘图矩阵 '+d.name} aria-pressed={sheet.drawingMatrix===d.id}
            onClick={()=>{
              sheet.drawingMatrix=d.id;sheet.selectedId=undefined;sheet.selection.clear();sheet.pinnedProperty=undefined;
              selectMatrix(d.id);book.notify();
            }}>
            <AlgebraGlyph kind="matrix" size={16}/><span className="object-name"><Formula>{d.name}</Formula></span>
          </button>
        </div>)}
      </details>}
      {entries.map(([label,objects])=>label?<details key={label} className="tree-folder" open={!!query||!folded.has(label)}
        onToggle={e=>{
          const open=e.currentTarget.open;
          if(!query&&open===folded.has(label)){
            setFolded(previous=>{const next=new Set(previous);if(open)next.delete(label);else next.add(label);return next;});
          }
        }}>
        <summary title="Shift+单击展开或收起所有分组" onClick={e=>{
          if(!e.shiftKey||query)return;
          e.preventDefault();
          setFolded(new Set(folded.has(label)?[]:entries.map(([key])=>key)));
        }}>
          <Icon name="right" size={13}/><Icon name={label==='置顶'?'pin':'folder'} size={15}/>{label}
        </summary>
        {objects.map(branch)}
      </details>:objects.map(branch))}
    </div>
  </div>;
}

type BrowserProps=DrawingObjects&{book:AlgebraBook;children:ReactNode;controls:ReactNode};
export function ObjectBrowser({book,controls,children,...drawing}:BrowserProps){
  useSyncExternalStore(book.subscribe,book.snapshot,book.snapshot);
  const [query,search]=useState<string|null>(null);
  const [ordered,order]=useState(false);
  const sheet=book.active;
  useSyncExternalStore(sheet.subscribe,sheet.snapshot,sheet.snapshot);
  const algebra=book.category==='algebra';
  const hasMatrices=drawing.definitions.some(d=>!d.internal&&d.kind==='matrix');
  return <div className="object-browser">
    <EditorHeader className="object-layout" fallback="对象">
      <div className="object-categories" role="group" aria-label="对象栏目" onKeyDown={e=>e.stopPropagation()}>
        <button className="icon-button" aria-label="几何对象" title="几何对象" aria-pressed={!algebra}
          onClick={()=>book.browse('geometry')}><Icon name="cube" size={16}/></button>
        <button className="icon-button" aria-label="代数对象" title="代数对象" aria-pressed={algebra}
          onClick={()=>book.browse('algebra')}><Icon name="formula" size={16}/></button>
      </div>
      {algebra?<>
        <select ref={hoverSelect} className="tree-mode" aria-label="对象排列" value={ordered?'order':'kind'} onChange={e=>order(e.target.value==='order')}>
          <option value="kind">按类型</option><option value="order">创建顺序</option>
        </select>
        {sheet.scope.objects.size>1&&<button className="icon-button" aria-label="多选对象" title="多选对象 (Ctrl+单击)" aria-pressed={sheet.multiple}
          onClick={()=>{sheet.multiple=!sheet.multiple;sheet.selection.clear();book.notify();}}><Icon name="multiple" size={16}/></button>}
        {(sheet.scope.objects.size>0||hasMatrices||query!==null)&&<button className="icon-button" title="搜索对象" aria-label="搜索对象" aria-pressed={query!==null}
          onClick={()=>search(query===null?'':null)}><Icon name="search" size={16}/></button>}
      </>:controls}
    </EditorHeader>
    {algebra?<div className="algebra-browser" onKeyDown={e=>e.stopPropagation()}>
      {query!==null&&<div className="object-search"><Icon name="search" size={16}/>
        <input autoFocus placeholder="按名称或类型搜索" aria-label="按名称或类型搜索" value={query} onChange={e=>search(e.target.value)}
          onKeyDown={e=>{if(e.key==='Escape')search(null);}}/>
        <button aria-label="关闭搜索" onClick={()=>search(null)}><Icon name="close" size={16}/></button>
      </div>}
      <AlgebraList {...drawing} key={sheet.id} book={book} query={query??''} clearQuery={()=>search('')} ordered={ordered}/>
    </div>:children}
  </div>;
}
