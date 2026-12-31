import {useEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {dragMotion,dragThresholdPx,pointPickRadiusPx,wheelZoomFactor} from '@projective3d/interaction';
import {familyName} from '@projective3d/basic/line-geometry';
import type {CardData,Study} from './lineStudy';
import {angle,cycle,decode,pair,rebase,candidate,integers,chartOf,fraction,type Candidate} from './lineAtlas';
import {local} from './KleinPlot';
import {hitColor} from './lineLayers';
import type {LineVisual} from './lineVisual';
import {LineMemberMark,MemberLabel,type LabelActions,type LabelMove} from './LineMemberMark';
import type {Row} from './lineSpaceMath';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {Formula} from './Formula';
import {lineFamilyType,type ObjectType} from './objectTypes';

export type Layout={x:number;y:number;w:number;h:number};
type Props={labelActions?:LabelActions;locate?:{id:string};study:Study;current:string;selected:string|null;preview?:Candidate;color:string;name(id:string):string;
  labelMove?:LabelMove;locked?:ReadonlySet<string>;
  setCurrent(id:string):void;pick(id:string):void;open(c:CardData):void;
  choose(p:Candidate,key?:symbol,id?:string,phase?:'drag'|'end'):void;editable(id:string,tool:string):boolean;
  visual(id:string):LineVisual;draggingId?:string;abortDrag():void;labels?:boolean;
  anchors:string[];layout:Record<string,Layout>;save(layout:Record<string,Layout>):void;
  memberType?:(id:string)=>ObjectType;loose:string[];hidden:readonly string[]};
type ChartProps=Props&{card:CardData;style:LineVisual;zoom:number};
function FamilyChart(props:ChartProps){
  const {card:c,study,preview,name,choose,editable,pick,color,style,draggingId,visual}=props;
  const {color:ink,wireframe,opacity,size,dash}=style;
  const f=c.family,ring=f.type==='regulus'||f.type==='pencil',grid=f.type==='congruence';
  const [fixed,fix]=useState<string[]>([]);
  const svg=useRef<SVGSVGElement>(null);
  const [unit,setUnit]=useState(1);
  useEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:{width,height}}])=>{
      if(width&&height)setUnit(Math.max(280/width,200/height));
    });
    observer.observe(svg.current!);
    return ()=>observer.disconnect();
  },[]);
  const drag=useRef<{key:symbol;pointer:number;id?:string;motion:ReturnType<typeof dragMotion>;moved:boolean;u:number;v:number;
    family:boolean;editing?:boolean;controller:AbortController}|undefined>(undefined);
  const loc=(id:string)=>{const p=study.points[id];return p&&c.inside.includes(id)?decode(c,p):undefined;};
  const anchors=props.anchors.filter(id=>loc(id));
  function calibrate(ids:string[]){
    const points=ids.map(loc);
    if(!points[0]||!points[1]||!points[2])return;
    const [a,b,d]=points;
    const first=rebase(a[0],b[0],d[0]),second=grid?rebase(a[1],b[1],d[1]):undefined;
    if(first&&(!grid||second))return [first,second];
  }
  const bases=calibrate(fixed);
  const parts=(a:Row,i:number)=>bases?.[i]?.inverse(a)??a;
  const position=(a:Row[])=>{
    const u=angle(parts(a[0],0)),v=grid?angle(parts(a[1],1)):0;
    return ring?[140+104*Math.sin(2*Math.PI*u),99-76*Math.cos(2*Math.PI*u)]:
      grid?[24+232*cycle(u+.25),176-154*cycle(v+.25)]:[140+a[0][0]*35,99-a[0][1]*35];
  };
  const members=c.inside.flatMap(id=>{const p=loc(id);return p?[{id,p}]:[];});
  const active=preview?.owner===c.id&&decode(c,preview.p);
  const marks=members.map(m=>({id:m.id,pos:position(active&&m.id===draggingId?active:m.p)}));
  if(active&&!draggingId)marks.push({id:'',pos:position(active)});
  function abort(){
    const g=drag.current;
    drag.current=undefined;
    g?.controller.abort();
    if(g?.editing)props.abortDrag();
  }
  useEffect(()=>()=>abort(),[]);
  useEffect(()=>{
    if(drag.current?.id&&!c.inside.includes(drag.current.id))abort();
  },[c.inside]);
  function down(e:PointerEvent<SVGSVGElement>){
    if(!e.isPrimary||e.button||drag.current)return;
    e.preventDefault();e.stopPropagation();
    const {x,y}=local(e.currentTarget,e.clientX,e.clientY);
    props.setCurrent(c.id);
    const tolerance=pointPickRadiusPx*unit/props.zoom;
    const hit=[...marks].reverse().find(({pos})=>Math.hypot(x-pos[0],y-pos[1])<tolerance);
    e.currentTarget.setPointerCapture(e.pointerId);
    const controller=new AbortController();
    const family=e.target instanceof Element&&!!e.target.closest('[data-family]');
    drag.current={key:Symbol(),controller,family,pointer:e.pointerId,id:hit?.id,motion:dragMotion(e),
      moved:false,u:hit?.pos[0]??x,v:hit?.pos[1]??y};
    window.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();abort();}
    },{capture:true,signal:controller.signal});
    window.addEventListener('blur',abort,{signal:controller.signal});
  }
  function move(e:PointerEvent<SVGSVGElement>,up=false){
    const g=drag.current;if(!g||g.pointer!==e.pointerId)return;
    if(up){g.controller.abort();drag.current=undefined;}
    const {dx,dy,distance}=g.motion(e);
    if(distance>=dragThresholdPx)g.moved=true;
    if(!g.moved&&g.id!==undefined){if(up&&g.id)pick(g.id);return;}
    if(!g.moved&&g.family){if(up)pick(c.id);return;}
    if(!g.moved&&!up)return;
    const transform=e.currentTarget.getScreenCTM();
    if(!transform)return;
    const x=(e.ctrlKey||e.metaKey)&&grid?g.u:g.u+dx/transform.a,y=e.altKey&&grid?g.v:g.v+dy/transform.d;
    function parameter(u:number,i:number){const v=pair(u);return integers(bases?.[i]?.apply(v)??v);}
    const args=ring?parameter(Math.atan2((x-140)/104,(99-y)/76)/(2*Math.PI),0):
      grid?[...parameter((x-24)/232-.25,0),...parameter((176-y)/154-.25,1)]:[(x-140)/35,(99-y)/35];
    const m=candidate(c,args);
    const edit=g.id&&editable(g.id,m.id)&&!fixed.includes(g.id)?g.id:undefined;
    if(edit){
      g.editing=true;
      choose(m,g.key,edit,up?'end':'drag');
    }else if(g.editing)props.abortDrag();
    else choose(m);
  }
  const trace=c.trace,same=trace&&trace.dimension===f.dimension&&JSON.stringify(trace.constraints)===JSON.stringify(f.constraints);
  const hits=trace?.members.flatMap(m=>{
    const p=m.preview&&decode(c,m.preview);return p?[{p:position(p),n:m.multiplicity}]:[];
  })??[];
  const paths:string[]=[];
  if(grid){
    const plot=(f:(u:number)=>number)=>{
      let prior=-1,path='';
      for(let i=0;i<=180;i++){
        const u=i/180,v=cycle(f(u));
        path+=(prior<0||Math.abs(v-prior)>.4?'M':'L')+(24+232*u).toFixed(2)+' '+(176-v*154).toFixed(2);
        prior=v;
      }
      paths.push(path);
    };
    if(bases)paths.push('M24 176L256 22');
    if(trace?.dimension===1&&c.chart){
      const rows=trace.preview?.constraints.map(h=>c.chart!.map(col=>col.reduce((s,x,i)=>s+x*h[i],0)))??[];
      const h=rows.sort((a,b)=>Math.hypot(...b)-Math.hypot(...a))[0];
      if(h){
        const [a,b,d,e]=h;
        if(trace.rank===2){
          const s=a*a+d*d>b*b+e*e?[-d,a]:[-e,b],t=a*a+b*b>d*d+e*e?[-b,a]:[-e,d];
          const [x,y]=position([s,t]);
          paths.push('M24 '+y+'H256M'+x+' 22V176');
        }else plot(t=>{
          const p=pair(t-.25),[x,y]=bases?.[0]?.apply(p)??p;
          return angle(parts([-b*x-e*y,a*x+d*y],1))+.25;
        });
      }
    }
  }
  if(!ring&&!grid&&trace?.dimension===1&&trace.preview){
    const pts=trace.preview.basis;
    const q=pts.map(p=>locateLine(p));
    function locateLine(p:Row){
      const a=decode(c,p);
      return a&&position(a);
    }
    if(q[0]&&pts[1]){
      const [x,y]=q[0],b=locateLine(pts[1].map((v,i)=>v+pts[0][i]))??q[1];
      if(b)paths.push('M'+(x+(x-b[0])*500)+' '+(y+(y-b[1])*500)+'L'+(x-(x-b[0])*500)+' '+(y-(y-b[1])*500));
    }
  }
  const basisIds=fixed.length?fixed:anchors.slice(0,3);
  const ratio=anchors.length===4&&ring?fraction(loc(anchors[0])![0],loc(anchors[1])![0],loc(anchors[2])![0],loc(anchors[3])![0]):undefined;
  return <>
    <svg ref={svg} className="atlas-drawing" viewBox="0 0 280 200" aria-label={name(c.id)+' 参数图'} data-kind={f.type}
      onPointerDown={down} onPointerMove={e=>move(e)} onPointerUp={e=>move(e,true)}
      onLostPointerCapture={abort} onPointerCancel={abort}>
      {ring?<><ellipse data-family={c.id} cx="140" cy="99" rx="104" ry="76" stroke="transparent" strokeWidth="12" fill="none"/>
        <ellipse data-family={c.id} cx="140" cy="99" rx="104" ry="76" stroke={ink} strokeWidth={2*size}
          strokeLinecap="round" strokeDasharray={dash} fill="none"/>
        {Array.from({length:24},(_,i)=>{const a=Math.PI*i/12,x=Math.sin(a),y=-Math.cos(a);
          return <path key={i} d={'M'+(140+104*x)+' '+(99+76*y)+'l'+x*5+' '+y*5} stroke={ink}/>;})}
        {props.labels!==false&&<g transform="translate(140 104)">
          <MemberLabel {...props.labelActions} id={c.id} style={style} color={color} select={pick} label={name(c.id)}
            labelMove={props.locked?.has(c.id)?undefined:props.labelMove} labelUnit={unit/props.zoom}/>
        </g>}</>:
        <g data-family={c.id} stroke={ink} fill="none" strokeWidth={size} strokeDasharray={dash} strokeLinecap="round">
          <rect x="24" y="22" width="232" height="154" rx="2" fill={wireframe?'none':ink} fillOpacity={opacity}/>
          {wireframe&&Array.from({length:11},(_,i)=><path opacity={i===5 ? .7 : .22} key={i} d={'M'+(24+232*(i+1)/12)+' 22v154M24 '+(22+154*(i+1)/12)+'h232'}/>)}
          {grid&&<path d="M17 93l4 6-4 6m242-12 4 6-4 6M134 15l6 4 6-4m-12 166 6 4 6-4"/>}
          <text x="244" y="192" fill={ink} stroke="none">{grid?'s':'x'}</text>
          <text x="12" y="26" fill={ink} stroke="none">{grid?'t':'y'}</text>
        </g>}
      {same&&(ring?<ellipse cx="140" cy="99" rx="110" ry="82" stroke={hitColor} strokeDasharray="4 5" fill="none"/>:
        <rect x="19" y="17" width="242" height="164" rx="3" stroke={hitColor} strokeDasharray="4 5" fill="none"/>)}
      {paths.map((d,i)=><path key={i} d={d} stroke={bases&&i===0?ink:hitColor} strokeWidth="2" fill="none"/>)}
      {hits.map(({p,n},i)=><circle key={i} cx={p[0]} cy={p[1]} r={n===2?8:6} stroke={hitColor} strokeWidth={n===2?4:2} fill="none"/>)}
      {marks.map(({pos:[x,y],id})=>{
        const member=id?visual(id):undefined;
        const i=bases?basisIds.indexOf(id):-1;
        return <g key={id} transform={'translate('+x+' '+y+')'}>
          <LineMemberMark {...props.labelActions} id={id} style={member} color={color} selectedByDrag={id===draggingId}
            hit={study.hits?.includes(id)?hitColor:undefined} select={pick} labelUnit={unit/props.zoom}
            labelMove={props.locked?.has(id)?undefined:props.labelMove} x={x>232?-8:8} y={y<28?13:-6}
            label={props.labels===false?undefined:(id?name(id):'P')+(i>=0?' = '+['0','1','∞'][i]:'')}/>
        </g>;
      })}
    </svg>
    {(ring||grid)&&<div className="atlas-notes">
      {c.opposites?.length?<span title="另一 Regulus">对族 {c.opposites.map(name).join(', ')}</span>:null}
      {fixed.length?<button onClick={()=>fix([])}>恢复参数</button>:anchors.length>=3&&<button disabled={!calibrate(anchors)} onClick={()=>fix(anchors.slice(0,3))}>设为 0, 1, ∞</button>}
      {ratio!==undefined&&<span>交比 ≈ {+ratio.toPrecision(6)}</span>}
      {trace&&<span>{same?'所有成员都满足条件':trace.dimension===0?trace.members.map(m=>m.real?m.multiplicity===2?'二重实直线':'实直线':'非实直线').join(', ')||'暂时无法分离各条直线':familyName(trace)}</span>}
    </div>}
  </>;
}

