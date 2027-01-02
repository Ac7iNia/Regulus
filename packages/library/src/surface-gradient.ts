import type {PreviewField} from './preview-pullback.ts';
import type {Equation} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';

type V=[number,number,number];
type Term={c:number;i:number;j:number;k:number};

function normal(out:number[],raw:boolean,x:number,y:number,z:number){
  if(raw){out[0]=x;out[1]=y;out[2]=z;}
  else{
    const length=Math.hypot(x,y,z);
    if(!length||!Number.isFinite(length))out.push(0,0,0);
    else out.push(x/length,y/length,z/length);
  }
}

// An even quartic is quadratic in the three squared coordinates.
// Reuse its linear partials in the field value and chain rule at each
// step of the bracketed edge correction.
function evenQuartic(terms:Term[]){
  const slots=[[4,0,0],[0,4,0],[0,0,4],[2,2,0],[2,0,2],[0,2,2],[2,0,0],[0,2,0],[0,0,2],[0,0,0]];
  const coefficients=Array<number>(10).fill(0);
  for(const {i,j,k,c} of terms){
    const n=slots.findIndex(([u,v,w])=>u===i&&v===j&&w===k);
    if(n<0)return;
    coefficients[n]+=c;
  }
  const [a,b,c,d,e,f,g,h,i,j]=coefficients;
  return (x:number,y:number,z:number,out?:number[],raw=false)=>{
    const u=x*x,v=y*y,w=z*z;
    const du=a*u+d*v+e*w+g,dv=b*v+f*w+h,dw=c*w+i;
    if(out)normal(out,raw,2*x*(du+a*u),2*y*(dv+b*v+d*u),2*z*(dw+c*w+e*u+f*v));
    return du*u+dv*v+dw*w+j;
  };
}

// World quartics from conjugation are usually dense. Pack them once in
// descending x,y,z order. Preserve the exact summation and product order
// of the general evaluator, including the order of factors in each partial.
// Other term orders and sparse fields keep the general evaluator.
const quarticIndex=(()=>{
  const index=new Int8Array(125).fill(-1);
  let slot=0;
  for(let i=4;i>=0;i--)for(let j=4-i;j>=0;j--)for(let k=4-i-j;k>=0;k--)index[i*25+j*5+k]=slot++;
  return index;
})();
function denseGradient(terms:Term[],general:(x:number,y:number,z:number,out?:number[],raw?:boolean)=>number){
  if(terms.length<12)return;
  const coefficients=new Float64Array(35);
  let last=-1;
  for(const {c,i,j,k} of terms){
    const index=quarticIndex[i*25+j*5+k];
    if(!(index>last))return;
    coefficients[index]=c;last=index;
  }
  const [
    c400,
    c310,c301,c300,
    c220,c211,c210,c202,c201,c200,
    c130,c121,c120,c112,c111,c110,c103,c102,c101,c100,
    c040,c031,c030,c022,c021,c020,c013,c012,c011,c010,c004,c003,c002,c001,c000
  ]=coefficients;
  return (x:number,y:number,z:number,out?:number[],raw=false)=>{
    const x2=x*x,x3=x2*x,x4=x3*x,y2=y*y,y3=y2*y,y4=y3*y,z2=z*z,z3=z2*z,z4=z3*z;
    // Missing quartic terms have coefficient zero. Do not multiply that
    // zero by an overflowing fourth power when the actual field is finite.
    if(x4===Infinity||y4===Infinity||z4===Infinity)return general(x,y,z,out,raw);
    if(out){
      const dx=4*c400*x3+
        3*c310*x2*y+3*c301*x2*z+3*c300*x2+
        2*c220*x*y2+2*c211*x*y*z+2*c210*x*y+2*c202*x*z2+2*c201*x*z+2*c200*x+
        c130*y3+c121*y2*z+c120*y2+c112*y*z2+c111*y*z+c110*y+c103*z3+c102*z2+c101*z+c100;
      const dy=c310*x3+
        2*(c220*x2)*y+c211*x2*z+c210*x2+
        3*(c130*x)*y2+2*(c121*x)*y*z+2*(c120*x)*y+c112*x*z2+c111*x*z+c110*x+
        4*c040*y3+3*c031*y2*z+3*c030*y2+2*c022*y*z2+2*c021*y*z+2*c020*y+c013*z3+c012*z2+c011*z+
        c010;
      const dz=c301*x3+
        c211*x2*y+2*(c202*x2)*z+c201*x2+
        c121*x*y2+2*(c112*x*y)*z+c111*x*y+3*(c103*x)*z2+2*(c102*x)*z+c101*x+
        c031*y3+2*(c022*y2)*z+c021*y2+3*(c013*y)*z2+2*(c012*y)*z+c011*y+4*c004*z3+3*c003*z2+
        2*c002*z+c001;
      normal(out,raw,dx,dy,dz);
    }
    return c400*x4+
        c310*x3*y+c301*x3*z+c300*x3+
        c220*x2*y2+c211*x2*y*z+c210*x2*y+c202*x2*z2+c201*x2*z+c200*x2+
        c130*x*y3+c121*x*y2*z+c120*x*y2+c112*x*y*z2+c111*x*y*z+c110*x*y+c103*x*z3+c102*x*z2+
        c101*x*z+c100*x+
        c040*y4+c031*y3*z+c030*y3+c022*y2*z2+c021*y2*z+c020*y2+c013*y*z3+c012*y*z2+c011*y*z+
        c010*y+c004*z4+c003*z3+c002*z2+c001*z+c000;
  };
}

