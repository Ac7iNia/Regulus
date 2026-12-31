import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {KeyboardEvent,RefObject} from 'react';
import type {MathDraft,MathInputHandle} from './MathInput';
import {commandCategories,commandChoices,commandExample,favoritesGroup,type Completion} from './commandCatalog';
import {activeCall,parameterHints,templateArgument} from './commandEditing';
import {Icon} from './Icon';

const commonLabels:Record<string,string>={
  Conjugate:'复共轭',Vector:'向量',Add:'加法',Subtract:'减法',Multiply:'乘法',Inverse:'求逆',Re:'实部',Im:'虚部',
  Distance:'距离',Center:'中心',Radical:'根面, 根轴或根心',Intersect:'求交',Conic:'圆锥曲线',Focus:'焦点',Vertex:'轴顶点',
  IntersectionPoint:'交点',IntersectionRoot:'孤立交点',Mirror:'对称',Invert:'反演',Rotate:'旋转',Metric:'度量',ChartTransition:'换图',
  Transform:'射影像',BaryMatrix:'重心坐标矩阵',WorldMatrix:'世界坐标矩阵',Coordinates:'标架坐标',LineFamily:'直线族'
};

function useVisibleOption(index:number,rows:readonly unknown[]|undefined){
  const list=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const box=list.current,row=box?.children[index] as HTMLElement|undefined;
    if(!row||!box)return;
    if(row.offsetTop<box.scrollTop)box.scrollTop=row.offsetTop;
    else if(row.offsetTop+row.offsetHeight>box.scrollTop+box.clientHeight)box.scrollTop=row.offsetTop+row.offsetHeight-box.clientHeight;
  },[index,rows]);
  return list;
}

type Props={
  input:RefObject<MathInputHandle|null>;catalog:readonly Completion[];value:string;
  favorites?:readonly MathDraft[];disabled?:boolean;program?:boolean;
  insert(item:Completion,replace:string,favorite?:MathDraft):void;
  recall?(up:boolean):boolean;
};
const noFavorites:readonly MathDraft[]=[];

