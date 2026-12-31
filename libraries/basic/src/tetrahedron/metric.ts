import {metadataOnly} from '../descriptor-mode.ts';
import {mathLimits} from '@projective3d/contracts';
import {compute,output,type ExtensionTool,coefficient,difference as sub,divide as div,encode,parseTerms,plus as add,times as mul,Ring,type Rational as Q,type StudyRequest} from '@projective3d/library';
import type {HomogeneousInput,KernelPort,LibraryImport,MatrixValue} from '@projective3d/contracts';
export {studyMetric} from './research-metric.ts';

export const families={
  general:['一般','4 4 5 6 7 8','G > 0'],
  regular:['正四面体','4 4 4 4 4 4','AB = AC = AD = BC = BD = CD'],
  equifacial:['等面','4 5 6 6 5 4','AB = CD, AC = BD, AD = BC'],
  right:['直角顶点 A','2 3 4 5 6 7','AB ⊥ AC, AB ⊥ AD, AC ⊥ AD'],
  orthocentric:['垂心','4 5 6 7 8 9','AB² + CD² = AC² + BD² = AD² + BC²'],
  isodynamic:['等力','4 6 8 6 8 12','AB CD = AC BD = AD BC = k']
} as const;
export type Family=keyof typeof families;
export type MetricInput='length'|'square'|'gram';
const sq=(q:Q)=>mul(q,q),two:Q=[2n,1n];
function read(source:string){
  if(!source.trim()||source.length>80||!/^[+\-\d.\/() *]+$/.test(source))throw new Error('请输入有理数');
  const v=coefficient(parseTerms(source,[])[0]?.coefficient??'0');
  if(encode(v).length>60)throw new Error('输入的数值过长');
  return v;
}
function gram([a,b,c,d,e,f]:Q[]){
  const dot=(x:Q,y:Q,z:Q)=>div(sub(add(x,y),z),two);
  return [a,b,c,dot(a,b,d),dot(a,c,e),dot(b,c,f)];
}
function lengths([a,b,c,d,e,f]:Q[]){
  return [a,b,c,sub(add(a,b),mul(two,d)),sub(add(a,c),mul(two,e)),sub(add(b,c),mul(two,f))];
}
const minor=(a:Q,b:Q,d:Q)=>sub(mul(a,b),sq(d));
function volume([a,b,c,d,e,f]:Q[]){
  return add(sub(mul(a,minor(b,c,f)),mul(d,sub(mul(c,d),mul(e,f)))),mul(e,sub(mul(d,f),mul(b,e))));
}
// Cholesky with B as origin, BC horizontal and A above BCD. Keep each
// radical separate so that the construction is exact in the quadratic tower.
function realize([ab,ac,ad,bc,bd,cd]:Q[],det:Q):HomogeneousInput[]{
  const [a,b,,d,e,f]=gram([bc,bd,ab,cd,ac,ad]),m=minor(a,b,d);
  const root=(q:Q)=>'sqrt('+encode(q)+')';
  const ratio=(q:Q,r:Q)=>q[0]?'('+encode(q)+')/'+root(r):'0';
  return [
    [ratio(e,a),ratio(sub(mul(a,f),mul(d,e)),mul(a,m)),root(div(det,m)),'1'],
    ['0','0','0','1'],[root(a),'0','0','1'],[ratio(d,a),root(div(m,a)),'0','1']
  ];
}
export function tetraMetric(input:readonly string[],mode:MetricInput='square',family:Family='general'){
  if(input.length!==6)throw new Error('需要六个独立分量');
  const q=input.map(s=>mode==='length'&&/^sqrt\(([^()]+)\)$/.test(s)?read(s.slice(5,-1)):read(s));
  if(mode!=='gram'&&q.some(x=>x[0]<0n))throw new Error('棱长及其平方不能是负数');
  const edges=mode==='gram'?lengths(q):mode==='length'?q.map((v,i)=>input[i].startsWith('sqrt(')?v:sq(v)):q;
  const g=gram(edges),[a,b,c,d,e,f]=g,det=volume(g);
  const minors=[a,b,c,minor(a,b,d),minor(a,c,e),minor(b,c,f),det];
  if(minors.some(x=>x[0]<0n))throw new Error('度量矩阵非半正定, 无实构型');
  if(!det[0])throw new Error('度量矩阵退化, 四点共面或重合, V² = 0');
  const same=(values:Q[])=>values.every(x=>!sub(x,values[0])[0]);
  const pairs=(op:(x:Q,y:Q)=>Q)=>edges.slice(0,3).map((x,i)=>op(x,edges[5-i]));
  const products=pairs(mul);
  const matches={general:true,regular:same(edges),equifacial:pairs(sub).every(x=>!x[0]),
    right:[d,e,f].every(x=>!x[0]),orthocentric:same(pairs(add)),isodynamic:same(products)};
  if(!matches[family])throw new Error('不满足 '+families[family][2]);
  const area2=(x:Q,y:Q,z:Q)=>div(minor(x,y,div(sub(add(x,y),z),two)),[4n,1n]);
  const [ab,ac,ad,bc,bd,cd]=edges;
  const areas=[area2(bc,bd,cd),area2(ac,ad,cd),area2(ab,ad,bd),area2(ab,ac,bc)];
  return {edges:edges.map(encode),gram:g.map(encode),matrix:[[a,d,e],[d,b,f],[e,f,c]].map(row=>row.map(encode)),
    areaSquares:areas.map(encode),volumeSquare:encode(div(det,[36n,1n])),matches,
    leadingMinors:[a,minors[3],det].map(encode),
    kSquare:matches.isodynamic?encode(products[0]):undefined,points:realize(edges,det)};
}
export const centerCatalog=[
  ['重心','Centroid','(1 : 1 : 1 : 1)'],['内心','Incenter','(S_A : S_B : S_C : S_D)'],
  ['外心','Circumcenter','2G u = diag(G), u = (λ_B, λ_C, λ_D)'],
  ['Monge 点','MongePoint','M = 2G_c - O'],['共轭重心','Symmedian',"G' = (S_A² : S_B² : S_C² : S_D²)"],
  ['共轭外心','IsogonalCircumcenter',"O' = Isogonal(T,O)"]
] as const;

