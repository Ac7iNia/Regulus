import {mathLimits} from '@projective3d/contracts';
import type { ConstructionResult, ExactComplexInput, GeometryValue, KernelPort, KernelRequest, ToolSpecification } from '@projective3d/contracts';

// Failure of a supported number field or its serialization budget can
// permit a drawing preview. Domain errors and non-uniqueness cannot.
export function precisionLimit(response:unknown){
  return !!response&&typeof response==='object'&&'status' in response&&response.status==='unsupported'&&
    'limit' in response&&response.limit==='number-field';
}

function failed(response: { status: string; reason?: string }): ConstructionResult {
  const reason = response.reason ?? '';
  const message = reason.includes('tetrahedron vertices are coplanar') ? '四个顶点共面'
    : reason.includes('eight points do not impose independent conditions')?'八点条件不独立, 无法唯一确定曲线'
    : reason.includes('singular intersection of quadrics')?'交线存在奇点, 无法构造椭圆四次曲线'
    : reason.includes('Segment requires finite real endpoints')?'线段端点须为有限实点'
    : reason.includes('triangle needs finite')?'三角形需要三个有限实点'
    : reason.includes('collinear triangle')?'三角形的三个顶点不能共线或重合'
    : reason.includes('outside triangle')?'所选对象不在三角形所在平面内'
    : reason.includes('triangle vertex')?'顶点的等角共轭不唯一'
    : reason.includes('fixed point on a tetrahedral face')?'不动点的四个重心分量均须非零'
    : reason.includes('conjugation is indeterminate on an edge')?'棱上的点没有唯一的共轭像'
    : reason.includes('isogonal face contracts')?'四面体的面所在平面映为所对顶点, 不产生曲面'
    : reason.includes('isogonal line contracts')?'载线位于四面体的一个面内, 共轭像收缩为所对顶点, 不产生曲线'
    : reason.includes('isogonal edge entirely indeterminate')?'载线与四面体的棱重合, 共轭处处无定义'
    : reason.includes('equilateral Euler')?'正三角形的欧拉线方向不唯一, K001 未定义'
    : reason.includes('unknown ETC')?'此 ETC 编号尚未收录'
    : reason.includes('unknown triangle cubic')?'此三次曲线编号尚未收录'
    : reason.includes('triangle side index')?'边的序号应为 1, 2 或 3'
    : reason.includes('triangle index')?'请输入正整数编号'
    : reason.includes('six points with no four')?'六点须互异且任意四点不共面'
    : reason.includes('point off twisted cubic')?'所选点不在这条扭三次曲线上'
    : reason.includes('orthocenter coincides')?'垂心与顶点重合, 不能补出六个互异点'
    : reason.includes('expected orthocentric')?'前四个点须构成垂心四面体'
    : reason.includes('real sixth point')?'旧版扭三次曲线构造需要实点'
    : reason.includes('cubic ratio needs')?'交比需要扭三次曲线上的四个互异点'
    : reason.includes('not a cubic ideal')?'请选择曲线上的无穷远点'
    : reason.includes('repeated cubic ideal')?'重无穷远点处的切线在无穷远平面内, 没有仿射渐近线'
    : reason.includes('invalid cubic index')?'序号应为 1 至 3'
    : reason.includes('inertia needs real symmetric')?'惯性指数需要实对称矩阵'
    : reason.includes('singular point on quadric')?'奇点处没有唯一切平面'
    : reason.includes('point outside quadric')?'点不在二次曲面上'
    : reason.includes('plane misses quadric radical')?'切平面须包含二次曲面的奇异子空间'
    : reason.includes('no regular quadric point')?'重平面没有可定义切平面的光滑点'
    : reason.includes('contact locus not a line')?'切触母线要求秩为 3 的二次曲面'
    : reason.includes('plane not tangent to quadric')?'此平面与二次曲面不相切'
    : reason.includes('dependent projective frame')?'每组五点须满足任意四点不共面'
    : reason.includes('point matrix requires')?'点需要 4 × 1 或 1 × 4 的系数矩阵'
    : reason.includes('plane matrix requires')?'平面需要 4 × 1 或 1 × 4 的系数矩阵'
    : reason.includes('expected 4x4 geometry')?'直线和二次曲面需要 4 × 4 矩阵'
    : reason.includes('expected skew line')?'直线需要反对称矩阵, 对角元须为 0'
    : reason.includes('expected symmetric quadric')?'二次曲面需要对称矩阵'
    : reason.includes('affine weights must sum')?'仿射组合的系数和须等于 1'
    : reason.includes('inconsistent linear system')?'线性方程组无解'
    : reason.includes('unequal system rows')?'系数矩阵与右端矩阵须有相同的行数'
    : reason.includes('outer requires vectors')?'外积需要两个行向量或列向量'
    : reason.includes('empty row matrix')?'此运算需要至少一列'
    : reason.includes('invalid matrix index')?'矩阵行号和列号须为从 1 开始且不越界的整数'
    : reason.includes('square matrix required')?'行列式和逆矩阵要求方阵'
    : reason.includes('singular matrix')?'奇异矩阵没有逆矩阵'
    : reason.includes('unequal matrix shapes')?'相加减的矩阵必须有相同的行数和列数'
    : reason.includes('incompatible matrix product')?'左矩阵的列数必须等于右矩阵的行数'
    : reason.includes('vector requires 3x3')?'作用于空间向量需要 3 × 3 矩阵'
    : reason.includes('mismatched matrix units')?'相加减的矩阵必须同量纲'
    : reason.includes('unit exponent')?'结果的量纲指数超出支持范围'
    : reason.includes('vector weights must sum to zero')?'向量的四个重心分量之和必须为 0'
    : reason.includes('real vector required')?'长度要求实向量'
    : reason.includes('displacement expected')?'平移要求长度量纲的位移向量'
    : reason.includes('mismatched vector dimensions')?'向量相加减或线性组合要求量纲一致'
    : reason.includes('inversion pole or isotropic')?'反演中心及与其距离平方为零的点无唯一反演像'
    : reason.includes('outside inversion plane')?'请在反演圆所在平面内选取原像'
    : reason.includes('inversion requires full line')?'反演只支持完整直线, 暂不支持射线或线段'
    : reason.includes('isotropic inversion line')?'此各向同性直线的反演不能表示为普通圆'
    : reason.includes('rotation center outside plane')?'旋转中心必须位于指定平面内'
    : reason.includes('real symmetry element')?'请选取实对称中心, 实直线或实平面'
    : reason.includes('symmetry plane at infinity')?'无穷远平面不能作为对称或旋转基准'
    : reason.includes('rotation axis normalization')?'转轴归一化超出当前精确数域'
    : reason.includes('angle needs finite real points')?'测角和平分角需要有限实点'
    : reason.includes('angle needs real carriers')?'测角和平分角需要实载线或实平面'
    : reason.includes('angle needs real vectors')?'夹角需要实向量'
    : reason.includes('angle needs nonzero directions')?'角的方向不能为零, 请检查顶点与向量'
    : reason.includes('dihedral needs two half-planes')?'棱的两点须互异, 另外两点须在棱外'
    : reason.includes('bisector needs intersecting lines')?'两条载线须有唯一的有限交点'
    : reason.includes('bisector needs distinct intersecting carriers')?'平分角需要两条不同方向的边或两个相交平面'
    : reason.includes('circle point on axis')?'点在轴上, 不能确定非零半径的圆'
    : reason.includes('finite affine point required')?'需要有限仿射点'
    : reason.includes('plane at infinity')?'此作法需要仿射平面'
    : reason.includes('isotropic line direction')?'方向向量的自点积为零, 垂足不唯一或不存在'
    : response.status==='unsupported'&&reason.includes('line at infinity')?'无穷远直线没有有限载线'
    : reason.includes('frame requires')?'标架需要四个有限实点'
    : reason.includes('plane contains circle')?'整个圆都在平面内, 交点不唯一'
    : reason.includes('plane contains absolute conic')?'无穷远平面包含整条球圆, 不能确定一对虚圆点'
    : reason.includes('singular conic polarity')?'配极需要非退化圆锥曲线'
    : reason.includes('outside conic plane')?'点或载线须在圆锥曲线所在平面内'
    : reason.includes('Cayley')?'这七个点不能确定一个与它们互异的孤立第八点'
    : reason.includes('common circle')?'整个圆都在交集中, 不能确定孤立交点'
    : reason.includes('no unique finite center')?'此对象没有唯一的有限中心'
    : reason.includes('no real point focus')?'此对象没有对应的实点焦轴分支'
    : reason.includes('expected real carrier')?'此作法需要实曲线或实曲面'
    : reason.includes('expected exact conic')?'请选择圆或由精确平面和二次型确定的圆锥曲线'
    : reason.includes('singular polarity')?'可逆配极需要非退化二次曲面'
    : reason.includes('Plucker relation')?'不满足 Plücker 二次关系'
    : reason.includes('plane pencil')?'交比需要同一面束内的四个互异平面'
    : reason.includes('line pencil or ruling')?'请选择四条共面共点直线, 或同一族的四条母线'
    : reason.includes('conic inputs not coplanar')?'圆锥曲线的输入必须共面'
    : reason.includes('conic plane not unique')?'输入不能唯一确定圆锥曲线所在的平面'
    : reason.includes('conic not unique')?'五个条件不能唯一确定圆锥曲线'
    : reason.includes('real conic inputs required')?'焦点, 曲线上一点和准线须为实对象'
    : reason.includes('conic ratio')?'需要非退化二次曲线上的四个互异点'
    : reason.includes('polygon needs')?'面积需要按边界排序的有限实共面顶点'
    : reason.includes('cross ratio')?'交比需要四个互异共线点'
    : reason.includes('transformation requires dimensionless')?'射影变换需要无量纲矩阵'
    : reason.includes('transformation requires')?'射影变换需要可逆的 4 × 4 矩阵'
    : reason.includes('zero direction')?'方向向量不能为零'
    : reason.includes('harmonic triple')?'调和共轭需要三个互异共线点'
    : reason.includes('harmonic requires skew lines')?'调和共轭需要两条异面直线'
    : reason.includes('harmonic point on axis')?'点在所选直线上, 公共截线不唯一'
    : reason.includes('far pair index')?'遐对应点序号应为 1 至 3'
    : reason.includes('vertex index')?'顶点序号应为 1 至 4'
    : reason.includes('invalid weight dimensions')?'相加的量或同一组非零齐次分量必须同量纲'
    : reason.includes('invalid weight')?'请检查公式和顶点序号, 棱的两个顶点须不同'
    : reason.includes('division by zero')?'分母不能为 0'
    : reason.includes('zero to zero power')?'零的非正次幂未定义'
    : reason.includes('incompatible algebraic generators')?'此组合包含尚不能合并的代数根与根式扩张'
    : reason.includes('algebraic compositum')?'代数根合并超出当前的次数或系数范围'
    : reason.includes('algebraic root certificate')?'请检查定义多项式和实根隔离区间'
    : reason.includes('square root over algebraic')?'暂不支持在该代数数域上继续开平方'
    : reason.includes('quadratic algebraic extension')?'该交点需要当前尚未支持的进一步代数扩张'
    : reason.includes('field degree exceeds 48')?'这些根式与代数根合并后, 所需的数域次数超过 48'
    : (reason.includes('multiquadratic')||reason.includes('field degree'))?'这些根式合并后, 所需的数域次数超过 32'
    : reason.includes('nested algebraic')?'暂不支持对非有理代数数继续开平方'
    : reason.includes('degenerate intersection conic')?'交圆已退化'
    : reason.includes('concentric sphere')?'同心球没有唯一的有限交圆'
    : reason.includes('merged branch')?'两个分支已合并, 使用分支 1, 重数为 2'
    : reason.includes('branch must')?'求交分支必须为 1 或 2'
    : reason.includes('radius must')?'半径必须为正实数'
    : reason.includes('circle points must')?'圆心和圆上点必须都在指定平面上'
    : reason.includes('sphere center not unique')?'包含两圆的球不唯一'
    : reason.includes('no finite sphere center')?'不存在满足条件的有限球心'
    : reason.includes('point lies on line') ? '点已在直线上, 垂线不唯一'
    : reason.includes('line perpendicular to plane') ? '直线已垂直于平面, 所求平面不唯一'
    : reason.includes('skew lines have no common plane') ? '异面直线没有公共平面'
    : reason.includes('coincident lines') ? '两线重合, 公共平面不唯一'
    : reason.includes('dependent quartic conditions')?'所选点的条件不独立, 四次曲面不唯一'
    : reason.includes('rank less than nine') ? '约束秩不足, 二次曲面不唯一'
    : reason.includes('pairwise skew') ? '此工具要求三条两两异面的直线'
    : reason.includes('do not determine a sphere') ? '这些点不能唯一确定球'
    : reason.includes('no finite sphere') ? '这些点不存在有限外接球'
    : reason.includes('zero radius sphere') ? '零半径球暂不支持'
    : reason.includes('disjoint path domains') ? '两条共线路径没有公共点'
    : reason.includes('overlapping path domains') ? '两条路径有重叠部分, 交点不唯一'
    : reason.includes('outside path domain') ? '参数超出线段或射线范围'
    : reason.includes('coincident points') ? '两点重合'
    : reason.includes('points do not determine a plane') ? '三点共线'
    : reason.includes('zero denominator') ? '分母不能为 0'
    : reason.includes('all-zero') ? '齐次坐标不能全为 0'
    : reason.includes('midpoint requires') ? '中点要求有限仿射点'
    : response.status==='non-unique'&&reason.includes('line at infinity')?'载线位于无穷远平面内, 交点不唯一'
    : response.status==='non-unique'?'构造不唯一'
    : response.status === 'unsupported' ? '当前工具不支持此输入' : '构造条件不成立';
  if(precisionLimit(response))return {status:'unsupported',reason:message,precisionLimit:true};
  return { status: response.status === 'unsupported' ? 'unsupported' : 'invalid', reason: message };
}
export function compute(kernel: KernelPort, request: KernelRequest): unknown {
  if(request.op==='construct'&&request.matrices?.some(m=>m.sparse||
      m.entries.length>mathLimits.matrixAxis||m.entries[0]?.length>mathLimits.matrixAxis)){
    // Transport only the operand, never a previous solution's entire basis.
    request={...request,matrixMode:'extended',matrixBytes:mathLimits.matrixExtendedBytes,matrices:request.matrices.map(({entries,sparse,dimension,emptyColumns})=>
      ({entries,sparse,dimension,emptyColumns}))};
  }
  const result = kernel.evaluate(request);
  if (result.status !== 'exact') throw result;
  return result.value;
}
// These forms come from the kernel with their first nonzero entry scaled
// to one. In particular, a pair of conjugate anchors can span a real line.
function nonRealCarrier(kernel:KernelPort,v:GeometryValue){
  const complex=(row?:readonly ExactComplexInput[])=>row?.some(z=>typeof z!=='string'&&z[1]!=='0');
  switch(v.kind){
    case 'sphere':case 'quadric':return complex(v.coefficients);
    case 'circle':return complex(v.plane)||complex(v.coefficients);
    case 'plane':return complex(v.coordinates);
    case 'line':{
      if(v.plucker)return complex(v.plucker);
      if(v.points.length!==2||!v.points.some(complex))return false;
      const result=kernel.evaluate({protocolVersion:1,op:'line',line:[v.points[0],v.points[1]]});
      return result.status==='exact'&&complex((result.value as Pick<GeometryValue,'plucker'>).plucker);
    }
    default:return false;
  }
}
export function output(kernel: KernelPort, value: GeometryValue): ConstructionResult {
  if(value.approximate){
    if(value.previewPoint)return {status:'valid',value,display:[value.previewPoint]};
    if(value.previewBasis)return {status:'valid',value,display:value.previewBasis};
    if(value.previewHomogeneous||value.previewPlucker)
      return {status:'valid',value,display:null,displayReason:'only-at-infinity'};
    if(value.previewQuadric)return {status:'valid',value,display:[],surface:{coefficients:value.previewQuadric,bounds:6}};
    const ball=value.previewBall;
    if(ball){
      const display=[ball.center];
      if(ball.normal)return {status:'valid',value,display,circle:{...ball,normal:ball.normal}};
      return {status:'valid',value,display,sphere:ball};
    }
  }
  if(!value.approximate&&nonRealCarrier(kernel,value))
    return {status:'valid',value,display:null,displayReason:'non-real'};
  if(value.kind==='sphere'||value.kind==='circle'){
    const preview=kernel.evaluate({protocolVersion:1,op:'display-sphere',center:value.center!,radiusSquared:value.radiusSquared!});
    if(preview.status!=='approximate')return{status:'valid',value,display:null,displayReason:
      'limit' in preview&&preview.limit==='scalar-size'?'scalar-size':'reason' in preview?preview.reason:'unsupported-real-locus'};
    const sphere=preview.value as {center:[number,number,number];radius:number};
    if(sphere.radius>1e6||sphere.center.some(v=>Math.abs(v)>1e8))return{status:'valid',value,display:null,displayReason:'out-of-display-range'};
    if(value.kind==='circle'){
      const p=value.plane!;const normal=kernel.evaluate({protocolVersion:1,op:'display-point',point:[p[0],p[1],p[2],'1']});
      if(normal.status!=='approximate')return{status:'valid',value,display:null,displayReason:'unsupported-real-locus'};
      return{status:'valid',value,display:[sphere.center],circle:{...sphere,normal:(normal.value as {coordinates:[number,number,number]}).coordinates}};
    }
    return{status:'valid',value,display:[sphere.center],sphere};
  }
  if(value.kind==='quadric'){
    // Indefinite forms, including cones, cylinders and plane pairs, have
    // a two-dimensional real locus handled by the same analytic shader.
    if(value.quadratic&&value.quadratic.inertia.slice(0,2).includes(0))
      return definiteQuadric(kernel,value);
    const preview=kernel.evaluate({protocolVersion:1,op:'display-quadric',coefficients:value.coefficients!});
    if(preview.status!=='approximate')return{status:'valid',value,display:null,displayReason:'unsupported-real-locus'};
    return{status:'valid',value,display:[],surface:{coefficients:(preview.value as {coefficients:number[]}).coefficients,bounds:6}};
  }
  // A basis may contain isolated ideal directions. Only an entire carrier
  // at infinity is classified here, using its exact world representation.
  if(!value.approximate&&(value.kind==='line'||value.kind==='plane')){
    const zero=(z:GeometryValue['points'][number][number])=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';
    const c=value.coordinates;
    if(value.kind==='plane'&&c?c.slice(0,3).every(zero)&&!zero(c[3]):
      value.points.length>1&&value.points.every(p=>zero(p[3])))
      return {status:'valid',value,display:null,displayReason:'only-at-infinity'};
  }
  const patch=realCarrierPatch(kernel,value);
  if(patch){
    const result=projectBasis(kernel,{...value,realPatch:patch},patch);
    return value.kind==='plane'&&result.status==='valid'?{...result,fullPlaneOnly:true}:result;
  }
  const result=projectBasis(kernel,value);
  if(result.status==='valid'&&result.displayReason==='non-real'&&value.kind==='point'&&!value.approximate&&value.coordinates){
    // A non-real point is not necessarily a circular point. Check both exact
    // equations, including for points made by other tools or entered by hand.
    const test=kernel.evaluate({protocolVersion:1,op:'absolute-contains',point:value.coordinates});
    if(test.status==='exact'&&test.value===true)return {...result,value:{...value,absolute:'point'}};
  }
  return result;
}

