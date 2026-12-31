import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import {add,cross,dot,error,norm,sub,uncertain,unit} from './numeric-vector.ts';

export const specialKinds=['orthocentric','equifacial','circumscriptible','isodynamic','isogonic','trirectangular'] as const;
export type SpecialKind=typeof specialKinds[number];
type Locus={
  at:(t:number)=>Vec;
  initial:number;
  discrete:boolean;
  sample:(radius:number,current:number)=>number[][];
  residual:(t:number)=>number;
  condition:number;
};
const zero:Vec=[0,0,0];
const divide=(p:Vec,s:number):Vec=>[p[0]/s,p[1]/s,p[2]/s];
const spread=(a:number[])=>(Math.max(...a)-Math.min(...a))/Math.max(...a);
const guard=128*Number.EPSILON;

// In units of the longest base edge, all continuous loci have the form
// D = P + q U + h n, h² = q + beta q². The first planar endpoint is q=0.
// Using h/q as a slope keeps the second endpoint at infinity for a parabola,
// and selects only the valid branch of a hyperbola (positive tangent lengths).
function conic(beta:number,stretch:number,quadratic:boolean){
  const b=Math.sqrt(Math.max(0,beta)),k=Math.sqrt(Math.max(0,-beta));
  // |D-P|² = q + stretch² q². Choose c so that at t=1/2 the initial
  // distance is at most one edge length, even near a 120 degree base angle.
  // New circumscriptible and isogonic apices parameterize q directly.
  // This keeps the whole branch in a smaller field, also after dragging.
  const c=quadratic?Math.sqrt(1+Math.abs(beta)+stretch*stretch):
    1+(stretch+k*k)/(Math.sqrt((b+1)**2+stretch+k*k)+b+1);
  function coordinates(t:number){
    const a=Math.abs(t);
    if(!(Number.isFinite(t)&&a>0&&a<1))throw new Error('顶点参数须在 -1 和 1 之间且不为零');
    const x=c*(1-a),den=x*(quadratic?x:x+2*b*a)+k*k*a*a;
    return {q:a*a/den,h:t*(quadratic?Math.hypot(x,b*a):x+b*a)/den};
  }
  function sample(radius:number,current:number){
    const t=Math.abs(current);
    const {q}=coordinates(current);
    // Sample the bounded arc by eccentric angle and the open arc by sqrt(q).
    // Truncate only the preview, keeping the current point and its neighbourhood.
    const limit=Math.max(2,2*radius);
    const cap=Math.max(2*limit*limit/(1+Math.hypot(1,2*stretch*limit)),2*q);
    const angle=Math.asin(Math.min(1,k*Math.sqrt(cap)));
    const values=new Set([t]);
    for(let i=0;i<=192;i++){
      const f=Math.max(1e-6,Math.min(1-1e-6,i/192));
      const root=k>0?Math.sin(angle*f)/k:Math.sqrt(cap)*f;
      const slope=k>0?Math.cos(angle*f)/root:quadratic?1/root:1/(root*(Math.hypot(1,b*root)+b*root));
      values.add(Math.max(1e-6,Math.min(1-1e-6,c/(c+slope))));
    }
    for(let i=-16;i<=16;i++){
      const value=t+i*Math.min(t,1-t)/32;
      if(value>0&&value<1)values.add(value);
    }
    const top=[...values].sort((a,b)=>a-b);
    return [top,top.map(v=>-v)];
  }
  return {coordinates,sample};
}

export const quadraticApex=(kind:SpecialKind)=>kind==='circumscriptible'||kind==='isogonic';

