import type {ConstructionDefinition as Definition} from '@projective3d/contracts';
import type {SessionState} from '@projective3d/document';
import {rangeEndpoint,relationKind,type ToolDescriptor} from '@projective3d/basic';
import {acceptsValue,compatibleKind,projectivePairing} from '@projective3d/library';
import {tools} from './toolkit.ts';

import type {MapTool} from './mapTools.ts';
export {mapToolTitle,type MapTool} from './mapTools.ts';

export function mapToolFor(d:Definition,preferred?:MapTool):MapTool|undefined{
  if(d.internal)return;
  if(d.kind==='projectiveMap')return 'MapCreate';
  switch(relationKind(d)){
    case 'correlation':case 'planarPolarity':return 'CorrelationCreate';
    case 'range':
      if(preferred==='CorrespondenceCreate')return preferred;
      if(/^Range(DualCorrespondence|PerspectiveMapPointPlane)/.test(d.tool.name))return 'CorrelationCreate';
      return preferred==='MapCreate'?preferred:'CorrespondenceCreate';
    case 'biform':case 'ruling':return 'CorrespondenceCreate';
    case 'klein':return 'KleinCreate';
  }
}

type Results=SessionState['results'];
export type MapVariant={
  id:string;label:string;slots:string[];fields:string[];defaults:string[];
  pairs?:number;frame?:boolean;distinct?:boolean;conjugate?:string;candidates:ToolDescriptor[];
  spatial?:'direct'|'dual';
};