// Only insertion and history belong to the editor. The menu, keyboard and
// signatures use the catalog supplied by that editor's execution scope.
export function useCommandCompletion({input,catalog,value,disabled,program,favorites,insert,recall}:Props){
  const id=useId(),[browse,setBrowse]=useState(false),[prefix,setPrefix]=useState('');
  const [group,setGroup]=useState('数值与符号'),[index,setIndex]=useState(0);
  const [variant,setVariant]=useState<number|null>(null);
  const [inGroups,setInGroups]=useState(true);
  const [before,setBefore]=useState(''),[focus,setFocus]=useState(false);
  const groups=useMemo(()=>commandCategories(catalog,!!favorites),[catalog,!!favorites]);
  const category=groups.includes(group)?group:groups[favorites?1:0]??favoritesGroup;
  const entries=useMemo(()=>commandChoices(catalog,browse?category:undefined,prefix,favorites??noFavorites),[browse,category,catalog,prefix,favorites]);
  const open=(browse||entries.length>0)&&!disabled,active=Math.min(index,entries.length-1);
  const options=entries[active]?.options;
  const split=entries.some(row=>row.options.length>1);
  const nested=!!options&&options.length>1&&variant!==null;
  const selectingGroup=browse&&inGroups&&!nested;
  const selected=nested?Math.min(variant,options.length-1):0;
  const list=useVisibleOption(active,entries),submenu=useVisibleOption(selected,options);
  const call=useMemo(()=>focus&&!open&&!program&&before?activeCall(before):undefined,[before,focus,open,program]);
  const hints=useMemo(()=>parameterHints(catalog,call),[catalog,call]);
  function highlight(i:number){setIndex(i);setVariant(null);}
  function close(){setBrowse(false);setInGroups(true);setPrefix('');highlight(0);}
  function caret(){
    const text=input.current?.beforeCursor()??'';
    setBefore(text.slice(text.lastIndexOf('\n')+1));
  }

  function choose(item:Completion){
    const word=input.current?.prefix()??'';
    // MathLive may update synchronously before its input event has reached
    // React. A suggestion must still match the live caret when accepted.
    if(!browse&&word!==prefix){close();caret();return;}
    const replace=item.template.toLowerCase().startsWith(word.toLowerCase())||!browse&&word===prefix?word:'';
    const favorite=item.group===favoritesGroup?favorites?.[entries.findIndex(row=>row.options[0]===item)]:undefined;
    const start=(input.current?.beforeCursor()?.length??0)-replace.length;
    insert(item,replace,favorite);
    if(!program&&!favorite&&input.current?.getDraft().format==='text'){
      const arg=templateArgument(item.template,item.template.indexOf('('),true);
      if(arg)input.current.mark(start+arg.start,arg.length);
    }
    close();caret();
  }
  function changeGroup(name:string){setGroup(name);highlight(0);if(list.current)list.current.scrollTop=0;}
  function showFavorites(){close();changeGroup(favoritesGroup);setBrowse(true);}
  function typing(){
    caret();setBrowse(false);highlight(0);
    const word=input.current?.prefix()??'';
    // Keep Tab available to advance after typing a single argument symbol.
    const advance=word.length===1&&input.current?.getValue()[input.current.beforeCursor()?.length??0]===',';
    setPrefix(advance?'':word);
  }
  function clear(){close();setBefore('');}
  function toggle(){close();setBrowse(!browse);}
  useEffect(()=>{if((!value&&!browse)||disabled)close();},[disabled,value,browse]);
  function key(e:KeyboardEvent){
    if((e.target as HTMLElement).closest('.program-floating'))return;
    if(e.defaultPrevented||disabled||e.nativeEvent.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const stale=open&&!browse&&e.key==='Tab'&&input.current?.prefix()!==prefix;
    if(stale)close();
    if(!open||stale){
      if(e.key==='Escape'&&hints.length)setBefore('');
      else if(!program&&e.key==='Tab'&&(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement)){
        if(recall&&!call)return;
        const next=templateArgument(e.target.value,e.target.selectionEnd??0);
        if(!next)return;
        input.current?.mark(next.start,next.length);caret();
      }else if(program||!['ArrowUp','ArrowDown'].includes(e.key)||!(e.target as HTMLElement).matches('input,math-field')||!recall?.(e.key==='ArrowUp'))return;
    }else if(nested&&(e.key==='ArrowLeft'||e.key==='Escape')){setVariant(null);setInGroups(false);}
    else if(e.key==='Escape')close();
    else if(e.key==='Tab'&&options)choose(options[selected]);
    else if(selectingGroup&&(e.key==='ArrowUp'||e.key==='ArrowDown')){
      const delta=e.key==='ArrowUp'?-1:1;
      changeGroup(groups[(groups.indexOf(category)+groups.length+delta)%groups.length]);
    }else if(selectingGroup&&(e.key==='ArrowRight'||e.key==='Enter')){
      if(options)setInGroups(false);
    }else if(browse&&e.key==='ArrowLeft')setInGroups(true);
    else if(e.key==='ArrowRight'&&(browse||options?.length>1)){
      if(options?.length>1)setVariant(selected);
    }else if(browse&&e.key==='Enter'&&options){
      if(!nested&&options.length>1)setVariant(0);
      else choose(options[selected]);
    }
    else if((e.key==='ArrowUp'||e.key==='ArrowDown')&&options){
      const delta=e.key==='ArrowUp'?-1:1;
      if(nested)setVariant((selected+options.length+delta)%options.length);
      else highlight((active+entries.length+delta)%entries.length);
    }else{
      if(['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key))close();
      return;
    }
    e.stopPropagation();e.preventDefault();
  }

  const popup=!open&&!hints.length?null:<>
    {call&&hints.length>0&&<div className="command-popup command-hints" role="status" aria-label="参数提示">
      {hints.map(({label,parameters,active},i)=><div key={i}><span>{label}</span><code>{call.name}({parameters.map((p,j)=>
        <span key={j}>{j>0?', ':''}{j===active?<strong>{p}</strong>:p}</span>)})</code></div>)}
    </div>}
    {open&&<div className="command-popup command-menu" data-split={split||undefined} data-nested={nested||undefined}
      data-level={selectingGroup?'group':nested?'overload':'command'} onMouseDown={e=>e.preventDefault()}>
      <div className="command-head">
        <strong>{browse?'命令导航':'命令联想'}</strong>
        <span>{selectingGroup?'↑ ↓ 分类':nested?'↑ ↓ 用法':'↑ ↓ 命令'}
          {(nested||browse&&!selectingGroup)&&' | ← 返回'}
          {selectingGroup&&options?' | → 命令':!nested&&options?.length>1?' | → 切换用法':''}
          {options&&' | Tab 插入'}</span>
      </div>
      <div className="command-choices">
        {browse&&<div className="command-categories" role="group" aria-label="命令类别">
          {groups.map(g=><button key={g} type="button" aria-pressed={g===category} onClick={()=>{changeGroup(g);setInGroups(false);}}
            ref={el=>{if(el&&g===category)el.scrollIntoView({block:'nearest'});}}>{g}</button>)}
        </div>}
        <div className="command-list" ref={list} role="listbox" aria-label={browse?'命令模板':'命令联想'} id={id} aria-activedescendant={active>=0?id+'-'+active:undefined}>
          {!entries.length&&<div className="command-empty">暂无收藏公式</div>}
          {entries.map(({name,options},i)=>{
            const item=options[0],multiple=options.length>1;
            const label=multiple?commonLabels[name]??item.label.replace(/^全部/,'').split('(')[0]:item.label;
            return <button type="button" tabIndex={-1} key={i} role="option" id={id+'-'+i} aria-selected={i===active}
              aria-haspopup={multiple?'listbox':undefined} aria-controls={multiple&&i===active?id+'-options':undefined}
              onPointerMove={()=>{setInGroups(false);if(i!==active||nested)highlight(i);}}
              onClick={()=>{if(multiple){setIndex(i);setVariant(0);}else choose(item);}}>
              <code>{split?name:commandExample(item)}</code><span>{label}</span>{multiple&&<Icon name="right" size={14}/>}
            </button>;
          })}
        </div>
        {split&&options&&<div className="command-list command-options" ref={submenu} role="listbox"
          aria-label={options.length>1?'命令重载':'命令示例'} id={id+'-options'} aria-activedescendant={id+'-option-'+selected}>
          {options.map((item,i)=><button type="button" tabIndex={-1} key={i} role="option" id={id+'-option-'+i} aria-selected={i===selected}
            onPointerMove={()=>{if(options.length>1&&i!==variant)setVariant(i);}}
            onClick={()=>choose(item)}><code>{commandExample(item)}</code><span>{item.label}</span></button>)}
        </div>}
      </div>
      <div role="status" className="command-announcement">
        {browse&&category} {options?commandExample(options[selected])+' '+options[selected].label:'暂无收藏公式'}
      </div>
    </div>}
  </>;
  return {open,id,browse,toggle,showFavorites,key,clear,close,typing,caret,setFocus,popup};
}
