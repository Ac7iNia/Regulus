import {add,sub,dot,cross,norm,direction,normal,NumericCheck,scaleOf,shapeCondition,trusted,unit,validRadius} from './numeric-vector.ts';
import {metadataOnly} from './descriptor-mode.ts';
import type {ConstructionResult,DisplayVector3,GeometryValue,KernelPort,LibraryImport,ObjectKind,ScalarValue,ToolSpecification} from '@projective3d/contracts';
import {compute,equationsOf,imageEvaluator,output,type ExtensionTool} from '@projective3d/library';
import {DomainError,numberOf,type quantities} from './quantities.ts';

const rigidTargets=['point','line','segment','vector','plane','circle','sphere','quadric','triangle','tetrahedron','curve','surface'] as const;
const circularTargets=['point','line','circle','curve'] as const;
const actions=[
  ['Mirror','plane','镜面对称','先选原像, 再选镜面.'],
  ['Mirror','line','轴对称','先选原像, 再选对称轴. 空间中等价于绕轴旋转半周.'],
  ['CentralSymmetry','point','中心对称','先选原像, 再选对称中心.'],
  ['Invert','sphere','球反演','先选点, 直线, 圆, 平面或球, 再选反演球. 非点对象取像的闭包.'],
  ['Invert','circle','圆反演','先选同平面的点, 直线或圆, 再选反演圆. 非点对象取像的闭包.'],
  ['Rotate','line','绕轴旋转','先选原像, 再选有向轴, 按右手定则输入弧度, 例如 pi/2.'],
  ['Rotate','plane','绕点旋转','先选原像与中心, 指定平面, 正角沿平面视图逆时针旋转.'],
  ['Rotate','triangle','绕点旋转','先选原像与中心, 指定三角形所在平面, 正角沿平面视图逆时针旋转.']
] as const;
type Action=typeof actions[number][0];
export const symmetryAction=(command:string)=>actions.some(([name])=>name===command);
const cap=(s:string)=>s[0].toUpperCase()+s.slice(1);

// Keep one stable overload per input shape. Only the four dispatchers have a
// rail icon. Command, toolbar and reopened constructions share these references.
export function symmetryTools(library:LibraryImport){
  const tools:ExtensionTool[]=[];
  for(const [command,reference,label,description] of actions){
    const targets:readonly ObjectKind[]=command!=='Invert'?rigidTargets:
      reference==='circle'?circularTargets:[...circularTargets,'plane','sphere','surface'];
    for(const source of targets){
      const main=!tools.some(t=>t.id===command);
      const id=main?command:command+cap(reference)+cap(source);
      const inputs:ObjectKind[]=command==='Rotate'&&reference!=='line'?[source,'point',reference]:[source,reference];
      const kind=command!=='Invert'||source==='point'?source:['plane','sphere','surface'].includes(source)?'surface':'curve';
      tools.push({id,command,kind,inputs,label,description,library,group:main?'symmetry':'command',
        ...(command==='Rotate'?{fields:['角度 (弧度)'],scalars:1,defaults:['pi/2']}:{}),
        acceptsPreview:source==='point',acceptsNumeric:command==='Invert'?source==='point':!['curve','surface','quadric'].includes(source),evaluate:metadataOnly?undefined:evaluator(command)});
    }
  }
  // Consumers that need a fixed native type can request an explicit branch.
  // Never let a change of carrier quietly invalidate a downstream signature.
  for(const [kind,label,input] of [['line','直线','curve'],['circle','圆','curve'],
    ['plane','平面','surface'],['sphere','球','surface']] as const){
    const command=cap(kind);
    tools.push({id:'InversionAs'+command,command,kind,inputs:[input],group:kind,library,
      label:kind==='line'?'提取直线':'反演像转'+label,description:kind==='line'?'当反演像或等角共轭像为直线时取出该直线.':'当反演像为'+label+'时取出该对象.',
      evaluate:metadataOnly?undefined:(_d,[source],kernel)=>{
        if(kind==='line'&&source.isogonalCurve){
          if(source.isogonalCurve.degree!==1)return {status:'invalid',reason:'当前等角共轭像不是直线'};
          return output(kernel,{kind:'line',points:source.points,plucker:source.plucker,extent:'line'});
        }
        const carrier=source.inversionCarrier;
        if(!carrier)return {status:'unsupported',reason:'请选择直线, 圆, 平面或球的反演像'};
        if(carrier.kind!==kind)return {status:'invalid',reason:'当前反演像不属于'+label+'类型'};
        return output(kernel,kind==='line'?{...carrier,extent:'line'}:carrier);
      }});
  }
  return tools;
}

