import type {Equation} from '@projective3d/contracts';
import {dd} from './numeric/dd.ts';
import {symmetricEigen3DD} from './numeric/linear-dd.ts';
import {fraction,numeric} from './polynomial.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

type V=[number,number,number];
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const axes=[0,1,2];

// Translate exactly before expanding in the numerical Hessian basis.
// In particular an almost stationary, almost zero sample is not a node.
function translated(e:Equation,p:V){
  if(e.degree>4)return;
  for(let d=1;d<=4096;d++){
    const q=p.map(x=>Math.round(d*x));
    if(!q.every((x,i)=>Number.isSafeInteger(x)&&x/d===p[i]))continue;
    const local=q.reduce((f,x,i)=>shiftAxis(f,i,fraction(BigInt(x),BigInt(d))),e);
    if(local.terms.every(({powers:[i,j,k]})=>i+j+k>=2))return local;
    return;
  }
}

// On |u|,|v| <= R, |w| <= H require Fww > 0 and positive end caps.
// Bound F(u,v,0) above by A u² + D |uv| + B v². Strict negative
// definiteness away from the origin proves there is exactly one simple
// zero on each open half-fibre, even for very elongated tangent cones.
function convexFibres(local:Equation,basis:V[],sign:number,R:number,H:number){
  const terms=new Float64Array(125);
  let magnitude=0;
  for(const {powers,coefficient} of local.terms){
    const c=numeric(coefficient);
    if(!c||!Number.isFinite(c))return false;
    magnitude+=Math.abs(c);
    const q=powers.slice(0,3);
    function expand(d:number,t:number,v:number){
      while(d<3&&!q[d])d++;
      if(d===3){terms[t]+=v;return;}
      q[d]--;
      for(const j of axes)expand(d,t+5**j,v*basis[j][d]);
      q[d]++;
    }
    expand(0,0,c*sign);
  }
  // Account for rotation products, cancellation and summation, including
  // small cross terms left by the numerical eigensystem.
  const guard=magnitude*1e-11+Number.MIN_VALUE*128;
  let A=0,B=0,D=0,curvature=0,cap=0;
  for(let t=0;t<125;t++){
    const i=t%5,j=Math.floor(t/5)%5,k=Math.floor(t/25);
    if(i+j+k<2||i+j+k>local.degree)continue;
    const c=terms[t],a=Math.abs(c)+guard;
    if(!k){
      const b=(i+j===2&&i!==1?c+guard:a)*R**(i+j-2);
      if(j>=2)B+=b;
      else if(j===1)D+=b;
      else A+=b;
    }
    const lower=!i&&!j&&k===2?c-guard:-a;
    if(k>=2)curvature+=k*(k-1)*lower*R**(i+j)*H**(k-2);
    cap+=lower*R**(i+j)*H**k;
  }
  return A<0&&B<0&&4*A*B>D*D&&curvature>0&&cap>0&&Number.isFinite(A+B+D+curvature+cap);
}

export function coneChart(e:Equation,p:V){
  const local=translated(e,p);
  if(!local)return;
  const f=surfaceGradient(local);
  const {values,vectors}=symmetricEigen3DD(f.hessian(0,0,0).map(x=>dd(x)));
  const lambda=values.map(x=>x.hi);
  if(!(lambda[0]<0&&lambda[2]>0&&lambda[1]))return;
  const k=lambda[1]>0?0:2,sign=Math.sign(lambda[k]);
  const column=(i:number)=>axes.map(j=>vectors[3*j+i].hi) as V;
  const axis=column(k),u=column(1);
  const v=axes.map(i=>axis[(i+1)%3]*u[(i+2)%3]-axis[(i+2)%3]*u[(i+1)%3]) as V;
  const project=(a:V):V=>[dot(a,u),dot(a,v),dot(a,axis)];
  const section=(R:number)=>{
    const H=R*1.5;
    if(!convexFibres(local,[u,v,axis],sign,R,H))return;
    return (x:number,y:number,side:number)=>{
      const q:V=[0,0,0],g:V=[0,0,0];
      let a=0,b=H,value=Infinity;
      for(let step=0;step<52;step++){
        const t=(a+b)/2;
        for(const i of axes)q[i]=x*u[i]+y*v[i]+side*t*axis[i];
        value=f.evaluate(...q,g,true);
        if(sign*value<0)a=t;else b=t;
      }
      const size=Math.hypot(...g),residual=Math.abs(value)/size;
      if(!(residual<R*1e-10&&dot(g,axis)*sign*side>size*1e-8))return;
      const position=p.map((c,i)=>c+q[i]) as V,normal=g.map(t=>t/size) as V;
      return {position,normal,residual};
    };
  };
  return {axis,sign,project,section};
}
