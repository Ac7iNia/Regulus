import {tangent} from '../projective/quartic-contact.ts';
import {pencil} from '../projective/quartics-pencil.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import {BASIC_IMPORT} from '../catalog.ts';
import type {
  GeometryValue, ObjectKind, ToolSpecification, TwistedCubicValue,
} from '@projective3d/contracts';
import {
  complexLiteral, compute, cubicPreview, geometryRequest, guarded, output,
  type ExtensionTool,
} from '@projective3d/library';
import {directionLimit, directions, idealParameter, SectionLimit} from './infinity.ts';
import {numericDirection} from './numeric-infinity.ts';
import {asymptote} from './asymptote.ts';

export {directionLimit,directions};
export {pickCubicParameter} from './pick.ts';
export const CUBIC_IMPORT={...BASIC_IMPORT};
export const fixedCubic:ToolSpecification={
  reference:{package:CUBIC_IMPORT.package,version:CUBIC_IMPORT.version,name:'FixedTwistedCubic'},
  inputs:[],output:'curve',domain:'Ordered homogeneous cubic on the projective line',
  degeneracy:'The four coefficient columns must be independent',guarantee:'exact-supported-field',
  literalFrom:value=>value.cubic?{literal:value.cubic.entries}:undefined,
  evaluate:/* @__PURE__ */ guarded((d,_,kernel)=>{
    const coefficients=d.parameters.literal;
    if(coefficients?.length!==16)return {status:'invalid',reason:'扭三次曲线需要完整的四阶参数矩阵'};
    const data=compute(kernel,{protocolVersion:1,op:'construct',tool:'FixedTwistedCubic',coefficients});
    return cubicPreview(d,data as Parameters<typeof cubicPreview>[1]);
  }),
};
export const cubicTypeName=(c:TwistedCubicValue)=>c.affineType?({
  hyperbola:'三曲线',ellipse:'椭圆型扭三次曲线','hyperbolic-parabola':'双曲抛物型扭三次曲线',parabola:'抛物型扭三次曲线',
})[c.affineType]:'复参数化, 实仿射类型未判定';

type Evaluate=ToolSpecification['evaluate'];
function through(operation:string):Evaluate{
  return (d,inputs,kernel)=>{
    const data=compute(kernel,geometryRequest(operation,inputs));
    return cubicPreview(d,data as Parameters<typeof cubicPreview>[1]);
  };
}

function evaluate(operation:string,count:number):Evaluate{
  return (d,inputs,kernel)=>{
    const cubic=inputs[0].cubic;
    if(!cubic&&(operation==='Asymptote'||operation==='CubicIdealPoint'))return asymptote(d,inputs,kernel);
    if(inputs[0].ellipticQuartic&&(operation==='Tangent'||operation==='OsculatingPlane')){
      try{return output(kernel,tangent(pencil(kernel,inputs[0]),inputs[1].coordinates!,operation==='OsculatingPlane'));}
      catch(e){if(e instanceof RangeError)return {status:'invalid',reason:e.message};throw e;}
    }
    if(!cubic)return {status:'invalid',reason:'请选择扭三次曲线'};
    const args=d.parameters.scalars??[];
    if(args.length!==count)return {status:'invalid',reason:'数值参数数量不匹配'};
    const indexed=operation==='CubicIdealPoint'||operation==='Asymptote'&&inputs.length===1;
    const run=(op:string,objects:readonly GeometryValue[],scalars= args.map(complexLiteral))=>
      compute(kernel,{...geometryRequest(op,objects,scalars),coefficients:cubic.entries}) as GeometryValue;
    let value:GeometryValue;
    if(indexed){
      const limit=directionLimit(cubic);
      if(limit)return {status:'unsupported',reason:limit};
      const i=Number(args[0])-1,branch=directions(cubic)[i];
      if(args.length!==1||!branch)return {status:'invalid',reason:'没有这个序号的无穷远点'};
      let parameter;
      try{parameter=idealParameter(cubic,i);}
      catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:String(error),
        ...error instanceof SectionLimit&&{precisionLimit:true}};}
      const point=run('CubicIdealPoint',[],parameter);
      value=operation==='Asymptote'?run('Asymptote',[point],[]):{...point,multiplicity:branch.multiplicity};
    }else{
      value=run(operation,inputs.slice(1));
    }
    return output(kernel,value.kind==='line'?{...value,extent:d.parameters.extent??'line'}:value);
  };
}

