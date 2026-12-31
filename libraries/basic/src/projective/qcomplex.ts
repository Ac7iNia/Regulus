import type {ConstructionDefinition,ConstructionResult,KernelPort,LibraryImport,ObjectKind} from '@projective3d/contracts';
import {complexLiteral,compute,conicResult,output,surfaceResolution,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {enumeratedLineFamily} from '../classic-lines.ts';
import {fixedQuadraticComplex} from '../line-geometry/quadratic.ts';
import {DynamicsError,Linear,fail,matrix,tr,unit,zero,type Mat,type Row,type V,type Z} from './dynamics-linear.ts';
import {Forms,InvalidPencil} from './pencils-forms.ts';
import {Ranges} from './ranges-math.ts';
import {congruenceMembers,factor} from './qcomplex-congruence.ts';

const indices=[0,1,2,3,4,5];
const pairs=['12','13','14','23','24','34'];
const slots=indices.flatMap(i=>indices.slice(i).map(j=>[i,j] as const));
const fields=slots.map(([i,j])=>'p'+pairs[i]+' p'+pairs[j]);
const valid=(value:V):ConstructionResult=>({status:'valid',value,display:[]});
const quadratic=(v:V)=>v.lineFamily?.quadratic??fail('请选择二次线丛');
const restrict=(o:Linear,q:Mat,rows:Mat)=>o.mul(o.mul(rows,q),tr(rows));

/** World form Q_X(Y) = (X wedge Y)^t Q (X wedge Y). Do not normalize
 * the individual Plücker columns, including at ideal and complex points. */
export function complexConeMatrix(kernel:KernelPort,q:Mat,point:Row):Z[][]{
  const r=new Ranges(kernel);
  return restrict(new Linear(kernel),q,unit().map(e=>r.wedge(point,e))).map(row=>[...row]);
}

// 21 polynomial coefficients in upper-triangular order. A mixed term
// occurs twice in the symmetric matrix representation.
function fromCoefficients(o:Linear,c:Row){
  const q:Z[][]=indices.map(()=>indices.map(()=>'0'));
  slots.forEach(([i,j],k)=>q[i][j]=q[j][i]=c[k]);
  const a=o.canonical(q);
  return o.scale(a.map((row,i)=>row.map((x,j)=>i===j?'0':x)),'1/2')
    .map((row,i)=>row.map((x,j)=>i===j?a[i][i]:x));
}

function fromLines(o:Linear,lines:readonly V[]){
  // Drop p12*p34 modulo p12*p34 - p13*p24 + p14*p23. The remaining
  // 19 x 20 evaluation matrix exceeds the public 8 x 8 Matrix limit.
  // Eliminate directly in the exact coefficient field, without trying
  // combinations of input lines or using approximate rank thresholds.
  const terms=slots.filter(([i,j])=>i!==0||j!==5),r=new Ranges(o.kernel);
  const original=lines.map(line=>{
    const p=r.vector(line);
    return terms.map(([i,j])=>r.mul(p[i],p[j]));
  });
  const rows=original.map(row=>row.slice()),pivots:number[]=[];
  for(let j=0;j<terms.length&&pivots.length<rows.length;j++){
    const i=pivots.length,k=rows.findIndex((row,h)=>h>=i&&!zero(row[j]));
    if(k<0)continue;
    [rows[i],rows[k]]=[rows[k],rows[i]];
    const lead=rows[i],inv=o.div('1',lead[j]);
    for(let t=j;t<terms.length;t++)lead[t]=r.mul(lead[t],inv);
    for(const row of rows.slice(i+1)){
      const a=row[j];
      if(!zero(a))for(let t=j;t<terms.length;t++)row[t]=r.sub(row[t],r.mul(a,lead[t]));
    }
    pivots.push(j);
  }
  if(pivots.length!==19)fail('19 条直线的独立条件只有 '+pivots.length+' 个, 无法唯一确定二次线丛');
  const x:Z[]=terms.map((_,i)=>pivots.includes(i)?'0':'1');
  for(let i=18;i>=0;i--)x[pivots[i]]=r.neg(r.dot(rows[i],x));
  if(!original.every(row=>zero(r.dot(row,x))))fail('二次线丛的成员回代失败','unsupported');
  x.splice(5,0,'0');
  return fromCoefficients(o,x);
}

function create(d:ConstructionDefinition,o:Linear,values:readonly V[]){
  const carrier=values.find(v=>v.kind==='tetrahedron');
  const m=values.find(v=>v.kind==='matrix')?.matrix;
  if(m&&(m.dimension!==0||m.entries.length!==6||m.entries.some(row=>row.length!==6)))
    fail('需要无量纲的 6 x 6 对称矩阵');
  let q=m?m.entries:values.length===19?fromLines(o,values):
    fromCoefficients(o,(d.parameters.scalars??[]).map(complexLiteral));
  if(carrier){
    const r=new Ranges(o.kernel);
    const columns=carrier.points.map(x=>zero(x[3])?x:r.scale(o.div('1',x[3]),x));
    const basis=tr(o.inv(tr(columns)));
    const compound=basis.flatMap((x,i)=>basis.slice(i+1).map(y=>r.wedge(x,y)));
    q=restrict(o,q,compound);
  }
  // Reuse exactly the same Klein reduction, realness test, precision
  // and preview contract as Battaglini, Reye and detached complexes.
  return fixedQuadraticComplex({...d,parameters:{literal:q.flat()}},[],o.kernel);
}

function pencil(o:Linear,[c,first,plane]:readonly V[]){
  const q=quadratic(c);
  const p=plane?o.call('Klein:LinePencil',[first,plane]):first;
  const f=p.lineFamily;
  if(f?.type!=='pencil'||f.basis.length!==2)fail('请选择直线束或其中心和载面');
  const r=new Forms(o.kernel),basis=f.basis;
  const [[a,b],[,d]]=restrict(o,q,basis);
  if([a,b,d].every(zero))return valid(p);
  const roots=r.roots([a,r.times('2',b),d]);
  return enumeratedLineFamily(o.kernel,roots.map(({ratio,multiplicity})=>{
    const line=o.call('PluckerLine',[],r.join(basis,ratio));
    if(!zero(r.bilinear(q,line.plucker!,line.plucker!)))fail('直线束成员回代失败','unsupported');
    return {u:line.points[0],v:line.points[1],multiplicity};
  }));
}

// In the plane chart with basis A,B,C, a line with dual coordinates
// (a:b:c) has Plücker vector a B^C + b C^A + c A^B.
function planeSection(o:Linear,q:Mat,plane:Row){
  const r=new Ranges(o.kernel),pivot=plane.findIndex(x=>!zero(x));
  const free=[0,1,2,3].filter(i=>i!==pivot);
  const basis=free.map(i=>unit().map((_,j)=>i===j?plane[pivot]:j===pivot?r.neg(plane[i]):'0'));
  const [a,b,c]=basis;
  const dual=restrict(o,q,[r.wedge(b,c),r.wedge(c,a),r.wedge(a,b)]);
  return {dual,free,basis};
}

function conic(o:Linear,[c,p]:readonly V[],d:ConstructionDefinition){
  const plane=p.coordinates!,{dual,free}=planeSection(o,quadratic(c),plane);
  const rank=o.rank(dual);
  if(rank===0)fail('整片平面线场属于线丛, 没有唯一包络');
  if(rank<3)fail('平面截线族退化为直线束, 请用 ComplexCenter 提取束心');
  const coefficients=new Forms(o.kernel).coefficients(o.inv(dual),free);
  const {preview,...value}=compute(o.kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
    scalars:[...plane,...coefficients],indices:free}) as V&{preview:number[]|null};
  return conicResult(value,preview,surfaceResolution(d,192),d.appearance?.bounds??10);
}

