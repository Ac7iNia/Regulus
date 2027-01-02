import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {gridStep} from '@projective3d/render';
import type {SessionState} from '@projective3d/document';
import type {ConstructionDefinition as Def,ViewOptions} from '@projective3d/contracts';
import {Icon} from './Icon';
import {ViewHeader} from './ViewHeader';
import {InfinityToolbar} from './InfinityToolbar';
import {PlaneGrid} from './planePresentation';
import {planeFrame,type XY} from './planeGeometry';
import {planeProjection} from './planeCamera';
import {planeSources,infinitySheet} from './planePublication';
import type {WorkspaceScene} from './workspaceScene';
import type {PlaneDragController} from './planeDragController';
import {keepGeneratedSelection} from './dragSelection';
import type {Reply,Request} from './infinity.worker';
import {basisOf,charts,home,local,orient,standard,sectionEquation,type Settings,type Item} from './infinityGeometry';
import {accepts,construct,directionScalars,extractSection,slots,type Action} from './infinityTools';
import {InfinityDrawing} from './InfinityDrawing';
import './plane.css';
import './infinityPlane.css';

const frame=planeFrame([[0,0,0],standard[0],standard[1]])!;
type Props={
  state:SessionState;options:ViewOptions;dark:boolean;disabled:boolean;scene:WorkspaceScene;
  selection:readonly string[];selected:string|null;multiple:boolean;locks:ReadonlySet<string>;
  names:ReadonlyMap<string,string>;settings:Settings;configure(s:Partial<Settings>):void;
  focus?:{id:string;index?:number};select(id:string|null):void;extend(id:string):void;
  preselect(id:string|null):void;add(defs:Def[]):void;drag:PlaneDragController|null;
  picking:boolean;pick(id:string):void;stage(input:Def):boolean;recallTool?:React.Ref<()=>boolean>;
};
const layerNames:Record<string,string>={objects:'无穷远对象',lines:'直线方向',planes:'平面截线',curves:'曲线方向',surfaces:'曲面截线',
  segments:'线段与射线',vectors:'向量方向',face:'四面体面线',edge:'棱方向',diagonal:'对角线',normal:'面法向',
  axes:'坐标轴',snap:'几何捕捉',lattice:'吸附网格',multiplicity:'重数',reference:'球圆参考圆',only:'仅显示所选'};
const empty:Reply={revision:0,items:[],issues:[],complete:true};
const pretty=(x:number)=>String(+x.toPrecision(6));
function useItems(state:SessionState,settings:Settings){
  const worker=useRef<Worker|null>(null),ticket=useRef(0);
  const [reply,set]=useState(empty);
  useEffect(()=>{
    const w=worker.current=new Worker(new URL('./infinity.worker.ts',import.meta.url),{type:'module'});
    w.onmessage=({data}:{data:Reply})=>{if(data.revision===ticket.current)set(data);};
    w.onerror=()=>set({...empty,issues:[['','截面计算失败']]});
    return ()=>{worker.current=null;w.terminate();};
  },[]);
  const tetra=!!(settings.layers.edge||settings.layers.face||settings.layers.normal||settings.layers.diagonal);
  useEffect(()=>{
    const revision=++ticket.current;
    if(state.pending)return;
    const values:Request['values']=[];
    for(const d of state.definitions){
      if(d.internal||!['point','line','segment','plane','quadric','surface','curve','circle','sphere','vector','tetrahedron'].includes(d.kind)||
        d.kind==='tetrahedron'&&!tetra)continue;
      const result=state.results.get(d.id);
      if(result?.status==='valid')values.push([d.id,result.value]);
    }
    worker.current?.postMessage({revision,values} satisfies Request);
  },[state.pending,state.results,state.definitions,tetra]);
  return {...reply,current:()=>reply.revision===ticket.current};
}
type Contact={id:number;start:XY;view:ReturnType<typeof planeProjection>;item?:Item;hits:Item[];label?:XY;
  mode:'pan'|'label'|'point'|'select';moving?:boolean;def?:Def};
