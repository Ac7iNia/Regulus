import type {
  ConstructionResult,ExactComplexInput as Z,GeometryValue as Value,IntersectionEvaluation,
  KernelPort,LibraryImport,MatrixValue,ObjectKind,ToolSpecification,
} from '@projective3d/contracts';
import {compute,cubicPreview,geometryRequest,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {axes,FormArithmetic,pair,type Complex} from '../singular-polynomial.ts';
import {previewQuartic} from '../tetrahedron/tet-quartics.ts';
import {twistedQuartic} from './twisted-quartic.ts';
import {tangentDevelopable,ruledPreview} from './ruled.ts';
import {Rulings} from './ruled-algebra.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';

type Matrix=MatrixValue['entries'];
type UV=readonly [Z,Z];
type Evaluate=ToolSpecification['evaluate'];
const zero=(x:Z)=>pair(x).every(v=>v==='0');
const transpose=(m:Matrix)=>m[0].map((_,i)=>m.map(r=>r[i]));
const invalid=(reason:string):ConstructionResult=>({status:'invalid',reason});
function basis(curve:Value){
  if(!curve.cubic)throw new RangeError('请选择扭三次曲线');
  return axes.map(i=>curve.cubic!.entries.slice(4*i,4*i+4));
}
function matrix(kernel:KernelPort,tool:string,...matrices:Matrix[]){
  return (compute(kernel,{protocolVersion:1,op:'construct',tool,
    matrices:matrices.map(entries=>({entries,dimension:0}))}) as Value).matrix!.entries;
}
const inverse=(k:KernelPort,a:Matrix)=>matrix(k,'MatrixInverse',a);
const multiply=(k:KernelPort,a:Matrix,b:Matrix)=>matrix(k,'MatrixMultiply',a,b);

function arithmetic(k:KernelPort){
  const ops=new FormArithmetic(k);
  const product=(a:Z,b:Z)=>ops.complexProduct(pair(a),pair(b));
  const sum=(a:Z,b:Z):Complex=>[ops.add(pair(a)[0],pair(b)[0]),ops.add(pair(a)[1],pair(b)[1])];
  const det=(a:Z,b:Z,c:Z,d:Z)=>sum(product(a,d),product('-1',product(b,c)));
  return {product,sum,det};
}
function local(k:KernelPort,inv:Matrix,point:Value){
  if(!point.coordinates)throw new RangeError('需要精确点坐标');
  const x=multiply(k,inv,transpose([point.coordinates])).map(r=>r[0]);
  const {det}=arithmetic(k);
  // Three minors of the Hankel matrix [x0 x1 x2; x1 x2 x3].
  const minors=[[0,1],[0,2],[1,2]].map(([i,j])=>det(x[i],x[j],x[i+1],x[j+1]));
  return {x,minors};
}
function parameter(k:KernelPort,inv:Matrix,point:Value):UV{
  const {x,minors}=local(k,inv,point);
  if(!minors.every(zero))throw new RangeError('点不在指定的扭三次曲线上');
  return zero(x[0])?[x[2],x[3]]:[x[0],x[1]];
}
export function twistedParameter(kernel:KernelPort,curve:Value,point:Value):UV{
  return parameter(kernel,inverse(kernel,basis(curve)),point);
}
export function twistedPoint(kernel:KernelPort,curve:Value,uv:UV){
  if(!curve.cubic)throw new RangeError('请选择扭三次曲线');
  return compute(kernel,{protocolVersion:1,op:'construct',tool:'CubicPoint',coefficients:curve.cubic.entries,scalars:uv}) as Value;
}

// Map [1:0],[0:1],[1:1] to the ordered triple. The weights are
// homogeneous determinants, so a pole or a complex point needs no
// distinguished affine chart and no division by a parameter.
function frame(k:KernelPort,inv:Matrix,points:readonly Value[]){
  const [u,v,w]=points.map(p=>parameter(k,inv,p));
  const {det,product}=arithmetic(k);
  const bracket=(a:UV,b:UV)=>det(a[0],b[0],a[1],b[1]);
  const a=bracket(w,v),b=bracket(u,w);
  if([a,b,bracket(u,v)].some(zero))throw new RangeError('每组三个对应点须互异');
  return [0,1].map(i=>[product(a,u[i]),product(b,v[i])]);
}
function symmetricCube(k:KernelPort,m:Matrix){
  const {product,sum,det}=arithmetic(k);
  if(m.length!==2||m.some(row=>row.length!==2))throw new RangeError('扭三次参数变换需要二阶矩阵');
  if(zero(det(m[0][0],m[0][1],m[1][0],m[1][1])))throw new RangeError('参数变换矩阵须可逆');
  return axes.map(i=>{
    let row:Z[]=['1'];
    for(let j=0;j<3;j++){
      const [a,b]=m[j<i?1:0];
      const prev=row;
      row=Array.from({length:prev.length+1},(_,l)=>sum(product(a,prev[l]??'0'),product(b,prev[l-1]??'0')));
    }
    return row;
  });
}
const lift:Evaluate=(_,values,k)=>{
  const source=values[0],across=values[1].kind==='curve',target=across?values[1]:source;
  const args=values.slice(across?2:1),inv=inverse(k,basis(source)),dest=basis(target);
  let m:Matrix;
  if(args.length===1){
    if(!args[0].matrix||args[0].matrix.dimension!==0)return invalid('参数变换需要无量纲二阶矩阵');
    m=args[0].matrix.entries;
  }else{
    const from=frame(k,inv,args.slice(0,3)),to=frame(k,across?inverse(k,dest):inv,args.slice(3));
    m=multiply(k,to,inverse(k,from));
  }
  const entries=multiply(k,dest,multiply(k,symmetricCube(k,m),inv));
  const value=compute(k,{protocolVersion:1,op:'construct',tool:'TransformMap',matrices:[{entries,dimension:0}]}) as Value;
  return {status:'valid',value,display:[]};
};

// The unique kernel quadratic q determines the chord without finding
// its roots: the two shifted copies q(s,t)s, q(s,t)t annihilate its span.
// This also constructs the real carrier of a pair of conjugate points.
const secant:Evaluate=(d,[curve,p],k)=>{
  const inv=inverse(k,basis(curve)),{minors}=local(k,inv,p);
  const slot=minors.findIndex(z=>!zero(z));
  if(slot<0)return invalid('点在扭三次曲线上, 过它的割线不唯一');
  const [c,m,a]=minors,b=arithmetic(k).product('-1',m);
  const planes=multiply(k,[[a,b,c,'0'],['0',a,b,c]],inv);
  const line=compute(k,{protocolVersion:1,op:'construct',tool:'IntersectPlanes',
    planes:planes.map(([x,y,z,w])=>[x,y,z,w])}) as Value;
  if(d.kind==='line')return output(k,{...line,extent:'line'});
  const index=ordinal(canonicalIndices(k,d.parameters.scalars!)[0],2);
  // Choose a generating quadric not containing p, hence not containing
  // the chord. Its degree-two restriction is exactly the chord divisor.
  const quadric=compute(k,{protocolVersion:1,op:'construct',tool:'CubicQuadric',
    coefficients:curve.cubic!.entries,scalars:[String(slot+1)]}) as Value;
  const result=compute(k,{...geometryRequest('IntersectLineQuadric',[line,quadric],[String(index)]),
    includeSolutions:true}) as IntersectionEvaluation;
  const root=result.solutionSet.entries.find(e=>e.branches.includes(index));
  if(!root)return invalid('此割线没有对应的交点');
  const {coordinates,multiplicity}=root;
  const point:Value={kind:'point',points:[coordinates],coordinates,multiplicity};
  parameter(k,inv,point);
  return output(k,point);
};

const dual:Evaluate=(d,[curve],k)=>{
  if(d.tool.name==='TwistedDevelopable'&&!curve.cubic&&curve.parameterMap)
    return tangentDevelopable(d,curve,k);
  const A=basis(curve);
  if(d.kind==='curve'){
    // The osculating hyperplane has cubic (-t X + s Y)^3.
    const coefficients=multiply(k,transpose(inverse(k,A)),[
      ['0','0','0','-1'],['0','0','3','0'],['0','-3','0','0'],['1','0','0','0'],
    ]).flat();
    const value=compute(k,{protocolVersion:1,op:'construct',tool:'FixedTwistedCubic',coefficients});
    return cubicPreview(d,value as Parameters<typeof cubicPreview>[1]);
  }
  const polar=d.tool.name==='DualTwistedCubic';
  const e=twistedQuartic(k,polar?transpose(A):inverse(k,A),polar);
  if(!e)return {status:'unsupported',reason:'当前隐式曲面不能编码非实四次方程'};
  return previewQuartic(d,{kind:'surface',points:[],equations:[e],
    ...!polar&&{ruled:new Rulings(k).tangent(curve)}},k);
};

export function twistedTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,command:string,label:string,kind:ObjectKind,inputs:ObjectKind[],description:string,run:Evaluate){
    const indexed=id==='TwistedSecantPoint';
    tools.push({library,id,command,label,kind,inputs,description,group:'command',
      ...(indexed&&{fields:['序号'],defaults:['1'],scalars:1}),
      ...(kind==='surface'&&!metadataOnly&&{resample:(d,v,k)=>v.equations?previewQuartic(d,v,k):ruledPreview(d,v,k)}),
      evaluate:metadataOnly?undefined:(d,values,k)=>{
        if((d.parameters.scalars?.length??0)!==Number(indexed))return invalid('数值参数数量不匹配');
        if(values.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
          return {status:'unsupported',reason:'此构造需要精确输入'};
        try{return run(d,values,k);}
        catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      }});
  }
  for(const across of [false,true]){
    const curves:ObjectKind[]=across?['curve','curve']:['curve'];
    const id=across?'TwistedProjectiveMapBetween':'TwistedProjectiveMap';
    add(id,'ProjectiveMap','扭三次曲线的射影对应','projectiveMap',[...curves,...Array(6).fill('point')],
      '先给出原曲线和像曲线, 同一曲线可只给一次. 再按顺序给出三个原像点和三个像点.',lift);
    add(id+'Matrix','ProjectiveMap','扭三次参数变换的空间提升','projectiveMap',[...curves,'matrix'],
      '按曲线的齐次参数 [s:t] 提升可逆二阶矩阵.',lift);
  }
  add('TwistedSecant','Secant','扭三次曲线的割线','line',['curve','point'],'过曲线外一点作唯一割线, 包括切线和虚弦.',secant);
  add('TwistedSecantPoint','SecantPoint','扭三次割线端点','point',['curve','point'],'取割线上的曲线点, 重切时两序号合并.',secant);
  add('TwistedDevelopable','Developable','切线展开面','surface',['curve'],'所有扭三次切线的并集.',dual);
  add('DualTwistedCubic','Dual','扭三次曲线的对偶曲面','surface',['curve'],'在世界平面系数坐标中给出全部切平面.',dual);
  add('TwistedOsculatingCurve','OsculatingCurve','密切平面曲线','curve',['curve'],'在世界平面系数坐标中给出密切平面的扭三次曲线.',dual);
  return tools;
}
