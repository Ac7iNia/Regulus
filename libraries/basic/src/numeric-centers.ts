import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {output,tetrahedronFaces} from '@projective3d/library';
import {preview} from './numeric-construction.ts';
import {ddConstruction} from './numeric-dd-geometry.ts';
import {finiteBasis,pointCoordinates,projectiveValue} from './numeric-projective.ts';
import {NumericCheck,add,cross,dot,norm,scaleOf,shapeCondition,sub,trusted,uncertain,unit} from './numeric-vector.ts';

export const centerTools=new Set(['TriangleCenter','TriangleCenterFrame','TriangleCenterFaces',
  'TriangleIsogonal','TriangleIsogonalFrame','Isogonal','IsogonalPoints']);
const origin:Vec=[0,0,0];
const magnitude=(x:number[])=>Math.max(...x.map(Math.abs));
function weighted(points:Vec[],weights:number[],check:NumericCheck,gain:number|undefined,kernel:KernelPort){
  const s=magnitude(weights);
  if(!(s>0))return uncertain();
  const v=weights.map(x=>x/s),w=v.reduce((a,b)=>a+b,0);
  const xyz=points.reduce((p,q,i)=>add(p,q,v[i]),origin);
  const h=projectiveValue('point',[...xyz,w],check,gain===undefined?1:gain*scaleOf(...points)/s);
  if(h.previewPoint){
    const defect=points.reduce((p,q,i)=>add(p,sub(q,h.previewPoint!),v[i]),origin);
    check.measure(norm(defect)/scaleOf(...points,h.previewPoint));
  }
  return check.finish(output(kernel,h));
}
function triangleCenter(points:Vec[],index:number,check:NumericCheck,kernel:KernelPort){
  const [a,b,c]=points,lengths=[norm(sub(c,b)),norm(sub(a,c)),norm(sub(b,a))];
  const sides=lengths.map(x=>x/Math.max(...lengths)),p=sides.reduce((s,x)=>s+x,0);
  const d=sides.map(x=>p-2*x);
  if(!(Math.min(...d)>check.resolution))return uncertain();
  // Same homogeneous contact formulas as the exact ETC catalog. Products
  // of the remaining denominators avoid evaluating reciprocals at a pole.
  if(index===40){
    // Bevan point 2O-I. Use normalized sides to avoid overflow, and
    // independently check that the implied O is equidistant from A,B,C.
    const [x,y,z]=sides.map(v=>v*v);
    const o=[x*(y+z-x),y*(x+z-y),z*(x+y-z)],sum=o[0]+o[1]+o[2];
    if(!(sum>check.resolution))return uncertain();
    const center=points.reduce((q,v,i)=>add(q,v,o[i]/sum),origin);
    const distances=points.map(v=>norm(sub(center,v)));
    check.measure((Math.max(...distances)-Math.min(...distances))/scaleOf(...points,center));
    return weighted(points,o.map((q,i)=>2*q*p-sides[i]*sum),check,16*shapeCondition(points),kernel);
  }
  const weights=sides.map((x,i)=>{
    const j=(i+1)%3,k=(i+2)%3,y=sides[j],z=sides[k];
    switch(index){
      case 7:return d[j]*d[k];
      case 8:return d[i];
      case 9:return d[i]*x;
      case 10:return y+z;
      case 11:return d[i]*(y-z)**2;
      case 12:return d[j]*d[k]*(y+z)**2;
      case 21:return x*d[i]*(x+z)*(x+y);
      default:throw new Error('此特征点需要精确的三角形');
    }
  });
  return weighted(points,weights,check,8*shapeCondition(points),kernel);
}

