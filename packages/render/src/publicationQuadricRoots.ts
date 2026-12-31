import type {DisplaySphere,DisplaySurface,DisplayVector3} from '@projective3d/contracts';
import type {Parameter} from './publicationDepth.ts';
import {integers,quotient} from './publicationPlanes.ts';

export type Quadric=DisplaySphere|DisplaySurface;
export type Crossing=Parameter&{side:number};
export type Candidate={t:number,error:number,p:DisplayVector3,index:number,side:number};
const sign=(x:bigint)=>x<0n?-1:1;
export function evaluate(c:bigint[],x:bigint,y:bigint,z:bigint,w:bigint){
  return x*(c[0]*x+c[4]*y+c[5]*z+c[6]*w)+y*(c[1]*y+c[7]*z+c[8]*w)+z*(c[2]*z+c[9]*w)+c[3]*w*w;
}
export function crossings(form:bigint[],o:DisplayVector3,d:DisplayVector3){
  const v=integers([...o,...d,1]);
  const [x,y,z,u,r,s,w]=v;
  const a=evaluate(form,u,r,s,0n),c=evaluate(form,x,y,z,w);
  const b=evaluate(form,x+u,y+r,z+s,w)-a-c;
  const roots:Crossing[]=[];
  if(!a){
    if(b)roots.push({n:b<0n?c:-c,d:b<0n?-b:b,side:sign(b)});
  }else{
    const rad=b*b-4n*a*c,n=a<0n?b:-b,den=a<0n?-2n*a:2n*a;
    if(!rad)roots.push({n,d:den,side:0});
    else if(rad>0n)roots.push({n,d:den,rad,k:-1n,side:-sign(a)},{n,d:den,rad,k:1n,side:sign(a)});
  }
  return {roots,v};
}

// Rounding is only needed to draw an unresolved root. Its order is
// always decided on the original integer polynomial, never this estimate.
function sqrtFixed(rad:bigint){
  const x=rad<<160n;
  let r=1n<<BigInt(Math.ceil(x.toString(2).length/2));
  for(;;){
    const next=(r+x/r)>>1n;
    if(next>=r)return r;
    r=next;
  }
}
export function approximate({n,d,k=0n,rad=0n,side}:Crossing,v:bigint[],index:number):Candidate{
  const r=rad?sqrtFixed(rad):0n;
  function coordinate(a:bigint,b:bigint,den:bigint){
    if(!b||!rad)return quotient(a,den);
    // Rationalize opposite signs, including on a distant camera's ray.
    if(a&&sign(a)!==sign(b))return quotient((a*a-b*b*rad)<<80n,den*((a<<80n)-b*r));
    return quotient((a<<80n)+b*r,den<<80n);
  }
  const t=coordinate(n,k,d);
  const axis=(i:number)=>coordinate(v[i]*d+v[3+i]*n,v[3+i]*k,v[6]*d);
  return {t,error:16*Number.EPSILON*Math.abs(t)+16*Number.MIN_VALUE,p:[axis(0),axis(1),axis(2)],index,side};
}

const {abs,max,min,sqrt}=Math;
const guard=32*Number.EPSILON,tiny=64*Number.MIN_VALUE;
function quadratic(c:readonly number[],x:number,y:number,z:number){
  return x*(c[0]*x+c[4]*y+c[5]*z)+y*(c[1]*y+c[7]*z)+z*c[2]*z;
}
function linear(c:readonly number[],x:number,y:number,z:number){
  return c[6]*x+c[8]*y+c[9]*z;
}
function derivative(c:readonly number[],x:number,y:number,z:number,u:number,v:number,w:number){
  return u*(2*c[0]*x+c[4]*y+c[5]*z)+v*(2*c[1]*y+c[4]*x+c[7]*z)+w*(2*c[2]*z+c[5]*x+c[7]*y);
}
export function gradient(s:Quadric,[x,y,z]:DisplayVector3):DisplayVector3{
  if('center' in s)return [x-s.center[0],y-s.center[1],z-s.center[2]];
  const c=s.coefficients;
  return [2*c[0]*x+c[4]*y+c[5]*z+c[6],2*c[1]*y+c[4]*x+c[7]*z+c[8],2*c[2]*z+c[5]*x+c[7]*y+c[9]];
}

