import {useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {dragMotion} from '@projective3d/interaction';
import {characterLimit,pageTextLimit,readPageTexts,type PageReference,type PageText,type SessionState} from '@projective3d/document';
import {svgUri,typesetter,type ReferenceBox} from './pageTextLayout';
import {bindReferences,displaySegments,displayText,insertionFor,nextTitle,referenceKinds,referenceLabels,resolveText,textContext,textTitle,
  type DisplayText,type ReferenceKind,type TextContext} from './textReferences';
import {objectTypeName} from './objectTypes';
import {Icon} from './Icon';
import {Formula} from './Formula';
import {ToolHeader} from './ToolWindow';
import {ToolSelect} from './ToolSelect';
import './pageText.css';
import {alignText} from './textAlignment';

type Change=(next:readonly PageText[],gesture?:symbol)=>void;
const noTexts:readonly PageText[]=[];
export function usePageTexts(state:SessionState,names:ReadonlyMap<string,string>,precision:number,change:Change){
  const texts=state.pageTexts??noTexts;
  const context=useMemo(()=>textContext(state.definitions,state.results,names,precision),
    [state.definitions,state.results,names,precision]);
  const views=useMemo(()=>new Map(texts.map(t=>[t.id,resolveText(t,context)])),[texts,context]);
  const visibleTexts=useMemo(()=>texts.filter(t=>t.visible!==false).map(t=>views.get(t.id)!.note),[texts,views]);
  function replace(id:string,patch:Partial<PageText>,gesture?:symbol){
    change(texts.map(t=>t.id===id?{...t,...patch}:t),gesture);
  }
  return {texts,visibleTexts,views,context,change,replace,remove:(id:string)=>change(texts.filter(t=>t.id!==id))};
}
export type PageTextControls=ReturnType<typeof usePageTexts>;
type EditorProps=PageTextControls&{initial?:string;applySelection?:(id?:string)=>void;close():void};
export function renameText(edit:(id:string)=>void,id:string){
  edit(id);
  requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.page-text-dialog [aria-label="文本名称"]')?.select());
}
const clamp=(value:number,low:number,high:number)=>Math.max(low,Math.min(high,value));
const newText=(texts:readonly PageText[]):PageText=>({
  id:crypto.randomUUID(),name:nextTitle(texts),markdown:'',x:.09,y:.08+.08*(texts.length%8),width:.44,
  family:'serif',size:19,lineHeight:1.6,color:'#272727',align:'left',bold:false,italic:false
});

export function TextImage({note,interactive=false}:{note:DisplayText;interactive?:boolean}){
  const container=useRef<HTMLDivElement>(null);
  const [rendered,setRendered]=useState<{src:string;width:number;height:number;refBoxes:readonly ReferenceBox[]}|null>(null);
  const [width,setWidth]=useState(0);
  const {x,y,id,name,visible,references,...content}=note;
  const key=JSON.stringify(content);
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.round(entry.contentRect.width)));
    observer.observe(container.current!);return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!width||!note.markdown.trim()){setRendered(null);return;}
    let live=true;
    const request=requestAnimationFrame(()=>void typesetter().then(layout=>{
      if(!live)return;
      const box=layout(note,width);
      setRendered({src:svgUri(box),width:box.width,height:box.height,refBoxes:box.refBoxes});
    }).catch(()=>{if(live)setRendered(null);}));
    return()=>{live=false;cancelAnimationFrame(request);};
  },[key,width]);
  const fallback=displaySegments(note).map((seg,i)=>seg.refId
    ?<span key={i} className="page-text-ref" data-ref-id={seg.refId} tabIndex={interactive?0:undefined}>{seg.text}</span>
    :seg.text);
  return <div ref={container} className="page-text-image">
    {rendered?<img src={rendered.src} alt={displayText(note)} draggable={false}/>:fallback}
    {rendered&&rendered.refBoxes.length>0&&<span className="page-text-ref-layer">
      {rendered.refBoxes.map((box,i)=><span key={box.id+'-'+i} className="page-text-ref" data-ref-id={box.id}
        tabIndex={interactive?0:undefined}
        style={{
          left:(box.x/rendered.width*100)+'%',
          top:(box.y/rendered.height*100)+'%',
          width:(box.width/rendered.width*100)+'%',
          height:(box.height/rendered.height*100)+'%',
        }}/>)}
    </span>}
  </div>;
}

