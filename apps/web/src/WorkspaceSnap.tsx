import {Icon} from './Icon';
import {ConstructionMode,type ModeControls} from './ConstructionMode';
import {useLayoutEffect,useRef,type ReactNode} from 'react';

export const PROMPT_SIDE_MARGIN=6;
export const PROMPT_HYSTERESIS_PX=24;

export interface PromptRect{
  readonly left:number;
  readonly right:number;
  readonly width:number;
  readonly height:number;
}

export interface PromptPlacementInput{
  readonly header:PromptRect;
  readonly controls:readonly PromptRect[];
  readonly requiredWidth:number;
  readonly singleLineHeight:number;
  readonly currentlyBelow:boolean;
  readonly margin?:number;
  readonly hysteresis?:number;
}

export function availableHeaderCenterWidth(header:PromptRect,controls:readonly PromptRect[],margin=PROMPT_SIDE_MARGIN):number{
  const centerX=header.left+header.width/2;
  let leftBound=header.left,rightBound=header.right;
  for(const r of controls){
    if(r.width<=0||r.height<=0)continue;
    if(r.left<=centerX&&r.right>=centerX)return 0;
    if(r.right<=centerX)leftBound=Math.max(leftBound,r.right);
    else if(r.left>=centerX)rightBound=Math.min(rightBound,r.left);
  }
  const leftSpace=Math.max(0,centerX-leftBound-margin);
  const rightSpace=Math.max(0,rightBound-centerX-margin);
  return Math.max(0,2*Math.min(leftSpace,rightSpace));
}

export function resolvePromptBelow({
  header,controls,requiredWidth,singleLineHeight,currentlyBelow,
  margin=PROMPT_SIDE_MARGIN,hysteresis=PROMPT_HYSTERESIS_PX
}:PromptPlacementInput):boolean{
  if(header.width<=0||header.height<=0)return false;
  if(singleLineHeight>header.height)return true;
  const available=availableHeaderCenterWidth(header,controls,margin);
  return currentlyBelow?available<requiredWidth+hysteresis:available<requiredWidth;
}

function visibleHeaderControls(header:HTMLElement,bar:HTMLElement):HTMLElement[]{
  return Array.from(header.children).filter(
    (el):el is HTMLElement=>el!==bar&&el instanceof HTMLElement&&!el.hidden&&!el.classList.contains('pane-space')
  );
}

// Leave the view title and camera controls in place. A long instruction or
// a split viewport can use a second row without resizing the actual canvas.
export function DrawingPrompt({children,toolKey,onKeyDown}:{children:ReactNode;toolKey?:string;onKeyDown?:React.KeyboardEventHandler<HTMLDivElement>}){
  const ref=useRef<HTMLDivElement>(null);
  const belowRef=useRef(false);
  const toolRef=useRef(toolKey);
  useLayoutEffect(()=>{
    const bar=ref.current!,header=bar.parentElement!;
    const panel=header.closest<HTMLElement>('.viewport-panel')??header.parentElement!;
    if(toolRef.current!==toolKey){
      toolRef.current=toolKey;
      belowRef.current=false;
    }
    let lastClearance='';
    let placing=false;
    const observed=new Set<Element>();
    const syncObserved=(observer:ResizeObserver,controls:readonly HTMLElement[])=>{
      const wanted=new Set<Element>([bar,header,...controls]);
      for(const el of observed){
        if(!wanted.has(el)){observer.unobserve(el);observed.delete(el);}
      }
      for(const el of wanted){
        if(!observed.has(el)){observer.observe(el);observed.add(el);}
      }
    };
    const place=()=>{
      if(placing)return;
      placing=true;
      try{
        const controls=visibleHeaderControls(header,bar);
        syncObserved(resizeObserver,controls);
        const headerRect=header.getBoundingClientRect();
        const controlRects=controls.map(el=>el.getBoundingClientRect());
        bar.setAttribute('data-measuring','');
        const measured=bar.getBoundingClientRect();
        bar.removeAttribute('data-measuring');
        const below=resolvePromptBelow({
          header:headerRect,
          controls:controlRects,
          requiredWidth:measured.width,
          singleLineHeight:measured.height,
          currentlyBelow:belowRef.current,
        });
        belowRef.current=below;
        if(bar.hasAttribute('data-below')!==below)bar.toggleAttribute('data-below',below);
        const clearance=below?bar.offsetHeight+PROMPT_SIDE_MARGIN+'px':'0px';
        if(clearance!==lastClearance){
          lastClearance=clearance;
          panel.style.setProperty('--prompt-clearance',clearance);
        }
      }finally{
        placing=false;
      }
    };
    const resizeObserver=new ResizeObserver(place);
    const mutationObserver=new MutationObserver(place);
    mutationObserver.observe(header,{childList:true});
    mutationObserver.observe(bar,{childList:true,subtree:true,characterData:true});
    place();
    return ()=>{
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      panel.style.removeProperty('--prompt-clearance');
    };
  },[toolKey]);
  return <div className="tool-prompt" ref={ref} onKeyDown={onKeyDown} onPointerDown={e=>e.stopPropagation()}>{children}</div>;
}

