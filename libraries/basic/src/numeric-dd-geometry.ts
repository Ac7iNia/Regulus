import type {ConstructionDefinition,ConstructionResult,GeometryValue,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {checkedValue,dd,ddAdd,ddSub,ddMul,ddSqrt,numericCertificate,numericPaths,propagateCertificate,type DD} from '@projective3d/library';
import {bounded,shapeCondition,validRadius} from './numeric-vector.ts';
import {type Triple,add,sub,mul,dot,cross,words,high,length,scale,one,origin,unitRound,
  certified,rational,pair,ddBasis,ddBall} from './numeric-dd-basic-source.ts';
import {ddBasic} from './numeric-dd-basic.ts';
import {recordSphere} from './numeric-map-horizon.ts';

const operations=new Set(['Point','VectorComponents','Vector','VectorAt','Translate','Midpoint','Add','Subtract','Scale',
  'Combine','Dot','Cross','Length','Line','LineDirection','Segment','Ray','Plane','Triangle','Tetrahedron',
  'SphereRadius','SphereCenterPoint','SphereCenter','CircleCenter']);

export function ddConstruction(d:ConstructionDefinition,inputs:readonly GeometryValue[],args:readonly ScalarValue[],
  refs:readonly GeometryValue[],local?:NumericCertificate):ConstructionResult|undefined{
  const sources=[...inputs,...refs];
  if(sources.some(v=>v.approximate&&!certified(v.precision))||
    local&&!certified(local)||!local&&args.some(x=>x.exact===undefined))return;
  try{
    return (operations.has(d.tool.name)?calculate:ddBasic)(d,inputs,args,refs,local);
  }catch(e){
    // A range failure leaves the original finite construction and its
    // diagnostics in charge. Do not turn implementation errors into a retry.
    if(!(e instanceof RangeError))throw e;
  }
}

function calculate(d:ConstructionDefinition,inputs:readonly GeometryValue[],args:readonly ScalarValue[],
  refs:readonly GeometryValue[],local?:NumericCertificate):ConstructionResult|undefined{
  const op=d.tool.name,sources=[...inputs,...refs],gains=sources.map(()=>1);
  const arg=(i:number)=>args[i].exact!==undefined?rational(args[i].exact!):pair(args[i].numericPair,args[i].approximation);
  const dim=(i:number)=>inputs[i].vector?.dimension??inputs[i].previewVectorDimension??1;
  let residual=local?.residual??0,rounding=16*unitRound,parameterGain=1;
  const defect=(x:number)=>{residual=Math.max(residual,Math.abs(x));};
  function finish(result:ConstructionResult){
    if(result.status!=='valid'||result.display?.some(p=>!bounded(p)))return;
    let bound=residual+rounding+parameterGain*(local?.errorBound??0);
    for(const [i,v] of sources.entries()){
      const gain=Math.max(1,i<inputs.length?gains[i]:parameterGain);
      // The evaluator adds each upstream certificate once. Exact rationals
      // can incur a fresh error on conversion to a pair and affine division.
      bound+=v.approximate?(gain-1)*v.precision!.errorBound:gain*8*unitRound;
    }
    const precision=numericCertificate('dd',residual,bound);
    if(!propagateCertificate(sources.map(v=>v.precision),precision).certified)return;
    return {...result,value:checkedValue(result.value,precision)};
  }
  function point(p:Triple){
    const previewPoint=high(p);
    return finish({status:'valid',value:{kind:'point',points:[],approximate:true,numericComponents:p,previewPoint},display:[previewPoint]});
  }
  function vector(v:Triple,base=origin,dimension=1){
    if(Math.abs(dimension)>1024||!bounded(high(v)))return;
    const previewBasis=[high(base),high(add(base,v))];
    return finish({status:'valid',display:previewBasis,value:{kind:'vector',points:[],approximate:true,
      numericComponents:v,previewVector:high(v),previewVectorDimension:dimension,previewBasis}});
  }
  function scalar(x:DD,dimension:number){
    if(Math.abs(dimension)>1024)return;
    return finish({status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,
      scalar:{dimension,approximation:x.hi,numericPair:x}}});
  }
  if(op==='Point'||op==='VectorComponents'){
    if(args.length!==3)return;
    const p:Triple=[arg(0),arg(1),arg(2)];
    return op==='Point'?point(p):vector(p);
  }
  if(op==='SphereCenter'||op==='CircleCenter'){
    return point(ddBall(inputs[0]).center);
  }
  const p=inputs.map(v=>ddBasis(v)[0]),[a,b]=p;
  if(op==='VectorAt')return vector(b,a,dim(1));
  if(op==='Length'){
    const s=dot(a,a),l=ddSqrt(s);
    defect(ddSub(ddMul(l,l),s).hi/Math.max(1,s.hi));
    return scalar(l,dim(0));
  }
  if(op==='Cross'||op==='Dot'){
    const u=cross(a,b),s=dot(a,b),n=op==='Cross'?scale(u):Math.max(1,Math.abs(s.hi));
    gains[0]=scale(a)*length(b)/n;
    gains[1]=scale(b)*length(a)/n;
    rounding*=Math.max(1,length(a)*length(b)/n);
    if(op==='Dot'){
      defect(ddSub(s,dot(words([...a].reverse()),words([...b].reverse()))).hi/n);
      return scalar(s,dim(0)+dim(1));
    }
    for(const v of [a,b])defect(dot(u,v).hi/(n*scale(v)));
    return vector(u,origin,dim(0)+dim(1));
  }
  if(op==='SphereRadius'||op==='SphereCenterPoint'){
    if(!b&&!args.length&&!d.parameters.scalars?.[0])return;
    const v=b?sub(b,a):undefined,r=v?ddSqrt(dot(v,v)):args.length?arg(0):rational(d.parameters.scalars![0]);
    if(!validRadius(r.hi))return;
    if(v){
      gains[0]=Math.max(1,scale(a)/r.hi);
      gains[1]=scale(b)/r.hi;
      defect(ddSub(ddMul(r,r),dot(v,v)).hi/(r.hi*r.hi));
    }else parameterGain=Math.max(1,1/r.hi);
    gains[0]=Math.max(gains[0],scale(a)/r.hi);
    for(const x of a)defect(ddSub(ddSub(ddAdd(x,r),x),r).hi/r.hi);
    const previewBall={center:high(a),radius:r.hi};
    recordSphere(previewBall,inputs[0],d,refs);
    const value:GeometryValue={kind:'sphere',points:[],approximate:true,numericComponents:[...a,r],previewBall};
    numericPaths.set(value,{field:([x,y,z])=>Math.hypot(x-a[0].hi,y-a[1].hi,z-a[2].hi)-r.hi});
    return finish({status:'valid',display:[high(a)],sphere:previewBall,value});
  }
  if(['Line','LineDirection','Segment','Ray','Triangle','Plane','Tetrahedron'].includes(op)){
    const basis=op==='LineDirection'?[a,add(a,b)]:p;
    const previewBasis=basis.map(high),shape=shapeCondition(previewBasis);
    if(!Number.isFinite(shape))return;
    gains.fill(Math.max(1,shape));
    rounding*=Math.max(1,shape);
    if(op==='LineDirection')defect(length(sub(sub(basis[1],a),b))/scale(b));
    const extent=d.parameters.extent??(op==='Ray'?'ray':op==='Segment'?'segment':d.kind==='line'?'line':undefined);
    return finish({status:'valid',display:previewBasis,value:{kind:d.kind,extent,points:[],approximate:true,
      numericComponents:basis.flat(),previewBasis}});
  }
  if(op==='Translate'&&dim(1)!==1||['Add','Subtract','Combine'].includes(op)&&dim(0)!==dim(1))return;
  const x=op==='Scale'||op==='Combine'?arg(0):op==='Vector'?dd(-1):one;
  const y=op==='Combine'?arg(1):op==='Subtract'?dd(-1):one;
  const v=mul(a,x),u=b?mul(b,y):origin,sum=add(v,u);
  const mid=op==='Midpoint',out=mid?mul(sum,dd(.5)):sum,n=scale(out)*(mid?2:1);
  gains[0]=scale(a)*Math.abs(x.hi)/n;
  if(b)gains[1]=scale(b)*Math.abs(y.hi)/n;
  if(op==='Scale'||op==='Combine'){
    parameterGain=Math.max(1,scale(a)*Math.max(1,Math.abs(x.hi))/n,b?scale(b)*Math.max(1,Math.abs(y.hi))/n:0);
    rounding*=parameterGain;
  }
  // Re-add in reverse to detect lost words. For plain addition the high
  // word sum is error-free including its tail, even for nearby large inputs.
  defect(length(sub(sub(sum,u),v))/n);
  defect(length(sub(sub(sum,v),u))/n);
  if(mid||op==='Translate')return point(out);
  return op==='Vector'?vector(out,a):vector(out,origin,dim(0));
}
