import {usePropertyOpen} from './PropertyBookmarks';
import {Formula,RootDefinition} from './Formula';
import {rootScope} from './isolatedRoot';
import {MathBlock,PropDrawer} from './PropertyPrimitives';
import {useState} from 'react';
import type {ConstructionDefinition,PointChart,HomogeneousInput} from '@projective3d/contracts';
import {fixedPoint,fixedBaryPoint,scalarLiteral,type PointInspection} from '@projective3d/basic/tetrahedron';
import {ParameterFields} from './ObjectFields';
import {exactNumber} from './MatrixEditor';
import {usePlaneMotion,type PlaneMotion} from './planeMotion';
import {useCopyCoordinates} from './ObjectCopy';

const charts:Record<PointChart,string>={affine:'直角',homogeneous:'齐次',barycentric:'重心',normalized:'归一化',original:'原权重'};
const names:Record<PointChart,string>={affine:'直角坐标',homogeneous:'世界齐次坐标',barycentric:'齐次重心坐标',normalized:'归一化重心坐标',original:'构造标架的原权重'};

export function PointCoordinates({point,coordinates,info,frame,dragging,motion,revision,disabled,onEdit,onBind,binding}:{
  point:ConstructionDefinition;coordinates:HomogeneousInput;info?:PointInspection;frame?:ConstructionDefinition;
  motion?:PlaneMotion;revision?:number;dragging?:boolean;disabled:boolean;onEdit(chart:PointChart,values:string[]):void;onBind?():void;binding?:'bind'|'rebind';
}){
  const live=usePlaneMotion(dragging?motion:undefined);
  const current=live&&live.snapshot.revision>(revision??-1)?live.results.get(point.id):undefined;
  if(dragging)info=undefined;
  if(current?.status==='valid'&&current.value.coordinates?.length===4&&!current.value.approximate)
    coordinates=current.value.coordinates as HomogeneousInput;
  const [preferred,setPreferred]=useState<PointChart>();
  const showComparison=usePropertyOpen('detail:coordinate-comparison');
  const own=point.tool.name==='BaryPoint'&&frame?.id===point.inputs[0];
  const showOriginal=fixedBaryPoint(point)&&!own;
  const canUse=(c:PointChart)=>c==='original'?showOriginal:c==='homogeneous'||(c==='affine'?!!info?.affine:c==='normalized'?!!info?.weights?.normalized:!!info?.weights);
  const suggested=own&&info?.weights?'barycentric':info?.affine?'affine':'homogeneous';
  const chart=preferred&&canUse(preferred)?preferred:suggested;
  const bary=chart==='barycentric'||chart==='normalized';
  const writable=fixedPoint(point)&&!(bary&&frame?.inputs.includes(point.id));
  const coords=chart==='original'?point.parameters.scalars!:chart==='affine'?info!.affine!:chart==='homogeneous'?coordinates:
    chart==='normalized'?info!.weights!.normalized!:info!.weights!.coordinates;
  const labels=bary||chart==='original'?['λ₁','λ₂','λ₃','λ₄']:['x','y','z','w'].slice(0,coords.length);
  const values=coords.map(scalarLiteral);
  const source=showComparison&&frame&&info?.weights?[...values,...coordinates,...info.weights.coordinates].join(','):values.join(',');
  const {format}=rootScope(source);
  useCopyCoordinates(chart,coords,frame?.name);
  return <div className="point-coordinates">
    <div className="coordinate-switch" role="group" aria-label="坐标表示">
      {(Object.keys(charts) as PointChart[]).map(c=>(c==='original'?showOriginal:frame||c==='affine'||c==='homogeneous')&&
        <button type="button" key={c} aria-label={names[c]} title={names[c]} aria-pressed={chart===c}
          disabled={!canUse(c)} onClick={()=>setPreferred(c)}>{charts[c]}</button>)}
    </div>
    {dragging?<div className="coordinate-values" role="group" aria-label={names[chart]}>
      {values.map((value,i)=><div className="property-row math-value" key={i}>
        <span><Formula>{labels[i]}</Formula></span>
        <div className="live-coordinate">{value}</div>
      </div>)}
    </div>:writable?<ParameterFields key={JSON.stringify([chart,values])} tool="Point" labels={labels} values={values}
      disabled={disabled||!info} onApply={v=>onEdit(chart,v)}/>:
      <div className="coordinate-values" role="group" aria-label={names[chart]}>
        {coords.map((c,i)=><div className="property-row math-value" key={i}>
          <span><Formula>{labels[i]}</Formula></span>
          <div><Formula>{format(exactNumber(c))}</Formula></div>
        </div>)}
      </div>}
    <RootDefinition source={source}/>
    {frame&&info?.weights&&<PropDrawer name="detail:coordinate-comparison" title="坐标对照">
      {showComparison&&<>
        <MathBlock compact label="世界齐次坐标">
          <Formula>{format('('+coordinates.map(exactNumber).join(' : ')+')')}</Formula>
        </MathBlock>
        <MathBlock compact label={<><Formula>{frame.name}</Formula> 重心坐标</>}>
          <Formula>{format('('+info.weights.coordinates.map(exactNumber).join(' : ')+')')}</Formula>
        </MathBlock>
      </>}
    </PropDrawer>}
    {info?.error&&<div className="object-state" role="status">{info.error}</div>}
    {frame&&binding&&onBind&&info?.weights&&<button type="button" className="card-link" onClick={onBind} disabled={disabled}>
      {binding==='bind'?'绑定到 ':'重新绑定到 '}<Formula>{frame.name}</Formula>
    </button>}
  </div>;
}