function tool(id:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,
              fields?:string[],defaults?:string[],command=id,op=command):ExtensionTool{
  return {library:CUBIC_IMPORT,group:id==='Asymptote'?'spaceCurve':'twistedCubic',id,label,command,kind,inputs,description,
    retryNumeric:!metadataOnly&&(id==='CubicIdealPoint'||id==='Asymptote')?numericDirection:undefined,
    fields,defaults,scalars:fields?.length,defaultRegion:kind==='plane'?'full':undefined,
    evaluate:metadataOnly?undefined:kind==='curve'?through(op):evaluate(op,fields?.length??0)};
}
const point='point',curve='curve';
// Restore old v1 dependencies without exposing either overload as a command.
// The implicit fifth interpolation point is recomputed from the original frame.
export const legacyCubicTools:ExtensionTool[]=[
  tool('OrthogonalCubic','扭三次曲线',curve,Array(5).fill(point),'读取旧版扭三次曲线.'),
  tool('OrthogonalCubicFrame','扭三次曲线',curve,['tetrahedron',point],'读取旧版扭三次曲线.',undefined,undefined,'OrthogonalCubic'),
];
export function legacyCubicDefinition(ref:ToolSpecification['reference'],names:readonly string[]){
  if(ref.package!==CUBIC_IMPORT.package||!legacyCubicTools.some(t=>t.id===ref.name))return;
  const vertices=names.length===2?names[0]+' 的四个顶点':names.slice(0,4).join(', ');
  return '扭三次曲线, 过 '+vertices+', 四面体垂心和 '+names.at(-1);
}
export const cubicTools:ExtensionTool[]=[
  {id:'ConjugateCubic',label:'扭三次曲线的复共轭',command:'Conjugate',library:CUBIC_IMPORT,group:'command',
    kind:curve,inputs:[curve],description:'对世界标架中的齐次参数矩阵逐项取复共轭.',
    evaluate:metadataOnly?undefined:(d,[v],kernel)=>{
      if(!v.cubic)return {status:'unsupported',reason:'曲线的复共轭目前仅支持扭三次曲线'};
      const data=compute(kernel,{protocolVersion:1,op:'construct',tool:'ConjugateCubic',coefficients:v.cubic.entries});
      return cubicPreview(d,data as Parameters<typeof cubicPreview>[1]);
    }},
  tool('TwistedCubic','扭三次曲线',curve,Array(6).fill(point),'依次选择六个互异点, 任意四点不共面.'),
  tool('CubicPoint','曲线上点',point,[curve],'取射影参数 [1:t] 处的点. t=0 对应第六点.',['t'],['1']),
  tool('CubicPointPair','扭三次曲线上点',point,[curve],'沿曲线拖动点会更新齐次参数 [s:t]. [0:1] 对应第五点.',['s','t'],['0','1'],'CubicPoint'),
  {...tool('Tangent','切线','line',[curve,point],'选择曲线和曲线上一点, 或选择曲线标架, 作切线.'),group:'differential'},
  {...tool('OsculatingPlane','密切平面','plane',[curve,point],'选择曲线和曲线上一点, 作包含切线和主法线的平面.'),group:'differential'},
  tool('NullPolarity','零配极','plane',[curve,point],'选择扭三次曲线和任意点, 平面或直线, 得到零极面, 零极点或零极线.',undefined,undefined,'NullPolarity','NullPlane'),
  tool('NullPole','零极点',point,[curve,'plane'],'平面的零极点.',undefined,undefined,'NullPolarity','NullPole'),
  tool('NullLine','零极线','line',[curve,'line'],'载线的零极线.',undefined,undefined,'NullPolarity','NullLine'),
  tool('CubicIdealPoint','无穷远点',point,[curve],'按序号提取不同的无穷远点. 重合时保留截面重数.',['序号'],['1']),
  tool('Asymptote','渐近线','line',[curve],'取单无穷远点处的切线. 重无穷远点处没有仿射渐近线.',['序号'],['1']),
  tool('AsymptoteAt','指定方向的渐近线','line',[curve,point],'选择曲线及其单无穷远点.',undefined,undefined,'Asymptote'),
  tool('CircleIdealPoint','圆的无穷远点',point,['circle'],'取圆所在平面上的虚圆点.',['序号'],['1'],'CubicIdealPoint'),
  tool('AsymptoteCircle','圆的渐近线','line',['circle'],'取圆在虚圆点处的非实切线.',['序号'],['1'],'Asymptote'),
  tool('AsymptoteCircleAt','圆的指定方向渐近线','line',['circle',point],'选择圆及其虚圆点.',undefined,undefined,'Asymptote'),
  tool('CubicQuadric','生成二次曲面','quadric',[curve],'按序号取三个定义二次曲面之一. 三者的公共零点集为该曲线.',['序号'],['1']),
];