// Keep the two columns in the same order in every form. A lone target
// carrier goes between the triples in the underlying command.
function ordered<T>(id:string,items:readonly T[]){
  return id==='targetCurve'?[...items.slice(1,4),items[0],...items.slice(4)]:[...items];
}
const relations=tools.filter(t=>t.projectiveRelation||t.id==='ProjectiveMap');
const pairs=(n:number)=>['原像','像'].flatMap(side=>Array.from({length:n},(_,i)=>side+(i+1)));
// SpatialCorrespondence and SpatialCorrelation are variadic. The nominal
// all-lines signature controls layout only. Each row has its own input kind.
function spatial(n:4|5|6,dual=false):MapVariant{
  const slots=pairs(n);
  const candidates=tools.filter(t=>t.id===(dual?'SpatialCorrelation':'SpatialCorrespondence')).map(t=>({...t,inputs:slots.map(()=>'line' as const)}));
  const id=dual?n===6?'correlationPairs':'correlation'+n:'spatial'+n;
  return {id,label:'四至六对元素',slots,pairs:n,candidates,fields:[],defaults:[],spatial:dual?'dual':'direct'};
}
const spatialKind=(d:Definition)=>d.kind==='segment'?'line':d.kind;
const dualKind=(kind:string)=>kind==='point'?'plane':kind==='plane'?'point':kind;
function spatialSlot(v:MapVariant,selected:(Definition|undefined)[],i:number,d:Definition){
  const kind=spatialKind(d),first=selected[i-v.pairs!];
  return (kind==='point'||kind==='line'||kind==='plane')&&(!first||
    spatialKind(first)===(v.spatial==='dual'?dualKind(kind):kind));
}
function variant(id:string,label:string,slots:string[],select:string|((t:ToolDescriptor)=>boolean),
  options:Pick<MapVariant,'pairs'|'frame'|'distinct'|'conjugate'>={}):MapVariant{
  const candidates=relations.filter(t=>t.inputs.length===slots.length&&
    (typeof select==='string'?t.command===select:select(t)));
  const fields=[...(candidates[0]?.fields??[])];
  const defaults=id==='reyeFrame'?['4/3','1','2','3']:fields.map((field,i)=>candidates[0]?.defaults?.[i]??(field==='特征值比'?'2':'1'));
  return {id,label,slots,fields,defaults,candidates,...options};
}
function planeFrame(id:string,dual:boolean,onPlanes=false){
  const prefix=dual?'PlaneCorrelation':'PlaneCorrespondence';
  const slots=[...onPlanes?['原平面','像平面']:[],...pairs(4)];
  const form=variant(id,dual?'四对对偶元素':onPlanes?'指定载面':'由元素确定载面',slots,
    t=>t.id.startsWith(prefix)&&!t.id.includes('Mixed'),{pairs:4});
  // The mixed descriptor is variadic. Expand its four rows into concrete
  // signatures so that pickers, preselection and submission share one rule.
  // Keep the existing IDs for four points and for direct four-line maps.
  const mixed=relations.find(t=>t.id===prefix+'Mixed'+(onPlanes?'OnPlanes':''));
  const pairing=mixed&&projectivePairing(mixed.id);
  if(mixed&&pairing)for(let mask=0;mask<16;mask++){
    const source=Array.from({length:4},(_,i)=>mask&(1<<i)?'line' as const:'point' as const);
    const target=dual?source.map(k=>k==='point'?'line' as const:'point' as const):source;
    const inputs=[...mixed.inputs.slice(0,slots.length-8),...source,...target];
    if(pairing.accepts(inputs))form.candidates.push({...mixed,inputs});
  }
  return form;
}
const triple=(t:ToolDescriptor)=>t.command==='Correspondence'&&t.id.startsWith('Range')&&t.inputs[0]!=='matrix';
const involution=(t:ToolDescriptor)=>t.id.startsWith('RangeInvolution')&&t.inputs[0]!=='curve'&&t.inputs[0]!=='circle';
const curveInvolution=(t:ToolDescriptor)=>t.id.startsWith('RangeInvolution')&&!involution(t);
const axis=['中心','轴线或轴面'];
const planar=['载面','中心','轴线'];
const fixed=['第一不动元素','第二不动元素'];
const conjugate=['第一对原像','第一对像','第二对原像','第二对像'];
const pencil=['第一条曲线或曲面','第二条曲线或曲面','截线'];
const method=(id:string,label:string,...variants:MapVariant[])=>({id,label,variants});
export const mapMethods=[
  method('range','一维对应 (三对元素)',
    variant('triples','点列, 线束或面束',pairs(3),triple,{pairs:3}),
    variant('sourceCurve','原像在曲线上',['原曲线',...pairs(3)],t=>triple(t)&&['curve','circle'].includes(t.inputs[0]),{pairs:3}),
    variant('targetCurve','像在曲线上',['像曲线',...pairs(3)],t=>triple(t)&&['curve','circle'].includes(t.inputs[3]),{pairs:3}),
    variant('curves','两端都在曲线上',['原曲线','像曲线',...pairs(3)],triple,{pairs:3})),
  method('plane','平面对应 (四对点线元素)',planeFrame('planePairs',false),planeFrame('onPlanes',false,true)),
  method('spatial','空间对应 (四至六对元素)',spatial(4),spatial(5),spatial(6)),
  method('klein','Klein 直线变换',
    variant('kleinMap','由空间变换诱导',['空间射影变换'],t=>t.id==='KleinKleinMapSpace'),
    variant('kleinMatrix','由当前标架下的矩阵确定',['四阶或六阶矩阵'],t=>t.id==='KleinKleinMapMatrix'),
    variant('kleinDual','由点面相关诱导',['点面相关或四阶矩阵'],'CorrelationKleinMap'),
    variant('liftCollineation','反求空间共线变换',['Klein 变换或六阶矩阵'],'LiftCollineation'),
    variant('liftCorrelation','反求点面相关',['Klein 变换或六阶矩阵'],'LiftCorrelation')),
  method('linear','点列对应 (二阶矩阵)',
    variant('oneBasis','同一组基',['二阶矩阵','第一基点','第二基点'],t=>t.id==='RangeCorrespondenceMatrix2',{distinct:true}),
    variant('twoBases','两组基',['二阶矩阵',...pairs(2)],t=>t.id==='RangeCorrespondenceMatrix4',{pairs:2}),
    variant('unitBasis','同一组基和单位点',['二阶矩阵','第一基点','第二基点','单位点'],t=>t.id==='RangeCorrespondenceMatrix3',{distinct:true}),
    variant('unitBases','带单位点的基',['二阶矩阵',...pairs(3)],t=>t.id==='RangeCorrespondenceMatrix6',{pairs:3})),
  method('perspective','中心投影',
    variant('project','两平面之间',['中心','原平面','像平面'],'Perspective')),
  method('linePerspective','一维透视',
    variant('lineProject','共面点列的中心投影',['中心','原直线','像直线'],t=>t.id==='RangePerspectiveMap'),
    variant('axisProject','异面点列的轴投影',['投影轴','原直线','像直线'],t=>t.id==='RangePerspectiveMapAxis'),
    variant('rayProject','共截线的两线束',['公共截线','原中心','像中心'],t=>t.id==='RangePerspectiveMapRays'),
    variant('dualProject','同心线束的对偶透视',['公共截轴','原平面','像平面'],t=>t.id==='RangePerspectiveMapDual'),
    variant('planeProject','共截线的两面束',['公共截线','原束第一面','原束第二面','像束第一面','像束第二面'],t=>t.id==='RangePerspectiveMapPlanes'),
    variant('pointLineProject','点列到线束',['原直线','线束中心'],t=>t.id==='RangePerspectiveMapPointLine'),
    variant('pointPlaneProject','点列到面束',['原直线','面束轴线'],t=>t.id==='RangePerspectiveMapPointPlane')),
  method('central','中心共线变换',
    variant('centralPair','一对对应点 (含透射)',[...axis,'原像点','像点'],'CentralCollineation'),
    variant('homology','特征值比',axis,'Homology'),
    variant('homologyPlane','指定载面和特征值比',planar,'Homology'),
    variant('elation','中心在轴面上',['中心','轴面'],'Elation'),
    variant('elationPlane','中心在轴线上',planar,'Elation')),
  method('involution','双轴对合',
    variant('biaxial','两条异面直线',['第一条轴线','第二条轴线'],t=>t.command==='Involution'&&t.inputs[0]==='line',{distinct:true})),
  method('rangeInvolution','一维对合',
    variant('fixed','两个不动元素',fixed,involution,{distinct:true}),
    variant('conjugate','两对共轭元素',conjugate,involution,{distinct:true}),
    variant('single','一对共轭和不动元素',[...conjugate.slice(0,2),'不动元素'],involution,{distinct:true}),
    variant('curveSingle','曲线上一对共轭点和不动点',['载体曲线',...conjugate.slice(0,2),'不动点'],curveInvolution,{distinct:true}),
    variant('curveFixed','曲线上两个不动点',['载体曲线',...fixed],curveInvolution,{distinct:true}),
    variant('curveConjugate','曲线上两对共轭点',['载体曲线',...conjugate],curveInvolution,{distinct:true})),
  method('polarInvolution','二次对象在直线上的共轭点对合',
    variant('polarLine','直线上的共轭点对合',['二次曲线或曲面','直线'],t=>t.id.startsWith('RangePolarInvolution'))),
  method('fregier','圆锥曲线中心对合',
    variant('fregierAuto','给定中心',['圆或圆锥曲线','中心'],'FregierInvolution'),
    variant('fregierSeed','指定曲线上一点',['圆或圆锥曲线','中心','曲线上一点'],'FregierInvolution')),
  method('desargues','Desargues 截线对合',
    variant('pencil','两条曲线或两张曲面',pencil,'DesarguesInvolution',{distinct:true}),
    variant('fourPoints','四个共面点',['点 A','点 B','点 C','点 D','截线'],'DesarguesInvolution',{distinct:true})),
  method('twisted','扭三次曲线的空间变换',
    variant('twistedPairs','同一曲线上的三对点',['扭三次曲线',...pairs(3)],'ProjectiveMap',{pairs:3}),
    variant('twistedBetween','两条曲线上的三对点',['原曲线','像曲线',...pairs(3)],'ProjectiveMap',{pairs:3}),
    variant('twistedMatrix','同一曲线的参数变换',['扭三次曲线','二阶矩阵'],'ProjectiveMap'),
    variant('twistedMatrixBetween','两条曲线的参数变换',['原曲线','像曲线','二阶矩阵'],'ProjectiveMap')),
  method('entries','四阶矩阵',
    variant('entries','四阶矩阵',['代表矩阵'],t=>t.id==='ProjectiveMap',{frame:true,conjugate:'SemilinearMap'})),
  method('reye','Reye 变换',
    variant('reyeFrame','特征四面体和特征值',['特征四面体'],t=>t.command==='ReyeMap'&&t.inputs[0]==='tetrahedron'),
    variant('reyeComplex','Reye 线丛',['线丛'],t=>t.id==='KleinReyeMap'),
    variant('reyePair','线丛与一对对应点',['线丛','原像点','像点'],t=>t.id==='KleinReyeMapPair')),
  method('correlation','空间相关',spatial(4,true),spatial(5,true),spatial(6,true),
    variant('correlationMatrix','四阶矩阵',['四阶矩阵'],'Correlation',{frame:true,conjugate:'ConjugateCorrelation'})),
  method('planeCorrelation','平面相关',
    planeFrame('planeDualPairs',true),planeFrame('planeDualOnPlanes',true,true),
    variant('planeDualMatrix','同一平面',['原平面','三阶矩阵'],t=>t.id==='PlaneCorrelation'),
    variant('planeDualBetween','三阶矩阵',['原平面','像平面','三阶矩阵'],t=>t.id==='PlaneCorrelationBetween')),
  method('dualRange','一维对射',
    variant('dualTriples','点列与面束, 两线束或两母线族',pairs(3),'RangeDualCorrespondence',{pairs:3}),
    variant('dualPointPlane','点列到面束的透视',['原直线','面束轴线'],t=>t.id==='RangePerspectiveMapPointPlane')),
  method('lift','由曲线或母线对应提升',
    variant('conicLift','圆锥曲线对应',['圆锥曲线对应'],t=>t.id==='ConicLift'),
    variant('conicLiftPairs','两圆锥曲线和三对点',['原曲线','像曲线',...pairs(3)],'ConicLift',{pairs:3}),
    variant('quadricLift','两组母线族对应',['第一族对应','第二族对应'],'QuadricLift',{distinct:true})),
  method('polarity','空间配极与零配极',
    variant('quadricPolarity','二次曲面或球',['二次曲面或球'],t=>t.id==='Polarityquadric'||t.id==='Polaritysphere'),
    variant('nullPolarity','线性线丛或扭三次曲线',['线丛或曲线'],t=>t.id==='NullPolaritylineFamily'||t.id==='NullPolaritycurve')),
  method('planarPolarity','平面配极',
    variant('planarPolarity','圆锥曲线或圆',['圆锥曲线或圆'],t=>t.id==='Polaritycurve'||t.id==='Polaritycircle')),
  method('ruling','椭圆四次曲线母线对合',
    variant('rulingCurve','由交线确定',['椭圆四次曲线','束成员'],t=>t.id==='RulingMapCurve'),
    variant('rulingPair','由两张二次曲面确定',['第一张二次曲面','第二张二次曲面','束成员'],t=>t.id==='RulingMapPair')),
  method('biform','双齐次代数对应',
    variant('coefficients','系数矩阵',['系数矩阵'],t=>t.id==='BiformCorrespondence'),
    variant('bound','绑定两端载体',['系数矩阵','载体对应'],t=>t.id==='BiformBound')),
  method('sign','椭圆四次曲线变号对合',
    variant('signCurve','椭圆四次曲线',['椭圆四次曲线'],'SignInvolution'),
    variant('signPair','二次曲面交线',['第一张二次曲面','第二张二次曲面'],'SignInvolution',{distinct:true})),
  method('polarities','两次配极',
    variant('polarities','先右后左',['后作用的曲面','先作用的曲面'],t=>t.id.startsWith('ComposePolarities')))
];