// Differentiate in world coordinates, including the change of basis of a
// barycentric equation. Reuse the powers for the field and all three partials.
export function surfaceGradient(world:Equation|PreviewField){
  const terms=world.terms.map(({coefficient,powers:[i,j,k]})=>({c:typeof coefficient==='number'?coefficient:numeric(coefficient),i,j,k}));
  const powers=()=>new Float64Array(world.degree+1).fill(1);
  const X=powers(),Y=powers(),Z=powers();
  function prepare(x:number,y:number,z:number){
    for(let i=1;i<X.length;i++){
      X[i]=X[i-1]*x;Y[i]=Y[i-1]*y;Z[i]=Z[i-1]*z;
    }
  }
  function general(x:number,y:number,z:number,normals?:number[],raw=false){
    prepare(x,y,z);
    let f=0,dx=0,dy=0,dz=0;
    if(!normals){
      for(const {c,i,j,k} of terms)f+=c*X[i]*Y[j]*Z[k];
      return f;
    }
    for(const {c,i,j,k} of terms){
      const cx=c*X[i],cy=cx*Y[j];
      f+=cy*Z[k];
      if(i)dx+=i*c*X[i-1]*Y[j]*Z[k];
      if(j)dy+=j*cx*Y[j-1]*Z[k];
      if(k)dz+=k*cy*Z[k-1];
    }
    normal(normals,raw,dx,dy,dz);
    return f;
  }
  const evaluate=(world.degree===4?evenQuartic(terms):undefined)??
    (world.degree===4||world.degree===3?denseGradient(terms,general):undefined)??general;
  function compileAxial(){
    // Omitting transverse partials is safe only if both are finite:
    // 0*Infinity would force a bisection. With |coordinate| <= 2^12
    // each sum of at most 2^13 partials is bounded by
    // 2^(500 + 12*32 + 5 + 13), leaving room even for the edge length.
    const count=terms.length;
    const axial=world.degree>=5&&world.degree<=32&&count>=16&&count<=8192&&
      terms.every(({c,i,j,k})=>Math.abs(c)<=2**500&&i+j+k<=world.degree&&
        Number.isInteger(i)&&Number.isInteger(j)&&Number.isInteger(k)&&i>=0&&j>=0&&k>=0);
    // Keep the original monomial order. Pack only bounded exponents,
    // once per field, for the inner Newton loop.
    if(!axial)return;
    const A=new Uint8Array(count),B=new Uint8Array(count),C=new Uint8Array(count),D=new Float64Array(count);
    for(let q=0;q<count;q++){
      const {c,i,j,k}=terms[q];
      A[q]=i;B[q]=j;C[q]=k;D[q]=c;
    }
    // Keep the same multiplication order for each partial as in general.
    return function along(axis:number,x:number,y:number,z:number){
      prepare(x,y,z);
      let f=0,d=0;
      if(axis===0){
        for(let q=0;q<count;q++){
          const i=A[q],j=B[q],k=C[q],c=D[q];
          f+=c*X[i]*Y[j]*Z[k];
          if(i)d+=i*c*X[i-1]*Y[j]*Z[k];
        }
      }else if(axis===1){
        for(let q=0;q<count;q++){
          const i=A[q],j=B[q],k=C[q],c=D[q];
          const cx=c*X[i];
          f+=cx*Y[j]*Z[k];
          if(j)d+=j*cx*Y[j-1]*Z[k];
        }
      }else{
        for(let q=0;q<count;q++){
          const i=A[q],j=B[q],k=C[q],c=D[q];
          const cy=c*X[i]*Y[j];
          f+=cy*Z[k];
          if(k)d+=k*cy*Z[k-1];
        }
      }
      gradient[axis]=d;
      return f;
    };
  }
  // At higher degree a single secant can be far off even on a smooth
  // surface. Preserve the bracket, iteration budget and best residual.
  // An axial step needs just one partial. Recompute the full normal at
  // the selected point, which need not be the last Newton iterate.
  const gradient=[0,0,0],along=compileAxial();
  function correct(a:V,b:V,lo:number,hi:number,normals:number[]):V{
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
    const axis=y===0&&z===0?0:x===0&&z===0?1:x===0&&y===0?2:-1;
    const partial=along&&axis>=0&&lo<0&&hi>0&&Number.isFinite(lo-hi)&&
      Math.max(Math.abs(a[0]),Math.abs(a[1]),Math.abs(a[2]),Math.abs(b[0]),Math.abs(b[1]),Math.abs(b[2]))<=4096;
    if(partial)gradient[0]=gradient[1]=gradient[2]=0;
    const target=Math.max(-lo,hi)*1e-11;
    let left=0,right=1,t=lo/(lo-hi),best=t,error=Infinity,nx=0,ny=0,nz=0;
    // A nearly tangent crossing can need several bisections before
    // Newton steps converge. Only unresolved edges consume the tail.
    for(let step=0;step<8;step++){
      const u=a[0]+t*x,v=a[1]+t*y,w=a[2]+t*z;
      const f=partial?along(axis,u,v,w):evaluate(u,v,w,gradient,true);
      if(!Number.isFinite(f))break;
      const abs=Math.abs(f);
      if(abs<error){
        best=t;error=abs;
        nx=gradient[0];ny=gradient[1];nz=gradient[2];
      }
      if(abs<=target)break;
      if(f<0)left=t;else right=t;
      const slope=x*gradient[0]+y*gradient[1]+z*gradient[2];
      const next=t-f/slope;
      if(next===t)break;
      t=next>left&&next<right?next:(left+right)/2;
    }
    const p:V=[a[0]+best*x,a[1]+best*y,a[2]+best*z];
    if(partial&&error<Infinity)evaluate(...p,normals);
    else normal(normals,false,nx,ny,nz);
    return p;
  }
  function onEdge(a:V,b:V,lo:number,hi:number,normals:number[]){
    // Refine inside the original sign bracket. Adjacent cells share the
    // result, and a near tangent cannot send a vertex outside its edge.
    if(hi!==0&&world.degree>1){
      const mid:V=[(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];
      const f=evaluate(mid[0],mid[1],mid[2]);
      if(world.degree===2){
        // With s=t/(1-t), the sign bracket makes the two roots of
        // lo + (4f-lo-hi)s + hi*s² have opposite signs. Compute t directly
        // from the positive root, choosing the cancellation-free expression.
        const scale=Math.max(-lo,hi,Math.abs(f)),u=-lo/scale,v=hi/scale;
        const k=4*(f/scale)+u-v,d=Math.hypot(k,2*Math.sqrt(u*v));
        const t=k>=0?2*u/(2*u+k+d):(d-k)/(d-k+2*v);
        if(t>0&&t<1){
          const p:V=[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])];
          evaluate(...p,normals);
          return p;
        }
      }
      if(f<0){a=mid;lo=f;}else{b=mid;hi=f;}
      if(world.degree>2&&hi!==0)return correct(a,b,lo,hi,normals);
    }
    const t=lo/(lo-hi);
    const p:V=hi===0?b:[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),a[2]+t*(b[2]-a[2])];
    evaluate(...p,normals);
    return p;
  }
  // Only requested at a known node or after a rank loss. Do not evaluate
  // second partials at every regular lattice vertex during a drag.
  function hessian(x:number,y:number,z:number){
    const result=Array<number>(9).fill(0),point=[x,y,z];
    for(const {c,i,j,k} of terms){
      const powers=[i,j,k];
      for(let a=0;a<3;a++)for(let b=a;b<3;b++){
        let q=c*powers[a]*(powers[b]-Number(a===b));
        if(!q)continue;
        for(let d=0;d<3;d++)q*=point[d]**(powers[d]-Number(d===a)-Number(d===b));
        result[3*a+b]+=q;
        if(a!==b)result[3*b+a]+=q;
      }
    }
    return result;
  }
  return {evaluate,onEdge,hessian,world};
}

