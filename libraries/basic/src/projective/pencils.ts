import type {ConstructionDefinition,ConstructionResult,GeometryValue as Value,HomogeneousInput as Point,
  ObjectKind,LibraryImport,KernelPort} from '@projective3d/contracts';
import {complexLiteral,complexSectionPoint,compute,conicResult,intersectEquations,output,surfaceResolution,
  type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {Forms,pencil,surfaceMatrix,zero,empty,point,reject,InvalidPencil,localMultiplicity,type Matrix,type Vector} from './pencils-forms.ts';
import {pointRangeMap} from './ranges.ts';

type Pencil=ReturnType<typeof pencil>;
type Action='ConicPencil'|'Discriminant'|'BasePoint'|'BasePoints'|'SingularMember'|'SingularLine'|
  'SelfPolarVertex'|'SelfPolarTriangle'|'PencilVertex'|'PencilMultiplicity'|'BaseMultiplicity'|'TangentMember'|'DesarguesInvolution';
const at=<T>(values:readonly T[],index:string):T=>{
  if(!/^[1-9][0-9]*$/.test(index)||!values[Number(index)-1])return reject('序号超出范围');
  return values[Number(index)-1];
};
const valid=(value:Value):ConstructionResult=>({status:'valid',value,display:[]});
const scalar=(n:number)=>valid({kind:'scalar',points:[],scalar:{dimension:0,exact:String(n),approximation:n}});
const list=(items:Value[])=>valid({kind:'list',points:[],list:{element:'point',items}});
function makePoint(o:Forms,coordinates:Point,multiplicity=1):Value{
  const value=compute(o.kernel,{protocolVersion:1,op:'construct',tool:'HomogeneousPoint',scalars:coordinates}) as Value;
  return {...value,multiplicity};
}
export function basePoints(pencil:Pencil,o:Forms){
  const {corners,equations}=pencil;
  if(corners.length)return corners.map(p=>makePoint(o,p));
  if([...pencil.plane,...pencil.a.flat(),...pencil.b.flat()].some(z=>typeof z!=='string'&&z[1]!=='0'))
    return complexBase(pencil,o);
  const result=intersectEquations(equations());
  if(result.status!=='valid')throw result;
  const {points,charts,common,commonCurve,commonCurveGenerators}=result.value.system!;
  if(common||commonCurve||commonCurveGenerators||charts.some(c=>c.status==='component'))
    return reject('两曲线含公共分量, 基点不离散');
  if(charts.some(c=>c.status==='unresolved'))throw Error('基点未能全部隔离');
  const out=points.map(p=>{
    if(!p.coordinates)throw Error('基点精确坐标超出预算');
    return makePoint(o,p.coordinates,p.multiplicity);
  });
  const n=charts.reduce((s,c)=>s+(c.complex?.factors.reduce((n,f)=>n+f.nonReal,0)??0),0);
  for(let i=1;i<=n;i++){
    const z=complexSectionPoint(result.value,i);
    if(!z)throw Error('未能认证非实基点');
    out.push(makePoint(o,z.coordinates,z.multiplicity));
  }
  if(out.length<4)for(const [i,p] of out.entries())
    out[i]={...p,multiplicity:localMultiplicity(pencil,o,p.coordinates!)};
  if(out.reduce((n,p)=>n+p.multiplicity!,0)!==4)throw Error('基点重数和未能认证为四');
  return out;
}
function member(d:ConstructionDefinition,o:Forms,p:Pencil,m:Matrix,multiplicity?:number){
  const {preview,...value}=compute(o.kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
    scalars:[...p.plane,...o.coefficients(m,p.free)],indices:p.free}) as Value&{preview:number[]|null};
  return conicResult({...value,...multiplicity&&{multiplicity}},preview,surfaceResolution(d,192),d.appearance?.bounds??10);
}

// For restricted binary forms f,g, divide f(X)g(Y)-g(X)f(Y)
// by the alternating bracket. The remaining symmetric bilinear form
// defines conjugacy. Its determinant vanishes exactly at a base point,
// including the case of a pencil member containing the whole line.
function desargues(o:Forms,a:Matrix,b:Matrix,line:Value){
  const binary=(m:Matrix)=>[m[0][0],o.times('2',m[0][1]),m[1][1]];
  const [A,B,C]=binary(a),[D,E,F]=binary(b);
  const x=o.minor(A,B,D,E),y=o.minor(A,C,D,F),z=o.minor(B,C,E,F);
  if(empty([x,y,z]))return reject('束中存在包含整条截线的成员');
  if(zero(o.minor(x,y,y,z)))return reject('截线经过束的基点');
  const source=line.points.slice(0,2);
  const target=[[y,o.neg(x)],[z,o.neg(y)]].map(c=>point(o.join(source,c)));
  return valid(pointRangeMap(source,target));
}