// A real semidefinite quadratic form vanishes precisely on its radical.
// Recover that subspace before converting anything to floating point.
// The support is only a display choice. Algebra and intersections keep Q,
// including the multiplicity of a repeated plane.
function definiteQuadric(kernel:KernelPort,value:GeometryValue):ConstructionResult{
  const hidden=(displayReason:string):ConstructionResult=>({status:'valid',value,display:null,displayReason});
  const rank=value.rank;
  if(rank===4)return hidden('empty-real-locus');
  if(!rank||rank<1||rank>3)return hidden('unsupported-real-locus');
  const radical=kernel.evaluate({protocolVersion:1,op:'construct',tool:'SingularSpace',coefficients:value.coefficients});
  if(radical.status!=='exact')return hidden('unsupported-real-locus');
  const rows=(radical.value as GeometryValue).matrix!.entries;
  const column=(j:number)=>[rows[0][j],rows[1][j],rows[2][j],rows[3][j]] as const;
  if(rows[3].every(z=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0'))return hidden('only-at-infinity');
  const show=(quadricSupport:'point'|'line'|'plane',basis:GeometryValue['points']):ConstructionResult=>{
    const patch=projectBasis(kernel,value,basis);
    return patch.status==='valid'?{...patch,quadricSupport}:patch;
  };
  if(rank===3)return show('point',[column(0)]);
  if(rank===2){
    const line=kernel.evaluate({protocolVersion:1,op:'construct',tool:'RealLinePatch',lines:[[column(0),column(1)]]});
    return line.status==='exact'?show('line',(line.value as GeometryValue).points):hidden('view-patch-unavailable');
  }
  const plane=kernel.evaluate({protocolVersion:1,op:'plane-through',points:[column(0),column(1),column(2)]});
  if(plane.status!=='exact')return hidden('view-patch-unavailable');
  const patch=kernel.evaluate({protocolVersion:1,op:'construct',tool:'HomogeneousPlane',scalars:(plane.value as GeometryValue).coordinates});
  return patch.status==='exact'?show('plane',(patch.value as GeometryValue).points):hidden('view-patch-unavailable');
}

// Real carriers can be generated by nonreal points. Recover a finite basis
// from the exact Plücker tensor or plane, without changing the ordered
// anchors used for explicit parameters. This must not depend on zoom,
// numerical projection, clipping or the success of display-point.
function realCarrierPatch(kernel:KernelPort,v:GeometryValue):GeometryValue['points']|undefined {
  if(v.kind!=='plane'&&!(v.kind==='line'&&v.extent==='line'))return;
  if(!v.points.some(p=>p.some(z=>typeof z!=='string'&&z[1]!=='0')))return;
  if(v.kind==='plane'&&!v.coordinates)return;
  const patch=kernel.evaluate(v.kind==='plane'
    ?{protocolVersion:1,op:'construct',tool:'HomogeneousPlane',scalars:v.coordinates!}
    :{protocolVersion:1,op:'construct',tool:'RealLinePatch',lines:[[v.points[0],v.points[1]]]});
  if(patch.status!=='exact')return;
  const points=(patch.value as GeometryValue).points;
  if(points.every(p=>p.every(z=>typeof z==='string'||z[1]==='0')&&
      (typeof p[3]==='string'?p[3]:p[3][0])!=='0'))return points;
}

// A projective basis may contain directions. Use the kernel's affine charts
// for drawing and picking, retaining the original exact basis for dependencies.
function projectBasis(kernel:KernelPort,value:GeometryValue,affineBasis?:GeometryValue['points']):ConstructionResult {
  const basis=affineBasis??value.points;
  const display: [number, number, number][] = [];
  for (const point of basis) {
    const projection = kernel.evaluate({ protocolVersion: 1, op: 'display-point', point });
    if (!affineBasis && value.kind==='plane' && value.coordinates
        && 'reason' in projection && projection.reason==='at-infinity') {
      const patch=kernel.evaluate({protocolVersion:1,op:'construct',tool:'HomogeneousPlane',scalars:value.coordinates});
      if(patch.status==='exact'){
        const result=projectBasis(kernel,value,(patch.value as GeometryValue).points);
        return result.status==='valid'&&result.display?{...result,fullPlaneOnly:true}:result;
      }
    }
    if (!affineBasis && (value.kind==='line'||value.kind==='segment') && value.extent==='line'
        && 'reason' in projection && projection.reason==='at-infinity') {
      const finite=[];
      for(const t of ['0','1']){
        const sample=kernel.evaluate({protocolVersion:1,op:'construct',tool:'PointOnLine',
          lines:[[basis[0],basis[1]]],scalars:[t],extent:'line'});
        if(sample.status!=='exact')return {status:'valid',value,display:null,displayReason:'view-patch-unavailable'};
        finite.push((sample.value as GeometryValue).coordinates!);
      }
      return projectBasis(kernel,value,finite);
    }
    if (projection.status !== 'approximate') return { status: 'valid', value, display: null, displayReason: value.kind !== 'point' ? 'view-patch-unavailable' : 'reason' in projection ? projection.reason : '不可显示' };
    const coordinates = (projection.value as { coordinates: [number, number, number] }).coordinates;
    if (coordinates.some(coordinate => !Number.isFinite(coordinate) || Math.abs(coordinate) > 1e8)) return { status: 'valid', value, display: null, displayReason: 'out-of-display-range' };
    display.push(coordinates);
  }
  return { status: 'valid', value, display };
}
export function guarded(evaluate: ToolSpecification['evaluate']): ToolSpecification['evaluate'] {
  return (definition, inputs, kernel) => {
    try { return evaluate(definition, inputs, kernel); }
    catch (error) {
      if (error && typeof error === 'object' && 'status' in error) return failed(error as { status: string; reason?: string });
      throw error;
    }
  };
}
