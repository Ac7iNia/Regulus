import {memo,useId} from 'react';
import {gridStep} from '@projective3d/render';
import {chartCamera,chartGrid,gridFade,gridFarFraction,type ParamView} from './linePlacement';

type Props={
  projection:ParamView;
  view:{x:number;y:number};
  size:{w:number;h:number};
  unit:number;
  axes?:readonly string[];
};

// Both charts use a 400-unit SVG viewBox and a centered projection. Group
// grid paths by direction and spacing, so panning never creates a DOM node
// per line. SVG gradients follow the horizon on either side of the plane.
export const ChartGrid=memo(function ChartGrid({projection,view,size,unit,axes}:Props){
  const id=useId(),camera=chartCamera(projection),step=gridStep(unit/projection.pixels);
  const cx=200+view.x,cy=200+view.y;
  const lines=chartGrid(projection,view,{x:size.w*unit/2,y:size.h*unit/2},step);
  const paths={x:['','',''],y:['','','']};
  for(const {axis,major,a,b} of lines){
    const edge=camera.segment(a,b);if(!edge)continue;
    const index=axes&&a[axis]===0?2:Number(major);
    paths[axis][index]+='M'+(cx+edge.a.x)+' '+(cy+edge.a.y)+'L'+(cx+edge.b.x)+' '+(cy+edge.b.y);
  }
  return <g className="klein-grid chart-grid" aria-hidden="true">
    {(['x','y'] as const).flatMap(axis=>paths[axis].map((d,index)=>{
      if(!d)return null;
      // The zero line of the constant-x family is the y axis and vice versa.
      const colored=index===2,major=index===1,key=id+axis+index;
      const ink=colored?axes![axis==='x'?1:0]:'currentColor';
      const {horizon,opacity}=gridFade(projection,unit,step,axis,major||colored);
      return <g key={key}>
        {!!horizon&&<defs>
          <linearGradient id={key} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={cy+(gridFarFraction-2)*horizon} y2={cy+gridFarFraction*horizon}>
            {Array.from({length:17},(_,i)=><stop key={i} offset={i/16} stopColor={ink} stopOpacity={opacity(gridFarFraction-2+i/8)}/>)}
          </linearGradient>
        </defs>}
        <path d={d} className={major?'major':undefined} vectorEffect="non-scaling-stroke"
          stroke={horizon?'url(#'+key+')':ink} opacity={horizon?1:opacity(0)}
          strokeOpacity={colored?.68:undefined} strokeWidth={colored?1:undefined}
          data-axis={colored?(axis==='x'?'y':'x'):undefined}/>
      </g>;
    }))}
  </g>;
});
