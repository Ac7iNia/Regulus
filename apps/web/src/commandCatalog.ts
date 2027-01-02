import {memberDefinition,memberKeys,rangeEndpoint,relationKind} from '@projective3d/basic';
import {tetraQuartics} from '@projective3d/basic/tetrahedron';
import {tetrahedronIterableKeys} from './memberWildcards.ts';
import {LINE_GEOMETRY_IMPORT,lineGeometryAliases} from '@projective3d/basic/line-geometry';
import {differentialCommands,BASIC_IMPORT,kindNames,symmetryAction,type ToolDescriptor} from '@projective3d/basic';
import {nativePartKey,type ConstructionDefinition,type LibraryImport,type ObjectKind,type ViewOptions} from '@projective3d/contracts';
import {featureName,frameAliases} from '@projective3d/library';
import {locusDrivers,sphericalAliases} from '@projective3d/basic';
import {hasLibrary,tools} from './toolkit.ts';
import {polytopesLabel,sphereGeometryLabel} from './toolShelf.ts';
import {sphereSlotAllowed} from './sphereToolInputs.ts';
import type {PersonalChoice} from './personalSelection.ts';
import {objectType,objectTypeLabel,type ObjectResults} from './objectTypes.ts';
import {describeArguments,fieldDescription} from './commandArguments.ts';