export function PageTextStyle({item,change,disabled}:{item:PageText;change(patch:Partial<PageText>,key?:symbol):void;disabled?:boolean}){
  const gesture=useRef<symbol|undefined>(undefined);
  const start=()=>{gesture.current=Symbol();};
  const end=()=>{gesture.current=undefined;};
  const update=(patch:Partial<PageText>)=>change(patch,gesture.current);
  function percent(label:string,value:number,min:number,max:number,set:(v:number)=>void){
    return <label className="page-text-range">{label}
      <input type="range" min={min} max={max} value={Math.round(value*100)} onChange={e=>set(Number(e.target.value)/100)}/>
      <output>{Math.round(value*100)}%</output>
    </label>;
  }
  return <fieldset className="page-text-controls" disabled={disabled}
    onPointerDownCapture={start} onPointerUpCapture={end} onPointerCancelCapture={end}
    onKeyDownCapture={e=>{if(!e.repeat)start();}} onKeyUpCapture={end}
    onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))end();}}>
    <div>字体<ToolSelect label="字体" value={item.family} disabled={disabled} change={v=>update({family:v as PageText['family']})}
      options={[{value:'serif',label:'衬线'},{value:'sans',label:'无衬线'}]}/></div>
    <label>字号<input type="range" min="8" max="96" value={item.size} onChange={e=>update({size:Number(e.target.value)})}/><output>{item.size} px</output></label>
    <label>行距<input type="range" min="1" max="3" step=".1" value={item.lineHeight} onChange={e=>update({lineHeight:Number(e.target.value)})}/><output>{item.lineHeight} 倍</output></label>
    <div>对齐<ToolSelect label="对齐" value={item.align} disabled={disabled} change={v=>update({align:v as PageText['align']})}
      options={[{value:'left',label:'左对齐'},{value:'center',label:'居中'},{value:'right',label:'右对齐'}]}/></div>
    <div><label>粗体<input type="checkbox" checked={item.bold} onChange={e=>update({bold:e.target.checked})}/></label>
      <label>斜体<input type="checkbox" checked={item.italic} onChange={e=>update({italic:e.target.checked})}/></label></div>
    <label>文字颜色<input type="color" value={item.color} onClick={start} onChange={e=>update({color:e.target.value})}/></label>
    <div><label>底色<input type="checkbox" checked={!!item.background}
      onChange={e=>update({background:e.target.checked?'#ffffff':undefined})}/></label>
      {item.background&&<input aria-label="背景颜色" type="color" value={item.background} onClick={start} onChange={e=>update({background:e.target.value})}/>}</div>
    {percent('宽度',item.width,10,100,width=>update({width,x:Math.min(item.x,1-width)}))}
    {percent('左边距',item.x,0,Math.round(100-item.width*100),x=>update({x:Math.min(x,1-item.width)}))}
    {percent('上边距',item.y,0,98,y=>update({y}))}
  </fieldset>;
}

