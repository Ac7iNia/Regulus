import type {ConstructionResult,ExactComplexInput as Z,GeometryValue,KernelPort,LineFamilyData,
  LineInput,ToolSpecification} from '@projective3d/contracts';
import {checkedFrame,compute,geometryRequest,numeric,output} from '@projective3d/library';
import {axes,FormArithmetic,pair,type Complex} from '../singular-polynomial.ts';

type Evaluate=ToolSpecification['evaluate'];
type Matrix=NonNullable<LineFamilyData['quadratic']>;
const pairs=axes.flatMap(i=>axes.filter(j=>i<j).map(j=>[i,j]));
const zero=(z:Z)=>pair(z).every(t=>t==='0');
const transpose=(a:Matrix)=>a[0].map((_,i)=>a.map(row=>row[i]));

function matrix(kernel:KernelPort,tool:string,arrays:Matrix[],scalars:Z[]=[]):Matrix{
  const value=compute(kernel,{protocolVersion:1,op:'construct',tool,scalars,
    matrices:arrays.map(entries=>({entries,dimension:0}))}) as GeometryValue;
  return value.matrix!.entries;
}

// Mixed second compound. For A=B this gives twice the matrix of the
// exterior square. Neither the minors nor their polarization use conjugation.
function mixedCompound(ops:FormArithmetic,a:Matrix,b:Matrix){
  const product=(x:Z,y:Z)=>ops.complexProduct(pair(x),pair(y));
  const add=([a,b]:Complex,[c,d]:Complex):Complex=>[ops.add(a,c),ops.add(b,d)];
  return pairs.map(([i,j])=>pairs.map(([k,l])=>{
    const u=add(product(a[i][k],b[j][l]),product(b[i][k],a[j][l]));
    const v=add(product(a[i][l],b[j][k]),product(b[i][l],a[j][k]));
    return add(u,[ops.mul('-1',v[0]),ops.mul('-1',v[1])]);
  }));
}

function preview(kernel:KernelPort,q:Matrix):LineFamilyData['preview']{
  try{
    const quadratic=q.map(row=>row.map(z=>{
      const source=pair(z)[0];
      const x=/^-?\d+(?:\/\d+)?$/.test(source)?numeric(source):
        (compute(kernel,{protocolVersion:1,op:'real',source}) as {approximation:number|null}).approximation;
      if(x===null||!Number.isFinite(x)||x===0&&source!=='0')throw new Error();
      return x;
    }));
    return {basis:[],constraints:[],quadratic};
  }catch{return undefined;}
}

function family(kernel:KernelPort,q:Matrix):ConstructionResult{
  // Two matrices differing by a multiple of the Klein equation define
  // the same complex. Clear the 12,34 slot before testing realness or zero.
  if(!zero(q[0][5])){
    const k=pairs.map((_,i)=>pairs.map((_,j)=>i+j!==5?'0':i===1||i===4?'-1':'1'));
    q=matrix(kernel,'MatrixSubtract',[q,matrix(kernel,'MatrixScale',[k],[q[0][5]])]);
  }
  const pivot=q.flat().find(z=>!zero(z));
  if(!pivot)return {status:'invalid',reason:'条件对全部射影直线恒成立, 无法确定二次线丛'};
  const scale=matrix(kernel,'MatrixInverse',[[[pivot]]])[0][0];
  const quadratic=matrix(kernel,'MatrixScale',[q],[scale]);
  const real=quadratic.every(row=>row.every(z=>pair(z)[1]==='0'));
  const lineFamily:LineFamilyData={type:'quadratic',quadratic,dimension:3,real,
    constraints:[],basis:[],axes:[],members:[],...(real&&{preview:preview(kernel,quadratic)})};
  return {status:'valid',value:{kind:'lineFamily',points:[],lineFamily},display:[]};
}

