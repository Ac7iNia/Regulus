import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createViewport,type Viewport} from '@projective3d/render';
import type {CameraState,ConstructionDefinition as Definition,PowerPreference,ViewOptions,ViewportStatus} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {Formula} from './Formula';
import {MapObjectPicker} from './MapObjectPicker';
import {Icon} from './Icon';
import {labelContent} from './formulaMath';
import {isolateSnapshot} from './workspaceVisibility';
import {SliderTrack,type TickHandler} from './SliderPlayer';
import {ToolSelect} from './ToolSelect';
import {objectTypeName} from './objectTypes';
import type {ImagePair} from './projectiveActions';
import {gridSteps,type GridReply,type GridTask} from './projectiveGrid';

export type ComparisonProps={
  state:SessionState;names:ReadonlyMap<string,string>;power:PowerPreference;camera?:CameraState;
  options:ViewOptions;onTick:TickHandler;worker:Worker|null;
};

function inputsOf(map:string,pairs:readonly ImagePair[],defs:readonly Definition[]){
  const byId=new Map(defs.map(d=>[d.id,d]));
  const queue=[map,...pairs.map(p=>p.image.id)],seen=new Set<string>();
  for(const id of queue){
    if(seen.has(id))continue;
    seen.add(id);
    for(const input of byId.get(id)?.inputs??[])queue.push(input);
  }
  return defs.filter(d=>d.tool.name==='Slider'&&seen.has(d.id));
}

const sides=['original','image'] as const;
type Side=typeof sides[number];

