import type {ConstructionResult,Equation,ExactComplexInput as Z,GeometryValue as Value,HomogeneousInput as H,
  KernelPort,LibraryImport,ToolSpecification} from '@projective3d/contracts';
import {coefficient,compute,geometryRequest,implicitPreview,locus,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {certifiedLineFamily,type SurfaceLine} from '../classic-lines.ts';
import {axes,exactSurface,FormArithmetic,pair,type Complex} from '../singular-polynomial.ts';

type Pivot=NonNullable<Value['quartic']>;
const unsupported=(reason:string):ConstructionResult=>({status:'unsupported',reason});
function real(z:Z){
  const [a,b]=pair(z);
  if(b!=='0')throw new Error('当前仅支持实系数枢轴和平面及其复射影余直线');
  return a;
}

function axis(kernel:KernelPort,q:Pivot){
  // The stored covector acts on world Plücker coordinates. Klein polarity
  // recovers the axis, provided the alternating matrix has rank two.
  const [a,b,c,d,e,f]=q.constraint.map(real),ops=new FormArithmetic(kernel);
  if(ops.add(ops.add(ops.mul(a,f),ops.mul('-1',ops.mul(b,e))),ops.mul(c,d))!=='0')return;
  return (compute(kernel,geometryRequest('PluckerLine',[],[f,ops.mul('-1',e),d,c,ops.mul('-1',b),a])) as Value).points;
}
function weights(kernel:KernelPort,q:Pivot){
  return (compute(kernel,{protocolVersion:1,op:'construct',tool:'Isoconjugation',
    points:[...q.frame,q.fixedPoint]}) as {pole:H}).pole.map(real);
}
function localPlane(kernel:KernelPort,q:Pivot,plane:H){
  const result=compute(kernel,{protocolVersion:1,op:'construct',tool:'FrameCoordinates',points:q.frame,planes:[plane]});
  return (result as {coordinates:H}).coordinates.map(real);
}
function worldPoint(kernel:KernelPort,q:Pivot,scalars:Z[]){
  return (compute(kernel,{protocolVersion:1,op:'construct',tool:'BaryPoint',points:q.frame,scalars}) as Value).coordinates!;
}

const section:ToolSpecification['evaluate']=(definition,[surface,plane],kernel)=>{
  const q=surface.quartic;
  if(!q)return {status:'invalid',reason:'请选择枢轴四次曲面'};
  try{
    const line=axis(kernel,q);
    if(!line)return {status:'invalid',reason:'该线丛没有枢轴'};
    if(!line.every(point=>compute(kernel,{protocolVersion:1,op:'incident',point,plane:plane.coordinates!})))
      return {status:'invalid',reason:'截平面必须包含枢轴'};
    const ops=new FormArithmetic(kernel),a=localPlane(kernel,q,plane.coordinates!),p=weights(kernel,q);
    // On a.X=0, F reduces to -(b.X)(a.Y). Remove only the axis
    // b.X=0. In particular a_i=0 leaves x_i as a genuine cubic factor.
    const forms:Equation[]=[1,3].map(degree=>({frame:q.frame,degree,
      terms:axes.flatMap(i=>a[i]==='0'?[]:[{
        coefficient:degree===1?a[i]:ops.mul(a[i],p[i]),
        powers:axes.map(k=>Number(degree===1?k===i:k!==i))
      }])
    }));
    if(forms[0].terms.length===1)return {status:'invalid',reason:'截平面是坐标面, 余式没有三次曲线'};
    const result=locus('curve',forms,surfaceResolution(definition,36),definition.appearance?.bounds,kernel);
    if(result.status!=='valid'||a.includes('0'))return result;
    // For a_i != 0, stationarity forces p_i/x_i² to be constant. Thus
    // testing all eight fixed points is exhaustive, including ideal nodes.
    const root=(compute(kernel,{protocolVersion:1,op:'construct',tool:'FrameCoordinates',
      points:[...q.frame,q.fixedPoint]}) as {coordinates:H}).coordinates;
    const singularCandidates:H[]=[];
    for(let mask=0;mask<8;mask++){
      let re='0',im='0';
      const x=root.map((z,i):Complex=>{
        const v=ops.complexProduct([mask>>i&1?'-1':'1','0'],pair(z));
        re=ops.add(re,ops.mul(a[i],v[0]));
        im=ops.add(im,ops.mul(a[i],v[1]));
        return v;
      });
      if(re==='0'&&im==='0')singularCandidates.push(worldPoint(kernel,q,x));
    }
    return {...result,value:{...result.value,singularCandidates}};
  }catch(error){
    if(error instanceof Error)return unsupported(error.message);
    throw error;
  }
};

// A plane is projective but its discriminant is homogeneous of degree four
// in its coefficients. Report primitive integral coefficients over Q.
function primitive(a:string[]){
  if(!a.every(s=>/^-?\d+(?:\/\d+)?$/.test(s)))return a;
  const rational=a.map(coefficient);
  const lcm=rational.reduce((d,[,v])=>{
    let x=d,y=v;
    while(y)[x,y]=[y,x%y];
    return d/x*v;
  },1n);
  return rational.map(([n,d])=>String(n*(lcm/d)));
}

function squareRoot(ops:FormArithmetic,d:string):Complex{
  // The real kernel tests the sign in the selected embedding. Never
  // classify the discriminant by the sign of a floating approximation.
  try{return [ops.real('sqrt('+d+')'),'0'];}
  catch(e){
    if(!e||typeof e!=='object'||!('reason' in e)||!String(e.reason).includes('negative real square root'))throw e;
    return ['0',ops.real('sqrt(-('+d+'))')];
  }
}
const lines:ToolSpecification['evaluate']=(_,[surface],kernel)=>{
  const q=surface.quartic;
  if(!q)return {status:'invalid',reason:'请选择枢轴四次曲面'};
  try{
    const axisPoints=axis(kernel,q);
    if(!axisPoints)return {status:'invalid',reason:'该线丛没有枢轴'};
    const [u,v]=axisPoints,ops=new FormArithmetic(kernel),p=weights(kernel,q);
    const mul=(a:string,b:string)=>ops.mul(a,b),neg=(a:string)=>mul('-1',a);
    const square=(x:string)=>mul(x,x);
    const list:SurfaceLine[]=[],discriminants:string[]=[];
    for(const i of axes)for(const j of axes)if(i<j)list.push({u:q.frame[i],v:q.frame[j]});
    list.push({u,v});
    for(const i of axes){
      const vertex=q.frame[i];
      const response=kernel.evaluate({protocolVersion:1,op:'plane-through',points:[u,v,vertex]});
      if(response.status!=='exact')return unsupported('枢轴与顶点未确定唯一平面, 无法分离余直线');
      const sourcePlane=(response.value as {coordinates:H}).coordinates;
      const coefficients=primitive(localPlane(kernel,q,sourcePlane));
      const [j,k,l]=axes.filter(n=>n!==i),[a,b,c]=[j,k,l].map(n=>coefficients[n]);
      if([a,b,c].includes('0'))return unsupported('枢轴与棱相交, 无法分离全部余直线');
      const direction=(x:Z,y:Z,z:Z)=>worldPoint(kernel,q,axes.map(n=>n===j?x:n===k?y:n===l?z:'0'));
      // x_i=0 cuts the opposite face in the first residual line.
      list.push({u:direction(b,neg(a),'0'),v:direction(c,'0',neg(a)),sourcePlane});
      // X=a x_j, Y=b x_k, Z=c x_l=-X-Y. The binary form is
      // V X² - (S-U-V) X Y + U Y², so choose (X:Y)=(D±sqrt(Δ):2V).
      const U=mul(square(a),p[j]),V=mul(square(b),p[k]),S=mul(square(c),p[l]);
      const D=ops.add(S,neg(ops.add(U,V))),delta=ops.add(square(D),neg(mul('4',mul(U,V))));
      discriminants.push(delta);
      const [r,im]=squareRoot(ops,delta);
      const Y=mul('2',V);
      for(const sign of delta==='0'?['1']:['1','-1']){
        const X=ops.add(D,mul(sign,r)),imag=mul(sign,im);
        const x:Complex=[mul(mul(b,c),X),mul(mul(b,c),imag)];
        const y=mul(mul(a,c),Y);
        const z:Complex=[neg(mul(mul(a,b),ops.add(X,Y))),neg(mul(mul(a,b),imag))];
        list.push({u:vertex,v:direction(x,y,z),sourcePlane,multiplicity:delta==='0'?2:1});
      }
    }
    const result=certifiedLineFamily(kernel,exactSurface(surface),list);
    if(result.status!=='valid')return result;
    return {...result,value:{...result.value,lineFamily:{...result.value.lineFamily!,discriminants}}};
  }catch(error){
    if(error instanceof Error)return unsupported(error.message);
    throw error;
  }
};

export function pivotSectionTools(library:LibraryImport):ExtensionTool[]{
  return [
    {id:'PivotSectionCubic',command:'PivotSectionCubic',label:'过轴余三次曲线',kind:'curve',group:'command',
      library,inputs:['surface','plane'],description:'选择枢轴四次曲面和经过枢轴的平面.',
      evaluate:metadataOnly?undefined:section,resample:metadataOnly?undefined:(d,value,kernel)=>
        implicitPreview(value,surfaceResolution(d,36),d.appearance?.bounds,kernel)},
    {id:'PivotQuarticLines',command:'PivotQuarticLines',label:'枢轴四次曲面直线族',kind:'lineFamily',group:'command',
      library,inputs:['surface'],description:'提取六条棱, 枢轴和四个过顶点截面中的余直线.',evaluate:metadataOnly?undefined:lines}
  ];
}
