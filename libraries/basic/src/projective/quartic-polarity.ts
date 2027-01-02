import type {ConstructionDefinition as Definition,ConstructionResult,GeometryValue as V,KernelPort} from '@projective3d/contracts';
import {compute,conicResult,cubicPreview,output,surfaceResolution} from '@projective3d/library';
import {indices,matrix,point,requireThat,transpose,zero,type Matrix,type Row} from './quartics-field.ts';
import {pencil,type Pencil} from './quartics-pencil.ts';

export const infinity=['0','0','0','1'] as const;
export const nullSpace=(p:Pencil,m:Matrix)=>transpose(p.k.mat('MatrixKernel',m));
export const plane=(p:Pencil,x:Row)=>p.k.call('HomogeneousPlane',[],x);
export const makePoint=(p:Pencil,x:Row)=>p.k.call('HomogeneousPoint',[],x);
const line=(x:Row,y:Row):V=>({kind:'line',extent:'line',points:[point(x),point(y)]});

export function commonPolar(p:Pencil,x:Row){
  const {k,a,b}=p;
  const forms=[k.apply(a,x),k.apply(b,x)];
  const space=nullSpace(p,forms);
  if(space.length===2)return line(space[0],space[1]);
  requireThat(space.length===3,'公共极空间为整个空间');
  return plane(p,forms.find(v=>!v.every(zero))!);
}
export function affineCenter(p:Pencil){
  p.smooth();
  const space=nullSpace(p,[...p.a.slice(0,3),...p.b.slice(0,3)]);
  requireThat(space.length===1&&!zero(space[0][3]),'曲线没有有限仿射中心');
  return makePoint(p,space[0]);
}
export function centerResult(kernel:KernelPort,v:V):ConstructionResult{
  try{return output(kernel,affineCenter(pencil(kernel,v)));}
  catch(e){if(e instanceof RangeError)return {status:'invalid',reason:e.message};throw e;}
}
export function symmetryPlanes(p:Pencil):V{
  const items=p.frame().vertices.filter(x=>zero(x[3])).map(x=>commonPolar(p,x));
  const planeFamily=items.map(x=>x.coordinates!);
  return {kind:'list',points:[],planeFamily,list:{element:'matrix',items:planeFamily.map(h=>matrix(h.map(x=>[x])) )}};
}

// Span the polar lines of three regular members. Their Plücker coordinates
// are binary quadratics, so this also detects a fixed line or a plane swept
// out when L contains cone vertices. The raw determinant would include
// extraneous planes contributed solely by a singular parameter.
export function polarSurface(p:Pencil,l:V):V{
  p.smooth();
  const {a,b,k}=p,[x,y]=l.points;
  const [u,v,w,z]=[k.apply(a,x),k.apply(b,x),k.apply(a,y),k.apply(b,y)];
  const points:Row[]=[];
  for(let i=0;i<7&&points.length<6;i++){
    const t=String(i),m=a.map((r,j)=>k.lin('1',r,t,b[j]));
    if(!zero(k.det(m)))points.push(...nullSpace(p,[k.apply(m,x),k.apply(m,y)]));
  }
  requireThat(points.length===6,'没有足够的正则束成员');
  const span=nullSpace(p,points);
  if(span.length===2)return line(points[0],points[1]);
  if(span.length===1)return plane(p,span[0]);
  const entry=(i:number,j:number)=>k.sub(k.mul(u[i],z[j]),k.mul(v[i],w[j]));
  const coefficients=[...indices.map(i=>entry(i,i)),...indices.flatMap(i=>indices.slice(i+1).map(j=>k.add(entry(i,j),entry(j,i))))];
  requireThat(!coefficients.every(zero),'极线轨迹不是二次曲面');
  return k.call('QuadricForm',[],coefficients);
}

// Four Cramer determinants give the homogeneous cubic map even at poles.
// Its span dimension is the number of nonzero coordinates of the plane
// in the common frame. In lower dimensions sample only regular parameters,
// which cancels all common factors without constructing a splitting field.
export function poleLocus(d:Definition,p:Pencil,h:Row,kernel:KernelPort):ConstructionResult{
  p.smooth();
  const {a,b,k}=p;
  const form=(s:string,t:string)=>a.map((row,i)=>k.lin(s,row,t,b[i]));
  const at=(m:Matrix)=>indices.map(i=>k.det(m.map((row,j)=>row.map((z,l)=>i===l?h[j]:z))));
  const values=[a,form('1','1'),form('1','-1'),b].map(at);
  const rank=Number(k.call('MatrixRank',[matrix(values)]).measure!.value[0]);
  if(rank===4){
    const entries=k.product(transpose(values),[
      ['1','0','-1','0'],['0','1/2','1/2','0'],['0','-1/2','1/2','0'],['0','-1','0','1']
    ]);
    const c=compute(kernel,{protocolVersion:1,op:'construct',tool:'FixedTwistedCubic',coefficients:entries.flat()});
    return cubicPreview(d,c as Parameters<typeof cubicPreview>[1]);
  }
  const points:Row[]=[];
  for(let i=0;i<9&&points.length<(rank===3?5:rank);i++){
    const m=form('1',String(i));
    if(!zero(k.det(m)))points.push(at(m));
  }
  if(rank===1)return output(kernel,makePoint(p,points[0]));
  if(rank===2)return output(kernel,line(points[0],points[1]));
  requireThat(rank===3&&points.length===5,'无法确定极点轨迹');
  const {preview,...value}=k.call('ConicPoints',points.map(x=>makePoint(p,x))) as V&{preview:number[]|null};
  return conicResult(value,preview,surfaceResolution(d,192),d.appearance?.bounds??10);
}