// A line can become a circle and a sphere can become a plane as a parent
// moves. Keep that branch's exact carrier while preserving the definition's
// dimension, identity, appearance and downstream inverse operation.
function generalized(kernel:KernelPort,v:GeometryValue,kind:'curve'|'surface'):ConstructionResult{
  const result=output(kernel,v);
  if(result.status!=='valid')return result;
  let equations:GeometryValue['equations'];
  try{equations=equationsOf(v);}catch{
    // The common polynomial backend is rational. The exact quadratic tower
    // carrier remains available even if it cannot enter that backend.
  }
  const flat=v.kind==='line'||v.kind==='plane'?v.kind:undefined;
  return {...result,quadricSupport:flat,value:{kind,points:v.points,equations,inversionCarrier:v}};
}

const projectiveImage=/* @__PURE__ */ imageEvaluator(false);
// A point attached to a surface can have only numerical coordinates. Apply
// the action to that preview without sending the coordinates as exact input.
function pointPreview(p:DisplayVector3):ConstructionResult{
  if(!p.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e8))
    return {status:'unsupported',reason:'反演或旋转后的点超出显示范围'};
  return {status:'valid',value:{kind:'point',points:[],previewPoint:p,approximate:true},display:[p]};
}
function invertPreview(p:DisplayVector3,ref:GeometryValue,kernel:KernelPort):ConstructionResult{
  const displayed=output(kernel,ref);
  const ball=displayed.status==='valid'&&(displayed.sphere??displayed.circle);
  if(!ball)return {status:'unsupported',reason:'反演预览需要实圆或实球'};
  const v=p.map((x,i)=>x-ball.center[i]),q=v.reduce((sum,x)=>sum+x*x,0);
  if(!q)return {status:'unsupported',reason:'无法在反演中心附近可靠预览'};
  if(displayed.status==='valid'&&displayed.circle){
    const n=displayed.circle.normal;
    // Reject an obviously off-sheet seed. This test is for rendering only.
    if(Math.abs(v.reduce((sum,x,i)=>sum+x*n[i],0))>1e-7*Math.sqrt(q)*Math.hypot(...n))
      return {status:'unsupported',reason:'反演预览点不在圆所在平面内'};
  }
  const factor=ball.radius*ball.radius/q;
  return pointPreview([0,1,2].map(i=>ball.center[i]+v[i]*factor) as [number,number,number]);
}
function rigidPreview(p:DisplayVector3,matrix:NonNullable<GeometryValue['matrix']>,kernel:KernelPort):ConstructionResult{
  const h=[...p,1];
  const image=matrix.entries.slice(0,3).map(row=>row.reduce((sum,z,i)=>{
    const source=typeof z==='string'?z:z[0];
    const v=compute(kernel,{op:'real',protocolVersion:1,source}) as {approximation:number|null};
    return sum+(v.approximation??NaN)*h[i];
  },0));
  return pointPreview(image as [number,number,number]);
}
type Rotation={angle:number;cos:number;sin:number;refs:readonly GeometryValue[]};
function numericalImage(command:Action,input:GeometryValue,ref:GeometryValue,sheet:GeometryValue|undefined,
  scalars:readonly string[]|undefined,kernel:KernelPort,rotation?:Rotation):ConstructionResult{
  const basis=(v:GeometryValue)=>{
    const r=output(kernel,v);
    if(r.status!=='valid'||!r.display?.length)throw new DomainError('需要有限实对象');
    return r.display;
  };
  const vertices=basis(input);
  const objects=sheet?[input,ref,sheet]:[input,ref];
  const check=new NumericCheck([...objects,...(rotation?.refs??[])]);
  if(command==='Invert'){
    if(input.kind!=='point')return {status:'unsupported',reason:'数值反演需要有限点'};
    const ball=output(kernel,ref),result=invertPreview(vertices[0],ref,kernel);
    if(ball.status!=='valid'||result.status!=='valid'||!result.display?.[0])return result;
    const info=ball.sphere??ball.circle!;
    const v=sub(vertices[0],info.center),w=sub(result.display[0],info.center);
    const distance=norm(v),size=scaleOf(result.display[0]);
    check.measure(distance*norm(w)/info.radius**2-1,norm(sub(unit(v),unit(w))));
    if(ball.circle)check.measure(dot(unit(v),unit(ball.circle.normal)));
    // The derivative of inversion has norm (R/d)^2. A perturbation
    // of the sphere also moves its center and changes its radius.
    const factor=(info.radius/distance)**2;
    check.amplify(factor*scaleOf(vertices[0])/size,0);
    check.amplify(((1+factor)*scaleOf(info.center)+2*norm(w))/size,1);
    check.amplify(scaleOf(vertices[0],info.center)/distance);
    return check.finish(result);
  }
  const anchor=basis(ref),center=anchor[0];
  const axis=command==='CentralSymmetry'?undefined:sheet?normal(basis(sheet)):ref.kind==='plane'?normal(anchor):direction(anchor);
  const [c,s]=(scalars??[]).map(source=>(compute(kernel,{op:'real',protocolVersion:1,source}) as ScalarValue).approximation??NaN);
  if(command==='Rotate'){
    check.measure(Math.hypot(c,s)-1);
    if(rotation)check.measure(c-rotation.cos,s-rotation.sin,c-Math.cos(rotation.angle),s-Math.sin(rotation.angle));
    if(sheet){
      const [p]=basis(sheet);
      check.measure(dot(sub(center,p),axis!)/scaleOf(p,center));
    }
  }
  function rotate(v:DisplayVector3):DisplayVector3{
    if(!axis)return sub([0,0,0],v);
    // Floating normalization need not produce an exactly unit axis. Keep
    // the denominator so a point on an oblique mirror is fixed as well.
    const parallel=add([0,0,0],axis,dot(axis,v)/dot(axis,axis));
    if(command==='Mirror')return ref.kind==='plane'?add(v,parallel,-2):add(sub([0,0,0],v),parallel,2);
    return add(add(parallel,sub(v,parallel),c),cross(axis,v),s);
  }
  const image=vertices.map(p=>add(center,rotate(sub(p,center))));
  for(let i=0;i<vertices.length;i++){
    const length=norm(sub(vertices[i],center)),size=scaleOf(image[i]);
    check.measure((norm(sub(image[i],center))-length)/Math.max(1,length));
    check.amplify(scaleOf(vertices[i])/size,0);
    check.amplify((2*scaleOf(center)+(axis&&!sheet?4*length:0))/size,1);
    if(sheet)check.amplify(4*length/size,2);
    if(rotation){
      const gain=Math.max(1,Math.abs(rotation.angle))*length/size;
      check.amplify(gain);
    }
  }
  const value:GeometryValue={kind:input.kind,points:[],approximate:true,extent:input.extent};
  if(input.kind==='point')return check.finish(pointPreview(image[0]));
  if(input.kind==='circle'||input.kind==='sphere'){
    const r=output(kernel,input);
    if(r.status!=='valid'||!r.circle&&!r.sphere)throw new DomainError('需要有限实圆或球');
    const ball=r.circle??r.sphere!;
    if(!validRadius(ball.radius))throw new Error('半径超出显示范围');
    const n=r.circle?rotate(unit(r.circle.normal)):undefined;
    if(n)check.measure(norm(n)-1);
    return check.finish(output(kernel,{...value,previewBall:{center:image[0],radius:ball.radius,normal:n}}));
  }
  const v=input.kind==='vector'?rotate(input.previewVector??sub(vertices[1],vertices[0])):undefined;
  if(v)check.measure(norm(sub(sub(image[1],image[0]),v))/scaleOf(v));
  else check.amplify(shapeCondition(image));
  for(let i=1;i<vertices.length;i++){
    const before=sub(vertices[i],vertices[0]),after=sub(image[i],image[0]);
    check.measure(norm(sub(rotate(before),after))/scaleOf(before));
  }
  return check.finish(output(kernel,{...value,previewBasis:image,previewVector:v,
    previewVectorDimension:v?input.vector?.dimension??input.previewVectorDimension??1:undefined}));
}