function isogonal(points:Vec[],p:readonly number[],check:NumericCheck,kernel:KernelPort){
  const [a,b,c,d]=points,u=sub(b,a),v=sub(c,a),n=cross(u,v),s=scaleOf(...points);
  const z=add([p[0],p[1],p[2]],a,-p[3]);
  const weights:number[]=[],faces:number[]=[];
  if(d){
    const w=sub(d,a),det=dot(n,w);
    weights.push(dot(z,cross(v,w))/det,dot(z,cross(w,u))/det,dot(z,n)/det);
    for(const f of tetrahedronFaces){
      const [x,y,z]=f.map(i=>points[i]);
      faces.push(norm(cross(sub(y,x),sub(z,x))));
    }
  }else{
    weights.push(dot(cross(z,v),n)/dot(n,n),dot(cross(u,z),n)/dot(n,n));
    faces.push(norm(sub(b,c)),norm(v),norm(u));
  }
  weights.unshift(p[3]-weights.reduce((x,y)=>x+y,0));
  const reconstructed=points.reduce((r,q,i)=>add(r,q,weights[i]),origin);
  check.measure(norm(sub(reconstructed,[p[0],p[1],p[2]]))/s);
  const l=magnitude(weights),f=magnitude(faces),x=weights.map(q=>q/l),squares=faces.map(q=>(q/f)**2);
  const y=squares.map((q,i)=>x.reduce((a,b,j)=>i===j?a:a*b,q));
  const k=x.reduce((a,b)=>a*b,1);
  check.measure(...y.map((t,i)=>t*x[i]-squares[i]*k));
  // In the affine chart differentiate normalized weights y_i / sum(y).
  // Their common factor product(x) cancels. Counting its reciprocal as
  // sensitivity makes a second conjugation spuriously ill-conditioned.
  const w=y.reduce((a,b)=>a+b,0),shape=shapeCondition(points);
  if(Math.abs(p[3])>check.resolution&&Math.abs(w)>check.resolution&&x.every(t=>Math.abs(t)>shape*check.resolution)){
    const out=points.reduce((q,v,i)=>add(q,v,y[i]/w),origin);
    const total=weights.reduce((a,b)=>a+Math.abs(b),0);
    const volume=d?Math.abs(dot(n,sub(d,a))):norm(n);
    let condition=0;
    for(let i=0;i<points.length;i++){
      const lever=norm(sub(points[i],out)),relative=faces[i]*Math.max(1,s*total)/(volume*Math.abs(weights[i]));
      condition+=Math.abs(y[i]/w)*(s+lever*(4*shape+relative));
    }
    check.amplify(condition/scaleOf(out));
    return weighted(points,y,check,undefined,kernel);
  }
  return weighted(points,y,check,4*shapeCondition(points)*Math.max(1,1/(s*l)),kernel);
}

export function numericalCenter(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  if(!inputs.every(trusted))return uncertain();
  const name=d.tool.name,conjugate=name.includes('Isogonal'),check=new NumericCheck(inputs);
  const anchors=conjugate?inputs.slice(0,-1):inputs;
  let points=anchors.flatMap(v=>finiteBasis(v,kernel));
  if(name==='TriangleCenterFaces'){
    const f=tetrahedronFaces[Number(d.parameters.scalars?.[1])-1];
    if(!f)return uncertain();
    points=f.map(i=>points[i]);
  }
  const shape=shapeCondition(points);
  if(!(shape*check.resolution<1))return uncertain();
  check.amplify(shape);
  if(conjugate)return isogonal(points,pointCoordinates(inputs.at(-1)!,kernel),check,kernel);
  const index=Number(d.parameters.scalars?.[0]);
  if(index>=1&&index<=6){
    if(name!=='TriangleCenterFaces')return preview(d,inputs,[],kernel);
    if(d.parameters.precisionMode==='dd'){
      const extended=ddConstruction(d,inputs,[],[]);
      if(extended)return extended;
    }
    const face:GeometryValue={kind:'triangle',points:[],approximate:true,previewBasis:points,precision:inputs[0].precision};
    return preview({...d,tool:{...d.tool,name:'TriangleCenterFrame'}},[face],[],kernel);
  }
  return triangleCenter(points,index,check,kernel);
}

export function numericalPolygon(inputs:readonly GeometryValue[],kernel:KernelPort){
  if(!inputs.every(trusted)||inputs.length<3)return uncertain();
  const check=new NumericCheck(inputs),p=inputs.map(v=>finiteBasis(v,kernel)[0]);
  const v=p.map(q=>sub(q,p[0])),longer=(a:Vec,b:Vec)=>norm(a)>norm(b)?a:b;
  const u=v.reduce(longer),axis=v.map(q=>cross(u,q)).reduce(longer),n=unit(axis);
  const scale=scaleOf(...p);
  check.amplify(scale*norm(u)/norm(axis));
  let sum=origin,perimeter=0;
  for(let i=0;i<v.length;i++){
    const next=v[(i+1)%v.length];
    check.measure(dot(n,v[i])/scale);
    sum=add(sum,cross(v[i],next));
    perimeter+=norm(sub(v[i],next));
  }
  const approximation=Math.abs(dot(n,sum))/2;
  check.measure(norm(cross(n,sum))/Math.max(1,approximation));
  check.amplify(scale*perimeter/Math.max(1,approximation));
  return check.finish({status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,scalar:{approximation,dimension:2}}});
}
