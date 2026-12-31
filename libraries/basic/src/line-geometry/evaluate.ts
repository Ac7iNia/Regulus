import {fixedQuadraticComplex,quadraticMember} from './quadratic.ts';
import {conjugateMatrix} from '../projective/semilinear.ts';
import {BASIC_IMPORT} from '../catalog.ts';
import type {GeometryValue, LineFamilyData, ToolSpecification} from '@projective3d/contracts';
import {complexLiteral, compute, geometryRequest, guarded, output} from '@projective3d/library';

export const LINE_GEOMETRY_IMPORT={...BASIC_IMPORT};

// A dense algebraic member already has a real Plücker preview. Select
// the most stable affine display chart by its largest direction entry.
// Only the display points use this chart, never the exact line basis.
function memberDisplay([a,b,x,c,y,z]:readonly number[]){
  const direction=[x,y,z],length=Math.max(...direction.map(Math.abs));
  if(!length||!Number.isFinite(length))return null;
  const i=direction.findIndex(t=>Math.abs(t)===length);
  const row=[[0,a,b],[-a,0,c],[-b,-c,0]][i];
  const origin=row.map(t=>t/direction[i]) as [number,number,number];
  const next=origin.map((p,j)=>p-direction[j]/length) as [number,number,number];
  if([...origin,...next].some(v=>!Number.isFinite(v)||Math.abs(v)>1e8))return null;
  return [origin,next];
}

export function familyName(f:LineFamilyData){
  if(f.schlafliHub!==undefined)return 'Schläfli 双六';
  return ({
    quadratic:'二次线丛',klein:'Klein 二次超曲面',complex:'一般线性线丛',special:'特殊线性线丛',congruence:'线性线汇',
    star:'点星',field:'平面线场',pencil:'直线束',regulus:'Regulus',series:'退化 Regulus',
    finite:'有限直线集',empty:'空直线集'
  })[f.type];
}

const messages:Record<string,string>={
  'outside parameter chart':'需要当前参数图中有有限坐标的成员直线',
  'dependent parameters':'所选参数点重合或无法唯一确定平面',
  'incompatible line chart':'这个直线族不适用当前参数图',
  'single complex required':'需要由一个独立线性条件确定的线丛',
  'special complex has no null polarity':'特殊线性线丛不能定义零配极',
  'line not on quadric':'所选直线不在二次曲面上',
  'point outside pencil plane':'直线束的中心必须在所选平面上',
  'pencil requires distinct intersecting lines':'请选择两条不同且相交的直线',
  'zero complex coefficients':'线丛的六个系数不能同时为零',
  'expected nonzero alternating matrix':'请输入非零反对称矩阵',
  'five lines do not determine one complex':'这五条直线不能唯一确定一个线丛',
  'two line complexes required':'请选择两个线性线丛',
  'nonsingular regulus required':'需要非退化 Regulus',
  'no such family member':'指定条件下没有对应的直线',
  'multiple family members':'指定条件下有多条直线, 需增加约束',
  'no isolated axis':'这个直线族没有孤立的轴线或准线',
  'no isolated family member':'没有可按序号提取的孤立直线',
  'invalid line geometry index':'序号或参数图编号超出范围',
  'distinct section indices required':'三个截面坐标必须不同',
  'insufficient section dimension':'截面的维数与参数不匹配',
  'Klein square root extension':'截面解超出当前支持的精确根式范围'
};

