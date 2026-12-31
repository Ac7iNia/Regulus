import {useEffect,useRef,useState,type PointerEvent} from 'react';
import type {PublicationInfo,Viewport} from '@projective3d/render';
import {loadFormulaFonts} from './formulaFonts';
import {composeFramingLabels,composeLabels,paintLabels} from './publishLabels';
import {paintPlaneFramingLabels,planeMarks,planeRaster,type PlaneSource} from './planePublication';
import type {LabelShifts} from './publicationLabelPlacement';
import {fitPlacement,insets,isPaper,maxZoom,minZoom,paperMetrics,paperSizes,printRequest,ratios,vectorFormat,type Framing,type Placement,type PrintOptions} from './publicationSettings';
import {dragPaperCrop,wheelZoom,zoomAt} from './publicationFramingMath';
import {Icon} from './Icon';

export function PublicationCrop({info,framing,paperCrop,change,vector}:{vector?:boolean;info:PublicationInfo;framing:Framing;paperCrop?:PrintOptions['paperCrop'];change(value:Framing):void}){
  const custom=typeof framing==='object',margins=insets(info,framing,paperCrop);
  const fits=([w,h]:readonly [number,number])=>w<=info.width&&h<=info.height;
  let preset=custom?'custom':framing;
  if(!custom&&!isPaper(framing)&&framing!=='full'&&!fits(ratios[framing]))preset='full';
  return <>
    <label>裁边<select aria-label="裁边" value={preset} onChange={e=>
      change(e.target.value==='custom'?margins:e.target.value as Exclude<Framing,object>)}>
      <option value="full">原构图</option>
      {Object.entries(ratios).map(([name,ratio])=><option key={name} disabled={!fits(ratio)}>{name}</option>)}
      {vector&&<optgroup label="纸张尺寸 (mm)">
        {Object.entries(paperSizes).map(([id,[w,h]])=><option key={id} value={id}>{id.split('-')[0]} {w>h?'横向':'纵向'} {w} × {h}</option>)}
      </optgroup>}
      <option value="custom">自定义</option>
    </select></label>
    {custom&&<div className="publication-crop" role="group" aria-label="裁边像素">
      {([['left','左','right'],['right','右','left'],['top','上','bottom'],['bottom','下','top']] as const).map(([key,label,opposite])=>{
        const max=(key==='left'||key==='right'?info.width:info.height)-margins[opposite]-1;
        return <label key={key}>{label}<input type="number" min={0} max={max} step={1} value={margins[key]}
          aria-label={label+'侧裁边像素'} onFocus={e=>e.target.select()}
          onChange={e=>change({...margins,[key]:Math.min(max,Math.max(0,Math.round(Number(e.target.value))))})}/></label>;
      })}
    </div>}
  </>;
}
type Props={
  view:Viewport|PlaneSource;info:PublicationInfo;settings:PrintOptions;revision:number;pose:number;split?:number;
  labelShifts?:LabelShifts;
  close(next?:PrintOptions):void;
};
type Drag={
  id:number;x:number;y:number;handle:string;width:number;height:number;
  placement:Placement;margins:ReturnType<typeof insets>;crop:ReturnType<typeof printRequest>['crop'];
};
const bounded=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));
const percent=(fraction:number)=>100*fraction+'%';
const identity={x:0,y:0,zoom:1};
function widthPreset(mm?:number){
  return mm===undefined?'auto':mm===85||mm===170?String(mm):'custom';
}

