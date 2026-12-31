import {memo,useId,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import type {LabelPreview,LabelShifts} from './vectorLabelLayout';
import {limitLabelShift} from './publicationLabelPlacement';

type Image={width:number;height:number;url:string;previewUrl?:string;labelProof?:LabelPreview};
type Label=LabelPreview['labels'][number];
type Drag={label:Label;id:number;x:number;y:number;before:LabelShifts;inv:DOMMatrix};
const zero=[0,0] as const;
const Lettering=memo(function Lettering({label}:{label:Label}){
  const prefix=useId();
  return <g pointerEvents="none" strokeLinecap="round" strokeLinejoin="round">
    {label.paths.map(({d,color,width,opacity,clip},i)=><g key={i}>
      {clip&&<clipPath id={prefix+i}><path d={clip}/></clipPath>}
      <path d={d} opacity={opacity} stroke={width?color:undefined} strokeWidth={width}
        fill={width?'none':color} clipPath={clip?'url(#'+prefix+i+')':undefined}/>
    </g>)}
  </g>;
});

export function PublicationLabelEditor({image,error,initial,lighting,transparent,close}:{
  image?:Image;error?:string;initial?:LabelShifts;lighting:boolean;transparent:boolean;close(shifts?:LabelShifts):void;
}){
  const host=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null),drag=useRef<Drag|undefined>(undefined);
  const [shifts,change]=useState<LabelShifts>(initial??{}),[selected,select]=useState<string>();
  const [size,fit]=useState({width:0,height:0}),clipId=useId(),proof=image?.labelProof;
  const {width:w=1,height:h=1}=image??{};
  const scale=Math.min(size.width/w,size.height/h);
  const [l,t,r,b]=proof?.clip??[0,0,0,0];
  useLayoutEffect(()=>{
    const node=host.current!;
    const update=()=>fit({width:node.clientWidth,height:node.clientHeight});
    const resize=new ResizeObserver(update);
    update();resize.observe(node);
    return ()=>resize.disconnect();
  },[]);
  function cancelDrag(){
    if(drag.current)change(drag.current.before);
    drag.current=undefined;
  }
  useLayoutEffect(()=>{
    function onKey(e:KeyboardEvent){
      if(e.key!=='Escape')return;
      e.preventDefault();e.stopPropagation();
      if(drag.current)cancelDrag();else close();
    }
    document.addEventListener('keydown',onKey,true);
    return ()=>document.removeEventListener('keydown',onKey,true);
  },[close]);
  function start(e:PointerEvent,label:Label){
    const node=svg.current,ctm=node?.getScreenCTM();
    if(!node||!ctm||drag.current||e.button!==0)return;
    e.preventDefault();select(label.key);
    node.setPointerCapture(e.pointerId);
    drag.current={label,id:e.pointerId,x:e.clientX,y:e.clientY,before:shifts,inv:ctm.inverse()};
  }
  function move(e:PointerEvent,end=false){
    const g=drag.current;
    if(!g||g.id!==e.pointerId||!proof)return;
    const {x,y}=new DOMPoint(e.clientX-g.x,e.clientY-g.y,0,0).matrixTransform(g.inv);
    const {key,bounds}=g.label,[dx,dy]=g.before[key]??zero;
    change(x||y?{...g.before,[key]:limitLabelShift(bounds,proof.clip,dx+x,dy+y)}:g.before);
    if(end)drag.current=undefined;
  }
  function reset(key:string){
    change(old=>{const next={...old};delete next[key];return next;});
  }
  const active=proof?.labels.find(label=>label.key===selected);
  const moved=proof?.labels.filter(label=>shifts[label.key])??[];
  return <div className="publication-body">
    <div className="publication-preview publication-move" ref={host} data-transparent={transparent||undefined}>
      {!image||!proof||!scale?<div role={error?'alert':'status'}>{error??'正在绘制'}</div>:
        <div className="publication-move-page" style={{width:w*scale,height:h*scale}}>
          {/* Keep Chromium's PDF at 100%, then scale its physical page with
              the overlay. The viewer centres horizontally with a 3px top shadow. */}
          {lighting?<iframe title="标签排版光照底图" tabIndex={-1} src={image.url+'#toolbar=0&navpanes=0&zoom=100'}
            style={{width:w*4/3+16,height:h*4/3+16,transform:'scale('+scale*.75+') translate(-8px,-3px)'}}/>:
            <img alt="" draggable={false} src={image.previewUrl??image.url}/>}
          <svg ref={svg} aria-label="移动标签预览" viewBox={'0 0 '+w+' '+h} onPointerMove={e=>move(e)}
            onPointerUp={e=>move(e,true)} onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
            <clipPath id={clipId}><rect x={l} y={t} width={Math.max(0,r-l)} height={Math.max(0,b-t)}/></clipPath>
            {(l>0||t>0||r<w||b<h)&&<rect aria-label="标签可移动范围" x={l} y={t} width={Math.max(0,r-l)} height={Math.max(0,b-t)}
              fill="none" stroke="var(--accent)" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
            <g clipPath={'url(#'+clipId+')'}>{proof.labels.map(label=>{
              const {key,bounds:[x,y,right,bottom]}=label,[dx,dy]=shifts[key]??zero;
              const pad=3/Math.max(scale,.01);
              return <g key={key} transform={'translate('+dx+' '+dy+')'} data-export-label={label.name}
                data-selected={key===selected||undefined} onPointerDown={e=>start(e,label)}>
                <Lettering label={label}/>
                <rect x={x-pad} y={y-pad} width={right-x+2*pad} height={bottom-y+2*pad}
                  fill="transparent" vectorEffect="non-scaling-stroke"/>
              </g>;
            })}</g>
          </svg>
        </div>}
    </div>
    <div className="publication-options">
      <div className="publication-scroll">
        <section className="publication-section">
          <h3>移动标签</h3>
          {proof&&!proof.labels.length&&<div role="status">没有可移动的标签</div>}
          {moved.length>0&&<label>已移动标签<select aria-label="已移动标签" value={active&&shifts[active.key]?active.key:''}
            onChange={e=>select(e.target.value)}>
            <option value="" disabled>选择标签</option>
            {moved.map(({key,name,bounds:[x,y,right,bottom]})=>{
              const [dx,dy]=shifts[key];
              const outside=right+dx<=l||bottom+dy<=t||x+dx>=r||y+dy>=b;
              return <option key={key} value={key}>{name}{outside?' (范围外)':''}</option>;
            })}
          </select></label>}
          <button type="button" disabled={!active||!shifts[active.key]} onClick={()=>active&&reset(active.key)}>复位所选标签</button>
          <button type="button" disabled={!Object.keys(shifts).length} onClick={()=>change({})}>复位全部标签</button>
        </section>
      </div>
      <footer>
        <button type="button" className="cancel-framing" onClick={()=>close()}>取消</button>
        <button type="button" className="accent" disabled={!proof} onClick={()=>close(shifts)}>应用标签位置</button>
      </footer>
    </div>
  </div>;
}
