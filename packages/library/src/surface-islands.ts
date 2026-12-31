import type {Equation} from '@projective3d/contracts';
import {recordBox,type GridStats} from './adaptive-grid.ts';
import {unitShell} from './ellipsoid-preview.ts';
import {common,quotient,decompose,encode,zero,type Poly} from './roots.ts';
import {numeric,fraction,coefficient,times} from './polynomial.ts';
import {regularNeighbourhood} from './surface-certificates.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

type V=[number,number,number];
type Field=ReturnType<typeof surfaceGradient>;
type Mesh={vertices:number[];indices:number[];normals:number[]};

// Newton is only a candidate generator. A near stationary value is never
// accepted as a surface point. Require a definite local quadratic form
// and bound the full translated remainder before tracing any rays.
function extremum(field:Field,low:V,high:V){
  const p=low.map((x,i)=>(x+high[i])/2) as V;
  const g:V=[0,0,0];
  const tolerance=64*Number.EPSILON*Math.max(1,...p.map(Math.abs));
  for(let i=0;i<15;i++){
    field.evaluate(...p,g,true);
    const [a,b,c,,d,f,,,h]=field.hessian(...p);
    const aa=d*h-f*f,ab=c*f-b*h,ac=b*f-c*d,bb=a*h-c*c,bc=b*c-a*f,cc=a*d-b*b;
    const det=a*aa+b*ab+c*ac;
    if(!det||!Number.isFinite(det))return;
    const x=(aa*g[0]+ab*g[1]+ac*g[2])/det;
    const y=(ab*g[0]+bb*g[1]+bc*g[2])/det;
    const z=(ac*g[0]+bc*g[1]+cc*g[2])/det;
    p[0]-=x;p[1]-=y;p[2]-=z;
    if(!p.every((v,k)=>low[k]-tolerance<=v&&v<=high[k]+tolerance))return;
    if(Math.max(Math.abs(x),Math.abs(y),Math.abs(z))<=tolerance){
      if(aa>0&&cc>0&&det*a>0)return p;
      return;
    }
  }
}

function localChart(e:Equation,p:V){
  // Move all three origins exactly, even if cancellation in the original
  // field is larger than the depth of the entire well.
  const scale=2**(50-Math.ceil(Math.log2(Math.max(...p.map(Math.abs),1))));
  if(!(scale>=1)||e.terms.some(t=>t.coefficient.length>256))return;
  for(let i=0;i<3;i++){
    p[i]=Math.round(p[i]*scale)/scale;
    if(p[i])e=shiftAxis(e,i,fraction(BigInt(p[i]*scale),BigInt(scale)));
    if(e.terms.length>192||e.terms.some(t=>t.coefficient.length>768))return;
  }
  const field=surfaceGradient(e),value=field.evaluate(0,0,0),depth=Math.abs(value);
  const sign=-Math.sign(value);
  if(!sign||!Number.isFinite(depth))return;
  // With sign*H=L L^T, the displacement A u=sqrt(2*depth) L^-T u
  // reduces the quadratic part to depth*|u|^2 for any shear.
  const [a,b,c,,d,f,,,h]=field.hessian(0,0,0).map(x=>x*sign);
  const l=Math.sqrt(a),j=b/l,k=c/l,m=Math.sqrt(d-j*j),t=(f-j*k)/m,s=Math.sqrt(h-k*k-t*t);
  const w=Math.sqrt(2*depth);
  const A=[[w/l,-j*w/(l*m),(j*t/m-k)*w/(l*s)],[0,w/m,-t*w/(m*s)],[0,0,w/s]];
  const radii=A.map(row=>1.5*Math.hypot(...row)) as V;
  if(!radii.every(x=>x>0&&Number.isFinite(x)))return;
  let bound=0,linear=0,quadratic=0;
  for(const {coefficient,powers:[x,y,z]} of e.terms){
    const degree=x+y+z;
    if(!degree)continue;
    const c=numeric(coefficient);
    if(!c)return;
    const magnitude=Math.abs(c)*radii[0]**x*radii[1]**y*radii[2]**z;
    if(degree===2)quadratic+=magnitude;
    else if(degree===1)linear+=magnitude;
    else bound+=degree*magnitude;
  }
  // For t=|u|<=1.5, the remainder magnitude is at most
  // linear*t/1.5 + bound*(t/1.5)^3/3. Its radial derivative is at
  // most (linear+bound)/1.5. Thus F has opposite signs at .7 and
  // 1.5 and increases strictly between them in signed coordinates.
  const error=quadratic*Number.EPSILON*1024;
  if(!(linear+error<.1*depth&&bound+error<1.5*depth))return;
  return {field,depth,sign,A,radii};
}