const byMethod=new Map(mapMethods.map(m=>[m.id,m]));
// A cross-type triple remains an explicit shortcut to the general 1D
// correspondence. Direct projections must preserve the carrier kind.
const sameCarrier=['lineProject','axisProject','rayProject','dualProject','planeProject'];
byMethod.set('line',method('line','直线对应',
  ...['range','linear'].flatMap(id=>byMethod.get(id)!.variants),
  ...byMethod.get('linePerspective')!.variants.filter(v=>sameCarrier.includes(v.id))));
export function mapMethod(id:string){return byMethod.get(id)!;}
const groups:Record<MapTool,string[]>={
  MapCreate:['spatial','plane','line','entries','perspective','central','involution','twisted','sign','reye','polarities','lift'],
  CorrelationCreate:['correlation','planeCorrelation','dualRange','polarity','planarPolarity'],
  CorrespondenceCreate:['range','linear','linePerspective','rangeInvolution','polarInvolution','fregier','desargues','ruling','biform'],
  KleinCreate:['klein']
};
export function methodsFor(tool:MapTool){
  return groups[tool].map(mapMethod);
}

export function exactInput(d:Definition,results?:Results){
  const r=results?.get(d.id);
  return !d.internal&&(!r||r.status==='valid'&&!r.value.approximate&&(!r.value.precision||r.value.precision.tier==='exact'));
}
// The property action and the spatial input filter must agree on the carrier.
export function locusMethod(d:Definition,state:Pick<SessionState,'definitions'|'results'>){
  const result=state.results.get(d.id);
  if(!exactInput(d,state.results)||result?.status!=='valid')return;
  const v=result.value;
  if(v.projectiveMap?.conjugate||v.conjugateCorrelation)return;
  if(d.kind==='projectiveMap'&&v.projectiveMap)return v.plane?'LineCongruenceMap':'JoinLocusSpatial';
  if(relationKind(d)!=='range')return;
  const from=rangeEndpoint(d,state.definitions,false);
  if(from!==rangeEndpoint(d,state.definitions,true))return;
  return from==='Point'?'JoinLocusRange':from==='Plane'?'MeetLocusRange':undefined;
}
export function mapMatrix(d:Definition,results?:Results,size:6|4|3|2|'biform'|'parameter'=4){
  if(d.internal||d.kind!=='matrix'||relationKind(d))return false;
  const r=results?.get(d.id),value=r?.status==='valid'?r.value:undefined;
  // Existing spatial transforms also consume certified numeric matrices.
  // Exact relations check the precision tier separately before this step.
  const m=value?.matrix??(value&&acceptsValue({acceptsNumeric:true},value)?value.previewMatrix:undefined);
  if((r&&!m)||m?.dimension)return false;
  const shape=m?[m.entries.length,m.entries[0]?.length??0]:d.parameters.shape;
  if(!shape)return true;
  const [rows,cols]=shape;
  if(size==='biform')return rows>=2&&cols>=2&&rows<=17&&cols<=17;
  return size==='parameter'?rows*cols===2:rows===size&&cols===size;
}
function rangeInput(d:Definition,results?:Results,kind?:'1'|'2'){
  if(relationKind(d)!=='range')return !results&&!d.parameters.shape&&!relationKind(d);
  const r=results?.get(d.id);
  if(!kind||r?.status!=='valid')return true;
  const data=r.value.matrix?.entries;
  return !!data&&[0,4].every(i=>data[i]?.[0]===kind&&data[i][1]==='2');
}
export function allowsManualMatrix(v:MapVariant){
  return v.id!=='conicLift'&&v.id!=='quadricLift';
}
function validInput(v:MapVariant,d:Definition,results?:Results,i=0){
  if(v.id==='entries')return mapMatrix(d,results);
  if(!exactInput(d,results))return false;
  const r=results?.get(d.id);
  if(v.id==='conicLift'||v.id==='quadricLift')return rangeInput(d,results,v.id==='conicLift'?'1':'2');
  if(v.id==='bound'){
    if(i===1)return rangeInput(d,results);
    return relationKind(d)==='biform'?r?.status!=='valid'||!r.value.biformRange:mapMatrix(d,results,'biform');
  }
  if(v.id==='kleinMap'&&r?.status==='valid')return !!r.value.projectiveMap&&!r.value.plane&&!r.value.projectiveMap.conjugate;
  if(v.id==='kleinMatrix')return mapMatrix(d,results,4)||mapMatrix(d,results,6);
  if(v.id==='kleinDual')return relationKind(d)==='correlation'?r?.status!=='valid'||!r.value.conjugateCorrelation:mapMatrix(d,results,4);
  if(v.id==='liftCollineation'||v.id==='liftCorrelation')
    return relationKind(d)==='klein'||mapMatrix(d,results,6);
  if(d.kind==='matrix')return mapMatrix(d,results,v.frame?4:v.id==='coefficients'?'biform':v.id.startsWith('planeDual')?3:2);
  if(r?.status==='valid'&&(d.kind==='curve'||d.kind==='surface')){
    const {cubic,conic,coefficients,equations}=r.value;
    if(d.kind==='surface')return !!coefficients||equations?.length===1&&equations[0].degree===2;
    if(v.id.startsWith('twisted')||v.id==='nullPolarity')return !!cubic;
    if(v.id==='signCurve'||v.id==='rulingCurve')return equations?.length===2&&equations.every(e=>e.degree===2);
    if(cubic)return !v.id.startsWith('fregier')&&!['pencil','planarPolarity','conicLiftPairs','polarLine'].includes(v.id);
    return !!conic||equations?.length===2&&equations.some(e=>e.degree===1)&&equations.some(e=>e.degree===2);
  }
  return true;
}

