import type {ConstructionDefinition,ConstructionResult,Equation,ExactComplexInput as Z,GeometryValue as Value,
  HomogeneousInput as Point,KernelPort,LibraryImport,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral,compute,displayFraction,geometryRequest,guarded,implicitPreview,output,surfaceResolution} from '@projective3d/library';

type Evaluate=ToolSpecification['evaluate'];
type Matrix=readonly (readonly Z[])[];
type Involution=NonNullable<Value['isoconjugation']>;
type Quartic=NonNullable<Value['symmetricQuartic']>;
type Family=Quartic['family'];
const indices=[0,1,2,3];
const ones:Point=[['1','0'],['1','0'],['1','0'],['1','0']];
const real=(z:Z)=>typeof z==='string'?z:z[0];
const nonreal=(z:Z)=>typeof z!=='string'&&z[1]!=='0';
const zero=(z:Z)=>real(z)==='0'&&!nonreal(z);
const asPoint=(x:readonly Z[]):Point=>[x[0],x[1],x[2],x[3]];
const column=(a:readonly Z[])=>a.map(v=>[v]);
const diag=(a:readonly Z[])=>a.map((v,i)=>a.map((_,j)=>i===j?v:'0'));
const transpose=(a:Matrix)=>a[0].map((_,j)=>a.map(row=>row[j]));
const frameValue=(j:Involution):Value=>({kind:'tetrahedron',points:j.frame});
const invalid=(reason:string):ConstructionResult=>({status:'invalid',reason});

// Batch the field operations. In particular a transpose is never a
// conjugate transpose, and the zero checks inspect reduced components.
function matrix(kernel:KernelPort,tool:string,arrays:Matrix[],scalars:Z[]=[]){
  const result=compute(kernel,{protocolVersion:1,op:'construct',tool,scalars,
    matrices:arrays.map(entries=>({entries,dimension:0}))}) as Value;
  return result.matrix!.entries;
}
const multiply=(k:KernelPort,a:Matrix,b:Matrix)=>matrix(k,'MatrixMultiply',[a,b]);
const subtract=(k:KernelPort,a:Matrix,b:Matrix)=>matrix(k,'MatrixSubtract',[a,b]);
function involution(kernel:KernelPort,frame:readonly Point[],fixedPoint:Point):Involution{
  const {pole}=compute(kernel,{protocolVersion:1,op:'construct',tool:'Isoconjugation',
    points:[...frame,fixedPoint]}) as Pick<Involution,'pole'>;
  return {frame,fixedPoint,pole};
}

export const ellipsoid:Evaluate=(d,[frame],kernel)=>{
  // At (0:1:1:1), the gradient of 3 sum x_i² - h² is (-6,0,0,0).
  // Coefficients accepted by BaryQuadric are monomial, not matrix entries.
  const inner=d.tool.name==='SteinerInellipsoid';
  const coefficients=[...Array<string>(4).fill(inner?'1':'0'),...Array<string>(6).fill(inner?'-1':'1')];
  return output(kernel,compute(kernel,geometryRequest('BaryQuadric',[frame],coefficients)) as Value);
};
export const diagonal:Evaluate=(d,[map],kernel)=>{
  const a=d.parameters.scalars?.map(complexLiteral),j=map.isoconjugation!;
  if(a?.length!==4)return invalid('需要四个对角系数');
  if(!zero(multiply(kernel,[a],column(j.pole))[0][0]))return invalid('对角系数与共轭权重的点积须为零');
  return output(kernel,compute(kernel,geometryRequest('BaryQuadric',[frameValue(j)],
    [...a,'0','0','0','0','0','0'])) as Value);
};

function coordinates(kernel:KernelPort,j:Involution,target:Value){
  return (compute(kernel,geometryRequest('FrameCoordinates',[frameValue(j),target])) as {coordinates:Point}).coordinates;
}
function baryPoint(kernel:KernelPort,j:Involution,weights:readonly Z[]){
  return (compute(kernel,geometryRequest('BaryPoint',[frameValue(j)],weights)) as Value).coordinates!;
}

