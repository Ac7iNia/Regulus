import type {
  ConstructionDefinition,ConstructionResult,ExactComplexInput as Z,GeometryValue,HomogeneousInput,
  KernelPort,LibraryImport,MatrixValue,ParameterTerm,ToolSpecification
} from '@projective3d/contracts';
import {
  coefficient,compute,curveImage,encode,equationOf,equationsOf,geometryRequest,implicitPreview,locus,output,
  numeric,numericPaths,parameterPreview,path,Ring,surfaceResolution,univariate as poly,type ExtensionTool
} from '@projective3d/library';
import {realCurveBinding} from '../dg-curve-jet.ts';
import type {Expr} from '../expressions.ts';
import {metadataOnly} from '../descriptor-mode.ts';
import {sampleRealMap} from '../real-map.ts';
import {exactZero} from '../numeric-map-horizon.ts';
import {projectiveInput} from '../numeric-polarity.ts';
import {apply,isIdealPoint,normalize,pairs,pointCoordinates,product,projectiveValue,transformLine} from '../numeric-projective.ts';
import {NumericCheck,trusted,uncertain} from '../numeric-vector.ts';

export function planeProjectionTools(library:LibraryImport){
  const tools:ExtensionTool[]=[];
  for(const [source,name] of [['point','点'],['line','直线'],['circle','圆'],['curve','曲线']] as const){
    for(const [kind,suffix,method] of [[null,'','正交'],['point','Center','中心'],['vector','Vector','沿向量平行'],['line','Direction','沿直线平行']] as const){
      tools.push({library,id:'Project'+source[0].toUpperCase()+source.slice(1)+suffix,command:'Project',
        group:'command',projectiveRelation:true,inputs:kind?[source,'plane',kind]:[source,'plane'],
        kind:source==='circle'?'curve':source,label:name+'的'+method+'投影',
        acceptsNumeric:source==='point'||source==='line',acceptsPreview:source==='curve',
        description:'选原像和目标平面'+(kind==='point'?', 再选平面外的中心点':kind?', 再选不平行于平面的方向':'')+
          '. '+(source==='line'?'取整条载线, 经过中心时退化为一点.':source==='point'?'投影中心无像, 允许无穷远像.':'隐式曲线取射影闭包, 参数曲线保留基点限制.'),
        evaluate:metadataOnly?undefined:project,
        resample:metadataOnly||source==='point'||source==='line'?undefined:(d,v,kernel)=>
          v.approximate?realImage(d,v,kernel):v.parameterMap?sampleProjection(d,v,kernel):
            implicitPreview(v,surfaceResolution(d,36),d.appearance?.bounds,kernel)});
    }
  }
  return tools;
}

const invalid=(reason:string):ConstructionResult=>({status:'invalid',reason});
const unsupported=(reason:string):ConstructionResult=>({status:'unsupported',reason});
type Rows=MatrixValue['entries'];
const matrix=(entries:Rows):GeometryValue=>({kind:'matrix',points:[],matrix:{entries,dimension:0}});
const column=(v:readonly Z[])=>v.map(z=>[z]);

// Coordinates already refer to the world frame. A parallel projection has
// an ideal centre. Use a bilinear pairing here even for a complex normal.
function centre(plane:HomogeneousInput,reference:GeometryValue|undefined,kernel:KernelPort):HomogeneousInput{
  if(!reference)return [plane[0],plane[1],plane[2],'0'];
  if(reference.kind==='point')return reference.coordinates!;
  if(reference.kind==='vector'){
    const [x,y,z]=reference.vector!.components;
    return [x,y,z,'0'];
  }
  return (compute(kernel,geometryRequest('IdealPoint',[reference])) as GeometryValue).coordinates!;
}

