import type {ConstructionDefinition as Definition} from '@projective3d/contracts';

export const fixedRelations={range:'FixedRange',correlation:'FixedCorrelation',planarPolarity:'FixedPlanarPolarity',
  klein:'FixedKleinMap',biform:'FixedBiform',ruling:'FixedRulingMap'} as const;
export const triangleLiteral='CremonaTriangleLiteral';
export const relationLiterals=[...Object.values(fixedRelations),triangleLiteral];

export function relationKind(d:Definition|undefined){
  if(d?.kind!=='matrix'||d.tool?.package!=='projective3d.basic')return;
  if(/^(Range|PGDesarguesInvolution|FixedRange$)/.test(d.tool.name))return 'range';
  if(/^(PlaneCorrelation(Between|Pairs|OnPlanes|Mixed(OnPlanes)?)?|Compose(MapPlaneCorrelation|PlaneCorrelationMap)|Polarity(curve|circle)|(Fixed|Inverse)PlanarPolarity)$/.test(d.tool.name))return 'planarPolarity';
  if(/^(SpatialCorrelation|BaryCorrelation(Points)?|Correlation(Pairs)?|(Fixed|Inverse)Correlation|Compose(MapCorrelation|CorrelationMap)|Polarity(quadric|sphere)|NullPolarity(lineFamily|curve)|(Bary)?(ConjugateCorrelation|HermitianPolarity)(Points)?)$/.test(d.tool.name))return 'correlation';
  if(d.tool.name==='FixedKleinMap')return 'klein';
  if(d.tool.name==='FixedBiform')return 'biform';
  if(/^(RulingMap(Curve|Pair|Inverse)|FixedRulingMap)$/.test(d.tool.name))return 'ruling';
  if(/^Klein(Bary)?LiftCorrelation$/.test(d.tool.name))return 'correlation';
  if(/^Klein(KleinMap(Space|Matrix)|(Bary)?CorrelationKleinMap|BaryKleinMap|KleinInverse|ComposeKlein)$/.test(d.tool.name))return 'klein';
  if(/^Biform(Bound|AfterRange|BeforeRange|Correspondence|Compose|ReverseCorrespondence|IteratedCorrespondence)$/.test(d.tool.name))return 'biform';
}

// A construction must have a stable output kind before evaluation. Recover
// it from ordered anchors, even during a temporary degeneration of a map.
export function rangeEndpoint(d:Definition,all:readonly Definition[],inverse:boolean){
  const byId=new Map(all.map(x=>[x.id,x]));
  for(let i=0;i<=all.length;i++){
    const op=d.tool.name;
    if(op==='FixedRange'){
      const tag=String(d.parameters.literal?.[inverse?0:36]);
      if(tag==='1'||tag==='2'||tag==='3')return tag==='1'?'Point':tag==='2'?'Line':'Plane';
      break;
    }
    // A perspective factor preserves the parent pencil's element kind.
    if(op!=='RangeCompose'&&op!=='RangeInverse'&&op!=='RangePerspectiveFactor'){
      if(op==='RangePerspectiveMapRays'||op==='RangePerspectiveMapDual'||!inverse&&op==='RangePerspectiveMapPointLine')return 'Line';
      if(op==='RangePerspectiveMapPlanes'||!inverse&&op==='RangePerspectiveMapPointPlane')return 'Plane';
      if(!/^Range((Dual)?Correspondence|Involution)/.test(op))return 'Point';
      const k=byId.get(d.inputs[inverse?0:d.inputs.length-1])?.kind;
      return k==='line'||k==='segment'?'Line':k==='plane'?'Plane':'Point';
    }
    const parent=byId.get(d.inputs[op==='RangeCompose'&&inverse?1:0]);
    if(!parent||relationKind(parent)!=='range')break;
    if(op==='RangeInverse')inverse=!inverse;
    d=parent;
  }
  throw Error('无法确定对应元素类型, 请明确指定点, 线或面');
}