function ReferenceToolbar({context,insert}:{context:TextContext;insert(id:string,kind:ReferenceKind):void}){
  const {definitions,results,names,byId}=context;
  const [id,choose]=useState(definitions[0]?.id),[kind,setKind]=useState<ReferenceKind>();
  const objects=useMemo(()=>definitions.map(d=>{
    const name=names.get(d.id)??d.name,type=objectTypeName(d,results.get(d.id));
    return {value:d.id,label:name+' | '+type,content:<><Formula>{name}</Formula> | {type}</>};
  }),[definitions,names,results]);
  const selected=byId.get(id)??definitions[0];
  if(!selected)return null;
  const kinds=referenceKinds(selected,results.get(selected.id));
  const current=kind&&kinds.includes(kind)?kind:kinds[1];
  return <div className="page-text-insert">
    <ToolSelect label="引用对象" value={selected.id} options={objects} change={value=>{choose(value);setKind(undefined);}}/>
    <ToolSelect label="引用内容" value={current} change={value=>setKind(value as ReferenceKind)} options={kinds.map(k=>({
      value:k,label:k==='formula'&&selected.kind==='projectiveMap'?'构造标架矩阵':
        referenceLabels[k]+(k==='coords'&&selected.kind==='point'?' (世界齐次)':'')
    }))}/>
    <button type="button" aria-label="插入引用" onClick={()=>insert(selected.id,current)}>
      <Icon name="link" size={15}/>插入引用
    </button>
  </div>;
}

type TextSnapshot={drafts:readonly PageText[];id?:string;selection?:readonly [number,number]};
// Reference bindings and source must travel together. These immutable
// snapshots are local to the editor. Only Apply commits to the drawing.
export class PageTextHistory {
  private past:TextSnapshot[]=[];
  private future:TextSnapshot[]=[];
  private gesture?:symbol;
  get canUndo(){return this.past.length>0;}
  get canRedo(){return this.future.length>0;}
  record(previous:TextSnapshot,key?:symbol){
    if(key&&this.gesture===key)return;
    this.gesture=key;
    if(this.past.length>=100)this.past.shift();
    this.past.push(previous);
    this.future.length=0;
  }
  travel(current:TextSnapshot,redo:boolean){
    const next=(redo?this.future:this.past).pop();
    if(!next)return;
    this.gesture=undefined;
    (redo?this.past:this.future).push(current);
    return next;
  }
}

