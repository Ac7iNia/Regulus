import type {surfaceGradient} from './surface-gradient.ts';
import {numeric} from './polynomial.ts';

type Field=ReturnType<typeof surfaceGradient>;
export type BoxVector=[number,number,number];

// D²height(i,j) = -(Fij + Fik*h_j + Fjk*h_i + Fkk*h_i*h_j)/Fk.
// The maximum absolute row sum dominates the operator norm.
export function heightCurvature({g,G,H}:ReturnType<ReturnType<typeof boxShape>>,k:number,lower:number){
  const u=(k+1)%3,v=(k+2)%3;
  const dx=(Math.abs(g[u])+G[u])/lower,dy=(Math.abs(g[v])+G[v])/lower;
  const xx=H[3*u+u]+2*H[3*u+k]*dx+H[3*k+k]*dx*dx;
  const yy=H[3*v+v]+2*H[3*v+k]*dy+H[3*k+k]*dy*dy;
  const xy=H[3*u+v]+H[3*u+k]*dy+H[3*v+k]*dx+H[3*k+k]*dx*dy;
  return (Math.max(xx,yy)+xy)/lower;
}

// Display error envelope for a box. For every derivative, sum the
// monomial magnitudes on the entire box. Integrating the Hessian from
// the centre bounds the change of each gradient component. A component
// interval missing zero is a lower bound on the norm of the gradient.
export function boxShape(field:Field){
  const {degree,terms}=field.world;
  const rows=Array.from({length:3},()=>new Float64Array(degree+1).fill(1));
  const src=terms.map(t=>({c:Math.abs(typeof t.coefficient==='number'?t.coefficient:numeric(t.coefficient)),p:t.powers}));
  const eps=Number.EPSILON*(terms.length*4+degree*16+64);
  const H=new Float64Array(9),G=new Float64Array(3),g=[0,0,0];
  // Cubic Hessians are affine. Keep cancellation of opposite terms
  // near a translated feature while retaining the full rounding guard.
  const origin=degree===3?field.hessian(0,0,0):undefined;
  const affine=origin?[field.hessian(1,0,0),field.hessian(0,1,0),field.hessian(0,0,1)]
    .map(row=>row.map((x,i)=>x-origin[i])):undefined;
  return (center:BoxVector,r:BoxVector)=>{
    for(let i=0;i<3;i++){
      const max=Math.abs(center[i])+r[i];
      for(let k=1;k<=degree;k++)rows[i][k]=rows[i][k-1]*max;
    }
    const [X,Y,Z]=rows;
    H.fill(0);G.fill(0);
    let size=0;
    for(const {c,p:[i,j,k]} of src){
      size+=c*X[i]*Y[j]*Z[k];
      if(i)G[0]+=c*i*X[i-1]*Y[j]*Z[k];
      if(j)G[1]+=c*j*X[i]*Y[j-1]*Z[k];
      if(k)G[2]+=c*k*X[i]*Y[j]*Z[k-1];
      if(i>1)H[0]+=c*i*(i-1)*X[i-2]*Y[j]*Z[k];
      if(j>1)H[4]+=c*j*(j-1)*X[i]*Y[j-2]*Z[k];
      if(k>1)H[8]+=c*k*(k-1)*X[i]*Y[j]*Z[k-2];
      if(i&&j)H[1]+=c*i*j*X[i-1]*Y[j-1]*Z[k];
      if(i&&k)H[2]+=c*i*k*X[i-1]*Y[j]*Z[k-1];
      if(j&&k)H[5]+=c*j*k*X[i]*Y[j-1]*Z[k-1];
    }
    H[3]=H[1];H[6]=H[2];H[7]=H[5];
    for(let i=0;i<9;i++){
      if(affine&&origin){
        let at=origin[i],variation=0,scale=Math.abs(origin[i]);
        for(let j=0;j<3;j++){
          at+=affine[j][i]*center[j];
          variation+=Math.abs(affine[j][i])*r[j];
          scale+=Math.abs(origin[i])*(Math.abs(center[j])+r[j]);
        }
        H[i]=Math.min(H[i],Math.abs(at)+variation+eps*(H[i]+scale));
      }
      H[i]*=1+eps;
    }
    const f=field.evaluate(...center,g,true);
    let spread=eps*size+Number.MIN_VALUE*128;
    for(let i=0;i<3;i++){
      const change=H[3*i]*r[0]+H[3*i+1]*r[1]+H[3*i+2]*r[2];
      spread+=r[i]*(Math.abs(g[i])+eps*G[i]+.5*change*(1+eps));
      G[i]=(1+eps)*change+eps*G[i];
    }
    // Scratch arrays survive only until the next box evaluation.
    return {f,spread:spread*(1+eps),g,G,H};
  };
}
