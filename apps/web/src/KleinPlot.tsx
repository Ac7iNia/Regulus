import {useEffect,useEffectEvent,useLayoutEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {dragMotion,dragThresholdPx,pointPickRadiusPx,wheelZoomFactor} from '@projective3d/interaction';
import type {LineVisual} from './lineVisual';
import {LineMemberMark,type LabelMove} from './LineMemberMark';
import {useChartNavigation} from './useChartNavigation';
import {chartCamera,chartView} from './linePlacement';
import {ChartGrid} from './ChartGrid';
import {chartAxes,chartDepth} from '@projective3d/render/camera';
import {gridAxes} from '@projective3d/render/grid';
import {dragSample,zoomPlot,type Dot,type Mesh,type Projection,type Sample} from './lineSpaceMath';

const nice=(x:number)=>Number(x.toFixed(3));
const size=400;
const axisColors=['#dd7486','#39aa7e','#5999ea'];
type Gesture={id:number;startX:number;startY:number;panX:number;panY:number;moved:boolean;
  motion:ReturnType<typeof dragMotion>;mode:'point'|'pan'|'rotate'|'fixed';key:symbol};
type PlotEvent=PointerEvent<SVGSVGElement>;
export function local(svg:SVGSVGElement,x:number,y:number){
  return new DOMPoint(x,y).matrixTransform(svg.getScreenCTM()!.inverse());
}
function begin(e:PlotEvent,mode:Gesture['mode'],pan:{x:number;y:number;target?:Dot}):Gesture{
  e.preventDefault();
  e.currentTarget.setPointerCapture(e.pointerId);
  return {id:e.pointerId,mode,key:Symbol(),motion:dragMotion(e),startX:e.clientX,startY:e.clientY,panX:pan.x,panY:pan.y,moved:false};
}
export function usePlotView(center:number,flat=false){
  const ref=useRef<SVGSVGElement>(null);
  const [view,setView]=useState<{x:number;y:number;scale:number;target?:Dot}>({x:0,y:0,scale:1});
  const [size,setSize]=useState({w:400,h:400});
  useLayoutEffect(()=>{
    const resize=new ResizeObserver(([entry])=>{
      const {width:w,height:h}=entry.contentRect;
      if(w>0&&h>0)setSize({w,h});
    });
    resize.observe(ref.current!);
    return ()=>resize.disconnect();
  },[]);
  const unit=400/Math.min(size.w,size.h);
  useEffect(()=>{
    if(!flat)return;
    const el=ref.current!;
    function wheel(e:WheelEvent){
      if(e.ctrlKey||e.metaKey)return;
      e.preventDefault();
      if(e.buttons)return;
      const p=local(el,e.clientX,e.clientY);
      const factor=wheelZoomFactor(e);
      setView(v=>zoomPlot(v,p.x-center,p.y-center,factor));
    }
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>el.removeEventListener('wheel',wheel);
  },[center,flat]);
  function pan(e:PlotEvent,g:Gesture,p:DOMPoint){
    const start=local(e.currentTarget,g.startX,g.startY);
    setView(v=>({...v,x:g.panX+p.x-start.x,y:g.panY+p.y-start.y}));
  }
  return {ref,view,pan,setView,size,unit};
}

function facets({mesh}:Mesh,pos:Projection,scale:number){
  const result:string[]=[];
  for(let i=1;i<mesh.length;i++)for(let j=1;j<mesh[i].length;j++)for(const a of mesh[i][j]){
    const pts=[a,mesh[i-1][j].find(b=>b.branch===a.branch),mesh[i-1][j-1].find(b=>b.branch===a.branch),mesh[i][j-1].find(b=>b.branch===a.branch)];
    if(!pts.every(Boolean))continue;
    const points=pts.map(p=>pos(p!));
    if(points.some(p=>!p.every(Number.isFinite)))continue;
    if(points.some(([x,y],n)=>Math.hypot(x-points[(n+1)%4][0],y-points[(n+1)%4][1])>95*scale))continue;
    // Match the base chart's nonzero fill. Opposite sides of a folded
    // surface must not cancel one another where their projections overlap.
    const [a0,b,,d]=points;
    if((b[0]-a0[0])*(d[1]-a0[1])<(b[1]-a0[1])*(d[0]-a0[0]))points.reverse();
    result.push('M'+points.map(([x,y])=>nice(x)+' '+nice(y)).join('L')+'Z');
  }
  return result.join('');
}

export function KleinPlot({data,point,range,labels,pick,move,immovable,flat,color,selectFamily,previewMove,perspective,grid,axes,visual,hoverPoint,hoverColor,member}:{
  member?:{id:string;style:LineVisual;label?:string;select(id:string):void;labelMove?:LabelMove};
  data:Mesh;point?:Dot;hoverPoint?:Dot;hoverColor?:string;range:number;labels:string[];visual:LineVisual;grid:boolean;axes:boolean;perspective:boolean;
  selectFamily():void;previewMove(sample?:Sample,key?:symbol):void;
  pick:(s:Sample)=>void;move?:(s:Sample,key:symbol)=>void;immovable:boolean;flat:boolean;color:string}){
  const [[yaw,pitch],rotate]=useState([-.68,.58]);
  const {ref,view,pan,setView,size:viewport,unit}=usePlotView(200,flat);
  const drag=useRef<Gesture&{last?:Dot;edit:boolean;changed?:Sample;surface:boolean;center?:number[]}|undefined>(undefined);
  // Keep the initial fit independent of the eye direction and projection.
  // In 3D the bounding sphere leaves room for perspective foreshortening.
  const extent=useMemo(()=>data.list.reduce((r,p)=>Math.max(r,flat?
    Math.max(Math.abs(p.x),Math.abs(p.y))*123/178:Math.hypot(p.x,p.y,p.z)*123/164),range),[data,flat,range]);
  const {pos,vertices,lines,projection,camera}=useMemo(()=>{
    const projection=chartView(flat?0:yaw,flat?Math.PI/2:pitch,extent,view.scale,!flat&&perspective,viewport,flat?undefined:view.target);
    const camera=chartCamera(projection);
    const pos:Projection=p=>{
      const q=camera.project(p);
      return q?[200+view.x+q.x,200+view.y+q.y,q.z]:[Infinity,Infinity,-Infinity];
    };
    return {pos,vertices:data.list.map(p=>({pos:pos(p),p})).filter(v=>v.pos.every(Number.isFinite)),
      lines:facets(data,pos,view.scale),projection,camera};
  },[data,extent,yaw,pitch,view,flat,perspective,viewport]);
  const projected=point&&pos(point);
  const dot=projected&&projected.every(Number.isFinite)?projected:undefined;
  const hover=hoverPoint&&pos(hoverPoint);
  function cancel(){
    if(drag.current?.edit)previewMove();
    drag.current=undefined;
  }
  const interrupt=useEffectEvent(cancel);
  useEffect(()=>{
    function escape(e:KeyboardEvent){
      if(e.key==='Escape'&&drag.current){e.preventDefault();e.stopPropagation();interrupt();}
    }
    window.addEventListener('keydown',escape,true);
    window.addEventListener('blur',interrupt);
    return ()=>{
      window.removeEventListener('keydown',escape,true);
      window.removeEventListener('blur',interrupt);
    };
  },[]);
  const xy=gridAxes(!flat&&grid,axes,Math.sin(projection.pitch));
  // Bound the whole visible frustum, including pan, independently of the sampled section.
  const target=projection.target;
  const span=Math.hypot(viewport.w*unit/2+Math.abs(view.x),viewport.h*unit/2+Math.abs(view.y))/projection.pixels;
  const offset=target?Math.hypot(target.x,target.y,target.z):0;
  const {right,up}=chartAxes(projection.yaw,projection.pitch);
  const axesOnScreen=labels.map((label,i)=>{
    const end=(t:number)=>({x:i===0?t:0,y:i===1?t:0,z:i===2?t:0});
    const scale=Math.hypot(right[i],up[i]);
    const axisRange=projection.distance?offset+chartDepth.far*(projection.distance+span):
      scale>Number.EPSILON?(offset+span)/scale:0;
    const edge=axisRange?camera.segment(end(-axisRange),end(axisRange)):undefined;
    const [l,m]=pos(end(range*1.41));
    const xy=(p:Dot)=>[200+view.x+p.x,200+view.y+p.y].join(' ');
    return {label,color:axisColors[i],path:edge?'M'+xy(edge.a)+'L'+xy(edge.b):undefined,l,m};
  });
  function nearest(loc:DOMPoint,tolerance:number){
    let best:Sample|undefined,min=tolerance;
    for(const {pos:[x,y],p} of vertices){
      const d=Math.hypot(loc.x-x,loc.y-y);
      if(d<min){min=d;best=p;}
    }
    return best;
  }
  useChartNavigation(ref,flat,projection,extent,viewport,unit,view.scale,e=>{
    if(e.button||!dot)return false;
    const p=local(ref.current!,e.clientX,e.clientY);
    return Math.hypot(p.x-dot[0],p.y-dot[1])<pointPickRadiusPx*unit;
  },rotate,setView);
  function down(e:PlotEvent){
    if(!e.isPrimary||drag.current||![0,1,2].includes(e.button))return;
    const loc=local(e.currentTarget,e.clientX,e.clientY);
    const tolerance=pointPickRadiusPx*unit;
    const onDot=!!dot&&Math.hypot(loc.x-dot[0],loc.y-dot[1])<tolerance;
    const other=flat&&!onDot&&nearest(loc,tolerance);
    const mode=e.button!==0?'pan':onDot&&immovable?'fixed':onDot||other?'point':flat?'pan':'rotate';
    const surface=!!(e.target as Element).closest('[data-section-layer]');
    drag.current={surface,...begin(e,mode,view),last:onDot?point:other||undefined,
      center:onDot?dot:other?pos(other):undefined,edit:mode==='point'&&!!move&&onDot};
  }
  function update(e:PlotEvent,up=false){
    const g=drag.current;
    if(!g||g.id!==e.pointerId)return;
    const {dx,dy,x,y,distance}=g.motion(e);
    if(distance>=dragThresholdPx)g.moved=true;
    const loc=local(e.currentTarget,x,y);
    if(g.moved){
      if(flat&&g.mode==='pan')pan(e,g,loc);
      if(g.mode==='point'){
        const hit=g.center?new DOMPoint(g.center[0]+dx*unit,g.center[1]+dy*unit):loc;
        const sample=dragSample(data,pos,hit,g.last);
        if(sample&&(!g.last||sample.x!==g.last.x||sample.y!==g.last.y||sample.z!==g.last.z)){
          g.last=sample;
          if(g.edit){g.changed=sample;if(!up)previewMove(sample,g.key);}else pick(sample);
        }
      }
    }else if(up&&e.button===0&&g.mode!=='fixed'){
      const onDot=dot&&Math.hypot(loc.x-dot[0],loc.y-dot[1])<pointPickRadiusPx*unit;
      const sample=!onDot&&nearest(loc,Math.max(flat?14:24,200*view.scale/data.n));
      if(g.surface&&!visual.selected)selectFamily();
      else if(sample)pick(sample);
    }
    if(up){
      if(g.edit&&g.changed)move?.(g.changed,g.key);
      drag.current=undefined;
    }
  }
  return <svg ref={ref} className="klein-plot" viewBox="0 0 400 400" aria-label="Klein 截面" role="img" data-flat={flat} data-projection={perspective?'perspective':'orthographic'}
    onContextMenu={e=>e.preventDefault()} onPointerDown={down} onPointerMove={e=>update(e)}
    onPointerUp={e=>update(e,true)} onLostPointerCapture={cancel} onPointerCancel={cancel}>
    <title>{flat?'拖动点取成员, 拖动空白平移':'拖动点取成员, 空白旋转, 中键或右键平移'}</title>
    {grid&&!flat&&<ChartGrid projection={projection} view={view} size={viewport} unit={unit} axes={xy?axisColors:undefined}/>}
    {grid&&flat&&<g className="klein-grid">{Array.from({length:11},(_,i)=>{
      if(axes&&i===5)return null;
      const t=(i-5)*range/5,r=range;
      const pair=(x:number,y:number)=>pos({x,y,z:0}).slice(0,2).join(',');
      return <path key={i} d={'M'+pair(-r,t)+'L'+pair(r,t)+'M'+pair(t,-r)+'L'+pair(t,r)}/>;
    })}</g>}
    {axes&&axesOnScreen.map((axis,i)=>!axis.path||xy&&i<2?null:<path key={axis.label} d={axis.path} stroke={axis.color} strokeWidth="1.25"/>)}
    <g data-section-layer="" data-selected={visual.selected} data-hovered={visual.hovered} stroke={visual.color}
      strokeWidth={visual.size*(visual.hovered?2.3:1.3)} strokeDasharray={visual.dash} fill={visual.color}>
      {lines.length?<path d={lines} vectorEffect="non-scaling-stroke"
        stroke={visual.wireframe?visual.color:'none'} strokeLinecap="round"
        fillOpacity={visual.wireframe?0:visual.opacity} pointerEvents={!visual.wireframe&&visual.opacity<=.05?'none':'all'}/>:
        vertices.map(({pos:[x,y]},i)=><circle key={i} cx={x} cy={y} r={(flat?1.8:2.3)*visual.size}/>)}
    </g>
    {axes&&axesOnScreen.map(({label,color,l,m})=>Number.isFinite(l)&&Number.isFinite(m)&&<text key={'label-'+label} x={l} y={m+4} fill={color} textAnchor="middle">
      {label[0]}<tspan dy="3" fontSize="10">{label.slice(1)}</tspan>
    </text>)}
    {hover?.every(Number.isFinite)&&<circle cx={hover[0]} cy={hover[1]} r="6.5" stroke="var(--canvas)" strokeWidth="2" fill={hoverColor}/>}
    {dot&&(member?<g transform={'translate('+dot[0]+' '+dot[1]+') scale('+unit+')'}>
      <LineMemberMark {...member} draggable={!immovable} color={color}/>
    </g>:<circle data-draggable={!immovable} cx={dot[0]} cy={dot[1]} r="5.5" stroke="white" strokeWidth="2" fill={color}/>)}
    {!data.list.length&&<text x={size/2} y={size-12} textAnchor="middle" fill="currentColor">当前截面未采到实点</text>}
  </svg>;
}