export function PageTextEditor({texts,initial,close,change,context,applySelection}:EditorProps){
  const modal=useRef<HTMLDialogElement>(null),source=useRef<HTMLTextAreaElement>(null);
  const floating=!!applySelection;
  const original=useRef(texts);
  const drag=useRef<{pointer:number;x:number;y:number}|null>(null);
  const composition=useRef<symbol|undefined>(undefined);
  const caret=useRef<TextSnapshot['selection']>(undefined);
  const [history]=useState(()=>new PageTextHistory());
  const [drafts,setDrafts]=useState<readonly PageText[]>(()=>texts.length?
    texts.map(t=>t.name?t:{...t,name:textTitle(t,texts)}):[newText(texts)]);
  // A half-typed token must not lose its original ID while a user changes
  // {{name:A}} into {{coords:A}}. Keep these aliases only for this dialog.
  const remembered=useRef(new Map(texts.map(t=>[t.id,t.references??[]])));
  const [id,setId]=useState<string|undefined>(initial||drafts[0]?.id);
  const item=drafts.find(t=>t.id===id)??drafts[0];
  const [warning,warn]=useState('');
  const view=useMemo(()=>item&&resolveText(item,context),[item,context]);
  function selection():TextSnapshot['selection']{
    const el=source.current;
    return el?[el.selectionStart,el.selectionEnd]:undefined;
  }
  function travel(redo:boolean){
    const next=history.travel({drafts,id,selection:selection()},redo);
    if(!next)return;
    setDrafts(next.drafts);setId(next.id);warn('');
    requestAnimationFrame(()=>{
      const el=source.current;
      if(!el)return;
      el.focus();
      if(next.selection)el.setSelectionRange(...next.selection);
    });
  }
  function update(patch:Partial<PageText>,key?:symbol){
    warn('');
    history.record({drafts,id,selection:caret.current??selection()},key);
    caret.current=undefined;
    setDrafts(old=>old.map(t=>t.id===item.id?{...t,...patch}:t));
  }
  function author(markdown:string,binding?:PageReference){
    const prior=remembered.current.get(item.id)??[];
    const {bindings,missing}=bindReferences(markdown,binding?[...prior,binding]:prior,context);
    const keys=new Set(prior.map(r=>r.key));
    remembered.current.set(item.id,[...prior,...bindings.filter(r=>!keys.has(r.key))]);
    update({markdown,references:bindings.length||missing.length?bindings:undefined},composition.current);
  }
  function insert(id:string,kind:ReferenceKind){
    const el=source.current,d=context.byId.get(id);
    if(!el||!d||!item)return;
    const {binding,token}=insertionFor(d,kind,remembered.current.get(item.id),context);
    const from=el.selectionStart,to=el.selectionEnd;
    const text=item.markdown.slice(0,from)+token+item.markdown.slice(to);
    if(text.length>characterLimit){warn('文本超过 '+characterLimit+' 个字符');return;}
    caret.current=[from,to];
    author(text,binding);
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(from+token.length,from+token.length);});
  }
  function add(){
    history.record({drafts,id,selection:selection()});
    const fresh=newText(drafts);setDrafts([...drafts,fresh]);setId(fresh.id);warn('');
  }
  function remove(){
    history.record({drafts,id,selection:selection()});
    const next=drafts.filter(t=>t.id!==item.id);
    setDrafts(next);setId(next[0]?.id);warn('');
  }
  function save(){
    try{
      if(original.current!==texts)throw new Error('页面文本已在其他位置更改, 请重新打开编辑窗');
      const checked=readPageTexts(drafts);
      for(const t of checked){
        if(!t.references)continue;
        const {error}=bindReferences(t.markdown,t.references,context);
        if(error){setId(t.id);warn(error);return;}
      }
      change(checked);applySelection?.(item?.id);close();
    }catch(e){warn(e instanceof Error?e.message:'无法保存文本');}
  }
  const empty=drafts.some(t=>!t.markdown.trim());
  const pickReference=useEffectEvent((e:MouseEvent)=>{
    if(!item||e.defaultPrevented||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||!(e.target instanceof Element))return;
    const row=e.target.closest('.object-row[data-card-id] > .card-toggle')?.parentElement;
    const key=row?.dataset.cardId;
    if(!key||!context.byId.has(key))return;
    e.preventDefault();e.stopPropagation();
    insert(key,'name');
  });
  useEffect(()=>{
    if(!floating)return;
    const pick=(event:MouseEvent)=>pickReference(event);
    document.addEventListener('click',pick,true);
    return()=>document.removeEventListener('click',pick,true);
  },[floating]);
  useLayoutEffect(()=>{
    const dialog=modal.current!;
    if(floating)dialog.show();else dialog.showModal();
    return()=>dialog.close();
  },[floating]);
  return <dialog ref={modal} className="tool-window page-text-dialog" aria-label="页面文本" aria-modal={!floating} onCancel={close}
    onKeyDownCapture={e=>{
      if(e.nativeEvent.isComposing||!(e.ctrlKey||e.metaKey)||e.altKey)return;
      const key=e.key.toLowerCase();
      if(key!=='z'&&key!=='y'&&key!=='enter')return;
      e.preventDefault();e.stopPropagation();
      e.currentTarget.querySelector<HTMLElement>(':popover-open')?.hidePopover();
      if(key!=='enter')travel(key==='y'||e.shiftKey);
      else if(!empty&&!e.repeat)save();
    }}
    onKeyDown={e=>{
      e.stopPropagation();
      if(floating&&e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();close();}
    }}>
    <ToolHeader tool="PageText" kind="text" title="页面文本" close={close} closeLabel="关闭文本编辑" onPointerDown={e=>{
      if(e.button!==0||!e.isPrimary||(e.target as Element).closest('button,[role=listbox]'))return;
      e.preventDefault();
      const rect=modal.current!.getBoundingClientRect();
      drag.current={pointer:e.pointerId,x:rect.x+(rect.width-window.innerWidth)/2-e.clientX,
        y:rect.y+(rect.height-window.innerHeight)/2-e.clientY};
      e.currentTarget.setPointerCapture(e.pointerId);
    }} onPointerMove={e=>{
      const start=drag.current;
      if(start?.pointer!==e.pointerId)return;
      modal.current!.style.setProperty('--dialog-x',e.clientX+start.x+'px');
      modal.current!.style.setProperty('--dialog-y',e.clientY+start.y+'px');
    }} onLostPointerCapture={()=>{drag.current=null;}}>
      {item&&<ToolSelect label="选择文本" value={item.id} change={value=>{setId(value);warn('');}}
        options={drafts.map((t,i)=>({value:t.id,label:t.name?.trim()||'文本 '+(i+1)}))}/>}
      <button className="icon-button" aria-label="撤销文本编辑" title="撤销 (Ctrl+Z)" disabled={!history.canUndo} onClick={()=>travel(false)}><Icon name="undo" size={17}/></button>
      <button className="icon-button" aria-label="重做文本编辑" title="重做 (Ctrl+Y)" disabled={!history.canRedo} onClick={()=>travel(true)}><Icon name="redo" size={17}/></button>
      <button className="icon-button" title="添加文本" aria-label="添加文本" disabled={empty||drafts.length>=pageTextLimit} onClick={add}><Icon name="plus" size={17}/></button>
      <button className="icon-button" title="删除文本" aria-label="删除文本" disabled={!item} onClick={remove}><Icon name="trash" size={17}/></button>
    </ToolHeader>
    {item?<div className="tool-window-body page-text-main">
      <div className="page-text-source">
        <div className="page-text-toolbar">
          <label htmlFor={'source-'+item.id}>Markdown 与 LaTeX</label>
          <ReferenceToolbar context={context} insert={insert}/>
        </div>
        <textarea ref={source} id={'source-'+item.id} key={item.id} aria-label="文本内容" autoFocus spellCheck={false}
          maxLength={characterLimit} value={item.markdown} placeholder={'输入 Markdown, 行内公式用 $...$, 独立公式用 $$...$$'}
          onCompositionStart={()=>{composition.current=Symbol();}} onCompositionEnd={()=>{composition.current=undefined;}}
          onBeforeInput={()=>{caret.current=selection();}} onChange={e=>author(e.target.value)}/>
        <div className="page-text-preview" aria-label="文本预览"><TextImage note={view.note}/></div>
      </div>
      <div className="page-text-settings">
        <label>名称<input aria-label="文本名称" autoComplete="off" maxLength={128} value={item.name??''} onChange={e=>update({name:e.target.value})}/></label>
        <label>显示文本<input type="checkbox" checked={item.visible!==false} onChange={e=>update({visible:e.target.checked})}/></label>
        <PageTextStyle item={item} change={update}/>
      </div>
    </div>:<p>已移除全部文本</p>}
    <footer>
      {(warning||view?.issues.length>0)&&<span role="alert">{warning||view.issues.join(', ')}</span>}
      <button className="subtle" onClick={close}>取消</button>
      <button className="accent" title="应用 (Ctrl+Enter)" disabled={empty} onClick={save}>应用</button>
    </footer>
  </dialog>;
}