// Evaluate around a shifted origin. The shift itself can be any double.
// Propagate bounds for the shifted coordinates, the coefficients of
// a*t^2+b*t+c and the stable q/a,c/q formula. Each coefficient or bound
// uses fewer than 32 operations along a path. Any unresolved sign, root
// index or camera clipping decision defers to the original polynomial.
export function filtered(s:Quadric,m:readonly number[],o:DisplayVector3,d:DisplayVector3,far:number,out:Candidate[]){
  const [u,v,w]=d,U=abs(u),V=abs(v),W=abs(w);
  const sphere='center' in s;
  const ox=sphere?o[0]-s.center[0]:o[0],oy=sphere?o[1]-s.center[1]:o[1],oz=sphere?o[2]-s.center[2]:o[2];
  const length=u*u+v*v+w*w;
  const shift=max(0,-(ox*u+oy*v+oz*w)/length);
  const x=ox+shift*u,y=oy+shift*v,z=oz+shift*w,X=abs(x),Y=abs(y),Z=abs(z);
  const e=8*Number.EPSILON*max(abs(ox),abs(oy),abs(oz),shift*max(U,V,W))+tiny;
  let a:number,b:number,c:number,ea:number,eb:number,ec:number;
  if(sphere){
    const r=s.radius*s.radius;
    a=length;b=2*(x*u+y*v+z*w);c=x*x+y*y+z*z-r;
    ea=guard*length+tiny;
    eb=2*(guard*(X*U+Y*V+Z*W)+e*(U+V+W))+tiny;
    ec=guard*(X*X+Y*Y+Z*Z+r)+e*(2*(X+Y+Z)+3*e)+tiny;
  }else{
    const f=s.coefficients;
    a=quadratic(f,u,v,w);
    b=derivative(f,x,y,z,u,v,w)+linear(f,u,v,w);
    c=quadratic(f,x,y,z)+linear(f,x,y,z)+f[3];
    ea=guard*quadratic(m,U,V,W)+tiny;
    eb=guard*(derivative(m,X,Y,Z,U,V,W)+linear(m,U,V,W))+derivative(m,e,e,e,U,V,W)+tiny;
    ec=guard*(quadratic(m,X,Y,Z)+linear(m,X,Y,Z)+m[3])+derivative(m,X,Y,Z,e,e,e)+linear(m,e,e,e)+quadratic(m,e,e,e)+tiny;
  }
  if(!(abs(a)>ea))return false;
  const disc=b*b-4*a*c;
  const bound=guard*(b*b+4*abs(a*c))+eb*(2*abs(b)+eb)+4*(ea*(abs(c)+ec)+abs(a)*ec)+tiny;
  if(disc < -bound)return true;
  if(!(disc>bound&&Number.isFinite(disc)))return false;
  const h=sqrt(disc),q=-.5*(b+(b>=0?h:-h));
  const eq=(eb+bound/h)/2+guard*abs(q)+tiny;
  if(!(abs(q)>eq))return false;
  const r=q/a,s2=c/q;
  const er=(eq+abs(r)*ea)/(abs(a)-ea)+guard*abs(r)+tiny;
  const es=(ec+abs(s2)*eq)/(abs(q)-eq)+guard*abs(s2)+tiny;
  if(!(abs(r-s2)>er+es&&Number.isFinite(er+es)))return false;
  function take(t0:number,err:number,index:number){
    const t=shift+t0,error=err+guard*abs(t)+tiny;
    if(!(Number.isFinite(t+error)&&abs(t)>error&&abs(t-far)>error))return false;
    if(t>0&&t<far){
      const p:[number,number,number]=[x+t0*u,y+t0*v,z+t0*w];
      if('center' in s)for(let k=0;k<3;k++)p[k]+=s.center[k];
      out.push({p,t,error,index,side:(index?1:-1)*Math.sign(a)});
    }
    return true;
  }
  return take(min(r,s2),r<s2?er:es,0)&&take(max(r,s2),r<s2?es:er,1);
}
