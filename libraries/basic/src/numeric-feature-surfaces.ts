import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {numericPaths,sampleField,surfaceResolution} from '@projective3d/library';
import {svdSmall} from './numeric-fit.ts';
import {tetrahedralField,tetrahedralFields} from './numeric-feature-tetrahedron.ts';
import {expandInvolution,reciprocalField,reciprocalFields,reciprocalPencils} from './numeric-feature-reciprocal.ts';
import {affineFrame,apply,pointCoordinates,product,transpose,wedge} from './numeric-projective.ts';
import {NumericCheck,add,cross,dot,norm,sub,trusted,uncertain} from './numeric-vector.ts';

type Field=(x:number[])=>number;
const surfaces=/^(?:(?:SimsonWallace|DesmicQuartic|PedalVolumeCubic)(?:Points)?|WeddleQuartic)$/;
const four=(p:number[])=>p[0]*p[1]*p[2]*p[3];
const determinant=([a,b,c,d]:Vec[])=>dot(cross(sub(b,a),sub(c,a)),sub(d,a));

function pedal(points:Vec[],inverse:number[][],level:number,check:NumericCheck):Field{
  // With barycentric coordinates x_i and gradients g_i the four feet
  // are P - x_i*g_i/|g_i|². Expand their oriented affine determinant.
  const det=determinant(points),gradients=inverse.map(([a,b,c]):Vec=>[a,b,c]);
  const squares=gradients.map(g=>dot(g,g));
  const factor=-1/(6*Math.abs(det)*four(squares));
  const f=([x,y,z,w]:number[])=>factor*(squares[0]*y*z*w+squares[1]*x*z*w+squares[2]*x*y*w+squares[3]*x*y*z);
  const p=points.reduce((p,v)=>add(p,v,.25),[0,0,0] as Vec);
  const feet=gradients.map((v,i)=>add(p,v,-.25/squares[i]));
  check.measure((f([.25,.25,.25,.25])-Math.sign(det)*determinant(feet)/6)/Math.abs(det));
  return x=>f(x)-level;
}

function desmic(lambda:number,check:NumericCheck):Field{
  const field=([x,y,z,w]:number[])=>{
    const a=x*x,b=y*y,c=z*z,d=w*w;
    return 2*(a*a+b*b+c*c+d*d)-(a+b+c+d)**2+lambda*x*y*z*w;
  };
  check.measure(field([1,1,0,0]),(field([1,1,1,1])+8-lambda)/Math.max(1,Math.abs(lambda)));
  return field;
}

const products=([x,y,z,w]:number[])=>[x*y,x*z,x*w,y*z,y*w,z*w];
function weddle(last:number[][],check:NumericCheck):Field{
  const [e,f]=last.map(row=>row.map(x=>x/Math.hypot(...row)));
  // The 15 maximal minors of [I e f] consist of 1, e_i, f_i and e^f.
  const minor=Math.min(...[...e,...f,...wedge(e,f)].map(Math.abs));
  if(!(minor>check.resolution))return uncertain();
  const rows=[products(e),products(f)],svd=svdSmall(rows);
  if(!svd?.converged)return uncertain();
  const [hi,lo,noise]=svd.singularValues;
  if(!(lo-noise>check.resolution*hi))return uncertain();
  check.amplify(4*hi/(lo*minor));
  const forms=svd.right.slice(2);
  for(const v of forms)rows.forEach((r,i)=>check.measure(product(r,v)/svd.rowScales[i]));
  // In the four-dimensional space of quadrics through the six points
  // evaluate the determinant of the four gradients at each query.
  const field=([x,y,z,w]:number[])=>{
    const g=forms.map(([a,b,c,d,e,f])=>[
      a*y+b*z+c*w,a*x+d*z+e*w,b*x+d*y+f*w,c*x+e*y+f*z
    ]);
    const [a,b,c,d,h,i]=wedge(g[0],g[1]);
    return product([i,-h,d,c,-b,a],wedge(g[2],g[3]));
  };
  for(let i=0;i<4;i++)for(const v of [e,f])check.measure(field(v.map((x,j)=>x+Number(i===j))));
  return field;
}

function sample(d:ConstructionDefinition,value:GeometryValue):ConstructionResult{
  const field=numericPaths.get(value)?.field;
  if(!field)return {status:'unsupported',reason:'缺少数值曲面定义'};
  const radius=d.appearance?.bounds??4;
  try{
    const mesh=sampleField((x,y,z)=>field([x,y,z]),radius,surfaceResolution(d,32));
    return {status:'valid',value,display:[],sampledMap:{...mesh,samplingRadius:radius}};
  }catch(e){
    return {status:'valid',value,display:null,displayReason:e instanceof Error?e.message:String(e)};
  }
}
export function numericFeatureResampling(spec:ToolSpecification):ToolSpecification{
  const exact=spec.resample,name=spec.reference.name;
  if(!exact||!(surfaces.test(name)||tetrahedralFields.test(name)||reciprocalFields.test(name)||reciprocalPencils.has(name)))return spec;
  return {...spec,resample:(d,v,kernel)=>v.approximate?sample(d,v):exact(d,v,kernel)};
}

export function numericalSurface(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort,
  level=0,check=new NumericCheck(inputs)):ConstructionResult{
  if(!inputs.every(trusted))return uncertain();
  const name=d.tool.name,reciprocal=reciprocalFields.test(name)||reciprocalPencils.has(name);
  const anchors=name.startsWith('HessianQuartic')?inputs.length:inputs.length-1;
  inputs=expandInvolution(inputs);
  const count=inputs[0].kind==='tetrahedron'?1:4;
  const chart=affineFrame(inputs.slice(0,count),kernel,check);
  const {inverse,toWorld,shape}=chart;
  const points=transpose(toWorld).map(([x,y,z]):Vec=>[x,y,z]);
  if(reciprocal)for(let i=0;i<count;i++)check.amplify(12*shape,i);
  else check.amplify(12*shape);
  let field:Field;
  if(reciprocal)field=reciprocalField(d,inverse,toWorld,inputs.slice(count),anchors,level,kernel,check);
  else if(tetrahedralFields.test(name))field=tetrahedralField(name,points,inverse,inputs[count],kernel,check);
  else if(name==='WeddleQuartic')field=weddle(inputs.slice(4).map(v=>apply(inverse,pointCoordinates(v,kernel))),check);
  else if(name.startsWith('DesmicQuartic'))field=desmic(level,check);
  else field=pedal(points,inverse,level,check);
  if(!Number.isFinite(field([1,1,1,1]))||!Number.isFinite(norm(points[0])))return uncertain();
  const value:GeometryValue={kind:'surface',points:[],approximate:true};
  numericPaths.set(value,{field:([x,y,z])=>field(inverse.map(r=>r[0]*x+r[1]*y+r[2]*z+r[3]))});
  const result=check.finish({status:'valid',value,display:[]});
  return result.status==='valid'?sample(d,result.value):result;
}
