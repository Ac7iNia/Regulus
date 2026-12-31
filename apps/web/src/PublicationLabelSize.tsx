import {useId,useState} from 'react';
import {fontSizes,maxLabelPt,minLabelPt,texSizes,validLabelPt,type PrintOptions} from './publicationSettings';
import {paperLabelSizes} from './paperLabelSizes';
import './publicationLabelSize.css';

export const initialFigure={mm:'85',target:'10'};
type Props={sheet?:boolean;figure?:typeof initialFigure;setFigure?(next:typeof initialFigure):void;options:PrintOptions;vector:boolean;pageWidthPt?:number;styleUnit?:number;change(next:PrintOptions):void;
  draft?:string;setDraft(next?:string):void};

function display(value:number|undefined,unit='pt'){
  if(value===undefined||!Number.isFinite(value)||value<=0)return '-';
  return Number(value<.001?value.toPrecision(3):value.toFixed(3))+' '+unit;
}

function InsertSize({options,pageWidthPt,styleUnit,figure=initialFigure,setFigure,apply}:Omit<Props,'vector'|'change'|'draft'|'setDraft'>&{apply(pt:number):void}){
  const {mm,target}=figure;
  const {pageMm,exportPt,estimated,required,canApply,error}=paperLabelSizes(pageWidthPt,Number(mm),Number(target),options,styleUnit);
  const applied=canApply&&options.labelSizePt===required;
  return <details className="paper-label-size">
    <summary>论文插图字号换算</summary>
    <div className="paper-label-fields">
      <div>导出页宽<output>{display(pageMm,'mm')}</output></div>
      <div>当前导出字号<output>{display(exportPt)}</output></div>
      <label>论文插图宽 (mm)<input type="number" aria-label="论文插图宽度" min={.1} step="any"
        value={mm} onFocus={e=>e.target.select()} onChange={e=>setFigure?.({...figure,mm:e.target.value})}/></label>
      <div className="insert-estimate">预计论文字号<output>{display(estimated)}</output></div>
      <label>目标字号 (TeX pt)<input type="number" aria-label="目标论文字号" min="0" step="any"
        value={target} onFocus={e=>e.target.select()} onChange={e=>setFigure?.({...figure,target:e.target.value})}/></label>
      <div className="export-required">所需导出字号<output>{display(required)}</output></div>
      {error&&<span role="status">{error}</span>}
      <button type="button" aria-label="应用导出字号" disabled={!canApply||applied}
        onClick={()=>{if(validLabelPt(required))apply(required);}}>
        {applied?'已应用':options.labelSizePt===undefined?'应用固定字号':'应用导出字号'}
      </button>
    </div>
  </details>;
}

export function PublicationLabelSize({options,sheet,vector,pageWidthPt,styleUnit,figure,setFigure,change,draft,setDraft}:Props){
  const pt=options.labelSizePt;
  const follow=sheet&&options.planeStyles!==false;
  const [custom,setCustom]=useState(false);
  const errorId=useId(),invalid=draft!==undefined&&!validLabelPt(Number(draft));
  const preset=pt===undefined?'style':draft!==undefined||custom||!texSizes.includes(pt)?'custom':String(pt);
  return <>
    {vector&&<label>导出字号<select aria-label="标签字号" value={preset}
      onChange={e=>{
        const value=e.target.value;
        setCustom(value==='custom');
        setDraft(undefined);
        change({...options,labelSizePt:value==='style'?undefined:value==='custom'?pt??10:Number(value)});
      }}>
      <optgroup label="固定字号 (TeX pt)">
        {texSizes.map(n=><option key={n} value={n}>{n} pt</option>)}
        <option value="custom">自定义 pt</option>
      </optgroup>
      <option value="style">跟随样式</option>
    </select></label>}
    {vector&&pt!==undefined?<>
      {preset==='custom'&&<label>字号 (TeX pt)
        <input aria-label="自定义标签字号" type="number" style={{width:'7em'}} min={minLabelPt} max={maxLabelPt}
          step="any" value={draft??Number(pt.toFixed(6))} onFocus={e=>e.target.select()}
          aria-invalid={invalid||undefined} aria-describedby={invalid?errorId:undefined}
          onChange={e=>setDraft(e.target.value)}
          onBlur={()=>{if(draft!==undefined&&!invalid){change(options);setDraft();}}}
          onKeyDown={e=>{
            if(e.key==='Enter'){e.preventDefault();if(!invalid)e.currentTarget.blur();}
            if(e.key==='Escape'&&draft!==undefined){e.preventDefault();e.stopPropagation();setDraft();}
          }}/>
      </label>}
      {invalid&&<span id={errorId} role="alert">字号须在 {minLabelPt} 至 {maxLabelPt} TeX pt 之间</span>}
    </>:<label>字号<select aria-label="像素字号" value={follow?'plane':options.fontSize}
      onChange={e=>change(e.target.value==='plane'?{...options,planeStyles:true}:
        {...options,...sheet&&{planeStyles:false},fontSize:Number(e.target.value)})}>
      {sheet&&<option value="plane">跟随平面标签</option>}
      {fontSizes.map(n=><option key={n} value={n}>{n} px</option>)}
    </select></label>}
    {vector&&<InsertSize figure={figure} setFigure={setFigure} pageWidthPt={pageWidthPt} styleUnit={follow&&pt===undefined?undefined:styleUnit} options={options} apply={labelSizePt=>{
      setDraft(undefined);
      setCustom(false);
      change({...options,labelSizePt});
    }}/>}
  </>;
}