export function specialLocus(kind:SpecialKind,base:readonly Vec[],quadratic=quadraticApex(kind)):Locus{
  if(base.length!==3||base.some(p=>p.length!==3||!p.every(Number.isFinite)))
    throw new Error('请选择三个有限实点作为底面');
  const [A,B,C]=base,ab=sub(B,A),ac=sub(C,A);
  const scale=Math.max(norm(ab),norm(ac),norm(sub(B,C)));
  if(!(scale>error(...base)))throw new Error('底面顶点重合或过近');
  const u=divide(ab,scale),v=divide(ac,scale),w=sub(v,u);
  const normal=cross(u,v),area=norm(normal);
  const resolution=Math.max(guard,error(...base)/scale);
  if(!(area>resolution))throw new Error('底面三点共线或过于接近共线');
  const n=unit(normal),edges=[w,v,u],sides=edges.map(norm),[a,b,c]=sides;
  const cornerDots=[dot(u,v),-dot(w,u),dot(w,v)];
  // Solve X.u = x, X.v = y in the base plane, without squaring its condition.
  const dualU=divide(cross(v,n),area),dualV=divide(cross(n,u),area);
  const solve=(x:number,y:number)=>add(add(zero,dualU,x),dualV,y);
  const O=solve(dot(u,u)/2,dot(v,v)/2),H=add(add(u,v),O,-2);
  let condition=resolution/(guard*area);
  let p=H,direction=zero,beta=0,height=0,stretch=0;
  let fermatLengths:number[]=[],factor=1;
  switch(kind){
    case 'orthocentric':break;
    case 'equifacial':
    case 'trirectangular':{
      const [x,y,z]=cornerDots;
      const least=Math.min(x,y,z);
      if(!(least>resolution))throw new Error('此四面体需要锐角底面');
      condition/=Math.sqrt(least);
      height=Math.sqrt(x*y*z)/area;
      // Relative to H the base vertices have pairwise dot product -height².
      // Reflecting H in O and doubling the height gives equal opposite edges.
      if(kind==='equifacial'){
        p=add(add(zero,O,2),H,-1);
        height*=2;
      }
      break;
    }
    case 'circumscriptible':{
      const s=(a+b+c)/2,r=area/(2*s),I=divide(add(add(zero,u,b),v,c),2*s);
      // |D-A_i| = s-a_i+d. Subtract the squared equations to obtain I+dU.
      // The planar roots are the two signed Soddy radii r/(m ± 2).
      const U=solve(b-a,c-a),x=s-a,y=s-b,z=s-c;
      const m=(x*y+y*z+z*x)/(s*r); // r sum(1/x_i), using Heron's identity
      p=add(I,U,r/(m+2));
      direction=divide(U,4*r);
      beta=(2-m)*(2+m)/(16*r*r);
      stretch=1/(4*r);
      break;
    }
    case 'isodynamic':{
      // z = (a AD)² = (b BD)² = (c CD)². The foot is O+zV.
      // h² has derivative sqrt(3)/(2 area) at its smaller root. Use the
      // rationalized root so the equilateral limit never divides by |V|.
      const V=solve((1/(a*a)-1/(b*b))/2,(1/(a*a)-1/(c*c))/2);
      const z=2*(a*b*c)**2/(a*a+b*b+c*c+2*Math.sqrt(3)*area);
      p=add(O,V,z);
      direction=divide(V,Math.sqrt(3)/(2*area));
      beta=-dot(direction,direction);
      break;
    }
    case 'isogonic':{
      // Hajja & Walker, The Inspherical Gergonne Center of a Tetrahedron,
      // Thms. 1-2 and (4): a common positive length x_i at each vertex gives
      // edge² = x_i²+x_i*x_j+x_j². The base contact is the Fermat point.
      const sum=Math.sqrt((a*a+b*b+c*c)/2+Math.sqrt(3)*area);
      fermatLengths=cornerDots.map(x=>(x+area/Math.sqrt(3))/sum);
      const [x,y,z]=fermatLengths;
      if(!(Math.min(x,y,z)>resolution))throw new Error('等角四面体的底面各角须小于 120 度');
      factor=3/(1/x+1/y+1/z);
      p=add(add(zero,u,factor/(3*y)),v,factor/(3*z));
      direction=divide(sub(H,O),sum*factor);
      beta=sum/(3*x*y*z);
      stretch=1/factor;
      condition/=Math.sqrt(Math.min(x,y,z));
      break;
    }
    default:throw new Error('未知四面体类型');
  }
  const discrete=height>0,curve=conic(beta,stretch,quadratic);
  function coordinates(t:number){
    if(!discrete)return curve.coordinates(t);
    if(t!==1&&t!==-1)throw new Error('此构造只有底面两侧的两个解');
    return {q:0,h:t*height};
  }
  function at(t:number):Vec{
    const {q,h}=coordinates(t);
    const point=add(A,add(add(p,direction,q),n,h),scale);
    if(!point.every(Number.isFinite)||!(Math.abs(h)>Math.max(resolution,error(point)/scale)))
      return uncertain();
    return point;
  }
  function residual(t:number){
    // Check the returned world point, including rounding on translation.
    const d=divide(sub(at(t),A),scale);
    const rays=[d,sub(d,u),sub(d,v)],lengths=rays.map(norm);
    switch(kind){
      case 'orthocentric':return Math.max(...rays.map((r,i)=>Math.abs(dot(r,edges[i]))/(lengths[i]*sides[i])));
      case 'equifacial':return Math.max(...lengths.map((l,i)=>Math.abs(l-sides[i])/sides[i]));
      case 'trirectangular':return Math.max(...rays.map((r,i)=>{
        const j=(i+1)%3;
        return Math.abs(dot(r,rays[j]))/(lengths[i]*lengths[j]);
      }));
      case 'circumscriptible':return spread(lengths.map((l,i)=>l+sides[i]));
      case 'isodynamic':return spread(lengths.map((l,i)=>l*sides[i]));
      case 'isogonic':{
        const x=[...fermatLengths,coordinates(t).q/factor];
        const edge=(i:number,j:number)=>Math.sqrt(x[i]**2+x[i]*x[j]+x[j]**2);
        return Math.max(...lengths.map((l,i)=>Math.abs(l-edge(i,3))/l),
          ...sides.map((l,i)=>Math.abs(l-edge((i+1)%3,(i+2)%3))/l));
      }
    }
  }
  function sample(radius:number,current:number){
    if(!(Number.isFinite(radius)&&radius>=0))return uncertain();
    if(discrete)return [[1],[-1]];
    return curve.sample(Math.min(radius/scale,1e12),current);
  }
  return {at,initial:discrete?1:.5,discrete,residual,condition,sample};
}