function evaluator(command:Action):ToolSpecification['evaluate']{
  return (d,[input,ref,sheet],kernel)=>{
    if((input.approximate||ref.approximate||sheet?.approximate)&&trusted(input)&&trusted(ref)&&(!sheet||trusted(sheet)))
      return numericalImage(command,input,ref,sheet,d.parameters.scalars,kernel);
    const source=input.inversionCarrier??input;
    if(ref.approximate||sheet?.approximate||input.approximate&&!input.previewPoint)
      return {status:'unsupported',reason:'变换基准需要精确输入, 原像需为精确对象或有效的点预览'};
    const preview=input.approximate?input.previewPoint:undefined;
    if(preview&&command==='Invert')return invertPreview(preview,ref,kernel);
    const {kind,points,coordinates,coefficients,plane,center,radiusSquared,extent,vector}=source;
    const basis=ref.realPatch??ref.points;
    if(command==='Invert'&&(kind==='curve'||kind==='surface'))
      return {status:'unsupported',reason:'反演支持点, 完整直线, 圆, 平面, 球及其反演像'};
    const result=compute(kernel,{protocolVersion:1,op:'construct',tool:'Symmetry:'+command,
      symmetrySource:preview?{kind:'matrix',points:[]}:{kind,points,coordinates,coefficients,plane,center,radiusSquared,extent,vector},
      points:ref.kind==='point'?[ref.coordinates!]:[],
      planes:sheet?[sheet.coordinates!]:ref.kind==='plane'?[ref.coordinates!]:[],
      lines:ref.kind==='line'||ref.kind==='segment'?[[basis[0],basis[1]]]:[],
      circles:ref.kind==='circle'?[{center:ref.center!,plane:ref.plane!,radiusSquared:ref.radiusSquared!}]:[],
      spheres:ref.kind==='sphere'?[{center:ref.center!,radiusSquared:ref.radiusSquared!}]:[],
      scalars:d.parameters.scalars
    }) as GeometryValue;
    if(result.kind==='matrix')return preview?rigidPreview(preview,result.matrix!,kernel):projectiveImage(d,[result,input],kernel);
    if(d.kind==='curve'||d.kind==='surface')return generalized(kernel,result,d.kind);
    return output(kernel,result);
  };
}