const project:ToolSpecification['evaluate']=(d,inputs,kernel)=>{
  if(d.parameters.scalars?.length)return invalid('投影不接受额外数值参数');
  const [x,p,ref]=inputs;
  const analytic=x.kind==='curve'&&x.approximate&&numericPaths.get(x)?.analyticInputs&&!p.approximate&&!ref?.approximate;
  if(!analytic&&inputs.some(v=>v.approximate)){
    if(d.kind==='curve'||!inputs.every(trusted))return unsupported('曲线投影需要精确的原像, 载面和方向');
    try{return numericProjection(inputs,kernel);}
    catch{return unsupported('当前精度无法稳定确定投影, 请检查方向, 中心与载面');}
  }
  const q=p.coordinates!,c=centre(q,ref,kernel);
  if(c.every(exactZero))return invalid(ref?'投影方向不能为零':'无穷远平面没有正交投影');
  const op=(name:string,a:Rows,b:Rows)=>
    (compute(kernel,geometryRequest('Matrix'+name,[matrix(a),matrix(b)])) as GeometryValue).matrix!.entries;
  const factor=op('Multiply',[q],column(c))[0][0];
  if(exactZero(factor))return invalid(!ref?'法向量自点积为零, 正交投影不唯一':
    ref.kind==='point'?'投影中心不能位于目标平面内':'投影方向不能平行于目标平面');
  if(d.kind==='curve'&&!x.parameterMap&&!analytic){
    try{return implicitImage(d,x,q,c,kernel);}
    catch(error){return unsupported(error instanceof Error?error.message:'无法求出投影方程');}
  }
  // (q.C)I - C q has rank three. Do not pass it to TransformMap, whose
  // inverse exists only for an actual projective automorphism.
  const scaled=q.map((_,i)=>q.map((_,j)=>i===j?factor:'0'));
  const m=op('Subtract',scaled,op('Multiply',column(c),[q]));
  if(d.kind==='curve'){
    try{return analytic?realImage(d,x,kernel,m):parametricImage(d,x,q,m,kernel);}
    catch(error){return unsupported(error instanceof Error?error.message:'无法求出投影参数式');}
  }
  const image=(a:HomogeneousInput)=>{
    const [x,y,z,w]=op('Multiply',m,column(a)).flat();
    return [x,y,z,w] as const;
  };
  if(d.kind==='point'){
    const coordinates=image(x.coordinates!);
    if(coordinates.every(exactZero))return invalid('投影中心本身没有像');
    return output(kernel,{kind:'point',points:[coordinates],coordinates});
  }
  const [a,b]=x.points.map(image);
  if(a.every(exactZero)||b.every(exactZero)||compute(kernel,{protocolVersion:1,op:'equivalent',a,b}))
    return invalid('载线经过投影中心, 像退化为一点');
  return output(kernel,{kind:'line',points:[a,b],extent:'line'});
};

function rational(z:Z){
  const [s,im]=typeof z==='string'?[z,'0']:z;
  if(im!=='0'||!/^[-+]?\d+(?:\/\d+)?$/.test(s))throw Error('曲线投影当前需要有理实系数');
  return coefficient(s);
}
// Only a real expression with its original interval evaluator is admitted.
// Retain zero multiples too, so an undefined input term cannot disappear.
// The re-sampled image stays approximate and supplies no exact equations.
function realImage(d:ConstructionDefinition,x:GeometryValue,kernel:KernelPort,m?:Rows):ConstructionResult{
  const chart=realCurveBinding(x),ranges=numericPaths.get(x)?.ranges;
  if(!chart||ranges?.length!==2)return unsupported('需要具有原参数式和区间的实曲线');
  const constants=new Map(chart.constants);
  function literal(approximation:number):Expr{
    if(!Number.isFinite(approximation))throw Error('投影系数超出显示范围');
    const e:Expr={op:'literal',text:String(approximation)};
    constants.set(e,{approximation,dimension:0});
    return e;
  }
  let components=chart.trees;
  if(m){
    const raw=chart.homogeneous?components:[...components,literal(1)];
    components=m.map(row=>{
      const world=row.map(z=>numeric(encode(rational(z))));
      const local=chart.frame?.map(vertex=>product(world,[...vertex,1]))??world;
      return raw.map((b,i):Expr=>({op:'binary',operator:'*',a:literal(local[i]),b}))
        .reduce((a,b):Expr=>({op:'binary',operator:'+',a,b}));
    });
  }
  const focus=kernel.surfaceFocus;
  return sampleRealMap(false,[...components,...ranges.map(literal)],e=>constants.get(e)!,
    surfaceResolution(d,512),true,undefined,'f64',focus?.unitsPerPixel,focus);
}
// A twisted cubic owns a full projective parameter line, including when
// an independent zoom resamples its projected map without the input values.
const projectiveDomains=new WeakSet<NonNullable<GeometryValue['parameterMap']>>();
function sampleProjection(d:ConstructionDefinition,value:GeometryValue,kernel:KernelPort){
  const full=projectiveDomains.has(value.parameterMap!)&&d.appearance?.projectiveDomain===undefined;
  return parameterPreview(full?{...d,appearance:{...d.appearance,projectiveDomain:true}}:d,value,kernel);
}
function parametricImage(d:ConstructionDefinition,x:GeometryValue,plane:HomogeneousInput,m:Rows,kernel:KernelPort){
  const world=path(x);
  const projected=m.map(row=>row.map((z,i)=>poly.scale(world[i],rational(z))).reduce(poly.add));
  // Every component must be kept unreduced. A common zero may encode a
  // base parameter of the original map, or a visit to the projection centre.
  const pivot=projected.find(row=>row.length);
  if(!pivot)return invalid('参数曲线恒为投影中心, 没有像');
  const k=pivot.length-1;
  if(projected.every(row=>!poly.add(poly.scale(row,pivot[k]),poly.scale(pivot,poly.negate(row[k]??poly.zero))).length))
    return invalid('曲线的投影退化为一点');
  const polynomials=projected.map(row=>row.flatMap(([a,b],i):ParameterTerm[]=>a?[{powers:[i,0],coefficient:encode([a,b])}]:[]));
  const value:GeometryValue={kind:'curve',points:[],plane,parameterMap:{
    ...x.parameterMap!,frame:undefined,homogeneous:'world',polynomials
  },...curveImage(polynomials)};
  if(x.cubic||projectiveDomains.has(x.parameterMap!))projectiveDomains.add(value.parameterMap!);
  return sampleProjection(d,value,kernel);
}

