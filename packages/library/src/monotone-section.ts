import type {Equation} from '@projective3d/contracts';
import {numeric} from './polynomial.ts';

type Point={x:number;y:number;error:number};

// Positive sums of even monomials, with a pure power on each axis.
// Each ray in the positive quadrant crosses the level exactly once.
// The plane must solve for the missing variable. No implicit clipping
// or inference about topology outside the preview box is needed.
export function monotoneSection(world:Equation[],radius:number,n:number,checkpoint?:()=>void){
  let interrupted=false;
  const check=checkpoint&&(()=>{interrupted=true;checkpoint();interrupted=false;});
  try{return section(world,radius,n,check);}
  catch(error){if(interrupted)throw error;return;}
}
function section(world:Equation[],radius:number,n:number,check?:()=>void){
  if(world.length!==2||world.some(e=>e.frame||e.terms.length>80||e.terms.some(t=>t.coefficient.length>128)))return;
  const plane=world.find(f=>f.degree===1);
  if(!plane||world.every(e=>e.degree<=12))return;
  const e=world.find(f=>f!==plane)!;
  const axis=[0,1,2].find(k=>e.terms.every(t=>!t.powers[k]));
  if(axis===undefined)return;
  const i=(axis+1)%3,j=(axis+2)%3;
  const row=[0,0,0,0];
  for(const t of plane.terms)row[t.powers.indexOf(1)]=numeric(t.coefficient);
  if(!row[axis])return;
  const X=-row[i]/row[axis],Y=-row[j]/row[axis],O=-row[3]/row[axis];
  const constant=e.terms.find(t=>t.powers[3]===e.degree);
  if(!constant)return;
  const level=-numeric(constant.coefficient);
  const terms=e.terms.filter(t=>t!==constant).map(t=>({p:t.powers[i],q:t.powers[j],c:numeric(t.coefficient)/level}));
  if(!terms.some(t=>!t.p)||!terms.some(t=>!t.q)||
    terms.some(({p,q,c})=>p%2||q%2||!(c>0&&Number.isFinite(c))))return;
  function evaluate(x:number,y:number){
    let sum=0;
    for(const {p,q,c} of terms)sum+=c*x**p*y**q;
    return sum-1;
  }
  function root(x:number,y:number):Point{
    let lo=0,hi=1;
    if(!(evaluate(x,y)>=0))throw new Error('单调截线超出范围');
    for(let k=0;k<64;k++){
      const mid=(lo+hi)/2;
      if(mid===lo||mid===hi)break;
      if(evaluate(x*mid,y*mid)<0)lo=mid;else hi=mid;
    }
    x*=hi;y*=hi;
    const error=Math.abs(evaluate(x,y));
    if(!(error<1e-10))throw new Error('单调截线回代超限');
    return {x,y,error};
  }
  const a=root(radius,0),b=root(0,radius);
  if(!(Math.abs(O)+Math.abs(X)*a.x+Math.abs(Y)*b.y<=radius))return;
  // Bound the directional second derivative on the whole chord
  // rectangle. Endpoint residual + sup|F''|/8 bounds every chord
  // residual. Lower partials on that rectangle bound the gradient.
  function deviation(a:Point,b:Point){
    const dx=a.x-b.x,dy=b.y-a.y;
    if(dx<0||dy<0)return Infinity;
    let h=0,gx=0,gy=0;
    for(const {p,q,c} of terms){
      if(p)gx+=c*p*b.x**(p-1)*a.y**q;
      if(q)gy+=c*q*b.x**p*a.y**(q-1);
      if(p>=2)h+=c*p*(p-1)*a.x**(p-2)*b.y**q*dx*dx;
      if(q>=2)h+=c*q*(q-1)*a.x**p*b.y**(q-2)*dy*dy;
      if(p&&q)h+=2*c*p*q*a.x**(p-1)*b.y**(q-1)*dx*dy;
    }
    return (Math.max(a.error,b.error)+h/8)/Math.hypot(gx,gy);
  }
  const arc=[a];
  // An absolute world threshold can reduce an entire tiny oval to
  // a handful of chords. Scale by its smaller axial intercept too.
  const tolerance=.04*Math.min(1,a.x,b.y)/(n*n*Math.hypot(1,X,Y));
  function split(x:Point,y:Point,depth:number){
    check?.();
    if(deviation(x,y)<tolerance){arc.push(y);return;}
    if(depth>=24||arc.length>=4096)throw new Error('单调截线细分超限');
    // The upper corner brackets the arc. Bisect the dominant
    // coordinate, using a monotone slice to stay on the same branch.
    const vertical=x.x-y.x>=y.y-x.y;
    const u=(x.x+y.x)/2,v=(x.y+y.y)/2;
    let lo=vertical?x.y:y.x,hi=vertical?y.y:x.x;
    for(let k=0;k<56;k++){
      const t=(lo+hi)/2;
      if(t===lo||t===hi)break;
      if((vertical?evaluate(u,t):evaluate(t,v))<0)lo=t;else hi=t;
    }
    const px=vertical?u:hi,py=vertical?hi:v;
    const mid={x:px,y:py,error:Math.abs(evaluate(px,py))};
    if(!(mid.error<1e-10))throw new Error('单调截线回代超限');
    split(x,mid,depth+1);
    split(mid,y,depth+1);
  }
  split(a,b,0);
  const vertices:number[]=[],indices:number[]=[];
  for(let k=0;k<4;k++)for(let t=0;t<arc.length-1;t++){
    const point=arc[k%2?arc.length-1-t:t];
    const x=k===1||k===2?-point.x:point.x,y=k>=2?-point.y:point.y;
    const offset=vertices.length;
    vertices[offset+i]=x;vertices[offset+j]=y;vertices[offset+axis]=O+X*x+Y*y;
    indices.push(offset/3,offset/3+1);
  }
  indices[indices.length-1]=0;
  return {vertices,indices,normals:[] as number[],parts:[{start:0,count:indices.length}]};
}