export function InfinityPlaneWindow(props:Props){
  const {settings:s,options,state,configure,selected,selection,dark,focus,scene,drag}=props;
  const {camera,layers}=s;
  const svg=useRef<SVGSVGElement>(null),contact=useRef<Contact|null>(null);
  const [size,resize]=useState<XY>([1,1]),[width,height]=size;
  const [hover,setHover]=useState<string>(),[current,setCurrent]=useState<string>();
  const [panel,setPanel]=useState<'layers'|'tools'|'details'|'equation'>();
  const [menu,setMenu]=useState<{x:number;y:number;hits:Item[]}>();
  const [action,setAction]=useState<Action>(),[picks,setPicks]=useState<Item[]>([]);
  const [param,setParam]=useState('1'),[error,report]=useState('');
  const reply=useItems(state,s);
  const byId=useMemo(()=>new Map(state.definitions.map(d=>[d.id,d])),[state.definitions]);
  const items=reply.items.filter(t=>byId.has(t.owner));
  const visible=items.filter(t=>layers[t.layer]&&!s.hidden.includes(t.key)&&(!layers.only||selection.includes(t.owner)));
  const active=items.find(t=>t.key===current&&t.owner===selected)??items.find(t=>t.owner===selected);
  const name=(id:string)=>props.names.get(id)??byId.get(id)?.name??'';
  const basis=useMemo(()=>basisOf(s),[s.basis,s.chart]);
  const view=useMemo(()=>planeProjection(frame,camera,width,height),[camera,width,height]);
  const k=view.k,units=gridStep(1/k),[cx,cy]=view.screen([0,0,0]);
  const toggle=(key:string)=>configure({layers:{...layers,[key]:!layers[key]}});
  const nextSlot=action?.slots[picks.length];
  const [focused,setFocused]=useState<string>();
  const lastFocus=useRef<Props['focus']>(undefined);
  useLayoutEffect(()=>{
    const host=svg.current!.parentElement!;
    const update=()=>resize([host.clientWidth,host.clientHeight]);
    update();const r=new ResizeObserver(update);r.observe(host);
    return ()=>r.disconnect();
  },[]);
  useLayoutEffect(()=>{
    if(!width||!height)return;
    return planeSources(scene).attach(infinitySheet,svg.current!,width,height,
      {...options,projection:'orthographic',plane:!!layers.grid,axes:!!layers.axes,labels:!!layers.labels},
      ()=>!contact.current&&!state.pending&&reply.complete&&reply.current());
  },[scene,width,height,layers,options,state.pending,reply.complete,reply.revision]);
  useEffect(()=>{
    const el=svg.current!;
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();if(contact.current)return;
      const r=el.getBoundingClientRect();
      configure({camera:view.zoom(Math.exp(Math.max(-1,Math.min(1,e.deltaY*.001))),[e.clientX-r.left,e.clientY-r.top])});
    };
    el.addEventListener('wheel',wheel,{passive:false});return ()=>el.removeEventListener('wheel',wheel);
  },[view,configure]);
  function reset(){setAction(undefined);setPicks([]);setMenu(undefined);setPanel(undefined);report('');}
  function finish(cancel:boolean){
    const gesture=contact.current;contact.current=null;
    if(gesture?.mode==='point'&&gesture.moving)drag?.end(cancel);
  }
  useEffect(()=>{
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){finish(true);reset();}};
    const blur=()=>finish(true);
    window.addEventListener('keydown',escape);window.addEventListener('blur',blur);
    return ()=>{window.removeEventListener('keydown',escape);window.removeEventListener('blur',blur);blur();};
  },[drag]);
  function locate(t:Item){
    const change:Partial<Settings>={layers:{...layers,[t.layer]:true,only:false},hidden:s.hidden.filter(x=>x!==t.key)};
    if(t.h){
      const [x,y,z]=local(t.h,basis),q=x*x+y*y;
      const xy=t.kind==='point'?z?[x/z,y/z]:[0,0]:q?[-x*z/q,-y*z/q]:[0,0];
      if(xy.every(a=>Number.isFinite(a)&&Math.abs(a)<=1e12))change.camera={...camera,x:xy[0],y:xy[1]};
    }else change.camera=home;
    configure(change);setCurrent(t.key);setFocused(t.key);
  }
  useEffect(()=>{
    if(!focus||lastFocus.current===focus)return;
    const t=items.find(row=>row.owner===focus.id&&(focus.index===undefined||row.index===focus.index));
    if(t){lastFocus.current=focus;locate(t);}
  });
  function create(a:Action,rows:Item[],value=param,position?:XY){
    try{
      const defs=construct(state.definitions,state.imports??[],a,rows,s,value,position);
      props.add(defs);reset();
    }catch(e){report(e instanceof Error?e.message:'无法完成构造');}
  }
  function choose(a:Action){
    reset();
    if(a.command==='@equation'){setPanel('equation');setParam('');setAction(a);return;}
    if(!a.slots&&a.command!=='@point'){create(a,[]);return;}
    setParam(a.param??'1');setAction(a);
    if(['f','s','q'].includes(a.slots[0]))setPanel('tools');
  }
  function accept(t:Item,position?:XY,multi=false){
    setMenu(undefined);setFocused(undefined);report('');
    if(action&&nextSlot){
      if(!accepts(nextSlot,t,state.definitions)||nextSlot==='d'&&picks[0]&&picks[0].kind!==t.kind){
        report('请选择'+slots[nextSlot]);return;
      }
      const rows=[...picks,t];
      if(rows.length===action.slots.length)create(action,rows,param,position);
      else {setPicks(rows);setPanel(['s','f','q'].includes(action.slots[rows.length])?'tools':undefined);}
    }else if(props.picking){
      if(t.command){
        const [input]=construct(state.definitions,state.imports??[],extractSection,[t],s);
        if(!props.stage(input))report('此方向不符合当前工具的输入类型');
        return;
      }
      props.pick(t.owner);
    }else{
      setCurrent(t.key);
      if(multi||props.multiple)props.extend(t.owner);else props.select(t.owner);
    }
  }
  function at(x:number,y:number){
    const seen=new Set<string>(),hits:Item[]=[];
    for(const node of document.elementsFromPoint(x,y)){
      if(!svg.current?.contains(node))continue;
      const key=node.closest('[data-direction]')?.getAttribute('data-direction');
      if(!key||seen.has(key))continue;
      seen.add(key);
      const t=visible.find(o=>o.key===key);
      if(t)hits.push(t);
    }
    const filtered=nextSlot?hits.filter(t=>accepts(nextSlot,t,state.definitions)):hits;
    return filtered.length?filtered:hits;
  }
  function pixel(e:PointerEvent):XY{const r=svg.current!.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];}
  function position(p:XY,exclude?:string,alt=false):XY{
    const [x,y]=view.world(p);
    if(layers.snap&&!alt){
      let best=10,nearest:XY|undefined;
      for(const t of visible){
        if(!t.h||t.kind!=='point'||t.owner===exclude)continue;
        const [a,b,c]=local(t.h,basis);if(!c)continue;
        const distance=Math.hypot(x-a/c,y-b/c)*k;
        if(distance<best){best=distance;nearest=[a/c,b/c];}
      }
      if(nearest)return nearest;
    }
    return layers.lattice&&!alt?[Math.round(x/units)*units,Math.round(y/units)*units]:[x,y];
  }
  function down(e:PointerEvent<SVGSVGElement>){
    if(e.button!==0||contact.current||props.disabled)return;
    setPanel(undefined);setMenu(undefined);report('');
    const start=pixel(e),hits=at(e.clientX,e.clientY),item=hits[0];
    const label=!!(e.target as Element).closest('[data-label]');
    const source=item&&!item.command?byId.get(item.owner):undefined;
    const hidden=source?.tool.name==='LocalFoot'?byId.get(source.inputs[0]):undefined;
    const def=hidden?.programLocal?hidden:source;
    const movable=def&&item?.kind==='point'&&!def.inputs.length&&!def.worksheet&&!def.parameters.expressions&&
      ['HomogeneousPoint','DirectionPoint','Point'].includes(def.tool.name)&&!props.locks.has(item.owner);
    const mode=action||props.picking?'select':!item?'pan':label?'label':movable?'point':'select';
    contact.current={id:e.pointerId,start,view,item,hits,mode,def,label:item?s.labels[item.key]??[8,-8]:undefined};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent<SVGSVGElement>){
    const g=contact.current;
    if(!g){
      const t=(e.target as Element).closest('[data-direction]');
      const key=t?.getAttribute('data-direction')??undefined;
      if(key!==hover){setHover(key);props.preselect(t?.getAttribute('data-owner')??null);}
      return;
    }
    if(g.id!==e.pointerId)return;
    const p=pixel(e),x=p[0]-g.start[0],y=p[1]-g.start[1];
    if(!g.moving&&Math.hypot(x,y)<4)return;
    if(!g.moving&&g.mode==='point'&&g.def){
      if(!keepGeneratedSelection(state.definitions,selected,g.item!.owner))props.select(g.item!.owner);
      drag?.begin(g.def.id);
    }
    g.moving=true;
    if(g.mode==='pan')configure({camera:g.view.pan(x,y)});
    if(g.mode==='label')configure({labels:{...s.labels,[g.item!.key]:[g.label![0]+x,g.label![1]+y]}});
    if(g.mode==='point'&&g.def){
      const [u,v]=position(p,g.item!.owner,e.altKey),def=g.def;
      const scalars=directionScalars(u,v,s);
      drag?.change(()=>({...def,tool:{...def.tool,name:'HomogeneousPoint'},parameters:{scalars}}),[u,v,0]);
    }
  }
  function up(e:PointerEvent<SVGSVGElement>){
    const g=contact.current;if(!g||g.id!==e.pointerId)return;
    if(g.moving)move(e);finish(false);
    if(g.moving)return;
    const [x,y]=pixel(e),p=position([x,y],undefined,e.altKey);
    if(action?.command==='@point')create(action,[],param,p);
    else if(g.hits.length>1)setMenu({hits:g.hits,x,y});
    else if(g.item)accept(g.item,p,e.ctrlKey||e.metaKey);
    else if(!action){setCurrent(undefined);props.select(null);}
  }
  function changeFrame(axis=false){
    const pick=active?.h;
    if(!pick)return;
    try{
      const b=axis?orient(basis[2],pick):orient(pick);
      configure({basis:b,camera:home});reset();
    }catch{report('请选择与法向独立的方向');}
  }
  function show(t:Item){
    setPanel('details');setCurrent(t.key);setMenu(undefined);props.select(t.owner);
  }
  function formula(t:Item){
    if(t.kind==='absolute')return 'Ω  ·  u² + v² + t² = 0';
    if(t.reason)return t.reason;
    if(!t.h)return s.basis?'世界 '+sectionEquation(t):sectionEquation(t,s.chart,true);
    const h=local(t.h,basis);
    const [x,y,z]=h;
    return t.kind==='point'?(z?'≈ ('+pretty(x/z)+', '+pretty(y/z)+')':'('+pretty(x)+':'+pretty(y)+':0)'):
      '≈ '+[x,y,z].map((a,i)=>(i&&a>=0?'+':'')+pretty(a)+['u','v','t'][i]).join(' ')+' = 0';
  }
  const candidates=nextSlot==='f'||nextSlot==='s'||nextSlot==='q'?state.definitions.filter(d=>{
    const r=state.results.get(d.id);
    if(d.internal||r?.status!=='valid')return false;
    return nextSlot==='f'?d.kind==='point'&&!!r.display:nextSlot==='s'?d.kind==='line'&&!!r.display:d.kind==='quadric';
  }):[];
  // A selection made in the 3D view or object tree can also fill a space slot.
  const prior=useRef(selected);
  useEffect(()=>{
    const previous=prior.current;prior.current=selected;
    if(!action||selected===previous)return;
    const d=candidates.find(o=>o.id===selected);
    if(d)accept({kind:d.kind==='point'?'point':'line',owner:d.id,key:'source',layer:'objects'});
  },[selected]);
  return <div className="plane-sheet infinity-sheet">
    <ViewHeader plane>
      <InfinityToolbar custom={!!s.basis} active={action} disabled={props.disabled} recallTool={props.recallTool} choose={a=>a?choose(a):reset()}/>
      <div className="quick-view sheet-options infinity-options">
      <select aria-label="方向标架" title="方向标架" value={s.basis?'custom':s.chart}
        onChange={e=>{reset();configure({chart:e.target.value as Settings['chart'],basis:undefined,camera:home});}}>
        {s.basis&&<option value="custom">自定</option>}{charts.map(c=><option key={c}>{c}</option>)}
      </select>
      {([['grid','网格','grid'],['labels','标签','tag']] as const).map(([key,title,icon])=>
        <button className="icon-button" key={key} title={title} aria-label={'切换无穷远平面'+title}
          aria-pressed={!!layers[key]} onClick={()=>toggle(key)}><Icon name={icon}/></button>)}
      <button className="icon-button" aria-label="方向图层" title="方向图层" aria-expanded={panel==='layers'}
        onClick={()=>setPanel(panel==='layers'?undefined:'layers')}><Icon name="layers"/></button>
      </div>
    </ViewHeader>
    <div className="sheet-surface infinity-surface">
      <svg ref={svg} aria-label="无穷远平面画布" width={width} height={height}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onLostPointerCapture={()=>finish(true)}
        onPointerCancel={()=>finish(true)} onPointerLeave={()=>{setHover(undefined);props.preselect(null);}}
        onDoubleClick={e=>{const t=at(e.clientX,e.clientY)[0];if(t)locate(t);else configure({camera:home});}}
        onContextMenu={e=>{e.preventDefault();const hits=at(e.clientX,e.clientY);if(hits[0])show(hits[0]);else setPanel('layers');}}>
        <PlaneGrid width={width} height={height} camera={camera} k={k} units={units} grid={!!layers.grid} axes={!!layers.axes}/>
        {layers.reference&&!visible.some(t=>t.kind==='absolute')&&<circle cx={cx} cy={cy} r={k} fill="none" stroke="#8691a8" strokeWidth={1} strokeDasharray="5 5" pointerEvents="none"/>}
        {visible.filter(t=>!t.reason).sort((a,b)=>+(a.kind==='point')-+(b.kind==='point')).map(item=>
          <InfinityDrawing key={item.key} {...{view,basis,layers,item,width,height,dark}} labels={s.labels}
            source={byId.get(item.owner)!} name={name(item.owner)} labelSize={options.labelFontSize??16}
            hover={hover===item.key} focused={focused===item.key} selected={selection.includes(item.owner)||picks.some(t=>t.key===item.key)}/>)}
      </svg>
      <div className="sheet-zoom floating">
        <button aria-label="放大" onClick={()=>configure({camera:view.zoom(.8)})}><Icon name="plus"/></button>
        <button aria-label="缩小" onClick={()=>configure({camera:view.zoom(1.25)})}><Icon name="minus"/></button>
        <button aria-label="重置方向视图" onClick={()=>configure({camera:home})}><Icon name="reset"/></button>
      </div>
      {action&&panel!=='equation'&&<div className="infinity-prompt">
        <span>{action.label}{nextSlot?' · '+slots[nextSlot]:''}</span>
        {action.param&&<label>{action.command==='LocalRotate'?'半角正切':'序号'}<input aria-label={action.command==='LocalRotate'?'半角正切':'序号'}
          value={param} onChange={e=>setParam(e.target.value)}/></label>}
        <button aria-label="取消构造" onClick={reset}>×</button>
      </div>}
      {panel==='tools'&&<div className="infinity-menu">
        <section><b>选择{slots[nextSlot!]}</b>
          {!candidates.length&&<span>暂无可用对象</span>}
          {candidates.map(d=><button key={d.id} onClick={()=>accept({kind:d.kind==='point'?'point':'line',owner:d.id,key:'source',layer:'objects'})}>{name(d.id)}</button>)}
        </section>
      </div>}
      {panel==='layers'&&<div className="infinity-menu">
        <section><b>图层</b>{Object.entries(layerNames).map(([key,title])=>
          <label key={key}><input type="checkbox" checked={!!layers[key]} onChange={()=>toggle(key)}/>{title}</label>)}</section>
        <section><b>方向标架</b>
          <button disabled={!active?.h} onClick={()=>changeFrame()}>设为局部原点</button>
          <button disabled={!active?.h} onClick={()=>changeFrame(true)}>设为横轴</button>
          <button onClick={()=>configure({basis:orient(basis[2].map(x=>-x) as typeof basis[2],basis[0])})}>翻转法向</button>
          <button onClick={()=>configure({basis:undefined,chart:'XY',camera:home})}>恢复 XY</button>
        </section>
        <section><b>截面</b>
          {items.map(t=><label key={t.key} title={formula(t)}><input type="checkbox" checked={!s.hidden.includes(t.key)}
            onChange={()=>configure({hidden:s.hidden.includes(t.key)?s.hidden.filter(k=>k!==t.key):[...s.hidden,t.key]})}/>
            <button onClick={e=>{e.preventDefault();show(t);}}>{name(t.owner)}{t.suffix?' · '+t.suffix:''}{t.reason?' · '+t.reason:''}</button></label>)}
          {!!s.hidden.length&&<button onClick={()=>configure({hidden:[]})}>显示全部截面</button>}
        </section>
        {reply.issues.map(([id,reason])=><div key={id}>{name(id)} · {reason}</div>)}
      </div>}
      {panel==='equation'&&action&&<form className="infinity-menu" onSubmit={e=>{e.preventDefault();create(action,[]);}}>
        <label>局部方程<input autoFocus aria-label="局部方程" value={param} onChange={e=>setParam(e.target.value)} placeholder="u² + 4v² = 1"/></label>
        <button type="submit">创建</button>
      </form>}
      {active&&!panel&&!action&&<button className="infinity-readout" onClick={()=>show(active)}>{name(active.owner)} · {formula(active)}</button>}
      {active&&panel==='details'&&<div className="infinity-menu">
        <b>{name(active.owner)}{active.suffix?' · '+active.suffix:''}</b>
        <p>{formula(active)}</p>
        {active.terms&&<>
          {!s.basis&&<p>局部齐次 {sectionEquation(active,s.chart)}</p>}
          <p>世界 {sectionEquation(active)}, w = 0</p>
        </>}
        {active.kind==='point'&&active.exact&&!s.basis&&<p>局部齐次 ({[0,1,2].map(i=>active.exact![(i+charts.indexOf(s.chart))%3]).join(':')})</p>}
        {active.exact&&<p>世界 {active.kind==='point'?'('+active.exact.join(':')+':0)':active.exact.map((c,i)=>'('+c+')'+'xyz'[i]).join(' + ')+' = 0'}</p>}
        {active.kind==='absolute'&&<><p>世界 x² + y² + z² = 0, w = 0</p><p>无实点 · 负反演参考圆 u² + v² = 1</p></>}
        {active.multiplicity!==undefined&&<p>重数 {active.multiplicity}</p>}
        <section>
          {active.command&&<button onClick={()=>create(extractSection,[active])}>提取截面</button>}
          <button onClick={()=>{locate(active);setPanel(undefined);}}>居中</button>
          <button onClick={()=>{configure({hidden:[...s.hidden,active.key]});setPanel(undefined);}}>隐藏此截面</button>
          <button onClick={()=>{const labels={...s.labels};delete labels[active.key];configure({labels});}}>还原标签</button>
        </section>
      </div>}
      {menu&&<div className="infinity-menu overlap" style={{left:Math.max(4,Math.min(width-160,menu.x)),top:Math.max(4,Math.min(height-130,menu.y))}}>
        {menu.hits.map(t=><button key={t.key} onClick={()=>accept(t,position([menu.x,menu.y]))}>{name(t.owner)} {t.suffix}</button>)}
      </div>}
      {error&&<button className="infinity-readout" role="alert" onClick={()=>report('')}>{error}</button>}
    </div>
  </div>;
}