type Sylvester={
  base:readonly Point[];
  roots:Matrix;
  critical:Matrix;
};
const cache=new WeakMap<Involution,Map<string,Sylvester>>();
function configuration(kernel:KernelPort,j:Involution,c:Point){
  const key=JSON.stringify(c),stored=cache.get(j)?.get(key);
  if(stored)return stored;
  // z_i=c_i x_i transforms ProductQuartic to the Hessian pencil with
  // weights p_i c_i². Its ten base nodes are the four vertices and
  // the six edge intersections with the plane c.X=0.
  const base=[...j.frame],negative=matrix(kernel,'MatrixScale',[[c]],['-1'])[0];
  for(const i of indices)for(const l of indices)if(i<l)
    base.push(baryPoint(kernel,j,indices.map(k=>k===i?c[l]:k===l?negative[i]:'0')));
  // Both FrameCoordinates and Isoconjugation use the first nonzero
  // component as pivot. The given fixed point already provides sqrt(p_i),
  // including the complex case, without adjoining any new roots.
  const root=coordinates(kernel,j,{kind:'point',points:[],coordinates:j.fixedPoint});
  const minus=matrix(kernel,'MatrixScale',[[root]],['-1'])[0];
  const roots=Array.from({length:8},(_,mask)=>indices.map(i=>mask>>i&1?minus[i]:root[i]));
  const sums=multiply(kernel,roots,column(c));
  const critical=multiply(kernel,diag(sums.flat()),sums);
  const value={base,roots,critical};
  let recent=cache.get(j);
  if(!recent)cache.set(j,recent=new Map());
  if(recent.size>=8)recent.delete(recent.keys().next().value!);
  recent.set(key,value);
  return value;
}

function nodes(kernel:KernelPort,j:Involution,c:Point,t:Z){
  // t=0 is a plane times a cubic, with a positive-dimensional singular set.
  if(zero(t))return;
  const {base,roots,critical}=configuration(kernel,j,c);
  const residuals=subtract(kernel,critical,critical.map(()=>[t]));
  return [...base,...residuals.flatMap(([r],i)=>zero(r)?[baryPoint(kernel,j,roots[i])]:[])];
}

export function previewQuartic(d:ConstructionDefinition,value:Value,kernel:KernelPort):ConstructionResult{
  if(!value.equations)return {status:'valid',value,display:null,displayReason:'non-real'};
  const e=value.equations[0],resolution=surfaceResolution(d,36),radius=d.appearance?.bounds;
  if(e.terms.every(t=>/^-?\d+(?:\/\d+)?$/.test(t.coefficient)))
    return implicitPreview(value,resolution,radius,kernel);
  // A radical coefficient is rounded only in the temporary contour field.
  // Downstream intersection and freeze paths retain the exact equation.
  try{
    const terms=e.terms.map(({powers,coefficient:source})=>{
      const {approximation}=compute(kernel,{protocolVersion:1,op:'real',source}) as {approximation:number|null};
      if(approximation===null||!Number.isFinite(approximation))throw new Error();
      return {powers,coefficient:displayFraction(approximation)};
    });
    const result=implicitPreview({...value,equations:[{...e,terms}]},resolution,radius,kernel);
    return result.status==='valid'?{...result,value}:result;
  }catch{return {status:'valid',value,display:null,displayReason:'out-of-display-range'};}
}

// A complex representative of a real surface is still drawable. Normalize
// by a nonzero coefficient before testing conjugation proportionality.
function realEquation(frame:readonly Point[],terms:Quartic['terms'],kernel:KernelPort):Equation|undefined{
  let coefficients=terms.map(t=>t.coefficient);
  if(coefficients.some(nonreal)){
    const factor=matrix(kernel,'MatrixInverse',[[[coefficients[0]]]])[0][0];
    const packed=Array.from({length:2},(_,i)=>Array.from({length:7},(_,j)=>coefficients[7*i+j]??'0'));
    coefficients=matrix(kernel,'MatrixScale',[packed],[factor]).flat().slice(0,terms.length);
    if(coefficients.some(nonreal))return;
  }
  return {frame,degree:4,terms:terms.map(({powers},i)=>({powers,coefficient:real(coefficients[i])}))};
}

