import {useEffectEvent,useId,useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import type {ConstructionDefinition,DefaultStyles} from '@projective3d/contracts';
import {dragMotion} from '@projective3d/interaction';
import {objectColors} from '@projective3d/basic';
import {inheritedStyleFor} from '@projective3d/document';
import {dependencyIndex,upstreamUses} from './dependencyGraph';
import {arrowNotch,layoutDependencies} from './dependencyLayout';
import {Formula} from './Formula';
import {Icon} from './Icon';
import {ObjectGlyph} from './ObjectGlyph';
import {objectGlyphType as objectType,objectTypeNames,type ObjectResults} from './objectTypes';
import './dependencyCanvas.css';

export type DependencyNode={id:string;name:string;inputs:readonly string[];typeLabel:string;glyph:ReactNode};
type Props={
  nodes?:readonly DependencyNode[];
  definitions:readonly ConstructionDefinition[];names:ReadonlyMap<string,string>;results?:ObjectResults;
  styles?:DefaultStyles;selection?:readonly string[];focus?:{id:string};
  locate?(id:string,extend?:boolean):void;
  root?:string;compact?:boolean;expand?():void;
};
type View={x:number;y:number;scale:number};
type Drag={id:number;motion:ReturnType<typeof dragMotion>;view:View};
type Relative={side:string;detail:string};

function relatives(definitions:readonly (ConstructionDefinition|DependencyNode)[],id:string,names:Props['names']){
  const graph=dependencyIndex(definitions)(id),links=new Map<string,Relative>();
  if(!graph)return links;
  const name=(d:ConstructionDefinition|DependencyNode)=>names.get(d.id)??d.name;
  const uses=upstreamUses(graph.upstream);
  for(const [side,branch] of [['上游',graph.upstream],['下游',graph.downstream]] as const){
    for(const {object,slots} of branch.direct)links.set(object.id,{side,detail:'输入 '+slots.join(', ')});
    for(const {object,via,distance} of branch.indirect){
      const through=side==='上游'?uses.get(object.id)?.map(name).join(', '):undefined;
      links.set(object.id,{side:'间接'+side,detail:'经 '+(through??name(via))+', '+distance+' 步'});
    }
  }
  return links;
}

function zoom(view:View,multiple:number,dx=0,dy=0){
  const scale=Math.min(3,Math.max(0.0001,view.scale*multiple));
  const delta=1/view.scale-1/scale;
  return {scale,x:view.x+dx*delta,y:view.y+dy*delta};
}

export function DependencyGraph({definitions,nodes,names,results,styles,selection,focus,locate,root,compact=false,expand}:Props){
  const host=useRef<HTMLDivElement>(null),drag=useRef<Drag|undefined>(undefined);
  const marker=useId();
  const [size,resize]=useState({width:0,height:0});
  const [manual,move]=useState<View>();
  const [hover,highlight]=useState<string>();
  const byId=useMemo(()=>new Map(definitions.map(d=>[d.id,d])),[definitions]);
  const nodeById=useMemo(()=>nodes&&new Map(nodes.map(node=>[node.id,node])),[nodes]);
  const items=nodes??definitions;
  const related=useMemo(()=>root===undefined?undefined:relatives(items,root,names),[items,root,names]);
  const visible=useMemo(()=>items.filter(d=>(!('internal' in d)||!d.internal)&&(!related||d.id===root||related.has(d.id)))
    .map(d=>({id:d.id,name:names.get(d.id)??d.name,inputs:d.inputs.filter(id=>!byId.get(id)?.internal)})),[items,root,related,names,byId]);
  // Don't rebuild the layout or reset the camera while geometry or styles change.
  const structure=useMemo(()=>JSON.stringify(visible),[visible]);
  const aspect=compact||!size.height?1.5:Math.max(.5,Math.min(3,Math.round(4*size.width/size.height)/4));
  const normal=useMemo(()=>layoutDependencies(visible,compact,aspect),[structure,compact,aspect]);
  const dense=compact||size.width>0&&(normal.width>(size.width-42)*1.26||normal.height>(size.height-42)*1.26);
  const layout=useMemo(()=>dense&&!compact?layoutDependencies(visible,true,aspect):normal,[normal,dense,compact]);
  const selected=useMemo(()=>new Set(root===undefined?selection:[root]),[selection,root]);
  const margin=compact?10:dense?16:24;
  const fit=Math.min(compact?1:1.15,Math.max(1,size.width-margin*2)/Math.max(1,layout.width),
    Math.max(1,size.height-margin*2)/Math.max(1,layout.height));
  const view=manual??{x:layout.width/2,y:layout.height/2,scale:size.width?fit:1};
  const {scale}=view;
  const x=size.width/2-view.x*scale,y=size.height/2-view.y*scale;

  useLayoutEffect(()=>{
    const el=host.current!;
    const update=()=>resize(old=>{
      const {clientWidth:width,clientHeight:height}=el;
      return width&&height&&(width!==old.width||height!==old.height)?{width,height}:old;
    });
    update();
    const observer=new ResizeObserver(update);
    observer.observe(el);
    return ()=>observer.disconnect();
  },[]);
  useLayoutEffect(()=>{move(undefined);highlight(undefined);},[layout,root]);
  useLayoutEffect(()=>{
    const node=focus&&layout.nodes.find(n=>n.id===focus.id);
    if(node)move(v=>({x:node.x,y:node.y,scale:Math.max(1,v?.scale??1)}));
  },[focus]);

  const wheel=useEffectEvent((event:WheelEvent)=>{
    // Preserve ordinary scrolling through the properties sidebar.
    if(!layout.nodes.length||compact&&!event.ctrlKey&&!event.metaKey)return;
    event.preventDefault();
    const rect=host.current!.getBoundingClientRect();
    const delta=event.deltaY*(event.deltaMode ? .04 : .0016);
    const factor=Math.exp(-Math.max(-1,Math.min(1,delta)));
    move(v=>zoom(v??view,factor,event.clientX-rect.left-rect.width/2,event.clientY-rect.top-rect.height/2));
  });
  useLayoutEffect(()=>{
    const el=host.current!;
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>el.removeEventListener('wheel',wheel);
  },[]);

  const start=(e:PointerEvent<HTMLDivElement>)=>{
    if(!e.isPrimary||e.button>2||!e.button&&(e.target as Element).closest('button'))return;
    e.preventDefault();
    e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,motion:dragMotion(e),view};
    e.currentTarget.dataset.panning='';
  };
  const pan=(e:PointerEvent<HTMLDivElement>)=>{
    const p=drag.current;
    if(!p||p.id!==e.pointerId)return;
    const {dx,dy}=p.motion(e);
    move({x:p.view.x-dx/p.view.scale,y:p.view.y-dy/p.view.scale,scale:p.view.scale});
  };
  const stop=(e:PointerEvent<HTMLDivElement>)=>{
    if(drag.current?.id!==e.pointerId)return;
    drag.current=undefined;
    delete e.currentTarget.dataset.panning;
  };
  const adjust=(factor:number)=>move(v=>zoom(v??view,factor));
  const nodeAction=root===undefined?'选择':compact?'定位':'查看';

  // Pan and zoom only transform the shared drawing plane. Reuse formula
  // nodes while the camera moves, and also while adjacent arrows light up.
  const buttons=useMemo(()=>layout.nodes.map(({id,width,height,x,y})=>{
    const object=nodeById?.get(id)??byId.get(id)!,name=names.get(id)??object.name;
    let glyph:ReactNode,typeLabel:string;
    if('glyph' in object)({glyph,typeLabel}=object);
    else{
      const type=objectType(object,results?.get(id));
      const color=object.appearance?.color??(object.tool&&inheritedStyleFor(styles,object,byId)?.color)??objectColors[object.kind];
      glyph=<ObjectGlyph kind={type} color={color}/>;
      typeLabel=objectTypeNames[type];
    }
    const relative=related?.get(id),label=typeLabel+' '+name;
    const description=relative?relative.side+' '+label+', '+relative.detail:label;
    const inputs=Array.from(new Set(object.inputs.filter(id=>!byId.get(id)?.internal)),input=>names.get(input)??nodeById?.get(input)?.name??byId.get(input)?.name??input);
    const source=inputs.length?'由 '+inputs.join(', ')+' 构造':undefined;
    return <button key={id} type="button" className="dependency-node" data-object-id={id} data-rename-object={nodes?undefined:id}
      aria-label={nodeAction+description} aria-description={source} title={source?label+' '+source:label}
      aria-pressed={selected.has(id)} disabled={!locate} style={{width,height,left:x-width/2,top:y-height/2}}
      onPointerEnter={()=>highlight(id)} onPointerLeave={()=>highlight(undefined)}
      onClick={e=>locate?.(id,e.ctrlKey||e.metaKey)}>
      {glyph}
      <span className="object-name"><Formula>{name}</Formula></span>
    </button>;
  }),[layout,byId,nodes,nodeById,names,results,styles,selected,related,nodeAction,locate]);
  const arrows=useMemo(()=>layout.edges.map(({from,to,path},i)=>{
    const lit=hover?from===hover||to===hover:selected.has(from)||selected.has(to);
    const state=lit?'selected':'base';
    return <path key={i} className={'dependency-edge '+state} data-from={from} data-to={to}
      d={path} markerEnd={'url(#'+marker+state+')'}/>;
  }),[layout,hover,selected,marker]);

  const controls=layout.nodes.length>0&&<div className="dependency-navigation" role="group" aria-label="调整依赖图">
    <button type="button" title="缩小" aria-label="缩小依赖图" onClick={()=>adjust(1/1.25)}><Icon name="minus" size={16}/></button>
    <button type="button" title="放大" aria-label="放大依赖图" onClick={()=>adjust(1.25)}><Icon name="plus" size={16}/></button>
    <button type="button" title="显示全部节点" aria-label="显示全部节点" onClick={()=>move(undefined)}><Icon name="focus" size={16}/></button>
    {expand&&<button type="button" className="dependency-open" onClick={expand} title="展开依赖图" aria-haspopup="dialog">
      <Icon name="floatWindow" size={14}/>依赖图
    </button>}
  </div>;

  return <div className="dependency-canvas" data-compact={compact||undefined} data-dense={dense||undefined}>
    <div ref={host} className="dependency-surface" tabIndex={0} role="group"
      aria-label={root===undefined?'全局依赖图':'对象依赖图'} aria-description="箭头从输入指向构造结果. 拖动画布可平移, 加减键缩放, Home 键显示全部."
      style={{height:compact?Math.min(308,layout.height+margin*2):undefined,backgroundPosition:x+'px '+y+'px'}}
      onContextMenu={e=>e.preventDefault()} onPointerDown={start} onPointerMove={pan} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      onFocus={e=>{
        if(e.target===e.currentTarget||!e.target.matches(':focus-visible'))return;
        const node=layout.nodes.find(n=>n.id===e.target.dataset.objectId);
        if(node&&(x+(node.x-node.width/2)*scale<0||y+(node.y-node.height/2)*scale<0||
          x+(node.x+node.width/2)*scale>size.width||y+(node.y+node.height/2)*scale>size.height))
          move({x:node.x,y:node.y,scale});
      }}
      onKeyDown={e=>{
        if(e.ctrlKey||e.metaKey||e.altKey)return;
        switch(e.key){
          case 'Home':move(undefined);break;
          case '+':case '=':adjust(1.25);break;
          case '-':adjust(1/1.25);break;
          case 'ArrowLeft':move({...view,x:view.x-48/scale});break;
          case 'ArrowRight':move({...view,x:view.x+48/scale});break;
          case 'ArrowUp':move({...view,y:view.y-48/scale});break;
          case 'ArrowDown':move({...view,y:view.y+48/scale});break;
          default:return;
        }
        e.preventDefault();e.stopPropagation();
      }}>
      {!layout.nodes.length?<p role="status">{nodes?'还没有代数对象':'还没有几何对象'}</p>:<div className="dependency-plane"
        style={{transform:'translate('+x+'px,'+y+'px) scale('+scale+')'}}>
        <svg aria-hidden="true" width={layout.width} height={layout.height}>
          <defs>
            {['base','selected'].map(state=><marker key={state} id={marker+state} markerUnits="userSpaceOnUse"
              markerWidth="9" markerHeight="8" refX={arrowNotch} refY="4" orient="auto">
              <path d={'M0 0 8 4 0 8 '+arrowNotch+' 4Z'} className={'dependency-head '+state}/>
            </marker>)}
          </defs>
          {arrows}
        </svg>
        {buttons.length<=200||!size.width?buttons:buttons.filter((_,i)=>{
          const node=layout.nodes[i];
          return x+(node.x+node.width)*scale>=0&&y+(node.y+node.height)*scale>=0&&
            x+(node.x-node.width)*scale<=size.width&&y+(node.y-node.height)*scale<=size.height;
        })}
      </div>}
    </div>
    {controls}
  </div>;
}
