import {Fragment,useLayoutEffect,useRef,useState} from 'react';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {paragraphs} from './pageTextLayout';

type Row={line:string;paragraph:ReturnType<typeof paragraphs>[number]|null};
// Keep authored prose and code literal. Only explicit math runs are typeset.
const chapters=Object.entries(import.meta.glob<string>('../reference/*.md',{eager:true,query:'?raw',import:'default'}))
  .sort(([a],[b])=>a.localeCompare(b)).map(([path,source])=>{
    const [title,...body]=source.trim().split(/\r?\n/);
    const rows=body.join('\n').split(/^```[^\n]*$/m).flatMap<Row>((block,i)=>
      i%2?[{line:block.trim(),paragraph:null}]:paragraphs(block).filter(p=>p.spans.length)
        .map(p=>({line:p.spans.map(s=>s.content).join(''),paragraph:p})));
    return {path,title:title.replace(/^#\s+/,''),rows,search:source.toLowerCase()};
  });

function Chapter({chapter,query}:{chapter:typeof chapters[number];query:string}){
  const body=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const node=body.current!;
    node.scrollTop=0;
    if(query&&!chapter.title.toLowerCase().includes(query))
      node.querySelector('[data-hit]')?.scrollIntoView({block:'nearest'});
  },[chapter,query]);
  return <article ref={body}>
    <h2>{chapter.title}</h2>
    {chapter.rows.map(({line,paragraph},i)=>{
      const hit=query&&line.toLowerCase().includes(query)||undefined;
      if(!paragraph)return <pre data-hit={hit} key={i}><code>{line}</code></pre>;
      const Tag=paragraph.level?'h3':'p';
      return <Tag data-hit={hit} data-math={paragraph.display} key={i}>
        {paragraph.spans.map(({content,math,code,bold,italic},j)=>{
          const text=math?<Formula>{content}</Formula>:code?<code>{content}</code>:content;
          const styled=italic?<em>{text}</em>:text;
          return bold&&!paragraph.level?<strong key={j}>{styled}</strong>:<Fragment key={j}>{styled}</Fragment>;
        })}
      </Tag>;
    })}
  </article>;
}

export function ReferenceDialog({close}:{close():void}){
  const root=useRef<HTMLDialogElement>(null);
  const [input,search]=useState(''),[path,select]=useState('');
  const query=input.trim().toLowerCase();
  const matches=chapters.filter(c=>c.search.includes(query));
  const current=matches.find(c=>c.path===path)??matches[0];
  useLayoutEffect(()=>{const el=root.current!;el.showModal();return()=>el.close();},[]);
  return <dialog className="reference-docs" ref={root} aria-label="参考文档" aria-modal="true" onCancel={close}>
    <header>
      <strong>参考文档</strong>
      <input type="search" aria-label="搜索参考文档" placeholder="搜索章节或正文" value={input}
        onChange={e=>{search(e.target.value);select('');}}/>
      <button aria-label="关闭参考文档" onClick={close}><Icon name="close"/></button>
    </header>
    <nav aria-label="章节">
      {matches.map(c=><button key={c.path} aria-current={c===current?'page':undefined} onClick={()=>select(c.path)}>{c.title}</button>)}
    </nav>
    {current?<Chapter chapter={current} query={query}/>:<article role="status"><p>没有找到相关章节. 请缩短关键词再试.</p></article>}
  </dialog>;
}