function build(d:ConstructionDefinition,kernel:KernelPort,j:Involution,b:Matrix,family:Family,plane?:Point,t?:Z){
  if(b.length!==4||b.some(row=>row.length!==4))return invalid('请选择四阶矩阵');
  if(!plane&&!subtract(kernel,b,transpose(b)).flat().every(zero))return invalid('矩阵须为对称矩阵');
  const weighted=multiply(kernel,b,diag(j.pole));
  const k=multiply(kernel,[['1','1','1','1','-1']],column([...indices.map(i=>weighted[i][i]),t??'0']))[0][0];
  // Only the trace of B diag(p) contributes to D_X. Never discard the
  // coordinate factors at special parameter values, including t=0.
  const terms:{powers:number[];coefficient:Z}[]=[];
  if(!zero(k))terms.push({powers:[1,1,1,1],coefficient:k});
  for(const i of indices)for(const l of indices)if(i!==l&&!zero(weighted[i][l]))
    terms.push({powers:indices.map(v=>v===i?2:v===l?0:1),coefficient:weighted[i][l]});
  if(!terms.length)return invalid('该对称型给出恒零多项式');
  const {frame,fixedPoint}=j;
  const symmetricQuartic:Quartic={frame,fixedPoint,matrix:b.flat(),family,k,terms,...(plane&&{plane,t})};
  const e=realEquation(frame,terms,kernel);
  const singularCandidates=plane&&t!==undefined?nodes(kernel,j,plane,t):undefined;
  return previewQuartic(d,{kind:'surface',points:[],symmetricQuartic,...(e&&{equations:[e]}),
    ...(singularCandidates&&{singularCandidates})},kernel);
}

export const symmetric:Evaluate=(d,inputs,kernel)=>{
  const carrier=inputs.at(-1)!;
  const j=inputs[0].isoconjugation??involution(kernel,inputs[0].points,inputs[1].coordinates!);
  if(carrier.kind==='matrix'){
    if(!carrier.matrix)return invalid('矩阵需要精确数值');
    return build(d,kernel,j,carrier.matrix.entries,'symmetric');
  }
  // The kernel uses the normalized affine columns of H to pull back
  // world forms as H^T Q H, independent of the current display frame.
  const sphere=carrier.kind==='sphere';
  const m=compute(kernel,geometryRequest(sphere?'BarySphereMatrix':'BaryQuadricMatrix',[frameValue(j),carrier])) as Value;
  if(d.tool.name.startsWith('ZeroDiagonalQuartic')&&indices.some(i=>!zero(m.matrix!.entries[i][i])))
    return invalid('请选择经过四面体四个顶点的二次曲面或球');
  return build(d,kernel,j,m.matrix!.entries,sphere?'sphere':'symmetric');
};

export const pencil:Evaluate=(d,inputs,kernel)=>{
  if(d.parameters.scalars?.length!==1)return invalid('请输入一个曲面束参数');
  const j=inputs[0].isoconjugation??involution(kernel,inputs[0].points,inputs[1].coordinates!);
  const target=d.tool.name.startsWith('ProductQuartic')?inputs.at(-1):undefined;
  const plane=target?coordinates(kernel,j,target):ones;
  if(plane.some(zero))return invalid('平面不能经过四面体顶点');
  const t=matrix(kernel,'Matrix',[[[complexLiteral(d.parameters.scalars[0])]]])[0][0];
  return build(d,kernel,j,multiply(kernel,column(plane),[plane]),target?'product':'hessian',plane,t);
};

type Interpolation=NonNullable<Value['interpolatedQuartic']>;
// All eight systems vanish at the vertices, so the same 31 monomials
// cover every detached equation. Keep its ordered frame, never point IDs.
const vertexPowers=indices.flatMap(i=>indices.flatMap(j=>indices.flatMap(k=>{
  const l=4-i-j-k;
  return l>=0&&l<=3?[[i,j,k,l]]:[];
})));
function interpolated(d:ConstructionDefinition,kernel:KernelPort,frame:readonly Point[],terms:Interpolation['terms']){
  const value:Value={kind:'surface',points:[],interpolatedQuartic:{frame,terms}};
  if(terms.some(t=>nonreal(t.coefficient)))return previewQuartic(d,value,kernel);
  return previewQuartic(d,{...value,equations:[{degree:4,frame,
    terms:terms.map(({powers,coefficient})=>({powers,coefficient:real(coefficient)}))}]},kernel);
}
export const throughPoints:Evaluate=(d,inputs,kernel)=>{
  const map=inputs[0].isoconjugation;
  const frame=map?.frame??inputs[0].points;
  const points=[...frame,...map?[map.fixedPoint]:[],...inputs.slice(1).map(v=>v.coordinates!)];
  const tool='TetraQuartic:'+d.tool.name.replace(/Frame$/,'');
  const {terms}=compute(kernel,{protocolVersion:1,op:'construct',tool,points}) as Pick<Interpolation,'terms'>;
  // The kernel normalizes the first nonzero coefficient to one.
  return interpolated(d,kernel,frame,[...terms].sort((a,b)=>a.powers.join('').localeCompare(b.powers.join(''))));
};