export function evaluate(op:string,count=0):ToolSpecification['evaluate']{
  return (definition,values,kernel)=>{
    const args=definition.parameters.scalars??[];
    if(args.length!==count)return {status:'invalid',reason:'数值参数数量不匹配'};
    const matrices=values.filter(v=>v.kind==='matrix'||v.kind==='projectiveMap');
    const map=matrices[0]?.projectiveMap;
    if(map&&matrices[0].plane&&op==='TransformFamily'&&definition.tool.name!=='MapImageFamily')
      return {status:'invalid',reason:'平面对应不能作用于空间直线族'};
    const matrix=map?(definition.tool.name==='MapPreimageFamily'?map.inverse:map.world):matrices[0]?.matrix;
    if(matrices.length){
      if(!matrix)return {status:'unsupported',reason:'直线几何需要已求值的精确矩阵'};
      if(matrix.dimension!==0)return {status:'invalid',reason:'需要无量纲矩阵'};
      const section=op==='KleinSection'||op==='FamilyCut';
      if(section?(!matrix.entries.length||matrix.entries.some(r=>r.length!==6)):
        (matrix.entries.length!==4||matrix.entries.some(r=>r.length!==4))){
        return {status:'invalid',reason:section?'截面矩阵每行需要六个系数':'需要 4 × 4 矩阵'};
      }
    }
    const families=values.filter(v=>v.kind==='lineFamily'||v.kind==='kleinQuadric');
    if(families.some(v=>!v.lineFamily))return {status:'unsupported',reason:'缺少直线族的精确约束'};
    if(families.some(v=>v.lineFamily!.type==='quadratic')){
      if(op==='MemberCheck')return quadraticMember(definition,values,kernel);
      return {status:'unsupported',reason:'该运算需要线性约束. 二次线丛可用 MemberLine 验证已有直线.'};
    }
    // Enumerated surface lines are not a linear section of the Klein quadric.
    // Passing their empty constraint array to the section solver would silently
    // replace a finite configuration by the entire Grassmannian.
    const enumerated=families.find(v=>v.lineFamily!.enumerated)?.lineFamily;
    if(enumerated){
      if(op!=='MemberLine')return {status:'unsupported',reason:'曲面直线集仅支持按序号提取成员直线'};
      const index=args[0]??'1';
      const member=enumerated.members[Number(index)-1];
      if(!/^\d+$/.test(index)||!member)return {status:'invalid',reason:'直线序号超出范围'};
      const line=compute(kernel,geometryRequest('PluckerLine',[],member.plucker)) as GeometryValue;
      const value:GeometryValue={...line,extent:'line',multiplicity:member.multiplicity};
      if(member.real&&member.preview&&member.plucker.some(x=>(typeof x==='string'?x:x[0]).startsWith('alg(extended;'))
          &&line.plucker?.every(x=>typeof x==='string'||x[1]==='0')){
        const display=memberDisplay(member.preview);
        if(display)return {status:'valid',value,display};
      }
      return output(kernel,value);
    }
    if(op==='CongruenceComplexes'&&families.some(v=>v.lineFamily!.constraints.length!==1))
      return {status:'invalid',reason:'请选择两个线性线丛'};
    const cubic=values.find(v=>v.kind==='curve')?.cubic;
    if(op==='AssociatedComplex'&&!cubic)return {status:'invalid',reason:'请选择非退化扭三次曲线'};
    const geometry=values.filter(v=>!matrices.includes(v));
    // A triangle supplies its exact carrier here. Elsewhere its three ordered
    // vertices are the inputs, so do not widen general plane compatibility.
    const carrier=op==='LineField'||op==='LinePencil'
      ?geometry.map(v=>v.kind==='triangle'?{...v,kind:'plane' as const}:v):geometry;
    const req=geometryRequest('Klein:'+op,carrier,
      matrix?.entries.flat()??args.map(complexLiteral));
    if(op==='LineSpan'&&families.some(v=>v.lineFamily!.dimension<0))
      return {status:'unsupported',reason:'空集无法作为张成输入'};
    let coefficients=op==='LineSpan'?families.flatMap(v=>{
      const f=v.lineFamily!;
      return (f.supportBasis??f.basis).flat();
    }):op==='FixedLineFamily'?definition.parameters.literal:
      cubic?.entries??req.coefficients??families.flatMap(v=>v.lineFamily!.constraints.flat());
    if(op==='TransformFamily'&&map?.conjugate&&coefficients?.length){
      coefficients=conjugateMatrix(kernel,{entries:[coefficients],dimension:0}).entries[0];
    }
    if(op==='FixedLineFamily'&&(!coefficients?.length||coefficients.length%6!==0||coefficients.length>36))
      return {status:'invalid',reason:'直线族的固定约束格式错误'};
    const response=kernel.evaluate({...req,coefficients});
    if(response.status!=='exact'){
      if('reason' in response){
        const detail=messages[response.reason.replace(/^(?:undefined|non-unique|unsupported):\s*/,'')];
        if(detail)return {status:response.status==='unsupported'?'unsupported':'invalid',reason:detail};
      }
      throw response;
    }
    const value=response.value as GeometryValue;
    if(value.lineFamily||value.matrix)return {status:'valid',value,display:[]};
    return output(kernel,value.kind==='line'?{...value,extent:'line'}:value);
  };
}

export const fixedQuadraticFamily:ToolSpecification={
  reference:{...LINE_GEOMETRY_IMPORT,name:'FixedQuadraticComplex'},
  inputs:[],output:'lineFamily',domain:'世界 Plücker 二次约束',degeneracy:'排除模 Klein 关系恒零的二次型',
  guarantee:'exact-supported-field',
  literalFrom:v=>v.lineFamily?.quadratic?{literal:v.lineFamily.quadratic.flat()}:undefined,
  evaluate:guarded(fixedQuadraticComplex)
};

export const fixedLineFamily:ToolSpecification={
  reference:{package:LINE_GEOMETRY_IMPORT.package,version:LINE_GEOMETRY_IMPORT.version,name:'FixedLineFamily'},
  inputs:[],output:'lineFamily',domain:'世界 Plücker 线性约束',degeneracy:'保留空集和退化截面',
  guarantee:'exact-supported-field',
  literalFrom:value=>{
    if(value.kind!=='lineFamily'||!value.lineFamily||value.lineFamily.enumerated||value.lineFamily.quadratic)return;
    const rows=value.lineFamily.constraints;
    // The zero row represents the unrestricted case without an empty literal.
    return {literal:rows.length?rows.flat():['0','0','0','0','0','0']};
  },
  evaluate:/* @__PURE__ */ guarded(/* @__PURE__ */ evaluate('FixedLineFamily'))
};