function implicitImage(d:ConstructionDefinition,x:GeometryValue,plane:HomogeneousInput,c:HomogeneousInput,kernel:KernelPort){
  if(x.kind!=='circle'&&!x.equations)return unsupported('此曲线缺少可投影的精确参数式或方程');
  if(x.split?.status==='shared')return unsupported('原方程含公共曲面, 请先提取曲线分量');
  const equations=equationsOf(x);
  if(equations.length!==2)return unsupported('隐式曲线投影需要两个原方程');
  // Each point outside the centre has a unique representative Y + s C
  // for its projected representative Y. Eliminate s in the coordinate
  // ring of q.Y=0. Unlike an unqualified resultant this cannot introduce
  // extra fibres just because the leading coefficients vanished.
  const ring=new Ring(['s','x','y','z','w']);
  const q=plane.map((z,i)=>ring.scale(ring.variable(i+1),rational(z))).reduce((a,b)=>ring.sum(a,b));
  const rows=c.map((z,i)=>ring.sum(ring.divide(ring.variable(i+1),[q]).r,ring.scale(ring.variable(0),rational(z))));
  const forms=equations.map(e=>e.terms.reduce((f,t)=>{
    let term=ring.scalar(rational(t.coefficient));
    t.powers.forEach((k,i)=>{for(let j=0;j<k;j++)term=ring.mul(term,rows[i]);});
    return ring.sum(f,term);
  },ring.scalar(poly.zero)));
  const ideal=ring.basis(forms).filter(f=>[...f.values()].every(t=>!t.powers[0]));
  if(ideal.length!==1)return unsupported(ideal.length?'投影含孤立点或退化分量, 无法表示为单条平面曲线':'投影未确定平面曲线');
  const terms=[...ideal[0].values()].map(t=>({powers:t.powers.slice(1),coefficient:encode(t.value)}));
  const degree=terms[0].powers.reduce((a,b)=>a+b,0);
  if(!degree)return invalid('曲线没有投影像');
  const target=equationOf({kind:'plane',points:[],coordinates:plane});
  const r=locus('curve',[target,{degree,terms}],surfaceResolution(d,36),d.appearance?.bounds,kernel);
  return r.status==='valid'?{...r,value:{...r.value,plane}}:r;
}

function numericProjection(inputs:readonly GeometryValue[],kernel:KernelPort){
  const [x,p,ref]=inputs,check=new NumericCheck(inputs);
  const read=(v:GeometryValue)=>normalize(projectiveInput(v,kernel,check));
  const q=read(p);
  function direction(){
    if(!ref)return [...q.slice(0,3),0];
    if(ref.kind==='point')return read(ref);
    if(ref.kind==='vector'){
      if(ref.previewVector)return [...ref.previewVector,0];
      const [a,b,c]=ref.vector!.components;
      return pointCoordinates({kind:'point',points:[],coordinates:[a,b,c,'0']},kernel);
    }
    const l=read(ref);
    return [l[2],l[4],l[5],0];
  }
  const raw=direction(),scale=Math.max(...raw.map(Math.abs));
  if(!(scale>check.resolution))return uncertain();
  const c=normalize(raw),factor=product(q,c);
  const gain=8*Math.max(1,1/scale)/Math.abs(factor);
  if(!(gain*check.resolution<1))return uncertain();
  check.amplify(gain);
  const m=c.map((z,i)=>q.map((a,j)=>Number(i===j)-z*a/factor));
  check.measure(...apply(m,c));
  const affine=!ref||ref.kind!=='point'||isIdealPoint(ref);
  if(x.kind==='point'){
    const y=apply(m,read(x));
    check.measure(product(q,normalize(y)));
    return check.finish(output(kernel,projectiveValue('point',y,check,gain,undefined,affine&&isIdealPoint(x))));
  }
  const l=read(x),y=transformLine(m,l),residual=q.map(()=>0);
  const line=normalize(y);
  pairs.forEach(([i,j],k)=>{residual[i]+=q[j]*line[k];residual[j]-=q[i]*line[k];});
  check.measure(...residual);
  const ideal=affine&&l[2]===0&&l[4]===0&&l[5]===0;
  return check.finish(output(kernel,projectiveValue('line',y,check,2*gain*gain,undefined,ideal)));
}