function factors(o:Forms,m:Matrix){
  const kernel=o.kernelBasis(m);
  if(kernel.length===2)return [{basis:kernel,multiplicity:2}];
  if(kernel.length!==1)return reject('不是退化线对');
  // Intersect the two factors with a line avoiding their common point.
  const apex=kernel[0],skip=apex.findIndex(v=>!zero(v));
  const section=[0,1,2].filter(i=>i!==skip).map(i=>[0,1,2].map(j=>i===j?'1':'0'));
  const r=o.restrict(m,section);
  return o.roots([r[0][0],o.times('2',r[0][1]),r[1][1]]).map(({ratio,multiplicity})=>({
    basis:[apex,o.join(section,ratio)],multiplicity
  }));
}
// The real polynomial system solver cannot accept genuinely complex
// coefficients. Factor a singular generator over the supported field and
// count each factor's intersections with an independent member, adding
// local lengths at a shared vertex. No conjugation or real projection.
function complexBase(p:Pencil,o:Forms){
  const {a,b}=p,det=o.determinant(a,b);
  const ratio=zero(det[0])?['1','0']:zero(det[3])?['0','1']:o.roots(det,a,b)[0].ratio;
  const m=o.mix(a,b,ratio),n=zero(ratio[0])?a:b;
  const roots:{v:Vector;order:number}[]=[];
  for(const {basis,multiplicity} of factors(o,m)){
    const r=o.restrict(n,basis);
    if(empty(r.flat()))return reject('两曲线含公共分量, 基点不离散');
    for(const root of o.roots([r[0][0],o.times('2',r[0][1]),r[1][1]])){
      const v=o.join(basis,root.ratio),order=multiplicity*root.multiplicity;
      if(empty(v)||!zero(o.bilinear(a,v,v))||!zero(o.bilinear(b,v,v)))throw Error('基点回代失败');
      const previous=roots.find(q=>o.multiple(q.v,v));
      if(previous)previous.order+=order;
      else roots.push({v,order});
    }
  }
  if(roots.reduce((n,p)=>n+p.order,0)!==4)throw Error('基点重数和未能认证为四');
  return roots.map(r=>makePoint(o,p.lift(r.v),r.order));
}
function singularLine(o:Forms,p:Pencil,m:Matrix,index:string){
  const {basis,multiplicity}=at(factors(o,m),index);
  const [u,v]=basis.map(p.lift);
  const scalars=u.flatMap((a,i)=>u.slice(i+1).map((b,k)=>o.minor(a,b,v[i],v[i+1+k])));
  const line=compute(o.kernel,{protocolVersion:1,op:'construct',tool:'PluckerLine',scalars}) as Value;
  return output(o.kernel,{...line,extent:'line',multiplicity});
}
function evaluate(action:Action,count:number,d:ConstructionDefinition,values:readonly Value[],kernel:KernelPort){
  const o=new Forms(kernel),source=values.slice(0,count),target=values[count];
  const args=d.parameters.scalars??[];
  if(values.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
    return {status:'unsupported',reason:'束与截线对合需要精确输入'} as const;
  if(action==='DesarguesInvolution'&&['quadric','sphere','surface'].includes(source[0].kind)){
    const [a,b]=source.map(v=>o.restrict(surfaceMatrix(v,o),target.points.slice(0,2)));
    return desargues(o,a,b,target);
  }
  const p=pencil(source,o),{a,b}=p;
  if(action==='BasePoint'||action==='BasePoints'||action==='BaseMultiplicity'){
    const items=basePoints(p,o);
    if(action==='BasePoints')return list(items);
    const base=at(items,args[0]);
    return action==='BasePoint'?output(kernel,base):scalar(base.multiplicity!);
  }
  if(action==='ConicPencil'){
    let ratio:Vector;
    if(target){
      const q=p.project(target.coordinates!);
      ratio=[o.bilinear(b,q,q),o.neg(o.bilinear(a,q,q))];
      if(empty(ratio))return reject('所给点为基点, 不能唯一确定成员');
    }else{
      const raw=args.map(complexLiteral);
      ratio=raw.length===1?['1',raw[0]]:raw;
      if(empty(ratio))return reject('齐次参数不能全零');
    }
    return member(d,o,p,o.mix(a,b,ratio));
  }
  if(action==='DesarguesInvolution'||action==='TangentMember'){
    const line=target.points.slice(0,2).map(p.project);
    const f=o.restrict(a,line),g=o.restrict(b,line);
    if(action==='DesarguesInvolution')return desargues(o,f,g,target);
    // A rank-zero restriction contains the whole line. A rank-one
    // restriction through the singular vertex of a pair is not tangency
    // at a smooth point either. Neither consumes a tangent branch.
    const tangencies=o.roots(o.determinant(f,g)).flatMap(({ratio,multiplicity})=>{
      const restriction=o.mix(f,g,ratio);
      if(empty(restriction.flat()))return [];
      const kernelBasis=o.kernelBasis(restriction);
      if(kernelBasis.length!==1)throw Error('重交点核验失败');
      const tangent=o.join(line,kernelBasis[0]),m=o.mix(a,b,ratio);
      return empty(m.map(r=>o.dot(r,tangent)))?[]:[{m,multiplicity}];
    });
    if(!tangencies.length)return reject('无光滑点处的相切成员');
    const {m,multiplicity}=at(tangencies,args[0]);
    return member(d,o,p,m,multiplicity);
  }
  const det=o.determinant(a,b);
  if(action==='Discriminant')return valid({kind:'matrix',points:[],matrix:{entries:[det],dimension:0}});
  const roots=o.roots(det,a,b);
  const vertex=(ratio:Vector)=>{
    const kernelBasis=o.kernelBasis(o.mix(a,b,ratio));
    if(kernelBasis.length!==1)return reject('重线无唯一奇异顶点');
    return makePoint(o,p.lift(kernelBasis[0]));
  };
  if(action==='SelfPolarVertex'||action==='SelfPolarTriangle'){
    if(roots.length!==3)return reject('奇异参数不互异, 无唯一公共自极三角形');
    if(action==='SelfPolarTriangle')return list(roots.map(({ratio})=>vertex(ratio)));
  }
  const {ratio,multiplicity}=at(roots,args[0]);
  if(action==='PencilMultiplicity')return scalar(multiplicity);
  if(action==='SelfPolarVertex'||action==='PencilVertex')return output(kernel,vertex(ratio));
  const m=o.mix(a,b,ratio);
  if(action==='SingularLine')return singularLine(o,p,m,args[1]);
  if(!zero(o.determinant(m,m)[0]))throw Error('未能验证成员退化');
  return member(d,o,p,m,multiplicity);
}

export function pencilTools(library:LibraryImport):ExtensionTool[]{
  const tools:ExtensionTool[]=[];
  function add(source:ObjectKind[],command:Action,label:string,kind:ObjectKind,extra:ObjectKind[],fields:string[],description:string){
    const id='PG'+command+source.join('_')+(extra[0]??'')+fields.length;
    tools.push({id,library,group:'command',command,label,kind,inputs:[...source,...extra],description,
      ...fields.length&&{fields,scalars:fields.length,defaults:fields.map(()=>'1')},
      evaluate:metadataOnly?undefined:(d,values,kernel)=>{
        if((d.parameters.scalars?.length??0)!==fields.length)return {status:'invalid',reason:'参数数量不符'};
        try{return evaluate(command,source.length,d,values,kernel);}
        catch(e){
          if(e&&typeof e==='object'&&'status' in e)throw e;
          return {status:e instanceof InvalidPencil?'invalid':'unsupported',reason:e instanceof Error?e.message:String(e)};
        }
      }});
  }
  const pairs=(types:ObjectKind[])=>types.flatMap(a=>types.map(b=>[a,b]));
  const conics:ObjectKind[][]=[...pairs(['curve','circle']),['point','point','point','point']];
  for(const s of conics){
    const head=s.length===4?'四点 A,B,C,D 定义两线对 AB·CD 和 AC·BD. ':'选择两条共面圆锥曲线或圆. ';
    add(s,'ConicPencil','圆锥曲线束成员','curve',[],['t'],head+'取 F+tG.');
    add(s,'ConicPencil','齐次参数成员','curve',[],['u','v'],head+'取 uF+vG.');
    add(s,'ConicPencil','过点成员','curve',['point'],[],head+'过同平面内给定的非基点.');
    add(s,'BasePoints','曲线束基点','list',[],[],head+'列出全部基点并保留重数.');
    add(s,'BasePoint','曲线束基点','point',[],['序号'],head+'按序号取基点.');
    add(s,'BaseMultiplicity','基点重数','scalar',[],['序号'],head+'取该点的局部交数.');
    add(s,'Discriminant','曲线束判别式','matrix',[],[],head+'按 u³,u²v,uv²,v³ 排列齐次判别式系数.');
    add(s,'SingularMember','退化曲线束成员','curve',[],['序号'],head+'按不同参数提取奇异成员并保留重数.');
    add(s,'SingularLine','退化成员分量','line',[],['成员序号','分量序号'],head+'提取退化成员中的一条直线.');
    add(s,'PencilMultiplicity','奇异成员重数','scalar',[],['序号'],head+'取该参数在三次判别式中的重数.');
    add(s,'PencilVertex','奇异成员顶点','point',[],['序号'],head+'取秩二成员的线对交点.');
    add(s,'SelfPolarTriangle','公共自极三角形','list',[],[],head+'列出公共自极三角形的三个顶点.');
    add(s,'SelfPolarVertex','公共自极三角形顶点','point',[],['序号'],head+'取三个不同奇异参数对应的线对交点.');
    add(s,'TangentMember','与直线相切的成员','curve',['line'],['序号'],head+'选择同平面内的切线.');
  }
  for(const s of [...conics,...pairs(['quadric','sphere','surface'])])
    add(s,'DesarguesInvolution','Desargues 截线对合','matrix',['line'],[],'选择完全四点形, 两共面圆锥曲线或两二次曲面, 再选不过基点的截线.');
  return tools;
}
