import type {ConstructionResult,DisplayVector3 as V,GeometryValue,ToolSpecification} from '@projective3d/contracts';
import {complexLiteral,compute,geometryRequest,output} from '@projective3d/library';
import {indices} from './deep-indices.ts';

const dot=(u:V,v:V)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
const cross=(u:V,v:V):V=>[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
const add=(u:V,v:V):V=>[u[0]+v[0],u[1]+v[1],u[2]+v[2]];
const scale=(u:V,t:number):V=>[t*u[0],t*u[1],t*u[2]];
const unit=(u:V):V=>scale(u,1/Math.hypot(...u));

// Numerical previews only. Test all three coefficients of Q(p + t d),
// each against the scale of its own monomials. In particular, a small
// |Q(p)| near a singularity says nothing about the quality of a direction.
const relative=Math.sqrt(Number.EPSILON);
function cancellation(terms:number[],roundoffScale=0){
  const value=terms.reduce((s,x)=>s+x,0),size=terms.reduce((s,x)=>s+Math.abs(x),0);
  // Roundoff in the unit direction can create nonzero terms even for an
  // axis-aligned ruling of a cylinder. The point test has no such floor.
  const budget=relative*size+32*Number.EPSILON*roundoffScale;
  return Number.isFinite(budget)&&Math.abs(value)<=budget;
}

type Direction={u:V;v?:V};
type Display=Extract<ConstructionResult,{status:'valid'}>;

// At a real smooth point one hyperbolic pair is removed in the tangent
// quotient. A definite binary form then gives two conjugate directions.
export function hasImaginaryRulings({value,sphere,surface}:Display){
  if(value.approximate)return false;
  if(value.kind==='sphere')return value.rank===4&&!!sphere&&sphere.radius>0;
  if(!surface||!value.quadratic)return false;
  const [a,b,k]=value.quadratic.inertia;
  return k===0&&a*b===3;
}

// Orient the tangent frame by Qp so changing the auxiliary axis cannot
// exchange ruling families. Numerical directions never certify incidence.
function directions(inertia:readonly number[]|undefined,q:readonly number[],p:V):Direction[]{
  const [positive,negative,nullity]=inertia??[];
  const cone=nullity===1&&positive>0&&negative>0;
  const conjugate=nullity===0&&positive*negative===3;
  if(inertia&&!cone&&!conjugate&&(positive!==2||negative!==2))return [];
  const quadratic=([x,y,z]:V)=>[q[0]*x*x,q[1]*y*y,q[2]*z*z,q[4]*x*y,q[5]*x*z,q[7]*y*z];
  if(!cancellation([...quadratic(p),q[3],q[6]*p[0],q[8]*p[1],q[9]*p[2]]))return [];
  const linear=([x,y,z]:V):V=>[2*q[0]*x+q[4]*y+q[5]*z,q[4]*x+2*q[1]*y+q[7]*z,q[5]*x+q[7]*y+2*q[2]*z];
  const [x,y,z]=p;
  const gradient=add(linear(p),[q[6],q[8],q[9]]);
  const gradientSize=[2*q[0]*x,2*q[1]*y,2*q[2]*z,q[4]*x,q[4]*y,q[5]*x,q[5]*z,q[7]*y,q[7]*z,q[6],q[8],q[9]]
    .reduce((s,t)=>s+Math.abs(t),0);
  if(!(Math.hypot(...gradient)>relative*gradientSize))return [];
  const normal=unit(gradient);
  if(!normal.every(Number.isFinite))return [];
  const u=unit(cross(normal,Math.abs(normal[0])<.8?[1,0,0]:[0,1,0]));
  const v=cross(normal,u);
  const a=dot(u,linear(u)),b=dot(u,linear(v)),c=dot(v,linear(v));
  const theta=.5*Math.atan2(2*b,a-c);
  const major=b===0?(a>=c?u:v):add(scale(u,Math.cos(theta)),scale(v,Math.sin(theta)));
  const minor=cross(normal,major);
  const directionSize=[q[0],q[1],q[2],q[4],q[5],q[7]].reduce((s,t)=>s+Math.abs(t),0);
  const tangent=(d:V)=>cancellation(gradient.map((x,i)=>x*d[i]),gradientSize);
  const majorValue=dot(major,linear(major)),minorValue=dot(minor,linear(minor));
  // An approximate quadric has no certified inertia. Only classify a
  // well-conditioned tangent restriction, never infer a double line.
  if(!inertia&&!(Math.min(Math.abs(majorValue),Math.abs(minorValue))>relative*directionSize))return [];
  if(conjugate||!inertia&&Math.sign(majorValue)===Math.sign(minorValue)){
    // In the oriented eigenbasis, H restricted to the tangent is diagonal.
    // Bilinearity (not a Hermitian product) gives q(r)=q(s), r^T Hs=0.
    const x=majorValue,y=minorValue;
    if(Math.sign(x)!==Math.sign(y)||!(Math.min(Math.abs(x),Math.abs(y))>64*Number.EPSILON*directionSize))return [];
    const r=scale(major,Math.sqrt(Math.abs(y/(x+y)))),s=scale(minor,Math.sqrt(Math.abs(x/(x+y))));
    const hs=linear(s);
    if(!tangent(r)||!tangent(s)||!cancellation([...quadratic(r),...quadratic(s).map(t=>-t)],directionSize)
      ||!cancellation(r.map((t,i)=>t*hs[i]),directionSize))return [];
    return [{u:r,v:s},{u:r,v:scale(s,-1)}];
  }
  let lines:V[];
  if(cone)lines=a+c>0?[minor]:a+c<0?[major]:[];
  else{
    const pos=majorValue,neg=minorValue;
    if(!(pos>0&&neg<0))return [];
    lines=[1,-1].map(sign=>unit(add(scale(major,Math.sqrt(-neg)),scale(minor,sign*Math.sqrt(pos)))));
    if(!(Math.hypot(...cross(lines[0],lines[1]))>relative))return [];
  }
  // A missing or unstable branch must not silently renumber its sibling.
  return lines.every(d=>cancellation(quadratic(d),directionSize)&&tangent(d))?lines.map(u=>({u})):[];
}

export function generatorDirections(value:GeometryValue,q:readonly number[],p:V):V[]{
  return value.quadratic||value.previewQuadric?directions(value.quadratic?.inertia,q,p).flatMap(d=>d.v?[]:[d.u]):[];
}

export function previewGenerators(result:Display,p:V):Direction[]{
  const {value,surface,sphere}=result;
  if(value.approximate)return value.previewQuadric?directions(undefined,value.previewQuadric,p):[];
  if(sphere&&hasImaginaryRulings(result)){
    // Work in the sphere's own chart to avoid cancellation of |center|²
    // with the constant term of a small translated sphere.
    const q=scale(add(p,scale(sphere.center,-1)),1/sphere.radius);
    return directions([3,1,0],[1,1,1,-1,0,0,0,0,0,0],q);
  }
  return surface&&value.quadratic?directions(value.quadratic.inertia,surface.coefficients,p):[];
}

export const generator:ToolSpecification['evaluate']=(d,[quadric,point],kernel)=>{
  const args=d.parameters.scalars??[];
  if(quadric.approximate&&(!quadric.previewQuadric||!point.approximate))
    return {status:'unsupported',reason:'近似母线需要附着在该二次曲面上的点'};
  const originalBranch=()=>{
    const result=compute(kernel,geometryRequest('Generator',[quadric,point],args.map(complexLiteral))) as GeometryValue;
    return output(kernel,{...result,extent:'line'});
  };
  if(!point.approximate&&point.previewCarrierId!==d.inputs[0])return originalBranch();
  if(point.previewCarrierId!==d.inputs[0]||!quadric.coefficients&&!quadric.previewQuadric)
    return {status:'unsupported',reason:'数值母线需要附着在所选二次曲面上的点'};
  if(args.length!==1)return {status:'invalid',reason:'请选择母线分支 1 或 2'};
  const [index]=indices(kernel,args);
  if(Number.isNaN(index))return {status:'invalid',reason:'母线分支必须是整数'};
  if(index!==1&&index!==2)return {status:'invalid',reason:'母线分支超出范围, 应为 1 或 2'};
  const display=output(kernel,quadric);
  if(display.status!=='valid')return {status:'unsupported',reason:'无法定位曲面上的母线'};
  if(!point.approximate&&hasImaginaryRulings(display))return originalBranch();
  const position=point.previewPoint?undefined:output(kernel,point);
  const p=point.previewPoint??(position?.status==='valid'?position.display?.[0]:undefined);
  if(!p)return {status:'unsupported',reason:'请在可见曲面上选点'};
  const lines=previewGenerators(display,p);
  const direction=lines[index-1];
  if(!direction)return {status:'unsupported',reason:lines.length?'退化二次曲面只有一条重母线':'此处无法可靠定位母线, 请避开奇点或改选附着点'};
  if(!point.approximate){
    // A real generator selected in the viewport is numbered by the oriented
    // tangent basis. The kernel orders its exact solutions by a different
    // quadratic chart. Match the preview to one of those certified lines.
    if(direction.v||lines.length===1)return originalBranch();
    for(const k of [index,3-index]){
      const r=kernel.evaluate(geometryRequest('Generator',[quadric,point],[complexLiteral(String(k))]));
      if(r.status==='unsupported')break;
      if(r.status!=='exact')throw r;
      const candidate=output(kernel,{...r.value as GeometryValue,extent:'line',branch:{rule:'oriented-tangent',index}});
      if(candidate.status!=='valid'||!candidate.display)continue;
      const [a,b]=candidate.display,u=unit(add(b,scale(a,-1)));
      const angle=(v:V)=>Math.hypot(...cross(u,v));
      if(angle(direction.u)*2<angle(lines[2-index].u))return candidate;
    }
  }
  const value:GeometryValue={kind:'line',points:[],extent:'line',approximate:true,
    branch:{rule:'oriented-tangent',index},multiplicity:lines.length===1?2:1};
  const {u,v}=direction;
  if(v)return {status:'valid',display:null,displayReason:'non-real',value:{...value,previewGenerator:{p,u,v}}};
  return {status:'valid',display:[p,add(p,u)],value};
};