// In the affine edge basis 2G u = diag(G). Cramer's numerators and
// 2 det(G) give four unit-sum weights. The Monge point has weights
// 1/2 - lambda_i. The same operations work in Q and in Q[t].
type Ops<T>={add:(a:T,b:T)=>T;sub:(a:T,b:T)=>T;mul:(a:T,b:T)=>T};
function centerNumerators<T>([a,b,c,d,e,f]:T[],det:T,{add,sub,mul}:Ops<T>){
  const g=[[a,d,e],[d,b,f],[e,f,c]],diag=[a,b,c];
  const denominator=add(det,det);
  const nums=diag.map((_,column)=>{
    const [[x,y,z],[l,m,n],[p,q,r]]=g.map((row,i)=>row.map((v,j)=>j===column?diag[i]:v));
    return add(sub(mul(x,sub(mul(m,r),mul(n,q))),mul(y,sub(mul(l,r),mul(n,p)))),mul(z,sub(mul(l,q),mul(m,p))));
  });
  const O=[sub(denominator,nums.reduce(add)),...nums];
  return {O,M:O.map(v=>sub(det,v)),denominator};
}
export function metricCenters(model:ReturnType<typeof tetraMetric>){
  const g=model.gram.map(coefficient),det=coefficient(model.leadingMinors[2]);
  if(det[0]<=0n)throw new Error('需要正定度量');
  const {O,M,denominator}=centerNumerators(g,det,{add,sub,mul});
  function inspect(v:Q[]){
    const support=v.flatMap(([n],i)=>n>0n?['ABCD'[i]]:[]).join('');
    const closed=v.every(([n])=>n>=0n),inside=support.length===4;
    const position=!closed?'外部':inside?'内部':(['','顶点 ','棱 ','面 '][support.length]+support);
    return {weights:v.map(q=>encode(div(q,denominator))),position,inside,closed};
  }
  const numerator=O.slice(1).map((v,i)=>mul(v,g[i])).reduce(add);
  return {O:inspect(O),M:inspect(M),radiusSquared:encode(div(numerator,mul(two,denominator)))};
}
export const centerRegions={
  circumcenter:{key:'O',closed:false,label:'外心在内部'},
  circumcenterClosed:{key:'O',closed:true,label:'外心在内部或边界'},
  monge:{key:'M',closed:false,label:'Monge 点在内部'},
  mongeClosed:{key:'M',closed:true,label:'Monge 点在内部或边界'}
} as const;
export type MetricPencil={base:string[];slopes:string[];parameter:string;region?:keyof typeof centerRegions};
export function metricPencil(family:Family,edges:readonly string[]):MetricPencil{
  const slopes={
    general:['1','0','0','0','0','0'],regular:Array<string>(6).fill('1'),
    equifacial:['1','0','0','0','0','1'],right:['1','0','0','1','1','0'],
    orthocentric:['1','0','0','1','1','0'],isodynamic:[...edges.slice(0,3),'0','0','0']
  }[family];
  return {base:edges.slice(),slopes,parameter:'0'};
}
// G(t) is affine in six squared lengths. The three strictly positive
// leading principal minors characterize nondegenerate Euclidean frames.
// Positivity then also makes the squared opposite-product test reversible.
export function pencilConditions(family:Family,{base,slopes,region}:MetricPencil){
  if(base.length!==6||slopes.length!==6)throw new Error('参数族需要六组棱长平方');
  const r=new Ring(['t']),t=r.variable(0);
  const q=base.map((v,i)=>r.sum(r.scalar(read(v)),r.scale(t,read(slopes[i]))));
  const [a,b,c,h,j,k]=q;
  type Poly=typeof a;
  const dot=(x:Poly,y:Poly,z:Poly)=>r.scale(r.sub(r.sum(x,y),z),[1n,2n]);
  const d=dot(a,b,h),e=dot(a,c,j),f=dot(b,c,k);
  const square=(p:Poly)=>r.mul(p,p);
  const m=r.sub(r.mul(a,b),square(d));
  const det=r.sub(r.sum(r.mul(m,c),r.scale(r.mul(r.mul(d,e),f),two)),r.sum(r.mul(a,square(f)),r.mul(b,square(e))));
  const equal=(rows:Poly[])=>rows.slice(1).map(v=>r.sub(v,rows[0]));
  const sums=[r.sum(a,k),r.sum(b,j),r.sum(c,h)],products=[r.mul(a,k),r.mul(b,j),r.mul(c,h)];
  const special={general:[],regular:equal(q),equifacial:[r.sub(a,k),r.sub(b,j),r.sub(c,h)],right:[d,e,f],
    orthocentric:equal(sums),isodynamic:equal(products)}[family].filter(p=>p.size>0);
  const minors=[a,m,det].map(p=>r.print(p));
  const rows=[...minors.map(p=>p+'>0'),...special.map(p=>r.print(p)+'=0')];
  let center:{label:string;key:'O'|'M';numerators:string[];denominator:string}|undefined;
  if(region!==undefined){
    const {key,closed,label}=centerRegions[region];
    const parts=centerNumerators([a,b,c,d,e,f],det,{add:(u,v)=>r.sum(u,v),sub:(u,v)=>r.sub(u,v),mul:(u,v)=>r.mul(u,v)});
    const numerators=parts[key].map(p=>r.print(p));
    rows.push(...numerators.map(v=>v+(closed?'>=0':'>0')));
    center={key,label,numerators,denominator:r.print(parts.denominator)};
  }
  if(rows.some(s=>s.length>mathLimits.researchTarget))throw new Error('参数条件过长, 请缩短输入');
  const query:StudyRequest={mode:'real',source:rows.join('\n'),variables:'t'};
  return {query,edges:q.map(p=>r.print(p)),minors,volumeSquare:r.print(r.scale(det,[1n,36n])),center};
}
export function pencilMetric(family:Family,{base,slopes,parameter,region}:MetricPencil){
  if(base.length!==6||slopes.length!==6)throw new Error('参数族需要六组棱长平方');
  const t=read(parameter);
  const model=tetraMetric(base.map((v,i)=>encode(add(read(v),mul(t,read(slopes[i]))))),'square',family);
  if(region!==undefined){
    const {key,closed,label}=centerRegions[region],result=metricCenters(model)[key];
    if(!(closed?result.closed:result.inside))throw new Error('不满足 '+label+', 当前位置为'+result.position);
  }
  return model;
}