function repeated(v:MapVariant,ids:readonly string[],i:number,id:string){
  if(v.distinct)return ids.some((key,j)=>i!==j&&key===id);
  if(!v.pairs)return false;
  const start=v.slots.length-2*v.pairs;
  if(i<start)return false;
  const column=i<start+v.pairs?start:start+v.pairs;
  return ids.some((key,j)=>i!==j&&key===id&&j>=column&&j<column+v.pairs!);
}
function compatible(v:MapVariant,selected:(Definition|undefined)[]){
  if(v.spatial)return selected.every((d,i)=>!d||spatialSlot(v,selected,i,d))?v.candidates:[];
  const inputs=ordered(v.id,selected);
  return v.candidates.filter(t=>inputs.every((d,i)=>!d||compatibleKind(d.kind,t.inputs[i])));
}
export function mapChoices(v:MapVariant,ids:readonly string[],definitions:readonly Definition[],slot:number,results?:Results){
  const byId=new Map(definitions.map(d=>[d.id,d]));
  const selected=v.slots.map((_,i)=>i<slot?byId.get(ids[i]):undefined);
  const index=ordered(v.id,v.slots.map((_,i)=>i)).indexOf(slot);
  const candidates=compatible(v,selected);
  return definitions.filter(d=>candidates.some(t=>v.spatial?spatialSlot(v,selected,slot,d):compatibleKind(d.kind,t.inputs[index]))&&
    !repeated(v,ids,slot,d.id)&&validInput(v,d,results,slot));
}