export function MapComparison({map,pairs,state,names,power,camera,options,onTick,worker,chooseImages}:ComparisonProps&{map:string;pairs:ImagePair[];chooseImages():void}){
  const first=useRef<HTMLDivElement>(null),second=useRef<HTMLDivElement>(null);
  const panels=useRef<Partial<Record<Side,Viewport>>>({});
  const [linked,link]=useState(true),[focused,focus]=useState<string>();
  const pair=pairs.find(p=>p.image.id===focused);
  const [only,restrict]=useState(false),[labels,label]=useState(options.labels);
  const [driver,setDriver]=useState<string>();
  const [errors,report]=useState('');
  const [status,update]=useState<Partial<Record<Side,ViewportStatus>>>({});
  const drivers=useMemo(()=>inputsOf(map,pairs,state.definitions),[map,pairs,state.definitions]);
  const [grid,showGrid]=useState(true),[step,setStep]=useState(1);
  const [gridReason,notifyGrid]=useState<string>();
  const request=useRef(0),current=state.results.get(map);
  const world=current?.status==='valid'?current.value.projectiveMap?.world:undefined;
  const parameter=drivers.find(d=>d.id===driver)??drivers[0];
  const reading=parameter&&state.results.get(parameter.id);
  const value=reading?.status==='valid'?reading.value:undefined;
  const visible=useMemo(()=>only&&pair?[pair]:pairs,[only,pair,pairs]);
  const snapshot=useMemo(()=>{
    const restrictTo=(side:Side)=>isolateSnapshot(state.snapshot,new Set(visible.map(p=>p[side].id)),state.definitions);
    return {original:restrictTo('original'),image:restrictTo('image')};
  },[visible,state.snapshot,state.definitions]);
  const view=useMemo(()=>({...options,labels,axes:false,plane:false}),[options,labels]);
  const data=useRef({pairs,linked,snapshot,camera,view});
  useLayoutEffect(()=>{data.current={pairs,linked,snapshot,camera,view};});
  const last=useRef<Side>('original');
  const busy=useRef(false);
  function sync(side:Side){
    if(busy.current)return;
    last.current=side;
    const source=panels.current[side]?.cameraState(),target=panels.current[side==='image'?'original':'image'];
    if(!source||!target)return;
    busy.current=true;
    try{target.restoreCamera(source);}finally{busy.current=false;}
  }
  useEffect(()=>{
    let live=true;
    for(const side of sides){
      const host=(side==='original'?first:second).current!;
      const select=(id:string|null)=>focus(data.current.pairs.find(p=>p[side].id===id)?.image.id);
      const pane=createViewport(host,data.current.snapshot[side],s=>{if(live)update(prev=>({...prev,[side]:s}));},{
        select,toggle:select,locked:()=>true,mode:()=>'horizontal',labelContent,
        cameraChanged(){if(live&&!busy.current){last.current=side;if(data.current.linked)sync(side);}},
        begin(){},move(){},end(){},error:report
      },power);
      panels.current[side]=pane;
      pane.setOptions(data.current.view);
      if(data.current.camera)pane.restoreCamera(data.current.camera);
    }
    return ()=>{live=false;for(const p of Object.values(panels.current))p.dispose();panels.current={};};
  },[power]);
  useEffect(()=>{
    const revision=++request.current;
    if(!grid||!world||!worker){
      for(const side of sides)panels.current[side]?.setSpaceGrid?.();
      notifyGrid(grid&&world?'网格计算暂不可用':undefined);
      return;
    }
    // A private reply port keeps display data out of document evaluations.
    const {port1,port2}=new MessageChannel();
    port1.onmessage=({data}:MessageEvent<GridReply>)=>{
      if(data.revision!==request.current)return;
      for(const side of sides)panels.current[side]?.setSpaceGrid?.(data[side]);
      notifyGrid(data.reason);
      port1.close();
    };
    worker.postMessage({gridMatrix:world,revision,step,port:port2} satisfies GridTask,[port2]);
    return ()=>{port1.close();};
  },[world,step,grid,worker,power]);
  useEffect(()=>{if(linked)sync(last.current);},[linked]);
  useEffect(()=>{for(const p of Object.values(panels.current))p.setOptions(view);},[view]);
  useEffect(()=>{
    for(const side of sides){
      const p=panels.current[side];
      p?.setSnapshot(snapshot[side]);p?.setSelection(pair?.[side].id??null,'horizontal',false);
    }
  },[snapshot,pair]);
  function reset(){
    for(const p of Object.values(panels.current)){
      if(camera)p.restoreCamera(camera);else p.resetCamera();
    }
  }
  const title=(d:Definition)=>names.get(d.id)??d.name;
  function detail(d:Definition){
    const r=state.results.get(d.id);
    if(!r)return '计算中';
    if(r.status!=='valid')return r.reason;
    if(d.appearance?.visible===false)return '已隐藏';
    if(r.displayReason==='at-infinity'||r.displayReason==='only-at-infinity')return '无穷远';
    if(r.displayReason==='non-real')return '非实';
    return objectTypeName(d,r);
  }
  return <>
    <div className="map-compare-actions">
      <label><input type="checkbox" checked={linked} onChange={e=>link(e.target.checked)}/>联动视角</label>
      <label><input type="checkbox" checked={grid} onChange={e=>showGrid(e.target.checked)}/>空间网格</label>
      {grid&&<div className="map-field">间距<ToolSelect wheel label="网格间距" value={String(step)}
        options={gridSteps.map(x=>({value:String(x),label:String(x)}))} change={value=>setStep(Number(value))}/></div>}
      {pairs.length?<><label><input type="checkbox" checked={labels} onChange={e=>label(e.target.checked)}/>标签</label>
        <label><input type="checkbox" disabled={!pair} checked={only&&!!pair} onChange={e=>restrict(e.target.checked)}/>只看选中对</label>
      </>:<button type="button" onClick={chooseImages}>选择原像并求像</button>}
      <button type="button" onClick={reset}><Icon name="focus" size={15}/>恢复取景</button>
    </div>
    <div className="map-compare">
      {sides.map(side=>{
        const s=status[side],heading=side==='original'?'原像':'像';
        return <div className="map-viewport" key={side} aria-label={heading+'视图'}>
          <div ref={side==='original'?first:second} className="viewport"/>
          <strong>{heading}{pair&&<> | <Formula>{title(pair[side])}</Formula></>}</strong>
          {s?.state!=='ready'&&<div className="view-message">{s?.state==='error'?s.message:'正在绘制'}</div>}
        </div>;
      })}
      {!!pairs.length&&<div className="map-correspondences" role="group" aria-label="原像与像">
        {pairs.map(p=><button type="button" key={p.image.id} aria-pressed={p===pair} onClick={()=>focus(p===pair?undefined:p.image.id)}
          aria-label={title(p.original)+' 对应 '+title(p.image)} title={detail(p.original)+' → '+detail(p.image)}>
          <span><Formula>{title(p.original)}</Formula></span><Icon name="right" size={15}/><span><Formula>{title(p.image)}</Formula></span>
          <small>{detail(p.image)}</small>
        </button>)}
      </div>}
    </div>
    {gridReason&&<div role="status">{gridReason}</div>}
    {parameter&&value?.slider&&<div className="map-driver">
      <MapObjectPicker label="联动参数" value={parameter.id} choices={drivers} names={names} change={setDriver}/>
      <SliderTrack d={parameter} ticks={value.slider.ticks} onTick={onTick} disabled={false} label={'调整联动参数 '+title(parameter)}/>
      <output><Formula>{value.scalar?.exact??String(parameter.parameters.tick??0)}</Formula></output>
    </div>}
    {errors&&<div role="alert">{errors}</div>}
  </>;
}