export function qcomplexTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(id:string,label:string,kind:ObjectKind,inputs:ObjectKind[],
    run:(o:Linear,v:readonly V[],d:ConstructionDefinition)=>ConstructionResult,
    command=id,args:readonly string[]=[],description=label){
    tools.push({id,library,label,description,kind,group:'command',command,inputs,
      ...args.length&&{fields:args,scalars:args.length},evaluate:metadataOnly?undefined:(d,v,kernel)=>{
        if((d.parameters.scalars?.length??0)!==args.length)return {status:'invalid',reason:'参数数量不符'};
        try{return run(new Linear(kernel),v,d);}
        catch(e){
          if(e instanceof DynamicsError)return {status:e.status,reason:e.message};
          if(e instanceof InvalidPencil||e instanceof RangeError)return {status:'invalid',reason:e.message};
          if(e instanceof Error)return {status:'unsupported',reason:e.message};
          throw e;
        }
      }});
  }
  const family='lineFamily';
  for(const bary of [false,true]){
    const command=(bary?'Bary':'')+'QuadraticComplex',base:ObjectKind[]=bary?['tetrahedron']:[];
    add(command,'二次线丛',family,[...base,'matrix'],(o,v,d)=>create(d,o,v),command,[],
      '按 12, 13, 14, 23, 24, 34 排列的六阶对称矩阵给出 Plücker 二次约束.');
    add(command+'Form','Plücker 二次式确定线丛',family,base,(o,v,d)=>create(d,o,v),command,fields,
      '按上三角行顺序输入 21 个单项式系数, 混合项输入完整系数.');
  }
  add('QuadraticComplexThrough','十九线确定二次线丛',family,Array(19).fill('line'),(o,v,d)=>create(d,o,v),'QuadraticComplex');
  add('QuadraticComplexMatrix','二次线丛的世界矩阵','matrix',[family],(_,[c])=>valid(matrix(quadratic(c))));
  add('ComplexCone','线丛锥面','quadric',[family,'point'],(o,[c,p])=>{
    const m=complexConeMatrix(o.kernel,quadratic(c),p.coordinates!);
    if(m.flat().every(zero))fail('整个点星属于线丛, 没有唯一锥面');
    return output(o.kernel,o.call('QuadricFromMatrix',[matrix(m)]));
  });
  add('ComplexConic','线丛包络二次曲线','curve',[family,'plane'],conic);
  add('ComplexPlane','退化线丛锥的平面','plane',[family,'point'],(o,[c,p],d)=>{
    const {vector,multiplicity}=factor(o,complexConeMatrix(o.kernel,quadratic(c),p.coordinates!),d.parameters.scalars![0]);
    return output(o.kernel,{...o.plane(vector),multiplicity});
  },'ComplexPlane',['序号']);
  add('ComplexCenter','退化平面截线族的束心','point',[family,'plane'],(o,[c,p],d)=>{
    const {dual,basis}=planeSection(o,quadratic(c),p.coordinates!);
    const {vector,multiplicity}=factor(o,dual,d.parameters.scalars![0]);
    return output(o.kernel,{...o.point(new Forms(o.kernel).join(basis,vector)),multiplicity});
  },'ComplexCenter',['序号']);
  add('ComplexPencil','直线束中的线丛成员',family,[family,family],pencil);
  add('ComplexPencilAt','指定点面束中的线丛成员',family,[family,'point','plane'],pencil,'ComplexPencil');
  add('CongruenceMembersPoint','过点的线汇成员',family,[family,'point'],congruenceMembers,'CongruenceMembers');
  add('CongruenceMembersPlane','平面内的线汇成员',family,[family,'plane'],congruenceMembers,'CongruenceMembers');
  return tools;
}