export function suggestMapMethod(ids:readonly string[],definitions:readonly Definition[],results?:Results,tool?:MapTool){
  // A matrix alone chooses the ordinary action of the explicit tool.
  if(!ids.length)return;
  const byId=new Map(definitions.map(d=>[d.id,d]));
  const inputs=ids.map(id=>byId.get(id));
  if(ids.length===1&&inputs[0]){
    if(tool!=='MapCreate'&&!exactInput(inputs[0],results))return;
    if(mapMatrix(inputs[0],results)){
      if(!tool)return;
      if(tool==='MapCreate')return {method:'entries',variant:'entries',ids:[...ids]};
      if(tool==='CorrelationCreate')return {method:'correlation',variant:'correlationMatrix',ids:[...ids]};
    }
    if(tool==='KleinCreate'&&(mapMatrix(inputs[0],results)||mapMatrix(inputs[0],results,6)))
      return {method:'klein',variant:'kleinMatrix',ids:[...ids]};
  }
  // The original five-point method also allows a choice of frame.
  if(ids.length===10&&inputs.every(d=>d?.kind==='point'))return;
  const matches=(tool?methodsFor(tool):mapMethods).flatMap(m=>m.variants.flatMap(v=>{
    if(v.slots.length!==ids.length)return [];
    // Keep command arguments column-major. For a toolbar selection, try
    // the displayed row order first, then the legacy column order.
    const orders=[v.id==='targetCurve'?[inputs[3],...inputs.slice(0,3),...inputs.slice(4)]:inputs];
    if(tool&&v.pairs){
      const start=inputs.length-2*v.pairs,rows=inputs.slice(start);
      orders.unshift([...inputs.slice(0,start),...rows.filter((_,i)=>i%2===0),...rows.filter((_,i)=>i%2===1)]);
    }
    for(const slots of orders){
      if(!compatible(v,slots).length)continue;
      const picked=slots.map(d=>d?.id??'');
      if(slots.every((d,i)=>d&&validInput(v,d,results,i)&&!repeated(v,picked,i,d.id)))
        return [{method:m.id,variant:v.id,ids:picked}];
    }
    return [];
  }));
  if(matches.length===1)return matches[0];
  // The four-pair spatial method overlaps a plane frame. Prefer the
  // original plane construction for a complete set of points or lines.
  if(tool==='MapCreate'){
    const planar=matches.find(x=>x.method==='plane');
    if(planar)return planar;
    return matches.find(x=>x.method==='line'&&x.variant==='curves');
  }
}