// Keep an uncommitted draft here. Only applying a crop invalidates the export
// job. The camera and publication preferences remain unchanged on cancel.
export function PublicationFraming({view,info,settings,pose,revision,close,split=0,labelShifts}:Props){
  const host=useRef<HTMLDivElement>(null),stage=useRef<HTMLDivElement>(null);
  const drag=useRef<Drag|null>(null);
  const [error,fail]=useState('');
  const [framing,setFraming]=useState(settings.framing);
  const [paperCrop,setPaperCrop]=useState(settings.paperCrop);
  const [offset,move]=useState(settings.placement??identity);
  const [preset,setPreset]=useState(()=>widthPreset(settings.paperWidthMm));
  const [custom,setCustom]=useState(()=>preset==='custom'?String(settings.paperWidthMm):'100');
  const {width,height}=info;
  const vector=vectorFormat(settings.format);
  const paper=vector&&isPaper(framing)?paperSizes[framing]:undefined;
  const mm=preset==='auto'?undefined:Number(preset==='custom'?custom:preset);
  const paperWidthMm=vector&&(mm===undefined||mm>=.01&&mm*72/25.4<=14400)?mm:settings.paperWidthMm;
  const {crop,scale}=printRequest({...settings,framing,paperCrop},info);
  const placement=fitPlacement(info,crop,offset);
  const {x,y,zoom}=placement;
  let sizeError='';
  let pageSize='';
  if(vector){
    if(!paper&&mm!==undefined&&!(mm>=.01))sizeError='页宽至少为 0.01 mm';
    else try{
      const actual=paperMetrics(crop,{...settings,framing,paperWidthMm:mm,placement},split);
      pageSize=[actual.pageWidthPt,actual.pageHeightPt].map(n=>Number((n*25.4/72).toFixed(2))).join(' × ')+' mm';
    }
    catch{sizeError='矢量页面尺寸或精度无效';}
  }
  const [frame,loaded]=useState<ReturnType<Viewport['capture']>|Awaited<ReturnType<typeof planeRaster>>>();
  // Repaint labels as their physical size changes. Moving the crop or
  // zooming must not start a new GPU capture or decode the sheet again.
  useEffect(()=>{
    const controller=new AbortController(),{signal}=controller;
    async function capture(){
      const options={...settings,scale:1};
      const raw='readPlane' in view?await planeRaster(view,options,signal):view.capture(options);
      if('labels' in raw&&raw.labels.length)await loadFormulaFonts();
      signal.throwIfAborted();
      loaded(raw);
    }
    loaded(undefined);
    void capture().catch(e=>{if(!signal.aborted)fail(e instanceof Error?e.message:'无法显示构图');});
    return ()=>controller.abort();
  },[view,info,settings,pose,revision]);
  useEffect(()=>{
    const el=host.current!;
    if(!frame){el.replaceChildren();return;}
    try{
      if(sizeError)return;
      const options={...settings,framing,paperWidthMm};
      if(!settings.labels&&!settings.idealMarkers&&!settings.multiplicityMarkers){el.replaceChildren(frame.canvas);fail('');return;}
      const canvas=el.querySelector('canvas')??document.createElement('canvas');
      canvas.width=frame.canvas.width;canvas.height=frame.canvas.height;
      const ctx=canvas.getContext('2d');
      if(!ctx)throw Error('无法显示构图');
      ctx.drawImage(frame.canvas,0,0);
      if('sheet' in frame){
        if(vector)paintPlaneFramingLabels(ctx,frame.sheet,options,crop,zoom,split,labelShifts);
        else paintLabels(ctx,planeMarks(frame.sheet.element,settings.fontSize,undefined,frame.sheet,settings,settings.planeStyles!==false),1,settings.fontSize,settings.halo);
      }else if(vector)composeFramingLabels({...frame,canvas},options,crop,zoom,split,labelShifts);
      else composeLabels({...frame,canvas},settings.fontSize,settings.halo);
      el.replaceChildren(canvas);
      fail('');
    }catch(e){fail(e instanceof Error?e.message:'无法显示构图');}
  },[frame,settings,framing,paperWidthMm,sizeError,crop.width,crop.height,zoom,split,vector,labelShifts]);

  useEffect(()=>{
    const el=stage.current!;
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();
      if(!e.deltaY||drag.current)return;
      const r=el.getBoundingClientRect();
      if(!r.width||!r.height)return;
      const factor=wheelZoom(e.deltaY,e.deltaMode);
      const cx=(e.clientX-r.left)/r.width,cy=(e.clientY-r.top)/r.height;
      move(previous=>zoomAt(info,crop,previous,previous.zoom*factor,cx,cy));
    };
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>el.removeEventListener('wheel',wheel);
  },[info,crop.left,crop.top,crop.width,crop.height]);

  function start(e:PointerEvent<HTMLDivElement>){
    if(e.button!==0||drag.current)return;
    const rect=e.currentTarget.getBoundingClientRect();
    e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,width:rect.width,height:rect.height,
      handle:(e.target as HTMLElement).dataset.handle??'',placement,crop,margins:insets(info,framing,paperCrop)};
  }
  function update(e:PointerEvent<HTMLDivElement>){
    const d=drag.current;
    if(!d||d.id!==e.pointerId)return;
    const dx=(e.clientX-d.x)/d.width,dy=(e.clientY-d.y)/d.height;
    if(!d.handle){
      move(fitPlacement(info,crop,{zoom:d.placement.zoom,x:d.placement.x+dx,y:d.placement.y+dy}));
      return;
    }
    if(paper){
      setPaperCrop(dragPaperCrop(info,paper,d.crop,d.handle,dx*width,dy*height));
      return;
    }
    const m={...d.margins};
    if(d.handle==='pan'){
      const u=bounded(Math.round(dx*width),-m.left,m.right),v=bounded(Math.round(dy*height),-m.top,m.bottom);
      setFraming({left:m.left+u,right:m.right-u,top:m.top+v,bottom:m.bottom-v});
      return;
    }
    if(d.handle.includes('w'))m.left=bounded(m.left+Math.round(dx*width),0,width-m.right-1);
    if(d.handle.includes('e'))m.right=bounded(m.right-Math.round(dx*width),0,width-m.left-1);
    if(d.handle.includes('n'))m.top=bounded(m.top+Math.round(dy*height),0,height-m.bottom-1);
    if(d.handle.includes('s'))m.bottom=bounded(m.bottom-Math.round(dy*height),0,height-m.top-1);
    setFraming(m);
  }
  return <div className="publication-body">
    <div className="publication-preview framing-preview">
      <div ref={stage} className="framing-stage" role="group" aria-label="裁剪区域" tabIndex={0}
        title="拖动图形, 滚轮缩放, 拖动边框控制点裁剪" data-transparent={settings.transparent||undefined}
        style={{width:'min(100cqw, '+100*width/height+'cqh)',aspectRatio:width+'/'+height}}
        onPointerDown={start} onPointerMove={update} onLostPointerCapture={()=>{drag.current=null;}}
        onKeyDown={e=>{
          const step=e.shiftKey?10:1;
          const dx=e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0;
          const dy=e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0;
          if(!dx&&!dy)return;
          e.preventDefault();e.stopPropagation();
          move(fitPlacement(info,crop,{zoom,x:x+dx/width,y:y+dy/height}));
        }}>
        <div ref={host} className="framing-source" style={{left:percent(x),top:percent(y),width:percent(zoom),height:percent(zoom)}}/>
        <div className="framing-mask" style={{left:percent(crop.left/width),top:percent(crop.top/height),
          width:percent(crop.width/width),height:percent(crop.height/height)}}>
          {(typeof framing==='object'||paper)&&<div className="framing-border" data-handle="pan" title="移动裁剪框"/>}
          {['n','s','w','e','nw','se','ne','sw'].map(h=><span key={h} data-handle={h}
            style={{left:h.includes('w')?0:h.includes('e')?'100%':'50%',top:h.includes('n')?0:h.includes('s')?'100%':'50%',cursor:h+'-resize'}}/>)}
        </div>
      </div>
    </div>
    <div className="publication-options framing-options">
      <div className="publication-scroll">
        <section className="publication-section">
          <h3>裁剪与缩放</h3>
          <PublicationCrop info={info} framing={framing} paperCrop={paperCrop} vector={vector}
            change={next=>{setFraming(next);setPaperCrop(undefined);}}/>
          <label>图形缩放 <output>{Math.round(100*zoom)}%</output></label>
          <input aria-label="图形缩放" type="range" min={minZoom*100} max={maxZoom*100} value={Math.round(100*zoom)}
            onChange={e=>move(zoomAt(info,crop,placement,Number(e.target.value)/100))}/>
        </section>
        {vector&&<section className="publication-section">
          <h3>页面尺寸</h3>
          <label>页宽<select aria-label="页宽" disabled={!!paper} value={paper?'paper':preset} onChange={e=>setPreset(e.target.value)}>
            {paper&&<option value="paper">{paper[0]} mm</option>}
            <option value="auto">原尺寸</option><option value="85">85 mm</option><option value="170">170 mm</option><option value="custom">自定义</option>
          </select></label>
          {!paper&&preset==='custom'&&<label>宽度 (mm)
            <input aria-label="宽度 (mm)" type="number" min={.01} step="any" value={custom}
              onFocus={e=>e.target.select()} onChange={e=>setCustom(e.target.value)}/></label>}
        </section>}
        <div className="publication-section">
          <button type="button" className="publication-adjust" onClick={()=>{
            move(identity);setPaperCrop(undefined);setFraming('full');setPreset('auto');setCustom('100');
          }}>
            <Icon name="refresh" size={16}/>重置构图
          </button>
          {(error||sizeError)&&<div role="alert">{error||sizeError}</div>}
        </div>
      </div>
      <footer>
        <output>{vector?pageSize:<>{crop.width*scale} × {crop.height*scale} px</>}</output>
        <button type="button" disabled={!!error||!!sizeError||!frame}
          onClick={()=>close({...settings,framing,paperCrop,paperWidthMm,placement:zoom===1&&!x&&!y?undefined:placement})}>
          <Icon name="check" size={16}/>应用构图
        </button>
        <button type="button" className="cancel-framing" onClick={()=>close()}>取消</button>
      </footer>
    </div>
  </div>;
}