// Formal relations are assumptions in the algebra workspace. They never
// silently constrain a pre-existing drawing or assert real realizability.
export function familyRelations(family:Family){
  const variables='a_12,a_13,a_14,a_23,a_24,a_34';
  const [a,b,c,d,e,f]=variables.split(',');
  const equations={
    general:['2*g_12=a_12^2+a_13^2-a_23^2'],
    regular:[b,c,d,e,f].map(x=>x+'='+a),
    equifacial:[a+'='+f,b+'='+e,c+'='+d],
    right:['a_23^2=a_12^2+a_13^2','a_24^2=a_12^2+a_14^2','a_34^2=a_13^2+a_14^2'],
    orthocentric:['a_12^2+a_34^2=a_13^2+a_24^2','a_12^2+a_34^2=a_14^2+a_23^2'],
    isodynamic:['a_12*a_34=k','a_13*a_24=k','a_14*a_23=k','a_12!=0']
  }[family];
  const target={
    general:'a_23^2=a_12^2+a_13^2-2*g_12',regular:'a_12*a_34=a_13*a_24',
    equifacial:'a_12^2+a_13^2+a_14^2=a_23^2+a_24^2+a_34^2',
    right:'a_23^2+a_24^2+a_34^2=2*(a_12^2+a_13^2+a_14^2)',
    orthocentric:'a_13^2+a_24^2=a_14^2+a_23^2',isodynamic:'a_34=k/a_12'
  }[family];
  return {mode:'verify' as const,variables:variables+(family==='isodynamic'?',k':family==='general'?',g_12':''),source:equations.join('\n'),target};
}
export function randomMetric(family:Family,rand=Math.random){
  const pos=()=>2+Math.floor(8*rand());
  for(let i=0;i<64;i++){
    const [a,b,c,d]=[pos(),pos(),pos(),pos()];
    const edges={
      general:[a,b,c,d,pos(),pos()],regular:Array<number>(6).fill(a),equifacial:[a,b,c,c,b,a],
      right:[a,b,c,a+b,a+c,b+c],orthocentric:[a+b,a+c,a+d,b+c,b+d,c+d],
      isodynamic:[a*b,a*c,a*d,b*c,b*d,c*d]
    }[family].map(String);
    try{tetraMetric(edges,'square',family);return edges;}catch{/* Retry invalid data. */}
  }
  return families[family][1].split(' ');
}