const kleinBary:Record<string,string>={
  kleinMatrix:'KleinBaryKleinMap',kleinDual:'KleinBaryCorrelationKleinMap',
  liftCollineation:'KleinBaryLiftCollineation',liftCorrelation:'KleinBaryLiftCorrelation'
};
export function kleinFrame(id:string,input:Definition|undefined){
  return !!kleinBary[id]&&!relationKind(input);
}
export function resolveRelation(id:string,inputs:Definition[],scalars:readonly string[],frame?:Definition,results?:Results,conjugate=false){
  if(id==='correlationPairs'&&inputs.length===10)id='correlation5';
  const v=mapMethods.flatMap(m=>m.variants).find(v=>v.id===id);
  if(id==='kleinMap'||kleinBary[id]&&!kleinFrame(id,inputs[0]))frame=undefined;
  if(!v||inputs.length!==v.slots.length||frame&&!v.frame&&!kleinBary[id])throw new Error('请检查对应方式和输入数量');
  const ids=inputs.map(d=>d.id);
  if(ids.some((id,i)=>repeated(v,ids,i,id)))throw new Error(v.pairs?'每列需要互异的元素':'请选择不同的元素');
  const [tool]=compatible(v,inputs);
  if(!tool||inputs.some((d,i)=>!validInput(v,d,results,i))||frame&&(id!=='entries'||conjugate)&&!exactInput(frame,results))
    throw new Error('请检查输入对象的类型, 精度和矩阵形状');
  if(scalars.length!==v.fields.length||scalars.some(s=>!s.trim()))throw new Error('请填写数值参数');
  if(tool.command==='SignInvolution'&&!/^[1-7]$/.test(scalars[0].trim()))throw new Error('变号序号应为 1 至 7');
  const pointPlane=id==='correlation5'&&inputs.slice(0,5).every(d=>d.kind==='point');
  const action=conjugate?v.conjugate:pointPlane?'CorrelationPairs':tool.id;
  if(!action||conjugate&&!exactInput(inputs[0],results))throw new Error('共轭作用需要精确四阶矩阵');
  return frame?{tool:kleinBary[id]??'Bary'+action,inputs:[frame,...inputs]}:{tool:action,inputs:ordered(id,inputs)};
}