export type DraftControls=ModeControls&{snapTitle?:string;helpers?:boolean;toggleHelpers?():void;enabled?:boolean;toggle():void;back?():void;finish?():void;linked?:boolean;link?():void;
  unnamed?:boolean;toggleUnnamed?():void;
  intersectSheet?():void;adoptSelection?():void;
  finishTitle?:string;
  family?:{star:boolean;switchMode():void;field():void}};
export function UnnamedButton({unnamed,toggleUnnamed}:Pick<DraftControls,'unnamed'|'toggleUnnamed'>){
  return toggleUnnamed?<button type="button" className="snap-toggle icon-button" aria-label="不命名模式" aria-pressed={!!unnamed}
    title="不命名模式" onClick={toggleUnnamed}><Icon name="untag" size={17}/></button>:null;
}
export function WorkspaceDraftControls({enabled,toggle,snapTitle,helpers,toggleHelpers,back,finish,finishTitle,linked,link,family,intersectSheet,adoptSelection,unnamed,toggleUnnamed,...mode}:DraftControls){
  return <>
    {adoptSelection&&<button type="button" onClick={adoptSelection} title="将所选对象作为作图输入">采用所选</button>}
    {intersectSheet&&<button type="button" onClick={intersectSheet} aria-label="与当前平面求交" title="与当前平面求交">当前平面</button>}
    {family&&<>
      <button type="button" onClick={family.switchMode}>{family.star?'直线束':'点星'}</button>
      <button type="button" onClick={family.field} title="取当前平面中的所有直线">平面线场</button>
    </>}
    {mode.mode&&mode.modes.length>1&&<ConstructionMode {...mode}/>}
    <UnnamedButton unnamed={unnamed} toggleUnnamed={toggleUnnamed}/>
    {linked!==undefined&&link&&<button className="snap-toggle" aria-label="跨视图选取" aria-pressed={linked}
      title={linked?'恢复各视图的作图工具':'在其他视图继续选取输入'} onClick={link}><Icon name="link" size={17}/></button>}
    {enabled!==undefined&&<WorkspaceSnap enabled={enabled} toggle={toggle} title={snapTitle}/>}
    {enabled!==undefined&&toggleHelpers&&<button className="snap-toggle" aria-label="临时辅助线" aria-pressed={helpers}
      title="临时辅助线 (轴向、平行、垂直及中垂线)" onClick={toggleHelpers}>
      <Icon name="snapHelpers" size={17}/>
    </button>}
    {back&&<button aria-label="重选上一步" title="重选上一步 (Backspace)" onClick={back}><Icon name="undo" size={17}/></button>}
    {finish&&<button aria-label="完成" title={finishTitle??'完成多边形'} onClick={finish}><Icon name="check" size={17}/></button>}
  </>;
}

export function WorkspaceSnap({enabled,toggle,title}:{enabled:boolean;toggle():void;title?:string}){
  return <button className="snap-toggle" aria-label="作图捕捉" aria-pressed={enabled}
    title={title??(enabled?'捕捉交点, 垂足, 中点, 中心, 焦点和轴顶点. 在点工具中按住 Ctrl 或 ⌘ 选七点, 可预览 Cayley 第八点. 用直线工具捕捉准线. 按住 Alt 临时关闭.':'开启作图捕捉')} onClick={toggle}>
    <Icon name={enabled?'snap':'snapOff'} size={17}/>
  </button>;
}
