import type {ConstructionDefinition as Def} from '@projective3d/contracts';
import {useMemo} from 'react';
import {infinityPaths} from './infinityPaths';
import {local,type Axis,type Item,type Settings} from './infinityGeometry';
import {recordSheetLabel} from './planePublication';
import type {XY} from './planeGeometry';
import type {planeProjection} from './planeCamera';

export type DrawingProps={width:number;height:number;basis:Axis[];view:ReturnType<typeof planeProjection>;
  layers:Settings['layers'];labels:Settings['labels'];labelSize:number;item:Item;source:Def;name:string;
  selected:boolean;hover:boolean;focused:boolean;dark:boolean};
export function InfinityDrawing({width,height,basis,view,layers,labels,labelSize,item,source,name,selected,hover,focused,dark}:DrawingProps){
  const {k}=view;
  const screen=([x,y]:XY)=>view.screen([x,y,0]);
  const color=source.appearance?.color??(item.kind==='point'?(dark?'#a7cbff':'#2155a0'):item.kind==='curve'?(dark?'#6acbb1':'#177c66'):(dark?'#b1bed1':'#435572'));
  const ink=hover||focused?'#da731a':selected?'#3689e6':color;
  const [cx,cy]=screen([0,0]);
  const result=useMemo(()=>{
    if(item.kind==='absolute')return;
    const terms=item.h&&item.kind==='line'?item.h.map((coefficient,i)=>({coefficient,powers:[0,1,2].map(j=>+(i===j))})):item.terms;
    if(!terms)return;
    return infinityPaths(terms,basis,{left:-cx/k,right:(width-cx)/k,bottom:(cy-height)/k,top:cy/k});
  },[item,basis,cx,cy,k,width,height]);
  const edge=([a,b]:XY):XY=>{
    const ratio=Math.min(Math.max(1,width/2-32)/Math.abs(a),Math.max(1,height/2-28)/Math.abs(b));
    return [width/2+a*ratio,height/2-b*ratio];
  };
  const title=name+(item.command?'∞':'')+(item.suffix??'');
  const weight=(source.appearance?.size??1)*(item.kind==='point'?3.6:1.65)+(hover||selected?1:0);
  const path=result?.paths.map(ps=>'M'+ps.map(p=>screen(p).join(' ')).join('L')).join('');
  function label([x,y]:XY,atInfinity=false){
    if(!layers.labels&&!atInfinity)return null;
    const text=(layers.labels?title:'')+(atInfinity&&!item.command?'∞':'')+(layers.multiplicity&&(item.multiplicity??0)>1?' ×'+item.multiplicity:'');
    const [dx,dy]=labels[item.key]??[atInfinity&&x>width/2?-Math.min(80,text.length*11):8,atInfinity&&y<60?22:-8];
    const pos={x:x+dx,y:y+dy};
    return <g data-label="" data-object={source.id} data-publication="labels"
      ref={node=>{if(node)recordSheetLabel(node,{text,color:ink,...pos,size:labelSize});}}>
      <text {...pos} fill={ink} fontFamily="KaTeX_Math, serif" fontSize={labelSize} fontStyle="italic">{text}</text>
    </g>;
  }
  function point(pos:XY,border=false){
    if(!pos.every(Number.isFinite))return null;
    return <><circle cx={pos[0]} cy={pos[1]} r={Math.min(14,weight)} fill={ink} stroke={dark?'#232630':'white'} strokeWidth={1}/>
      <circle data-guide="hit" cx={pos[0]} cy={pos[1]} r={9} fill="transparent"/>{label(pos,border)}</>;
  }
  const h=item.h&&local(item.h,basis);
  const position:XY|undefined=h&&item.kind==='point'?(h[2]===0?edge([h[0],h[1]]):screen([h[0]/h[2],h[1]/h[2]])):undefined;
  const anchor=result?.paths[0];
  return <g data-direction={item.key} data-name={source.name} data-kind={item.kind} data-index={item.index}
      data-focused={focused||undefined} data-owner={source.id} className="horizon-shape">
    {item.kind==='absolute'&&<>
      <circle cx={cx} cy={cy} r={k} fill="none" stroke={ink} strokeDasharray="5 5" strokeWidth={selected?2:1.2}/>
      <circle data-guide="hit" cx={cx} cy={cy} r={k} fill="none" stroke="transparent" strokeWidth={10}/>
      {label([cx+k*.707,cy-k*.707])}</>}
    {position&&point(position,h?.[2]===0)}
    {path&&<>
      <path d={path} stroke={ink} strokeWidth={weight} fill="none" strokeLinejoin="round"/>
      <path data-guide="hit" d={path} stroke="transparent" strokeWidth={10} fill="none"/>
      {anchor&&label(screen(anchor.length===2?[anchor[0][0]*.28+anchor[1][0]*.72,anchor[0][1]*.28+anchor[1][1]*.72]:anchor[Math.floor(anchor.length/3)]))}
    </>}
    {result?.wholeEdge&&<><rect x={6} y={6} width={Math.max(0,width-12)} height={Math.max(0,height-12)} fill="none" stroke={ink} strokeDasharray="3 4"/>{label([width/2,30],true)}</>}
    {result?.points.map((p,i)=><g key={i}>{point(screen(p))}</g>)}
    {item.kind==='curve'&&result?.edge.map((p,i)=>{const [x,y]=edge(p);return <text key={i} x={x} y={y} fill={ink}>∞</text>;})}
  </g>;
}
