import type {DisplayVector3 as Vec} from '@projective3d/contracts';
import {integers,quotient} from './publicationPlanes.ts';
import {quadricSign} from './surface-accent.ts';

// Complete two squares in the best definite coordinate section. Binary
// display coefficients share an integer scale, so the minors and radius
// sign survive cancellation. No classification leaves the display path.
export function sectionChart(c:readonly number[]){
  if(c.length!==10||!c.every(Number.isFinite))return;
  const [x,y,z,w,xy,xz,xw,yz,yw,zw]=integers(c);
  const m=[[2n*x,xy,xz,xw],[xy,2n*y,yz,yw],[xz,yz,2n*z,zw],[xw,yw,zw,2n*w]];
  let i=0,j=1,D=0n;
  for(let r=0;r<3;r++){
    const s=(r+1)%3,minor=m[r][r]*m[s][s]-m[r][s]**2n;
    if(minor>D){D=minor;i=r;j=s;}
  }
  if(!D){
    // A rank-one spatial part with a parallel linear term describes
    // zero, one or two planes. A tiny nonzero offset is not a square.
    const r=[0,1,2].sort((a,b)=>Math.abs(c[b])-Math.abs(c[a]))[0],a=m[r][r];
    if(!a)return;
    for(let s=0;s<3;s++)for(let t=0;t<4;t++)if(a*m[s][t]!==m[s][r]*m[r][t])return;
    const delta=m[r][3]**2n-a*m[3][3];
    if(delta<0n)return {kind:'empty'} as const;
    const plane=m[r].map(x=>quotient(x,a)),half=Math.sqrt(quotient(delta,a*a));
    if(plane.every(Number.isFinite)&&Number.isFinite(half))return {kind:'planes',plane,half} as const;
    return;
  }
  const k=3-i-j,sign=m[i][i]<0n?-1:1;
  if(sign<0)for(const row of m)for(let h=0;h<4;h++)row[h]=-row[h];
  const a=m[i][i],b=m[i][j],d=m[j][j];
  const X=(s:number)=>b*m[j][s]-d*m[i][s],Y=(s:number)=>b*m[i][s]-a*m[j][s];
  // In local coordinates the centre line is (X(t)/D,Y(t)/D,t).
  // Its residual is (At² + 2Bt + C)/D by the Schur complement.
  const reduced=(r:number,s:number)=>D*m[r][s]+m[i][r]*X(s)+m[j][r]*Y(s);
  const A=reduced(k,k),B=reduced(k,3),C=reduced(3,3),H=B*B-A*C;
  if(A>0n&&H<=0n||!A&&!B&&C>=0n)return {kind:'empty'} as const;
  const p=A?-B:B?-C:0n,q=A||2n*B||1n;
  const vec=(u:number,v:number,t:number):Vec=>{
    const result:[number,number,number]=[0,0,0];
    result[i]=u;result[j]=v;result[k]=t;
    return result;
  };
  const center=vec(quotient(X(3)*q+X(k)*p,D*q),quotient(Y(3)*q+Y(k)*p,D*q),quotient(p,q));
  const axis=vec(quotient(X(k),D),quotient(Y(k),D),1);
  const u=vec(1,0,0),h=Math.sqrt(quotient(a*a,D)),v=vec(-quotient(b,a)*h,h,0);
  const radius=Math.sqrt(Math.abs(A?quotient(H,A*D*a):B?0:quotient(C,D*a)));
  const slope=Math.sqrt(Math.abs(quotient(A||2n*B,D*a)));
  const half=Math.sqrt(Math.abs(A?quotient(H,A*A):0));
  if(![...center,...axis,...v,radius,slope,half].every(Number.isFinite)||!h||
    (A||B)&&!slope||A&&H&&(!radius||!half)||!A&&!B&&!radius)return;
  const kind=A>0n?'ellipsoid':A<0n?H>=0n?'split':'connected':B?'paraboloid':'cylinder';
  return {kind,center,axis,u,v,radius,slope,half,side:B>0n?-1:1,reverse:sign!==quadricSign(c)} as const;
}