export function exactTrig(angle:ScalarValue,q:ReturnType<typeof quantities>):[string,string]|undefined{
  // Recognize exact multiples of 15 degrees from the expression, never from a rounded angle.
  if(angle.piFactor&&/^-?\d+(?:\/\d+)?$/.test(angle.piFactor)){
    const [p,r=1n]=angle.piFactor.split('/').map(BigInt);
    if(12n*p%r===0n){
      const k=Number((12n*p/r%24n+24n)%24n);
      const first=['0','(sqrt(6)-sqrt(2))/4','1/2','sqrt(2)/2','sqrt(3)/2','(sqrt(6)+sqrt(2))/4','1'];
      const sine=(n:number)=>((n%24)>=12?'-':'')+first[Math.min(n%12,12-n%12)];
      return [sine(k+6),sine(k)];
    }
  }
  const cos=q.unary('cos',angle),sin=q.unary('sin',angle);
  if(cos.exact&&sin.exact)return [cos.exact,sin.exact];
}

// π multiples and angles with a certified cosine use exact rotation matrices.
// For other angles, rational stereographic coordinates ensure a consistent
// orthogonal preview. Only the numerical model may feed another preview.
export function rotationResult(angle:ScalarValue,q:ReturnType<typeof quantities>,
  evaluate:(coefficients:string[])=>ConstructionResult,objects:readonly GeometryValue[],refs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  if(angle.dimension)throw new DomainError('旋转角须为无量纲弧度');
  const pair=exactTrig(angle,q);
  if(pair)return evaluate(pair);
  const cos=q.unary('cos',angle),sin=q.unary('sin',angle);
  const c=numberOf(cos),s=numberOf(sin),sign=c<0?-1n:1n;
  const a=1000000000000000n,b=BigInt(Math.round(s/(1+Math.abs(c))*Number(a))),den=a*a+b*b;
  const coefficients=[String(sign*(a*a-b*b))+'/'+den,String(2n*a*b)+'/'+den];
  const [input,ref,sheet]=objects;
  if(objects.every(trusted)&&refs.every(trusted)&&!['curve','surface','quadric'].includes(input.kind)){
    return numericalImage('Rotate',input,ref,sheet,coefficients,kernel,{angle:numberOf(angle),cos:c,sin:s,refs});
  }
  const result=evaluate(coefficients);
  if(result.status!=='valid')return result;
  const {kind,extent}=result.value;
  return {...result,value:{kind,extent,points:[],approximate:true,previewVector:result.value.previewVector,
    previewVectorDimension:result.value.previewVectorDimension,
    previewBall:result.sphere??result.circle,
    previewBasis:result.display&&['line','segment','plane','triangle','tetrahedron'].includes(kind)?result.display:undefined,
    previewPoint:kind==='point'?result.display?.[0]:undefined}};
}