type LayerProps=PageTextControls&{disabled:boolean;allSelected?:boolean;selected?:string;select(id?:string):void;edit(id:string):void};
export function PageTextLayer({allSelected,texts,views,disabled,change,edit,selected,select,remove}:LayerProps){
  const layer=useRef<HTMLDivElement>(null);
  const [moving,setMoving]=useState<PageText>();
  const [guides,setGuides]=useState<{x?:number;y?:number}>({});
  const drag=useRef<{id:number;note:PageText;motion:ReturnType<typeof dragMotion>;resize:boolean;next?:PageText;
    height:number;peers:Parameters<typeof alignText>[1]}|null>(null);
  function start(e:PointerEvent,note:PageText,resize=false){
    if(disabled||e.button!==0||drag.current)return;
    e.stopPropagation();select(note.id);
    e.currentTarget.closest<HTMLElement>('.page-text')?.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    const root=layer.current!,bounds=root.getBoundingClientRect();
    const peers=Array.from(root.querySelectorAll<HTMLElement>('[data-page-id]'))
      .filter(el=>el.dataset.pageId!==note.id).map(el=>{
        const rect=el.getBoundingClientRect();
        return {x:rect.left-bounds.left,y:rect.top-bounds.top,width:rect.width,height:rect.height};
      });
    const height=e.currentTarget.closest('.page-text')!.getBoundingClientRect().height;
    drag.current={id:e.pointerId,note,motion:dragMotion(e),resize,peers,height};
  }
  function move(e:PointerEvent){
    const gesture=drag.current;
    if(!gesture||gesture.id!==e.pointerId)return;
    const {note,resize}=gesture;
    const {dx,dy,distance}=gesture.motion(e);
    if(distance<3&&!gesture.next)return;
    const rect=layer.current!.getBoundingClientRect();
    const next=resize?{...note,width:clamp(note.width+dx/rect.width,.1,1-note.x)}:
      {...note,x:clamp(note.x+dx/rect.width,0,1-note.width),y:clamp(note.y+dy/rect.height,0,.98)};
    if(!e.altKey&&gesture.peers.length&&rect.width&&rect.height){
      const snapped=alignText({x:next.x*rect.width,y:next.y*rect.height,width:next.width*rect.width,height:gesture.height},
        gesture.peers,rect.width,rect.height,resize);
      if(resize)next.width=clamp(snapped.width/rect.width,.1,1-next.x);
      else{
        next.x=clamp(snapped.x/rect.width,0,1-next.width);
        next.y=clamp(snapped.y/rect.height,0,.98);
      }
      setGuides(snapped.guides);
    }else setGuides({});
    gesture.next=next;setMoving(next);
  }
  function end(e:PointerEvent){
    const gesture=drag.current;
    if(!gesture||gesture.id!==e.pointerId)return;
    drag.current=null;setMoving(undefined);setGuides({});
    const updated=gesture.next;
    if(!disabled&&e.type==='pointerup'&&updated&&texts.includes(gesture.note))
      change(texts.map(t=>t===gesture.note?updated:t));
  }
  if(!texts.length)return null;
  return <div className="page-text-layer" ref={layer} data-disabled={disabled||undefined}
    onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
    {guides.x!==undefined&&<i aria-hidden="true" className="text-guide vertical" style={{left:guides.x}}/>}
    {guides.y!==undefined&&<i aria-hidden="true" className="text-guide horizontal" style={{top:guides.y}}/>}
    {texts.map(t=>{
      if(t.visible===false)return null;
      const note=moving?.id===t.id?moving:t;
      const content=views.get(t.id)!.note;
      return <div key={note.id} className="page-text" style={{left:note.x*100+'%',top:note.y*100+'%',width:note.width*100+'%'}}
        tabIndex={disabled?-1:0} data-editor-scope="page-text" role="button" aria-label={'编辑文本 '+textTitle(note,texts)}
        aria-pressed={allSelected||selected===t.id} data-page-id={t.id}
        title="拖动对齐文本, 按住 Alt 暂停吸附, 双击编辑" onPointerDown={e=>start(e,t)}
        onDoubleClick={()=>edit(t.id)} onKeyDown={e=>{
          if(disabled||e.repeat||e.nativeEvent.isComposing||e.ctrlKey||e.metaKey)return;
          if(e.key==='Enter'){e.stopPropagation();edit(t.id);}
          if(e.key===' '){e.preventDefault();select(t.id);}
          if(e.key==='Escape')select();
          if(e.key==='Delete'&&selected===t.id)remove(t.id);
          if(e.key==='F2'){e.preventDefault();renameText(edit,t.id);}
        }}>
        <TextImage note={content} interactive={!disabled}/>
        <span className="page-text-resize" title="调整文本宽度" onPointerDown={e=>start(e,t,true)}><Icon name="resize" size={15}/></span>
      </div>;
    })}
  </div>;
}