const metricCache=new WeakMap<MatrixValue,ReturnType<typeof tetraMetric>>();
export function readMetricMatrix(matrix:MatrixValue){
  return fromMatrix(matrix).gram.slice();
}
export function measureMetric(kernel:KernelPort,points:readonly HomogeneousInput[]){
  if(points.length!==4)throw new Error('需要四个有序顶点');
  const answer=kernel.evaluate({protocolVersion:1,op:'construct',tool:'TetraMetrics',points});
  if(answer.status!=='exact')throw new Error('需要四个精确的有限实不共面点');
  const {gram}=answer.value as {gram:string[][]};
  if(gram.length!==3||gram.some(row=>row.length!==3||row.some(c=>!/^[-+]?\d+(?:\/\d+)?$/.test(c))))
    throw new Error('该标架的 Gram 元暂不能表示为有理数');
  return readMetricMatrix({dimension:2,entries:gram});
}
function fromMatrix(matrix:MatrixValue){
  const hit=metricCache.get(matrix);
  if(hit)return hit;
  if(matrix.entries.length!==3||matrix.entries.some(row=>row.length!==3)||![0,2].includes(matrix.dimension))
    throw new Error('需要三阶实对称矩阵, 量纲为 0 或 2');
  const rows=matrix.entries.map(row=>row.map(q=>{
    if(typeof q==='string')return q;
    if(q[1]!=='0')throw new Error('度量矩阵必须为实矩阵');
    return q[0];
  }));
  if(rows.some((row,i)=>row.some((v,j)=>v!==rows[j][i])))throw new Error('度量矩阵须对称');
  const metric=tetraMetric([rows[0][0],rows[1][1],rows[2][2],rows[0][1],rows[0][2],rows[1][2]],'gram');
  metricCache.set(matrix,metric);return metric;
}
export const vertexCommand=(family:Family)=>family.charAt(0).toUpperCase()+family.slice(1)+'Vertex';
export function metricTools(library:LibraryImport):ExtensionTool[]{
  return (Object.keys(families) as Family[]).map(family=>{
    const id=vertexCommand(family);
    return {library,id,command:id,kind:'point',group:'command',inputs:['matrix'],fields:['顶点序号'],scalars:1,defaults:['1'],
      label:(family==='regular'?families[family][0]:family==='right'?'直角四面体 (A)':families[family][0]+'四面体')+'度量顶点',description:'输入 AB, AC, AD 的度量矩阵, 再输入 1 到 4 之间的顶点序号.',
      evaluate:metadataOnly?undefined:(d,[g],kernel)=>{
        const i=Number(d.parameters.scalars?.[0])-1;
        if(!Number.isInteger(i)||i<0||i>3||d.parameters.scalars?.length!==1)return {status:'invalid',reason:'顶点序号为 1 到 4'};
        if(!g.matrix)return {status:'unsupported',reason:'需要有理度量矩阵'};
        let metric;
        try{metric=fromMatrix(g.matrix);}catch(e){return {status:'invalid',reason:(e as Error).message};}
        if(!metric.matches[family])return {status:'invalid',reason:'不满足 '+families[family][2]};
        const {coordinates}=compute(kernel,{protocolVersion:1,op:'point',point:metric.points[i]}) as {coordinates:HomogeneousInput};
        return output(kernel,{kind:'point',coordinates,points:[coordinates]});
      }};
  });
}