type LayoutDrag={moved?:boolean;id?:string;motion:ReturnType<typeof dragMotion>;size:boolean;from:Layout};
export function LineBoard(props:Props){
  const {study,pick,name,current,setCurrent,open,layout,save,visual}=props;
  const memberLabel=(id:string,member:LineVisual)=><>
    <ObjectGlyph kind={props.memberType?.(id)??'line'} color={member.color}/>
    <Formula>{name(id)}</Formula>
    {study.hits?.includes(id)&&<span style={{color:hitColor}} title="满足相交条件" aria-label="满足相交条件">◆</span>}
  </>;
  const hidden=useMemo(()=>new Set(props.hidden),[props.hidden]);
  // Visibility belongs to the view. Filter the chart inputs before calibration,
  // drawing and hit testing, leaving the mathematical study untouched.
  const cards=useMemo(()=>{
    const shown=(id:string)=>!hidden.has(id);
    return study.cards.filter(c=>c.family.type!=='klein'&&shown(c.id)).map(c=>hidden.size?
      {...c,inside:c.inside.filter(shown),opposites:c.opposites?.filter(shown)}:c);
  },[study.cards,hidden]);
  const loose=useMemo(()=>props.loose.filter(id=>!hidden.has(id)),[props.loose,hidden]);
  const ref=useRef<HTMLDivElement>(null);
  const drag=useRef<LayoutDrag|undefined>(undefined);
  const [view,pan]=useState({x:0,y:0,k:1});
  const [width,resize]=useState(600);
  useEffect(()=>{
    const el=ref.current!;
    const o=new ResizeObserver(()=>resize(el.clientWidth));o.observe(el);
    function wheel(e:WheelEvent){
      if(e.ctrlKey||e.metaKey)return;e.preventDefault();
      const b=el.getBoundingClientRect(),x=e.clientX-b.x,y=e.clientY-b.y;
      const factor=wheelZoomFactor(e);
      pan(v=>{const k=Math.max(.28,Math.min(4,v.k*factor));
        return {x:x+(v.x-x)*k/v.k,y:y+(v.y-y)*k/v.k,k};});
    }
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>{o.disconnect();el.removeEventListener('wheel',wheel);};
  },[]);
  function start(e:PointerEvent,id?:string,from?:Layout,size=false){
    if(!e.isPrimary||e.button>2||drag.current)return;
    e.preventDefault();e.stopPropagation();
    (id?e.currentTarget:ref.current)?.setPointerCapture(e.pointerId);
    drag.current={id,from:from??{x:view.x,y:view.y,w:0,h:0},motion:dragMotion(e),size};
  }
  function finish(){
    const g=drag.current;drag.current=undefined;
    if(!g?.id||g.size||g.moved||hidden.has(g.id))return;
    const id=g.id;
    if(study.cards.some(c=>c.id===id))setCurrent(id);
    pick(id);
  }
  function move(e:PointerEvent){
    const g=drag.current;if(!g||g.id&&hidden.has(g.id))return;
    const {dx,dy,distance}=g.motion(e);
    if(!g.id){pan({...view,x:g.from.x+dx,y:g.from.y+dy});return;}
    if(!g.moved&&distance<dragThresholdPx)return;
    g.moved=true;
    const {x,y,w,h}=g.from;
    const rect=g.size?{x,y,w:Math.max(190,w+dx/view.k),h:Math.max(158,h+dy/view.k)}:{w,h,x:x+dx/view.k,y:y+dy/view.k};
    save({...layout,[g.id]:rect});
  }
  const cols=Math.max(1,Math.floor((width-8)/282)),w=Math.min(414,Math.max(224,(width-12)/cols-12)),h=Math.min(w*.77+49,338);
  const rect=(i:number)=>({x:12+i%cols*(w+12),y:12+Math.floor(i/cols)*(h+14),w,h});
  const perRow=Math.max(1,Math.floor((width-20)/84));
  function looseBox(id:string,i:number){
    return layout[id]??{x:16+(i%perRow)*84,y:16+Math.ceil(cards.length/cols)*(h+14)+36*Math.floor(i/perRow),w:0,h:0};
  }
  const visited=useRef<Props['locate']>(undefined);
  useEffect(()=>{
    const target=props.locate,el=ref.current;
    if(!target||!el||visited.current===target||!width)return;
    const i=cards.findIndex(c=>c.id===target.id),j=loose.indexOf(target.id);
    const owner=cards.findIndex(c=>c.inside.includes(target.id));
    if(i<0&&j<0&&owner<0)return;
    const index=i>=0?i:owner;
    const g=i<0&&j>=0?looseBox(target.id,j):layout[cards[index].id]??rect(index);
    visited.current=target;
    pan(v=>{
      const w=g.w||80,h=g.h||32;
      const k=Math.max(.1,Math.min(v.k,(width-8)/w,(el.clientHeight-8)/h));
      return {k,x:(width-w*k)/2-g.x*k,y:(el.clientHeight-h*k)/2-g.y*k};
    });
  },[props.locate,cards,loose,width]);
  const fit=()=>{
    const boxes=[...cards.map((c,i)=>layout[c.id]??rect(i)),...loose.map((id,i)=>({...looseBox(id,i),w:82,h:34}))];
    const x=Math.min(0,...boxes.map(r=>r.x-8)),y=Math.min(0,...boxes.map(r=>r.y-8));
    const k=Math.min(1,width/(Math.max(1,...boxes.map(r=>r.x+r.w+8))-x),(ref.current?.clientHeight??400)/(Math.max(1,...boxes.map(r=>r.y+r.h+8))-y));
    pan({x:-x*k,y:-y*k,k});
  };
  return <div className="line-board" ref={ref} onContextMenu={e=>e.preventDefault()}
    onPointerDownCapture={e=>{if(e.button)start(e);}} onPointerDown={e=>start(e)} onPointerMove={move}
    onLostPointerCapture={()=>drag.current=undefined} onPointerUp={finish} onPointerCancel={()=>drag.current=undefined}>
    <div className="board-world" style={{transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.k+')'}}>
      {cards.map((c,i)=>{
        const f=c.family,r=layout[c.id]??rect(i),style=visual(c.id),ink=style.color;
        const complex=f.type==='special'||f.type==='complex';
        const plot=!complex&&chartOf(c);
        const action=complex?'设为基准线丛':'在 Klein 截面查看';
        return <section key={c.id} className="family-card" data-current={current===c.id}
          data-layer={c.id} data-selected={style.selected||undefined} data-preselected={style.hovered||undefined}
          style={{left:r.x,top:r.y,width:r.w,height:r.h,borderColor:style.selected||style.hovered?ink:undefined,
            boxShadow:style.selected||style.hovered?'0 0 0 1px '+ink:undefined}} onPointerDown={e=>e.stopPropagation()}>
          <header data-rename-object={c.id} onPointerDown={e=>start(e,c.id,r)}><i style={{background:ink}}/>
            <strong style={{color:style.hovered?ink:undefined}}><Formula>{name(c.id)}</Formula></strong><span>{familyName(f)}</span>
            <button onPointerDown={e=>e.stopPropagation()} aria-label={action+' '+name(c.id)} title={action} onClick={()=>open(c)}>
              <ObjectGlyph kind={complex?lineFamilyType(f):'kleinQuadric'} color="currentColor"/>
            </button>
          </header>
          {plot?<FamilyChart {...props} card={c} style={style} zoom={view.k}/>:<div className="board-list">
            {complex&&<div className="board-properties" role="group" aria-label={'限制二次型的秩为 '+f.rank+(f.inertia?', 惯性指数为 '+f.inertia.join(', '):'')}>
              <Formula>{'rank Q='+f.rank+(f.inertia?',  (n_+,n_-,n_0)=('+f.inertia.join(',')+')':'')}</Formula>
            </div>}
            {c.inside.map(id=>{
              const member=visual(id);
              return <button key={id} data-member={id} data-rename-object={id} aria-label={'选择 '+name(id)} aria-pressed={member.selected} onClick={()=>pick(id)}
                style={{borderColor:member.hovered||member.selected?member.color:undefined}}>
                {memberLabel(id,member)}
              </button>;
            })}
            {f.members.map((m,i)=><span key={i}>第 {i+1} 条是{m.real?'实':'非实'}直线{m.multiplicity>1?', 重数为 '+m.multiplicity:''}.</span>)}
            {f.dimension<0&&<span>无公共直线</span>}
            {c.trace&&<div>{c.trace.dimension<0?'没有成员满足相交条件.':'满足相交条件的成员构成'+familyName(c.trace)+'.'}</div>}
          </div>}
          <div className="card-resize" onPointerDown={e=>start(e,c.id,r,true)}/>
        </section>;
      })}
      {loose.map((id,i)=>{
        const g=looseBox(id,i),member=visual(id);
        return <button key={id} style={{left:g.x,top:g.y,borderColor:member.hovered||member.selected?member.color:undefined}}
          className="loose-line" data-member={id} data-rename-object={id} aria-label={'选择 '+name(id)} aria-pressed={member.selected} onPointerDown={e=>start(e,id,g)}>
          {memberLabel(id,member)}
        </button>;
      })}
    </div>
    <div className="board-actions" onPointerDown={e=>e.stopPropagation()}>
      <button onClick={fit} title="适合窗口" aria-label="适合画布"><Icon name="focus" size={15}/></button>
      <button onClick={()=>{save({});pan({x:0,y:0,k:1});}}>重置排布</button>
    </div>
  </div>;
}
