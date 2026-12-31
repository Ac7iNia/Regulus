import {useMemo,useRef,useState,type ComponentProps} from 'react';
import {DependencyGraph} from './DependencyCanvas';
import {EditorHeader} from './ViewHeader';
import {Icon} from './Icon';
import {dependencyMatches} from './objectBranches';
import './dependencyWindow.css';

type Props=Pick<ComponentProps<typeof DependencyGraph>,'definitions'|'names'|'results'|'selection'|'styles'|'locate'>;

export function DependencyWindow(props:Props){
  const {definitions,names,results,selection,locate}=props;
  const [search,setSearch]=useState<string|null>(null);
  const [focus,setFocus]=useState<{id:string}>();
  const searchButton=useRef<HTMLButtonElement>(null);
  const target=selection?.at(-1);
  const query=search?.trim();
  const matches=useMemo(()=>dependencyMatches(definitions,names,query,results),[definitions,names,query,results]);
  const index=focus?matches.indexOf(focus.id):-1;
  function visit(direction:1|-1){
    if(!matches.length||!locate)return;
    const next=index<0?(direction===1?0:matches.length-1):(index+direction+matches.length)%matches.length;
    const id=matches[next];
    setFocus({id});locate(id);
  }
  function closeSearch(){
    setSearch(null);
    searchButton.current?.focus();
  }
  return <div className="dependency-editor">
    <EditorHeader className="pane-title" fallback="依赖窗口">
      <button ref={searchButton} className="icon-button" aria-label="搜索依赖节点" title="搜索依赖节点"
        aria-expanded={search!==null} onClick={()=>search===null?setSearch(''):closeSearch()}><Icon name="search" size={16}/></button>
      <button className="icon-button" aria-label="定位选中节点" title="定位选中节点" disabled={!target}
        onClick={()=>target&&setFocus({id:target})}><Icon name="focus" size={16}/></button>
    </EditorHeader>
    {search!==null&&<div className="object-search" role="search" aria-label="依赖节点">
      <input autoFocus type="search" aria-label="查找依赖节点" placeholder="按名称或类型查找" value={search}
        onChange={e=>{setSearch(e.target.value);setFocus(undefined);}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==='Escape'){e.preventDefault();closeSearch();}
          if(['Enter','ArrowDown','ArrowUp'].includes(e.key)){
            e.preventDefault();visit(e.key==='ArrowUp'||e.shiftKey?-1:1);
          }
        }}/>
      {query&&<output>{!matches.length?'未找到':index<0?matches.length+' 项':(index+1)+' / '+matches.length}</output>}
      <button aria-label="上一个节点" title="上一个节点" disabled={!locate||!matches.length} onClick={()=>visit(-1)}><Icon name="up" size={16}/></button>
      <button aria-label="下一个节点" title="下一个节点" disabled={!locate||!matches.length} onClick={()=>visit(1)}><Icon name="down" size={16}/></button>
      <button aria-label="关闭节点搜索" onClick={closeSearch}><Icon name="close" size={16}/></button>
    </div>}
    <DependencyGraph {...props} focus={focus}/>
  </div>;
}