// For F=P(x)+[y z] Q(x) [y z]^T, a definite Hessian requires Q
// invertible. Thus a stationary point must be on y=z=0 with P'=0.
// Remove roots common to all entries of Q before testing the interval.
// A translated thin sheet can otherwise spend the entire box budget
// following a stationary plane on which no isolated well is possible.
function axialWells(e:Equation,r:number,visit:(a:V,b:V)=>void){
  if(e.terms.some(t=>t.coefficient.length>256))return false;
  for(let k=0;k<3;k++){
    const u=(k+1)%3,v=(k+2)%3;
    if(!e.terms.every(t=>[0,2].includes(t.powers[u]+t.powers[v])))continue;
    const p:Poly=[],q:Poly[]=[[],[],[]];
    for(const {powers:a,coefficient:c} of e.terms){
      const quadratic=a[u]+a[v],row=quadratic?q[a[u]]:p;
      const j=a[k]-Number(!quadratic);
      if(j<0)continue;
      while(row.length<=j)row.push(zero);
      row[j]=quadratic?coefficient(c):times(coefficient(c),[BigInt(a[k]),1n]);
    }
    if(!p.length)return true;
    const shared=q.reduce(common,p);
    const residual=quotient(p,shared);
    for(const {interval:[a,b]} of decompose(residual).roots){
      const lo:V=[0,0,0],hi:V=[0,0,0];
      lo[k]=numeric(encode(a));hi[k]=numeric(encode(b));
      if(lo[k]<=r&&hi[k]>=-r)visit(lo,hi);
    }
    return true;
  }
  return false;
}

export function recoverIslands(e:Equation,r:number,n:number,mesh:Mesh,stats?:GridStats){
  if(e.frame||e.degree<3||e.degree>12||e.terms.length>96||!(r>0&&Number.isFinite(r))||
    !mesh.indices.length||n<8||n>96||!Number.isInteger(n)||
    ![0,1,2].every(k=>e.terms.some(t=>t.powers[k]>=2)))return;
  const field=surfaceGradient(e),seen:V[]=[];
  const {vertices:v,normals:g,indices:I}=mesh;
  let trials=640;
  function limited(low:V,high:V){
    if(stats){stats.limited=true;recordBox(stats,low,high,'grid-budget');}
  }
  function critical(low:V,high:V){
    if(--trials<0||seen.length>=8)return limited(low,high);
    const p=extremum(field,low,high);
    if(!p||seen.some(q=>p.every((x,j)=>Math.abs(x-q[j])<=128*Number.EPSILON*Math.max(1,Math.abs(x)))))return;
    seen.push(p);
    let chart;
    try{chart=localChart(e,p);}catch{return;}
    if(!chart)return;
    const {radii,field:local,A,sign,depth}=chart;
    if(!p.every((x,j)=>Math.abs(x)+radii[j]<r))return;
    // An existing sample on this component would have to lie in its
    // bounding box. Never add a second copy on top of a seeded mesh.
    for(let i=0;i<v.length;i+=3)if(Math.abs(v[i]-p[0])<=radii[0]&&
      Math.abs(v[i+1]-p[1])<=radii[1]&&Math.abs(v[i+2]-p[2])<=radii[2])return;
    function unresolved(reason:'roundoff'|'grid-budget'){
      if(!stats)return;
      stats.limited=true;
      recordBox(stats,p!.map((x,j)=>x-radii[j]),p!.map((x,j)=>x+radii[j]),reason);
    }
    const m=Math.ceil(n/2);
    if(2*v.length+I.length+72*m*m+12>3_000_000)return unresolved('grid-budget');
    const start=v.length,gradient:V=[0,0,0];
    let valid=true;
    const {indices}=unitShell(n,false,sign,u=>{
      if(!valid)return -1;
      const [x,y,z]=A.map(row=>row[0]*u[0]+row[1]*u[1]+row[2]*u[2]);
      let b=1;
      for(let i=0;i<10;i++){
        const f=local.evaluate(b*x,b*y,b*z,gradient,true);
        const slope=x*gradient[0]+y*gradient[1]+z*gradient[2];
        if(!(sign*slope>0&&Number.isFinite(slope)))break;
        if(Math.abs(f)<1e-12*depth){
          const length=Math.hypot(...gradient);
          v.push(p[0]+b*x,p[1]+b*y,p[2]+b*z);
          g.push(gradient[0]/length,gradient[1]/length,gradient[2]/length);
          return v.length/3-1;
        }
        b-=f/slope;
        if(!(b>.7&&b<1.5))break;
      }
      valid=false;
      return -1;
    });
    const base=start/3;
    for(let i=0;valid&&i<indices.length;i+=3){
      const a=3*(base+indices[i]),b=3*(base+indices[i+1]),c=3*(base+indices[i+2]);
      let dot=0;
      for(let k=0;k<3;k++){
        const d=(k+1)%3,t=(k+2)%3;
        dot+=((v[b+d]-v[a+d])*(v[c+t]-v[a+t])-(v[c+d]-v[a+d])*(v[b+t]-v[a+t]))*g[a+k];
      }
      valid=dot>0&&Number.isFinite(dot);
    }
    if(!valid){v.length=g.length=start;return unresolved('roundoff');}
    for(const i of indices)I.push(base+i);
  }
  try{if(axialWells(e,r,critical))return;}catch{/* Continue the bounded numerical search. */}
  regularNeighbourhood(e,critical,limited)([-r,-r,-r],[r,r,r]);
}
