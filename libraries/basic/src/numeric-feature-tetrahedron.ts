import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort} from '@projective3d/contracts';
import {output} from '@projective3d/library';
import {affineFrame,apply,coefficients,finiteBasis,multiply,pointCoordinates,product,projectiveValue,
  quadraticForm,transpose} from './numeric-projective.ts';
import {projectiveInput} from './numeric-polarity.ts';
import {realBall} from './numeric-sphere-family.ts';
import {NumericCheck,add,dot,norm,scaleOf,sub,trusted,uncertain} from './numeric-vector.ts';

type Field=(x:number[])=>number;
const zero:Vec=[0,0,0];
const sum=(a:number[])=>a.reduce((s,x)=>s+x,0);
const square=(a:Vec)=>dot(a,a);
const gradient=([x,y,z]:number[]):Vec=>[x,y,z];
const complement=([x,y,z,w]:number[])=>[y*z*w,x*z*w,x*y*w,x*y*z];
const weighted=(p:Vec[],x:number[])=>p.reduce((a,b,i)=>add(a,b,x[i]),zero);

export const tetrahedralFields=/^(SteinerQuartic|IsogonalPlane|ReflectionSphereQuintic|PedalSphereTangentOctic)(?:Points)?$/;

function steiner(p:number[],sensitivity:number,check:NumericCheck):Field{
  const m=Math.min(...p.map(Math.abs));
  if(!(m>check.resolution*sensitivity))return uncertain();
  check.amplify(8*sensitivity/m);
  // Multiplying the four reciprocal weights by a common scalar preserves
  // the quartic and bounds every coefficient, even at an ideal triple point.
  const w=p.map(x=>m/x);
  const field=(x:number[])=>{
    const y=x.map((a,i)=>a*w[i]);
    return (2*product(y,y)-sum(y)**2)**2-64*y[0]*y[1]*y[2]*y[3];
  };
  // The Roman surface is the image of sum u_i=0 under x_i=p_i*u_i².
  for(const u of [[1,1,-1,-1],[1,-.25,-.25,-.5],[0,1,0,-1]]){
    check.measure(field(p.map((x,i)=>x*u[i]**2))/(m**4));
  }
  return field;
}

function isogonal(c:number[],g:Vec[],sensitivity:number,check:NumericCheck):Field{
  const m=Math.min(...c.map(Math.abs));
  // A plane through a vertex changes the reduced degree. Numerical
  // cancellation cannot establish which coordinate factors to remove.
  if(!(m>check.resolution*sensitivity))return uncertain();
  check.amplify(4*sensitivity/m);
  const a=c.map((x,i)=>x*square(g[i])),scale=Math.max(...a.map(Math.abs));
  const w=a.map(x=>x/scale);
  const field=(x:number[])=>product(w,complement(x));
  const x=[.25,.125,-.5,1],dual=x.map((t,i)=>square(g[i])/t);
  check.measure(field(x)-product(c,dual)*x[0]*x[1]*x[2]*x[3]/scale);
  return field;
}

// In units of a frame edge, let Y_i=|grad x_i|² times the other three
// weights. N/C is the center of the reflected sphere when C=sum Y is
// nonzero. Keep the expanded polynomials at C=0 and on all six edges.
function pedalField(vertices:Vec[],gradients:Vec[],target:GeometryValue,kernel:KernelPort,check:NumericCheck):Field{
  const ball=target.kind==='sphere'?realBall(target,kernel):undefined;
  const q=ball?.center??finiteBasis(target,kernel)[0];
  const scale=Math.max(...vertices.map(v=>norm(sub(v,vertices[0]))));
  const points=vertices.map(v=>add(zero,sub(v,q),1/scale)),g=gradients.map(v=>add(zero,v,scale));
  const r=(ball?.radius??0)/scale,r2=r*r,squares=g.map(square);
  check.amplify(16*Math.max(scaleOf(q,...vertices)/scale,r,...squares.map(Math.sqrt)));
  const data=(x:number[])=>{
    const y=complement(x).map((t,i)=>t*squares[i]);
    return {p:weighted(points,x),n:weighted(points,y),c:sum(y)};
  };
  const field=(x:number[])=>{
    const {p,n,c}=data(x),h=sum(x),d=x[0]*x[1]*x[2]*x[3];
    if(!ball)return 2*h*dot(p,n)-c*square(p)-4*h*d;
    // M=(P+N/C)/2 is the pedal sphere center. Clear C once in
    // |M-Q|²-R²-r², so both tangency signs survive without extra factors.
    const b=dot(p,n)-h*c*r2-d,z=add(add(zero,p,c),n,-h);
    return b*b-r2*(square(z)+4*h*c*d);
  };
  // Independently project and reflect interior points. Check all four
  // radii and the original power or tangency relation, without a mesh.
  for(const x of [[.25,.25,.25,.25],[.125,.25,.125,.5]]){
    const {p,n,c}=data(x),s=add(zero,n,1/c),m=ball?add(s,sub(p,s),.5):s;
    const radii=g.map((v,i)=>square(sub(add(p,v,-x[i]*(ball?1:2)/squares[i]),m)));
    const R2=radii[0],power=square(m)-R2-r2,k=Math.max(1,square(m),R2,r2);
    for(const a of radii)check.measure((a-R2)/k);
    check.measure(ball?(field(x)/(c*c)-(power*power-4*r2*R2))/(k*k):(field(x)/c-power)/k);
  }
  return field;
}

export function tetrahedralField(name:string,points:Vec[],inverse:number[][],target:GeometryValue,
  kernel:KernelPort,check:NumericCheck):Field{
  if(name.startsWith('SteinerQuartic')){
    const h=pointCoordinates(target,kernel);
    return steiner(apply(inverse,h),Math.hypot(...inverse.flat())*Math.hypot(...h),check);
  }
  const g=inverse.map(gradient);
  if(name.startsWith('IsogonalPlane')){
    const c=projectiveInput(target,kernel,check);
    return isogonal(points.map(p=>product(c,[...p,1])),g,Math.hypot(...c)*scaleOf(...points),check);
  }
  return pedalField(points,g,target,kernel,check);
}

export function numericalEllipsoid(d:ConstructionDefinition,inputs:readonly GeometryValue[],kernel:KernelPort):ConstructionResult{
  if(!inputs.every(trusted))return uncertain();
  const check=new NumericCheck(inputs),{toWorld,inverse,shape}=affineFrame(inputs,kernel,check);
  const inner=d.tool.name==='SteinerInellipsoid';
  const local=quadraticForm([...Array(4).fill(inner?1:0),...Array(6).fill(inner?-1:1)]);
  const world=multiply(transpose(inverse),multiply(local,inverse));
  const value=projectiveValue('quadric',coefficients(world),check,16*shape*Math.max(...inverse.flat().map(Math.abs))**2);
  // Pull the actual stored world form back to the ordered frame. For the
  // inscribed case each opposite face centroid must also polarize to its face.
  const back=multiply(transpose(toWorld),multiply(value.previewMatrix!.entries,toWorld));
  const k=back[0][1]/local[0][1];
  for(let i=0;i<4;i++){
    check.measure(...back[i].map((a,j)=>a/k-local[i][j]));
    if(inner){
      const p=apply(back,back.map((_,j)=>i===j?0:1/3));
      check.measure(...p.map((a,j)=>a/k+(i===j?.5:0)));
    }
  }
  return check.finish(output(kernel,value));
}
