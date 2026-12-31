import {createContext,useContext,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode,type RefObject} from 'react';
import {Icon,type IconName} from './Icon';

const sectionsKey='projective3d.propertySections.v1';
const propertyKeys=[
  'section:basic','section:construction','section:style','section:material','section:label',
  'detail:definition','detail:list','detail:plucker','detail:generator-direction','detail:exact-scalar',
  'detail:exact-measure','detail:nonreal-root','detail:system','detail:weighted-equation','detail:exact-parameters',
  'detail:intersection','detail:side-squares','detail:triangle-weights','detail:world-parameters','detail:inputs',
  'detail:slider-range','detail:coordinate-comparison','detail:volume','detail:gram','detail:edges','detail:areas','detail:angles',
  'detail:dihedrals','detail:tri-area','detail:tri-edges','detail:tri-angles','detail:restriction','detail:parameter-domain','detail:plane-section','detail:equations',
  'detail:linear-table','detail:linear-profile','detail:algebraic',
  'detail:cut-vertices','detail:numeric-precision','detail:common-factors','detail:frame-coordinates',
  'detail:line-equations','detail:line-members','detail:cubic-directions','detail:differential-vectors',
  'detail:conjugate-events','detail:root-definitions'
] as const;
export type PropertyKey=typeof propertyKeys[number];
export function readPropertySections(raw:string|null):Record<string,boolean>{
  try{
    const data=JSON.parse(raw??'{}');
    if(data&&typeof data==='object'&&!Array.isArray(data))
      return Object.fromEntries(propertyKeys.filter(key=>typeof data[key]==='boolean').map(key=>[key,data[key]]));
  }catch{/* Use defaults for damaged preferences. */}
  return {};
}
const sections=(()=>{
  try{return readPropertySections(localStorage.getItem(sectionsKey));}catch{return {} as Record<string,boolean>;}
})();
const listeners=new Set<()=>void>();
function subscribe(notify:()=>void){
  listeners.add(notify);
  return ()=>{listeners.delete(notify);};
}
function rememberSection(key:string,open:boolean){
  if(sections[key]===open)return;
  sections[key]=open;
  try{localStorage.setItem(sectionsKey,JSON.stringify(sections));}catch{/* in-memory preferences still work */}
  for(const notify of listeners)notify();
}
export function usePropertyOpen(name:PropertyKey,fallback=false){
  const read=()=>sections[name]??fallback;
  return useSyncExternalStore(subscribe,read,read);
}
export function PropertyDetails({name,open=false,className,children}:{
  name:PropertyKey;open?:boolean;className?:string;children:ReactNode
}){
  const expanded=usePropertyOpen(name,open);
  return <details className={className} open={expanded} onToggle={e=>{
    if(e.target===e.currentTarget&&expanded!==e.currentTarget.open)rememberSection(name,e.currentTarget.open);
  }}>{children}</details>;
}

type Bookmarks={selection:string;pinned?:string};
export type PropertyTab=readonly [string,string,IconName];
export const basicTab=['basic','基础信息','info'] as const;
export const styleTab=['style','样式','palette'] as const;
export const materialTab=['material','材质','material'] as const;
const Memory=createContext<RefObject<Bookmarks>|null>(null);

// Keep navigation outside the keyed editors so each new selection gets
// fresh draft fields but inherits the last applicable section.
export function PropertyMemory({children}:{children:ReactNode}){
  const bookmarks=useRef<Bookmarks>({selection:'basic'});
  return <Memory value={bookmarks}>{children}</Memory>;
}

function revealBookmark(rail:HTMLElement){
  if(!rail.clientHeight||rail.scrollHeight<=rail.clientHeight)return;
  const button=rail.querySelector('button[aria-current]')?.getBoundingClientRect();
  if(!button)return;
  const box=rail.getBoundingClientRect();
  if(button.top<box.top)rail.scrollTop+=button.top-box.top;
  else if(button.bottom>box.bottom)rail.scrollTop+=button.bottom-box.bottom;
}

export function PropertyBookmarks({identity,tabs,pinned=false,className,children}:{
  identity:string;tabs:readonly PropertyTab[];pinned?:boolean;className?:string;children:ReactNode;
}){
  const local=useRef<Bookmarks>({selection:'basic'});
  const bookmarks=useContext(Memory)??local;
  const rail=useRef<HTMLElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const anchor=useRef<{part:HTMLElement;top:number}|null>(null);
  const [current,mark]=useState('basic');
  const slot=pinned?'pinned':'selection';
  const keys=tabs.map(([key])=>key).join(',');
  function align(box:HTMLElement,part:HTMLElement){
    box.scrollTop+=part.getBoundingClientRect().top-box.getBoundingClientRect().top-5;
    anchor.current={part,top:box.scrollTop};
  }
  function goTo(key:string,userTriggered=true){
    const box=scroll.current,part=box?.querySelector<HTMLElement>('#properties-'+key);
    if(!box||!part)return;
    if(userTriggered){
      const group=part.querySelector<HTMLDetailsElement>('details.property-group');
      if(group){group.open=true;rememberSection('section:'+key,true);}
      bookmarks.current[slot]=key;
    }
    if(key==='basic'){anchor.current=null;box.scrollTop=0;}
    else align(box,part);
    mark(key);
  }
  useLayoutEffect(()=>{
    const requested=bookmarks.current[slot]??bookmarks.current.selection;
    goTo(tabs.some(([key])=>key===requested)?requested:'basic',false);
    // Earlier sections may grow after a jump as fonts or inspection results arrive.
    // Keep the bookmark aligned only while the user has not moved the scroll box.
    const box=scroll.current!;
    const observer=new ResizeObserver(()=>{
      const target=anchor.current;
      if(target&&box.scrollTop===target.top)align(box,target.part);
    });
    for(const section of box.children)observer.observe(section,{box:'border-box'});
    return ()=>observer.disconnect();
  },[identity,slot,keys,bookmarks]);
  useLayoutEffect(()=>{revealBookmark(rail.current!);},[current,keys]);
  useLayoutEffect(()=>{
    const nav=rail.current!;
    const observer=new ResizeObserver(()=>revealBookmark(nav));
    observer.observe(nav);
    return ()=>observer.disconnect();
  },[]);
  function trackSection(){
    const box=scroll.current!;
    if(anchor.current?.top===box.scrollTop)return;
    anchor.current=null;
    const y=box.getBoundingClientRect().top+8;
    let visible='basic';
    for(const [key] of tabs){
      const part=box.querySelector<HTMLElement>('#properties-'+key);
      if(part&&part.getBoundingClientRect().top<=y)visible=key;
    }
    if(visible!==current){
      bookmarks.current[slot]=visible;
      mark(visible);
    }
  }
  return <div className="property-layout">
    <nav className="property-tabs" ref={rail} aria-label="属性栏目" onKeyDown={e=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
      e.preventDefault();
      const buttons=Array.from(e.currentTarget.querySelectorAll('button')),i=buttons.indexOf(e.target as HTMLButtonElement);
      const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowUp'?-1:1)+tabs.length)%tabs.length;
      buttons[next].focus({preventScroll:true});
      goTo(tabs[next][0]);
    }}>
      {tabs.map(([key,label,icon])=><button key={key} type="button" aria-current={key===current?'location':undefined}
        id={'tab-'+key} aria-controls={'properties-'+key} title={label} aria-label={label}
        onClick={()=>goTo(key)}><Icon name={icon} size={17}/></button>)}
    </nav>
    <div className={'property-scroll'+(className?' '+className:'')} ref={scroll} onScroll={trackSection}>
      {children}
    </div>
  </div>;
}
