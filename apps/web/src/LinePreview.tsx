import {useEffect,useState} from 'react';
import {strokeDashArray} from '@projective3d/contracts';
import {ColorField,LinePicker,RangeField} from './StyleControls';
import {Icon} from './Icon';
import {wheelSelect} from './wheelSelect';
import {guideDefaults,guideKey,readGuides,type Guides,type GuideStyle,type Role} from './lineGuideStyles';

export function useGuides(){
  const [guides,update]=useState(()=>{
    try{return readGuides(localStorage.getItem(guideKey));}catch{return guideDefaults;}
  });
  useEffect(()=>{
    try{localStorage.setItem(guideKey,JSON.stringify(guides));}catch{/* session only */}
  },[guides]);
  return {guides,update};
}
export function LinePreview({guides,update,roles}:{guides:Guides;update(g:Guides):void;roles:Partial<Record<Role,string>>}){
  const [choice,setRole]=useState<Role>('candidate');
  const keys=Object.keys(roles) as Role[];
  const role=roles[choice]?choice:keys[0],style=guides[role];
  const change=(patch:Partial<GuideStyle>)=>update({...guides,[role]:{...style,...patch}});
  return <div className="line-appearance style-controls">
    <div className="line-bar">
      <select ref={wheelSelect} aria-label="预览线类别" value={role} onChange={e=>setRole(e.target.value as Role)}>
        {keys.map(key=><option key={key} value={key}>{roles[key]}</option>)}
      </select>
      <svg width="74" height="16" aria-hidden="true"><path d="M5 8H69" stroke={style.color} strokeWidth={style.size*1.5}
        strokeLinecap="round" strokeDasharray={strokeDashArray(style.lineStyle,style.size)}/></svg>
      <button className="icon-button" type="button" title="恢复默认" aria-label="恢复默认" onClick={()=>change(guideDefaults[role])}>
        <Icon name="refresh" size={15}/>
      </button>
    </div>
    <ColorField key={role} name="预览线颜色" color={style.color} disabled={false} apply={color=>change({color})}/>
    <LinePicker name="预览线型" value={style.lineStyle} disabled={false} change={lineStyle=>change({lineStyle})}/>
    <RangeField label="线宽" name="预览线宽" min={.3} max={6} value={style.size} disabled={false} unit="×" apply={size=>change({size})}/>
  </div>;
}