export function fixedInterpolation(library:LibraryImport):ToolSpecification{
  return {
    reference:{package:library.package,version:library.version,name:'FixedInterpolatedQuartic'},
    inputs:[],output:'surface',domain:'固定标架与重心齐次系数',degeneracy:'系数不能全零',
    guarantee:'exact-supported-field',resample:previewQuartic,
    literalFrom:({interpolatedQuartic:s})=>{
      if(!s)return;
      const table=new Map(s.terms.map(t=>[t.powers.join(),t.coefficient]));
      return {literal:[...s.frame.flat(),...vertexPowers.map(e=>table.get(e.join())??'0')]};
    },
    evaluate:guarded((d,_,kernel)=>{
      const {literal}=d.parameters;
      if(literal?.length!==47)return invalid('缺少插值曲面数据');
      const frame=indices.map(i=>asPoint(literal.slice(4*i,4*i+4)));
      compute(kernel,{protocolVersion:1,op:'construct',tool:'Frame',points:frame});
      // Validate the 31 coefficients in one 4 x 8 block, padding with zero.
      const data=[...literal.slice(16),'0'];
      let block=matrix(kernel,'Matrix',[indices.map(i=>data.slice(8*i,8*i+8))]);
      const pivot=block.flat().find(z=>!zero(z));
      if(!pivot)return invalid('四次曲面系数不能全零');
      if(real(pivot)!=='1'||nonreal(pivot)){
        const scale=matrix(kernel,'MatrixInverse',[[[pivot]]])[0][0];
        block=matrix(kernel,'MatrixScale',[block],[scale]);
      }
      const terms=block.flat().flatMap((coefficient,i)=>zero(coefficient)?[]:[{coefficient,powers:vertexPowers[i]}]);
      return interpolated(d,kernel,frame,terms);
    })
  };
}

const families=['symmetric','sphere','hessian','product'] as const;
export function fixedQuartic(library:LibraryImport):ToolSpecification{
  return {
    reference:{package:library.package,version:library.version,name:'FixedSymmetricQuartic'},
    inputs:[],output:'surface',domain:'有序四点标架与共轭不动点',degeneracy:'对称型不能给出恒零多项式',
    guarantee:'exact-supported-field',resample:previewQuartic,
    literalFrom:({symmetricQuartic:s})=>s?{coordinates:s.fixedPoint,literal:[
      ...s.frame.flat(),...s.matrix,String(families.indexOf(s.family)),...(s.plane?[...s.plane,s.t!]:[])
    ]}:undefined,
    evaluate:guarded((d,_,kernel)=>{
      const {literal,coordinates:fixed}=d.parameters;
      if(!literal||!fixed||!['0','1','2','3'].includes(String(literal[32])))return invalid('缺少固定四次曲面数据');
      const family=families[Number(literal[32])],isPencil=family==='hessian'||family==='product';
      if(literal.length!==(isPencil?38:33))return invalid('固定四次曲面数据长度不符');
      const frame=indices.map(i=>asPoint(literal.slice(4*i)));
      const j=involution(kernel,frame,fixed);
      const b=matrix(kernel,'Matrix',[indices.map(i=>literal.slice(16+4*i,20+4*i))]);
      if(!isPencil)return build(d,kernel,j,b,family);
      const plane=asPoint(matrix(kernel,'Matrix',[[literal.slice(33,37)]])[0]);
      if(plane.some(zero)||family==='hessian'&&!subtract(kernel,[plane],[ones]).flat().every(zero)
        ||!subtract(kernel,b,multiply(kernel,column(plane),[plane])).flat().every(zero))
        return invalid('曲面束平面与对称型不匹配');
      const t=matrix(kernel,'Matrix',[[[literal[37]]]])[0][0];
      return build(d,kernel,j,b,family,plane,t);
    })
  };
}