export type Completion={group:string;label:string;template:string;search:string;parameters?:readonly string[]};
const groups={differential:'微分几何',symmetry:'对称',lineGeometry:'直线几何',sphereGeometry:sphereGeometryLabel,linear:'线性代数',command:'线性代数',numeric:'数值与符号',point:'点',line:'线',plane:'平面',sphere:'球',conic:'圆锥曲线',quadric:'二次曲面',cubic:'三次曲面',quartic:'四次曲面',circle:'圆',polyhedron:'四面体',polytopes:polytopesLabel,intersection:'求交',equation:'方程',projective:'射影',polarity:'配极',tetrahedron:'四面体',tetraTransform:'四面体',triangle:'三角形',spaceCurve:'空间曲线',ellipticQuartic:'椭圆四次曲线',twistedCubic:'扭三次曲线'};
const examples:Record<ObjectKind,string>={
  point:'ABCDEFGHIJ',line:'lmn',segment:'s',plane:'pqr',sphere:'ST',lieSphere:'LM',quadricSystem:'NU',sphereFamily:'FG',quadric:'QR',circle:'cd',
  metric:'g',tensor:'T',movingFrame:'F',lineFamily:'FG',kleinQuadric:'K',projectiveMap:'HG',isoconjugation:'J',list:'L',curve:'g',surface:'fh',scalar:'fa',vector:'uv',matrix:'MN',pointSet:'R',triangle:'T',polygon:'P',tetrahedron:'T',pentahedron:'P'
};
const samples:Record<string,string[]>={
  Point:['0','0','0'],PointOnLine:['1/2'],PointOnPlane:['1/3','1/3'],
  EdgePoint:['1/2'],PolygonPoint:['1/3','1/3'],PointOnPolygon:['1/3','1/3'],
  Curve:['t','t^2','t^3','-1','1'],Surface:['u','v','u^2-v^2','-1','1','-1','1'],Substitute:['2']
};
type Names=Map<ObjectKind,string[]>;
const curveAtInfinity=(t:ToolDescriptor)=>t.command==='CubicIdealPoint'||t.command==='Asymptote';
type CurveExamples={ellipticQuartic?:string;systems:Map<number,string>;netCurve?:string;direction?:string;conic?:string;absolute?:string;twistedCubic?:string;complex?:string};
const expectsCubic=(t:ToolDescriptor)=>t.group==='twistedCubic'||t.id==='ConjugateCubic'||t.id==='AssociatedComplex'||t.command==='ComplexQuartic'&&t.inputs.at(-1)==='curve';
const sphereCommands=new Set(tools.filter(t=>t.group==='sphereGeometry'||t.kind==='lieSphere'||t.kind==='sphereFamily'||t.inputs.includes('lieSphere')).map(t=>t.command));
function argumentsFor(kinds:readonly ObjectKind[],names:Names,command=''){
  const used=new Set<string>();
  return kinds.map((kind,index)=>{
    const available=(k:ObjectKind)=>names.get(k)?.find(n=>!used.has(n));
    let candidate=available(kind);
    if(kind==='lieSphere'){
      if(command==='DoubleInversion'&&!index)candidate??=available('point');
      for(const k of ['sphere','plane','point'] as const)
        if(sphereSlotAllowed(command,index,k))candidate??=available(k);
    }
    const name=candidate??[...examples[kind]].find(n=>!used.has(n))??examples[kind][0]+(used.size+1);
    used.add(name);
    return name;
  });
}
const quarticCommands=new Set(tetraQuartics.map(t=>t.command));
function commandGroup(t:ToolDescriptor){
  if(quarticCommands.has(t.command))return groups.quartic;
  if(differentialCommands.has(t.command))return groups.differential;
  if(t.id.startsWith('Quartic')&&t.inputs.some(k=>k==='curve'||k==='quadricSystem'))return groups.ellipticQuartic;
  if(t.kind==='quadricSystem'||t.inputs[0]==='quadricSystem')return groups.quadric;
  if(t.projectiveRelation)return groups.projective;
  if(sphereCommands.has(t.command))return groups.sphereGeometry;
  if(/^(?:(?:Orthocentric|Isodynamic|Equifacial|Trirectangular|Regular)Tetrahedron|Steiner(?:Circumellipsoid|Inellipsoid)|DiagonalQuadricNet|PivotQuarticLines|PivotSectionCubic)$/.test(t.command))return groups.tetrahedron;
  if(/^(?:SingularPoints?|PolarSurface|HessianSurface|SurfacePencil|ClebschCubic|CayleyCubic|KummerQuartic|Tetrahedroid|SurfaceLines|TritangentPlanes|TropePlanes|MemberPlane|FanoLines|FanoRealLines|FanoNonRealCount|FanoIsolatedLines|FanoComponentTable|FanoFiber|FanoDimension|FanoTritangentPlanes|FanoDoubleSix|RulingLine|RulingFamily|DeepIntersect|Components?|ComponentLine|ComponentMultiplicity|ResidualCurve)$/.test(t.command))return groups.equation;
  if(['ProjectTangent','JacobiField','ConjugatePoints','FirstConjugatePoint'].includes(t.command)||differentialCommands.has(t.command)||[t.kind,...t.inputs].some(k=>k==='metric'||k==='tensor'))return groups.differential;
  if(sphericalAliases[t.id]||t.id==='PointOnSphereChart')return groups.sphere;
  if(t.library===LINE_GEOMETRY_IMPORT)return groups.lineGeometry;
  if(t.kind==='projectiveMap'||t.inputs.includes('projectiveMap'))return groups.projective;
  if(['Complex','Re','Im','Conjugate','AbsSquared','Symbol','Substitute','Simplify','Expand','Factor'].includes(t.id))return groups.numeric;
  if(t.id==='ConjugateCubic')return groups.twistedCubic;
  if(t.id.startsWith('Conjugate'))return groups.projective;
  if(t.id==='VectorConjugate'||t.id==='MatrixConjugate')return groups.linear;
  if(t.id.startsWith('Triangle')||/^(?:Brocard[12]|(?:Reverse)?AreaVector)$/.test(t.id))return groups.triangle;
  if(t.id==='PolygonAreaOf')return groups.numeric;
  if(t.id==='PolygonPoint'||t.id==='EdgePoint')return groups.point;
  if(['PolygonPlane','FaceTriangle','FacePolygon','PentahedronRegion'].includes(t.id))return groups.polytopes;
  if(t.id.startsWith('Bary'))return '重心坐标';
  if(t.command==='Directrix')return groups.line;
  if(t.command==='Angle'||t.command==='DihedralAngle')return groups.numeric;
  if(t.command==='AngleBisector')return groups.line;
  if(t.command==='AngleBisectorPlane')return groups.plane;
  if(t.command==='IntersectionPoint'||t.command==='IntersectionRoot')return groups.intersection;
  if(t.id.startsWith('PointOn')||['Center','Foot','Focus','Vertex','CayleyPoint'].includes(t.command))return groups.point;
  if(t.id==='LineDirection')return groups.line;
  if(/^(TangentPlane|Generator|ContactPoint|DualQuadric|DualForm|SingularSpace|ContactSpace|ContactLine)/.test(t.id))return groups.quadric;
  if(t.id==='SectionPoint'||t.command==='ComplexSectionPoint'||t.id.startsWith('PlaneMultiplicity')||t.id.startsWith('Common'))return groups.intersection;
  if(t.id.startsWith('Homogeneous')||/^(Transform|Coordinates|AffineCoordinates|Chart|ProjectiveFrame|Projectivity|PluckerLine|QuadricForm)/.test(t.id))return groups.projective;
  return groups[t.group];
}
// Only the example arguments depend on the drawing. Keep fixed input labels,
// spelling and menu groups out of every update of the geometric results.
const commandRows=tools.filter(t=>{
  if(t.command==='IntersectEquation'||/^(Bary)?Implicit(Plane|Line|Sphere|Quadric|Circle|Conic|TwistedCubic)$/.test(t.id))return false;
  return !symmetryAction(t.command)||t.inputs[0]==='point'&&t.inputs[2]!=='triangle';
}).map(t=>{
  const symmetry=symmetryAction(t.command);
  const fields=t.fields??(t.id.startsWith('AngleBisector')?['分支 1 或 2']:t.id==='Point'?['x','y','z']:Array<string>(t.scalars??0).fill('数值'));
  const params=t.inputs.map(k=>k==='curve'&&(t.group==='polarity'||t.id==='PlaneConic')?'圆锥曲线':k==='curve'&&expectsCubic(t)?'扭三次曲线':kindNames[k]);
  if(t.inputs[0]==='curve'&&curveAtInfinity(t))params[0]='二次曲线 / 扭三次曲线 / 椭圆四次曲线';
  if(t.group==='tetraTransform'&&t.inputs[0]!=='isoconjugation'&&/^(Isoconjug|Pivot|ComplexQuartic)/.test(t.command))
    params[t.inputs[0]==='tetrahedron'?1:4]='不动点';
  if(quarticCommands.has(t.command)&&t.id.endsWith('Frame'))params[1]='不动点';
  if(t.command==='PivotSeptic')params[params.length-1]='枢点';
  if(t.command==='PivotQuartic')params[params.length-1]='枢轴';
  if(t.command==='ComplexQuartic'&&t.inputs.at(-1)==='lineFamily')params[params.length-1]='线性线丛';
  if(t.id.includes('ProjectiveMapPairs'))params.splice(-10,10,'原像五点','对应像五点');
  if(t.id==='ComposeMaps')params.splice(0,2,'后作用的变换','先作用的变换');
  if(t.id==='ComposeMapCorrelation')params.splice(0,2,'直射变换','对射变换');
  if(t.id==='ComposeCorrelationMap')params.splice(0,2,'对射变换','直射变换');
  const labels=symmetry?['原像',...t.inputs.slice(1).map(k=>k==='plane'&&t.command==='Rotate'?'平面或三角形':kindNames[k]),...t.fields??[]]:
    [...params,...fields];
  describeArguments(t,labels);
  if(t.command==='DoubleInversion')labels.splice(1,2,'第一反演球或平面','第二反演球或平面');
  const branchLabels=t.branches?.length?labels.slice(0,-1):undefined;
  const label=t.command.endsWith('Projectivity')?t.label.replace('射影变换','射影变换矩阵'):t.label;
  let command=t.command;
  if(command==='CubicIdealPoint')command='IdealPoint';
  if(t.id==='LineDirection')command='Line';
  if(command!=='TransformChart'&&/^(Bary)?Transform/.test(command))command='Transform';
  if(t.id!=='DynamicsPlaneMatrix'&&/^(Bary)?(Plane|Line|Sphere|Quadric)Matrix$/.test(command))command='Matrix';
  if(command.endsWith('FromMatrix'))command=command.replace(/^Bary/,'').replace('FromMatrix','');
  const signature=(t.inputs.includes('lieSphere')?t.command+':':'')+t.inputs.join(',');
  return {t,labels,branchLabels,params,label,symmetry,command,group:commandGroup(t),signature,
    defaults:samples[t.id]??t.defaults??Array<string>(t.scalars??0).fill('1')};
});
// Templates can only see this projection. Slider values and geometry payloads
// stay out of it. Names is derived from the same ordered kind/name pairs.
type ExampleObject=Pick<ConstructionDefinition,'id'|'kind'|'name'|'inputs'>&{
  tool:{name:string};isogonalLine:boolean;inversion?:ObjectKind;
};
function template({t,command,defaults}:typeof commandRows[number],args:string[],definitions:readonly ExampleObject[],names:Names,curves:CurveExamples){
  if(sphericalAliases[t.id]&&t.inputs.length===3){
    const sphere=definitions.find(d=>d.kind==='sphere'&&d.name===args[0]);
    const points=definitions.filter(d=>d.inputs[0]===sphere?.id&&['SpherePoint','PointOnSphere','PointOnSphereChart'].includes(d.tool.name));
    if(points.length>=2)args.splice(1,2,points[0].name,points[1].name);
  }
  if(t.id.includes('ProjectiveMapPairs')){
    const prefix=args.slice(0,-10);
    const points=argumentsFor(t.inputs.slice(-10),names);
    const count=names.get('point')?.length??0;
    const source=points.slice(0,5);
    // A single projective frame suffices for a working example.
    const target=count>=5&&count<10?[source[1],source[0],...source.slice(2)]:points.slice(5);
    return t.command+'('+[...prefix,'('+source.join(',')+')','('+target.join(',')+')'].join(',')+')';
  }
  if(t.group==='polarity'&&t.inputs[1]==='curve')args[1]=curves.conic??curves.absolute??args[1];
  if(curves.conic&&['Center','Focus','Directrix','Vertex','IntersectionPoint','Plane'].includes(t.command)){
    const slot=t.inputs.indexOf('curve');
    if(slot>=0)args[slot]=curves.conic;
  }
  if((expectsCubic(t)||t.id==='Tangent'||t.id==='OsculatingPlane')&&t.inputs[0]==='curve')args[0]=curves.twistedCubic??args[0];
  if(t.inputs[0]==='curve'&&curveAtInfinity(t)&&curves.direction)args[0]=curves.direction;
  if(t.inputs[0]==='curve'&&/^(Quartic|QuadricPencil|QuadricNet|RulingMapCurve)/.test(t.id))args[0]=curves.ellipticQuartic??'K';
  if(t.id==='NetBitangents')args[0]=curves.netCurve??'D';
  if(t.id==='TwistedSecant')args[0]=curves.twistedCubic??'g';
  if(t.inputs[0]==='quadricSystem'){
    const n=t.command==='QuadricMember'?t.scalars!:['NetCayleyOctad','NetDiscriminant','OctadBitangent'].includes(t.id)?3:2;
    args[0]=curves.systems.get(n)??(n===2?'S':n===3?'N':'U');
  }
  if(t.command==='ComplexQuartic'&&t.inputs.at(-1)==='curve'&&curves.twistedCubic)args[args.length-1]=curves.twistedCubic;
  if(t.command==='ComplexQuartic'&&t.inputs.at(-1)==='lineFamily'&&curves.complex)args[args.length-1]=curves.complex;
  if(t.group==='tetraTransform'&&/^(Isoconjug|Pivot|ComplexQuartic)/.test(t.command)){
    // A vertex of the selected tetrahedron is a base point. Prefer
    // existing centers and points defined relative to that same frame.
    const map=t.inputs[0]==='isoconjugation'?definitions.find(d=>d.name===args[0]):undefined;
    const first=map?definitions.find(d=>d.id===map.inputs[0]):definitions.find(d=>d.name===args[0]);
    const vertices=first?.kind==='tetrahedron'?first.inputs:map?map.inputs.slice(0,4):
      t.inputs[0]==='point'?definitions.filter(d=>args.slice(0,4).includes(d.name)).map(d=>d.id):[];
    const points=definitions.filter(d=>d.kind==='point'&&!vertices.includes(d.id));
    const local=points.filter(d=>d.inputs.length>0&&(first?.kind==='tetrahedron'?d.inputs[0]===first.id:
      vertices.length===4&&vertices.every((id,i)=>d.inputs[i]===id)));
    const fixed=map?points.find(d=>d.id===map.inputs.at(-1)):
      local.find(d=>d.tool.name.startsWith('Incenter'))??local.find(d=>d.tool.name.startsWith('Centroid'))??local[0]??points[0];
    if(t.inputs[0]!=='isoconjugation')args[t.inputs[0]==='tetrahedron'?1:4]=fixed?.name??'F';
    if(t.command!=='Isoconjugation'&&t.inputs.at(-1)==='point'){
      const target=local.find(d=>d!==fixed&&d.tool.name.startsWith('BaryPoint'))??points.find(d=>d!==fixed);
      args[args.length-1]=target?.name??fixed?.name??'P';
    }
  }
  if((t.command==='Isogonal'||t.command==='Isoconjugate')&&t.kind==='surface'){
    const infinity=definitions.find(d=>d.tool.name==='InfinityPlane');
    if(infinity)args[args.length-1]=infinity.name;
  }
  if(t.id==='Matrix')return 'Matrix((1,0),(0,1))';
  if(t.id==='Substitute'){
    args[0]=definitions.find(d=>d.tool.name==='Scalar'&&d.inputs.length)?.name??'f';
    args[1]=definitions.find(d=>d.tool.name==='Symbol')?.name??'a';
  }
  if(defaults.length)args.push(...defaults);
  return command+'('+args.join(',')+')';
}
function commandName(text:string){
  const end=text.search(/[ (]/);
  return end<0?text:text.slice(0,end);
}
export function commandEntry(group:string,label:string,template:string,alias='',parameters?:readonly string[]):Completion{
  return {group,label,template,parameters,search:commandName(template)+' '+alias+' '+label};
}
type Examples={definitions:ExampleObject[];curves:CurveExamples;correlation?:string;target:string;driver:string};
type TemplateCache={last?:{key:string;rows:readonly Completion[]}};
function templateRows(examples:Examples,names:Names,cache?:TemplateCache){
  // Only plain records, primitive fields and fresh arrays cross this boundary.
  // Use their complete representation, never a hash or mutable input identity.
  const key=cache&&JSON.stringify(examples);
  if(cache?.last&&cache.last.key===key)return cache.last.rows;
  const {definitions,curves,correlation,target,driver}=examples;
  const rows:Completion[]=[];
  const add=(...args:Parameters<typeof commandEntry>)=>{
    const row=commandEntry(...args);
    if(cache){
      if(row.parameters)row.parameters=Object.freeze([...row.parameters]);
      Object.freeze(row);
    }
    rows.push(row);
  };
  const argumentsByType=new Map<string,string[]>();
  for(const row of commandRows){
    const {t,labels,branchLabels,params,label,symmetry,group,signature}=row;
    // ContactLine needs a rank-three quadric. An ordinary sphere has rank four.
    if(t.id==='ContactLineSphere'||t.id==='PrincipalDirectionSphere')continue;
    if(t.command==='Locus'){
      if(t.id!=='Locus')continue;
      add(groups.equation,'轨迹','Locus('+target+')','',['点']);
      add(groups.equation,'轨迹 (指定驱动对象)','Locus('+target+','+driver+')','',['点','上游附着点或滑动条']);
      continue;
    }
    if(t.id.startsWith('InversionAs')){
      if(t.kind==='line'){
        const current=definitions.find(o=>o.isogonalLine);
        if(current){
          const label=current.tool.name.startsWith('Isoconjugate')?'等度共轭':'等角共轭';
          add(groups.line,'提取'+label+'像的直线','Line('+current.name+')',label,['曲线']);
        }
      }
      const candidate=definitions.find(o=>o.inversion===t.kind)??definitions.find(o=>o.kind===t.inputs[0]&&o.tool.name.startsWith('Invert'));
      add(group,t.label,t.command+'('+(candidate?.name??'I')+')','反演',['反演像']);
      continue;
    }
    let inputs=argumentsByType.get(signature);
    if(!inputs){
      inputs=argumentsFor(t.inputs,names,t.command);
      argumentsByType.set(signature,inputs);
    }
    const args=inputs.slice();
    if(t.id==='ComposeMaps'&&names.get('projectiveMap')?.length===1)args[1]=args[0];
    if(t.id==='ComposeMapCorrelation'||t.id==='ComposeCorrelationMap')args[t.inputs.indexOf('matrix')]=correlation??'K';
    const text=template(row,args,definitions,names,curves);
    if(symmetry){
      add(groups.symmetry,t.label,text,t.command,labels);
      continue;
    }
    if(branchLabels){
      const args=[...inputs,...t.defaults?.slice(0,-1)??[]];
      add(group,t.id==='PerpendicularLineTetrahedron'?'四面体四个面的垂线':'全部'+t.label,t.command+'('+args.join(',')+')',t.command,branchLabels);
    }
    if(t.command==='TrianglePoint'||t.command==='TriangleLine'){
      const op=t.command.slice(8);
      add(op==='Point'?groups.point:groups.line,'三角形'+t.label,text.replace(/^Triangle/,''),op,labels);
    }
    const lineCommand=lineGeometryAliases[t.id];
    if(lineCommand)add(groups.lineGeometry,t.label,text.replace(t.command,lineCommand),t.command,labels);
    if(sphericalAliases[t.id])add(groups.sphere,t.label,text.replace(t.command,sphericalAliases[t.id]),t.command,labels);
    add(group,label,text,t.command===t.id?'':t.command,labels);
    if(t.command==='ProjectiveMap'&&!t.projectiveRelation||['SemilinearMap','Correlation','ConjugateCorrelation','HermitianPolarity'].includes(t.id))
      add('射影','世界标架的'+t.label,'World'+text,'',params);
  }
  if(cache&&key!==undefined)cache.last={key,rows};
  return rows;
}
// The drawing owns at most one built-in fragment. Always create a new
// public list with its own host bindings, dynamic entries and lookup index.
export function createCommandCatalog(){
  return buildCatalog.bind(null,{});
}
export const commandCatalog=buildCatalog.bind(null,undefined);
function buildCatalog(cache:TemplateCache|undefined,source:readonly ConstructionDefinition[],imports:readonly LibraryImport[],personal:readonly PersonalChoice[],frameId?:string,notation?:ViewOptions['frameNotation'],results?:ObjectResults){
  const definitions=source.filter(d=>!d.internal&&d.name.trim());
  const list:Completion[]=[];
  const names:Names=new Map();
  const curves:CurveExamples={systems:new Map()};
  const relations=new Map<NonNullable<ReturnType<typeof relationKind>>,ConstructionDefinition>();
  for(const d of definitions){
    const group=names.get(d.kind)??[];
    group.push(d.name);names.set(d.kind,group);
    const relation=relationKind(d);
    if(relation&&!relations.has(relation))relations.set(relation,d);
    if(d.kind==='lineFamily'){
      const result=results?.get(d.id);
      if(result?.status==='valid'?['complex','special'].includes(result.value.lineFamily?.type??''):
        /^(Bary)?(LineComplex|SpecialComplex|AssociatedComplex|ComplexMatrix|ComplexThrough)$/.test(d.tool.name))curves.complex??=d.name;
    }
    if(d.kind==='quadricSystem'){
      const r=results?.get(d.id);
      const n=r?.status==='valid'?r.value.quadricSystem?.basis.length:undefined;
      if(n&&!curves.systems.has(n))curves.systems.set(n,d.name);
    }
    if(d.kind==='curve'){
      const result=results?.get(d.id),type=objectType(d,result);
      if(type==='twistedCubic')curves.twistedCubic??=d.name;
      if(type==='ellipticQuartic')curves.ellipticQuartic??=d.name;
      if(result?.status==='valid'&&result.value.discriminantNet)curves.netCurve??=d.name;
      if(['conic','twistedCubic','ellipticQuartic','circle'].includes(type)&&d.tool.name!=='AbsoluteConic')curves.direction??=d.name;
      if(type==='conic'){
        const absolute=d.tool.name==='AbsoluteConic'||result?.status==='valid'&&result.value.absolute==='conic';
        curves[absolute?'absolute':'conic']??=d.name;
      }
    }
  }
  const add=(group:string,label:string,template:string,alias='',parameters?:readonly string[])=>{
    list.push(commandEntry(group,label,template,alias,parameters));
  };
  const frame=definitions.find(d=>d.id===frameId);
  const enabled=hasLibrary(imports,BASIC_IMPORT);
  // A relation occupies a matrix slot internally. Offer the public aliases
  // with the named relation and its geometric endpoints, not a random matrix.
  if(enabled)for(const [kind,d] of relations){
    const evaluated=results?.get(d.id);
    const value=evaluated?.status==='valid'?evaluated.value:undefined;
    const charts=value?.biformRange?.entries;
    const label={range:'一维对应',correlation:'对射变换',planarPolarity:value?.targetPlane?'平面对射':'平面配极',klein:'Klein 直线变换',biform:'双齐次对应',ruling:'母线对合'}[kind];
    const group=kind==='klein'?groups.lineGeometry:groups.projective;
    const endpoint=(source:boolean):ObjectKind=>kind==='range'?rangeEndpoint(d,definitions,source).toLowerCase() as ObjectKind:
      kind==='klein'?'line':kind==='biform'?(charts?(['point','line','plane'] as const)[Number(charts[source?0:4][0])-1]:'matrix'):'point';
    const source=endpoint(true),target=endpoint(false);
    const parameter=kind==='biform'?definitions.find(p=>{
      if(p.kind!=='matrix'||relationKind(p))return false;
      const r=results?.get(p.id),m=r?.status==='valid'?r.value.matrix:undefined;
      const shape=m?[m.entries.length,m.entries[0]?.length]:p.parameters?.shape;
      return !m?.dimension&&shape&&shape[0]*shape[1]===2;
    })?.name:undefined;
    for(const [op,type] of [['Image',source],['Preimage',target]] as const){
      const arg=kind==='biform'&&!charts?parameter??'P':names.get(type)?.[0]??examples[type][0];
      add(group,label+(op==='Image'?'求像':'求原像'),op+'('+d.name+','+arg+')','',[label,kind==='biform'&&!charts?'齐次参数对':kindNames[type]]);
    }
    if(kind==='range')add(group,'判定一维对合','IsInvolution('+d.name+')','',[label]);
    add(group,kind==='biform'?'反向对应':label+'求逆','Inverse('+d.name+')','',[label]);
    if(kind!=='ruling'&&source===target)add(group,'复合'+label,'Compose('+d.name+','+d.name+')','',['后作用的'+label,'先作用的'+label]);
  }
  if(enabled){
    const point=definitions.findLast(d=>d.kind==='point'&&d.inputs.length>0);
    const driver=point&&locusDrivers(point,definitions)[0];
    const examples:Examples={
      definitions:Array.from(definitions,d=>{
        const r=results?.get(d.id),value=r?.status==='valid'?r.value:undefined;
        return {id:d.id,kind:d.kind,name:d.name,tool:{name:d.tool.name},inputs:[...d.inputs],
          isogonalLine:value?.isogonalCurve?.degree===1,inversion:value?.inversionCarrier?.kind};
      }),
      curves,correlation:relations.get('correlation')?.name,target:driver?point!.name:'P',driver:driver?.name??'t'
    };
    const rows=templateRows(examples,names,cache);
    if(cache)templateBlocks.set(list,{start:list.length,rows});
    list.push(...rows);
  }else if(cache)cache.last=undefined;
  if(enabled){
    add('射影','构造的对偶','Dual('+(names.get('line')?.[0]??'l')+','+(names.get('quadric')?.[0]??'Q')+')','',['构造','配极对象']);
    add('求交','全部交点','Intersections(l,S)','',['直线','球']);
    add('线性代数','有序列表','List(A,B,C)','',['第一项','第二项','第三项']);
    for(const [name,label,tail] of [['Element','列表元素',',1'],['Count','列表长度',''],['Join','合并列表',',L2'],['Reverse','倒序列表',''],['Sum','求和',''],['Mean','平均值或重心','']])
      add('线性代数',label,name+'('+(names.get('list')?.[0]??'L')+tail+')','',tail?['列表',name==='Join'?'另一列表':'序号']:['列表']);
    add('线性代数','按序号选取多项','Element('+(names.get('list')?.[0]??'L')+',List(2,1))','',['列表','序号列表']);
    const sets=definitions.filter(d=>d.kind==='list'&&d.parameters.scalars?.[1]==='matrix');
    const left=sets[0]?.name??'List(A1,A2)',right=sets[1]?.name??'List(B1,B2)';
    const symbol=definitions.find(d=>d.tool.name==='Symbol')?.name??'t';
    add('线性代数','分块线性方程组','Solve('+left+','+right+')','',['系数矩阵列表','右端矩阵列表']);
    add('线性代数','大型分块线性方程组','SolveLarge('+left+','+right+')','',['系数矩阵列表','右端矩阵列表']);
    for(const [name,label] of [['Rank','秩'],['Nullity','核空间维数'],['Kernel','核空间基'],['Rref','行最简形']]){
      add('线性代数','分块矩阵'+label,name+'('+left+')','',['矩阵列表']);
      add('线性代数','大型分块矩阵'+label,name+'Large('+left+')','',['矩阵列表']);
    }
    add('线性代数','矩阵列表代入','Substitute('+left+','+symbol+',2)','',['矩阵列表','待替换的符号','代入值']);
    for(const [name,label] of [['Add','逐项加'],['Subtract','逐项减'],['Multiply','逐项乘']])
      add('线性代数','列表'+label,name+'('+left+','+right+')','',['第一列表','第二列表']);
    add('线性代数','仿射组合','Affine((A,B,C),(1/3,1/3,1/3))','',['点列表','权重列表']);
    add('线性代数','多项线性组合','Combine((u,v,w),(1,2,-1))','',['向量列表','系数列表']);
    const T=frame?.name??names.get('tetrahedron')?.[0]??'T';
    add('四面体','两组成员全组合','AllPairs(Line('+T+'.edges.mid,'+T+'.faces.G))','',['含两组批量成员的命令']);
    const P=names.get('point')?.[0]??'A',l=names.get('line')?.[0]??'l';
    const [F='F',G='G']=definitions.filter(d=>['surface','quadric','sphere'].includes(d.kind)).map(d=>d.name);
    const t=definitions.find(d=>d.tool.name==='Slider')?.name??'t';
    add('方程','行列式定义的曲面','Det(Matrix((x,y),(z,w)))=0','Determinant');
    add('方程','同次齐次方程的线性组合','Combine(('+F+','+G+'),(1,'+t+'))','曲面束 曲面网',['方程列表','无量纲系数列表']);
    for(const [kind,name,label] of [['point',P,'点'],['plane','p','平面'],['line',l,'直线'],['quadric','Q','二次曲面']] as const){
      const obj=names.get(kind)?.[0]??name;
      add('线性代数',label+'的世界坐标矩阵','WorldMatrix('+obj+')','',[label]);
      add('线性代数',label+'的重心坐标矩阵','BaryMatrix('+T+','+obj+')','',['四面体',label]);
    }
    add('直线几何','世界标架下的 Plücker 坐标','WorldPlucker('+l+')','',['直线']);
    add('直线几何','指定标架下的 Plücker 坐标','BaryPlucker('+T+','+l+')','',['四面体','直线']);
    add('线性代数','读取点的齐次坐标分量','Entry(WorldMatrix('+P+'),1,1)','分量',['点的世界坐标列','行号','列号']);
    add('线性代数','按列排列向量','Columns(u,v,w)','',['第一列向量','第二列向量','第三列向量']);
    add('线性代数','按行排列向量','Rows(u,v,w)','',['第一行向量','第二行向量','第三行向量']);
    add('线性代数','复数矩阵','Matrix((1,Complex(0,1)),(0,1))','Complex');
    for(const name of ['x','y','z'])add('函数',name+' 坐标',name+'(A)','',['点']);
    for(const [name,label] of Object.entries({sqrt:'平方根',abs:'绝对值',sin:'正弦',cos:'余弦',tan:'正切',exp:'自然指数',ln:'自然对数',log:'自然对数'}))
      add('函数',label,name+'(1)');
    add('函数','圆周率','pi');add('函数','自然常数','e');
  }
  if(enabled){
    add('射影','世界坐标变换','WorldTransform(M,A)','',['变换矩阵','原像点']);
    add('射影','射影变换的世界矩阵','WorldMatrix('+(names.get('projectiveMap')?.[0]??'H')+')','',['射影变换']);
  }
  if(enabled){
    add('重心坐标','重心坐标变换','BaryTransform(T,M,A)','',['四面体','变换矩阵','原像点']);
    add('对象操作','绑定到标架','Bind(P,'+(frame?.name??'T')+')','',['待绑定点','四面体']);
    if(frame){
      const feature=(key:string,label:string)=>add('标架特征量',label,featureName(key,notation),featureName(key,notation==='numbers'?'letters':'numbers'));
      feature('V','体积');feature('V_or','有向体积');
      for(let i=1;i<=4;i++){
        feature('S_'+i,'对面面积');
        for(let j=i+1;j<=4;j++){
          feature('a_'+i+j,'棱长');feature('theta_'+i+j,'内二面角');feature('c_'+i+j,'二面角余弦');
          for(let k=1;k<=4;k++)if(k!==i&&k!==j){
            feature('alpha_'+i+k+j,'面内角');feature('c_'+i+k+j,'面内角余弦');
          }
        }
      }
    }
  }
  add('对象操作','解除依赖','Detach(P)','',['待解绑对象']);add('对象操作','重定义','a:=Scalar(2)');
  for(const lib of imports)if(lib.package.startsWith('projective3d.personal.'))add('工具库','移除 '+lib.alias,'del '+lib.alias);
  for(const {alias,tool,parent} of personal){
    const args=tool.args.map(a=>a.kind),label=tool.presentation?.name??tool.library.alias;
    const argsText='('+argumentsFor(args,names).join(',')+')';
    const help=tool.library.alias+' '+(tool.presentation?.description??'');
    for(const name of parent?[parent,alias]:[alias])add('个人工具',label,name+argsText,help,args.map(k=>kindNames[k]));
  }
  const objects=new Map(definitions.map(d=>[d.name,d]));
  const byId=new Map(definitions.map(d=>[d.id,d]));
  // A released name disappears from the menu, but the native slot still
  // accepts its structural spelling while the host is named.
  for(const d of source){
    const key=nativePartKey(d),host=key&&byId.get(d.inputs[0]);
    if(!host)continue;
    const path=host.name+'.'+key;
    if(!objects.has(path))objects.set(path,d);
  }
  for(const [alias,d] of frameAliases(definitions,frame))if(!objects.has(alias))objects.set(alias,d);
  for(const [name,d] of objects)add('当前对象',d.tool.name==='Symbol'?'自由符号':objectTypeLabel(d,results?.get(d.id)),name);
  const suggested=new Set(objects.keys());
  for(const d of definitions){
    const result=results?.get(d.id);
    if(d.kind==='lineFamily'&&result?.status==='valid'&&result.value.lineFamily?.type!=='special'&&
      result.value.previewLineFamily?.axes?.length!==1)continue;
    if(d.kind==='tetrahedron')for(const key of tetrahedronIterableKeys){
      if(!objects.has(d.name+'.'+key))add('当前对象','批量成员',d.name+'.'+key);
    }
    for(const key of memberKeys(d.kind,d,result?.status==='valid'?result.value.points.length:undefined)){
      const token=d.name+'.'+key;
      if(suggested.has(token))continue;
      suggested.add(token);
      add('当前对象',memberLabels.get(key.split('.').at(-1)!)??'特征对象',token);
    }
  }
  for(const d of definitions)if(['tetrahedron','triangle','polygon','pentahedron'].includes(d.kind)){
    if(d.kind==='polygon'&&!['Polygon','FacePolygon'].includes(d.tool.name)&&!d.parameters.indices?.length)continue;
    if(d.kind==='pentahedron'&&!memberKeys(d.kind,d).length)continue;
    const keys=d.kind==='tetrahedron'?['A*','a*','f*','l*','a*.mid','f*.G','f*.O','f*.H','f*.I','f*.N','f*.triangle','f*.polygon']:
      d.kind==='polygon'?['v*','A*','e*','a*']:d.kind==='pentahedron'?['v*','e*','f*']:['A*','a*'];
    for(const key of keys)add('当前对象','批量成员',d.name+'.'+key);
  }
  memberHosts.set(list,objects);
  return list;
}
const memberLabels=new Map(Object.entries({O:'中心',r:'半径',eq:'球面矩阵',matrix:'二次型矩阵',
  plucker:'Plücker 坐标列',plane:'所在平面',n:'法向量',dir:'方向向量',axis:'轴线'}));
const memberHosts=new WeakMap<readonly Completion[],ReadonlyMap<string,ConstructionDefinition>>();
// Resolve only the prefix being edited. Recursively enumerating every
// triangle feature on every tetrahedral face would inflate the catalog.
function chainedCompletions(list:readonly Completion[],prefix:string,existing:Completion[]){
  const dot=prefix.lastIndexOf('.');
  if(dot<=prefix.indexOf('.'))return existing;
  const head=prefix.slice(0,dot),[name,...parts]=head.split('.');
  const objects=memberHosts.get(list),host=objects?.get(name);
  const parent=host&&memberDefinition(host,parts.join('.'))||objects?.get(head);
  if(!parent)return existing;
  const seen=new Set(existing.map(item=>item.template));
  for(const key of memberKeys(parent.kind,parent)){
    const template=head+'.'+key;
    if(seen.has(template)||!template.toLowerCase().startsWith(prefix.toLowerCase()))continue;
    if(host&&!memberDefinition(host,[...parts,key].join('.')))continue;
    existing.push({template,search:template,group:'当前对象',label:memberLabels.get(key)??'特征对象'});
    if(existing.length>=32)break;
  }
  return existing;
}
type Candidate={entry:Completion;name:string;lower:string;words:string[]};
type Lookup={initials:Map<string,Candidate[]>;calls:Map<string,Completion[]>;commands:Candidate[]};
// A relation can precede the built-ins, and personal aliases and objects
// follow them. Keep that order in every lookup. Only the immutable middle
// block shares its index. Reordered lists fall back to their own index.
const templateBlocks=new WeakMap<readonly Completion[],{start:number;rows:readonly Completion[]}>();
const lookups=new WeakMap<readonly Completion[],Lookup[]>();
function lookup(list:readonly Completion[]):Lookup[]{
  const known=lookups.get(list);
  if(known)return known;
  const block=templateBlocks.get(list);
  const parts=block&&block.rows.every((item,i)=>list[block.start+i]===item)?
    [indexEntries(list.slice(0,block.start)),...lookup(block.rows),indexEntries(list.slice(block.start+block.rows.length))]:
    [indexEntries(list)];
  lookups.set(list,parts);
  return parts;
}
function indexEntries(list:readonly Completion[]):Lookup{
  const initials=new Map<string,Candidate[]>(),calls=new Map<string,Completion[]>(),commands:Candidate[]=[];
  for(const entry of list){
    const name=commandName(entry.template),lower=name.toLowerCase();
    const words=entry.search.toLowerCase().split(' ');
    const candidate={entry,name,lower,words};
    for(const first of new Set(words.map(w=>w[0]))){
      if(!first)continue;
      const group=initials.get(first);
      if(group)group.push(candidate);
      else initials.set(first,[candidate]);
    }
    const pos=entry.template.indexOf('(');
    if(pos<1||!entry.template.endsWith(')'))continue;
    commands.push(candidate);
    const command=entry.template.slice(0,pos).toLowerCase();
    const overloads=calls.get(command);
    if(overloads)overloads.push(entry);
    else calls.set(command,[entry]);
  }
  return {initials,calls,commands};
}
export function overloadsFor(list:readonly Completion[],command:string):readonly Completion[]{
  const parts=lookup(list),key=command.toLowerCase();
  return parts.length===1?parts[0].calls.get(key)??[]:parts.flatMap(index=>index.calls.get(key)??[]);
}
export function completions(list:readonly Completion[],prefix:string,distinctCalls=false){
  if(!prefix)return [];
  // Match the same host spellings as formulaText. A literal object takes
  // precedence over a display alias, including in an older drawing.
  if(prefix.includes('.')&&/^[πθα]/.test(prefix)){
    const name=prefix.split('.')[0],objects=memberHosts.get(list);
    const host=name.replace(/^π/,'pi').replace(/^θ(?=_)/,'theta').replace(/^α(?=_)/,'alpha');
    if(!objects?.has(name)&&objects?.has(host))prefix=host+prefix.slice(name.length);
  }
  const key=prefix.toLowerCase();
  const groups:Completion[][]=[[],[],[],[]];
  const seen=distinctCalls?new Set<string>():undefined;
  for(const index of lookup(list))for(const {entry,name,lower,words} of index.initials.get(key[0])??[]){
    if(!words.some(n=>n.startsWith(key)))continue;
    if(seen&&entry.template.endsWith(')')){
      if(seen.has(name))continue;
      seen.add(name);
    }
    const bucket=groups[name===prefix?0:name.startsWith(prefix)?1:lower.startsWith(key)?2:3];
    if(bucket.length<32)bucket.push(entry);
  }
  const matches=groups.flat().slice(0,32);
  return matches.length===32?matches:chainedCompletions(list,prefix,matches);
}

export const favoritesGroup='收藏公式';
export function commandCategories(catalog:readonly Completion[],includeFavorites=true){
  const groups=new Set(includeFavorites?[favoritesGroup]:[]);
  for(const item of catalog)groups.add(item.group);
  return [...groups];
}

// Keep literal object names and indexed prefix matches first. Fuzzy matching
// is for public command names/labels, never for dotted object paths.
export function searchCommands(catalog:readonly Completion[],query:string,menu=false){
  const key=query.trim().toLowerCase();
  if(!key)return menu?[]:catalog;
  const matches=completions(catalog,query.trim(),menu);
  if(menu&&(key.length<2||matches.length>=32||key.includes('.')))return matches;
  const seen=new Set(matches.map(c=>menu?commandName(c.template):c.template));
  const parts:Completion[]=[],abbreviations:Completion[]=[];
  for(const index of lookup(catalog))for(const {entry,name,words} of index.commands){
    const id=menu?name:entry.template;
    if(seen.has(id))continue;
    if(words.some(word=>word.includes(key)))parts.push(entry);
    else if(words.some(word=>{
      let i=0;
      for(const ch of word)if(ch===key[i]&&++i===key.length)return true;
      return false;
    }))abbreviations.push(entry);
    else continue;
    seen.add(id);
  }
  const all=matches.concat(parts,abbreviations);
  return menu?all.slice(0,32):all;
}
export function commandExample(item:Completion){
  if(!item.parameters?.length)return item.template;
  const name=commandName(item.template);
  return name+'('+item.parameters.map(label=>fieldDescription(label,name)).join(', ')+')';
}
type CommandChoice={name:string;options:readonly Completion[]};
export function commandChoices(catalog:readonly Completion[],category:string|undefined,prefix:string,favorites:readonly {value:string}[]):CommandChoice[]{
  if(category===favoritesGroup)return favorites.map(({value})=>({
    name:value,options:[{template:value,label:'',group:category,search:''}]
  }));
  // Limit suggestions by distinct command, then expand the full signature set.
  // Keep the matching example first, including matches by label or alias.
  const items=category===undefined?searchCommands(catalog,prefix,true):catalog.filter(item=>item.group===category);
  const rows:CommandChoice[]=[],seen=new Set<string>();
  for(const item of items){
    if(!item.template.endsWith(')')){
      rows.push({name:item.template,options:[item]});
      continue;
    }
    const name=commandName(item.template);
    if(seen.has(name))continue;
    seen.add(name);
    const others=overloadsFor(catalog,name).filter(o=>o!==item&&commandName(o.template)===name);
    rows.push({name,options:[item,...others.filter(o=>o.group===item.group),...others.filter(o=>o.group!==item.group)]});
  }
  return rows;
}
export const wordBefore=(text:string)=>/[\p{L}_][\p{L}\p{N}_]*'*(?:\.[\p{L}\p{N}_]*'*\*?){0,6}$/u.exec(text)?.[0]??'';