function exact(evaluate:Evaluate):Evaluate{
  return (d,inputs,kernel)=>{
    if(inputs.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
      return {status:'unsupported',reason:'二次线丛需要精确输入'};
    try{return evaluate(d,inputs,kernel);}
    catch(error){
      if(!(error instanceof Error))throw error;
      return {status:'unsupported',reason:error.message};
    }
  };
}

export const reyeComplex=exact((d,inputs,kernel)=>{
  if(d.parameters.scalars?.length!==1)return {status:'invalid',reason:'请输入一个实交比'};
  const ops=new FormArithmetic(kernel),lambda=ops.real(d.parameters.scalars[0]);
  const frame=inputs.length===1?inputs[0].points:checkedFrame(inputs,kernel);
  // Each complementary product uses all four columns once, so rescaling
  // the homogeneous vertices changes only the common factor.
  const inverse=matrix(kernel,'MatrixInverse',[transpose(frame)]);
  const pullback=mixedCompound(ops,inverse,inverse);
  const q:Z[][]=pairs.map(()=>pairs.map(()=>'0'));
  q[1][4]=q[4][1]='1';
  q[2][3]=q[3][2]=ops.mul('-1',lambda);
  const right=matrix(kernel,'MatrixMultiply',[q,pullback]);
  return family(kernel,matrix(kernel,'MatrixMultiply',[transpose(pullback),right]));
});

export const battagliniComplex=exact((_,inputs,kernel)=>{
  const [a,b]=inputs.map(v=>{
    const tool=v.kind==='sphere'?'SphereMatrix':'QuadricMatrix';
    return (compute(kernel,geometryRequest(tool,[v])) as GeometryValue).matrix!.entries;
  });
  // On the line <u,v> this is A(u) B(v) + A(v) B(u) - 2 A(u,v) B(u,v).
  return family(kernel,mixedCompound(new FormArithmetic(kernel),a,b));
});

export const fixedQuadraticComplex=exact((d,_,kernel)=>{
  const data=d.parameters.literal;
  if(data?.length!==36)return {status:'invalid',reason:'固定二次线丛需要 36 个系数'};
  const q=matrix(kernel,'Matrix',[pairs.map((_,i)=>data.slice(6*i,6*i+6))]);
  if(!matrix(kernel,'MatrixSubtract',[q,transpose(q)]).flat().every(zero))
    return {status:'invalid',reason:'二次线丛的矩阵必须对称'};
  return family(kernel,q);
});

export function quadraticContains(kernel:Pick<KernelPort,'evaluate'>,q:Matrix,points:LineInput):boolean{
  const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:points}) as GeometryValue;
  const row=[plucker!];
  const left=matrix(kernel,'MatrixMultiply',[row,q]);
  return zero(matrix(kernel,'MatrixMultiply',[left,transpose(row)])[0][0]);
}

export const quadraticMember=exact((_,[family,line],kernel)=>{
  const q=family.lineFamily?.quadratic;
  if(!q||line.points.length!==2)return {status:'invalid',reason:'请选择二次线丛和直线'};
  if(!quadraticContains(kernel,q,[line.points[0],line.points[1]]))
    return {status:'invalid',reason:'所选直线不属于该二次线丛'};
  return output(kernel,{...line,extent:'line'});
});

export const quadraticSectionLine=exact((d,[family],kernel)=>{
  const f=family.lineFamily,args=d.parameters.scalars;
  if(!f?.quadratic||args?.length!==5)return {status:'invalid',reason:'请选择二次线丛并输入五个参数'};
  if(!f.real)return {status:'unsupported',reason:'仅支持实二次线丛的参数截线'};
  const ops=new FormArithmetic(kernel),[s,t,u,chart,branch]=args.map(x=>ops.real(x));
  if(!['0','1','2'].includes(chart)||!['1','2'].includes(branch))
    return {status:'invalid',reason:'参数图或分支序号超出范围'};
  const point=(x:string,y:string,h:string,w:string):LineInput[0]=>
    chart==='1'?[h,x,y,w]:chart==='2'?[x,h,y,w]:[x,y,h,w];
  const origin=point(s,t,'0','1');
  // Keep the raw wedge scales so p(v) = v p1 + p0 exactly. Compress Q to
  // the two rows [p1,p0], giving the polynomial a v^2 + 2 b v + c.
  const wedge=(end:LineInput[0])=>(compute(kernel,{protocolVersion:1,op:'line',
    line:[origin,end],normalize:false}) as GeometryValue).plucker!;
  const rows=[wedge(point('0','1','0','0')),wedge(point(u,'0','1','1'))];
  const left=matrix(kernel,'MatrixMultiply',[rows,f.quadratic]);
  const [[a,b],[,c]]=matrix(kernel,'MatrixMultiply',[left,transpose(rows)]).map(row=>row.map(z=>pair(z)[0]));
  const missing={status:'invalid',reason:'当前参数没有对应的实截线'} as const;
  let v:string,multiplicity=1;
  if(a==='0'){
    if(b==='0')return c==='0'?{status:'invalid',reason:'截线不唯一'}:missing;
    if(branch!=='1')return missing;
    v=ops.real('-('+c+')/(2*('+b+'))');
  }else{
    const delta=ops.add(ops.mul(b,b),ops.mul('-1',ops.mul(a,c)));
    if(delta==='0'){
      if(branch!=='1')return missing;
      multiplicity=2;
    }
    let root:string;
    try{root=ops.real('sqrt('+delta+')');}
    catch(error){
      if(error&&typeof error==='object'&&'reason' in error&&String(error.reason).includes('negative real square root'))
        return missing;
      throw error;
    }
    v=ops.real('(-('+b+')'+(branch==='1'?'+':'-')+'('+root+'))/('+a+')');
  }
  const line=compute(kernel,geometryRequest('Klein:FreeLineChart',[],[s,t,u,v,chart])) as GeometryValue;
  if(!quadraticContains(kernel,f.quadratic,[line.points[0],line.points[1]]))
    return {status:'unsupported',reason:'截线未通过二次线丛的精确回代'};
  return output(kernel,{...line,extent:'line',multiplicity});
});