// Parametrized cubic patches need the normal at many regular vertices,
// but not the field value. Compile their three quadratic partials once.
export function cubicNormals(world:Equation){
  const slots=[[2,0,0],[1,1,0],[1,0,1],[1,0,0],[0,2,0],[0,1,1],[0,1,0],[0,0,2],[0,0,1],[0,0,0]];
  const coefficients=[0,1,2].map(i=>{
    const row=Array<number>(10).fill(0);
    for(const t of world.terms){
      const n=t.powers[i];
      if(!n)continue;
      const index=slots.findIndex(s=>s.every((k,j)=>k===t.powers[j]-Number(i===j)));
      row[index]+=n*numeric(t.coefficient);
    }
    return row;
  });
  function partial(r:number[],x:number,y:number,z:number){
    return x*(r[0]*x+r[1]*y+r[2]*z+r[3])+y*(r[4]*y+r[5]*z+r[6])+z*(r[7]*z+r[8])+r[9];
  }
  return (x:number,y:number,z:number,normals:number[])=>{
    const a=partial(coefficients[0],x,y,z),b=partial(coefficients[1],x,y,z),c=partial(coefficients[2],x,y,z);
    const d=Math.hypot(a,b,c);
    if(!d||!Number.isFinite(d))normals.push(0,0,0);
    else normals.push(a/d,b/d,c/d);
  };
}
