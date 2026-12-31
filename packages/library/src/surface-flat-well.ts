import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {unitShell} from './ellipsoid-preview.ts';
import {coefficient,numeric,times,type Rational} from './polynomial.ts';
import {divide,encode,zero} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

type Mesh={vertices:number[];normals:number[];indices:number[];isolated?:DisplayVector3[]};

// For a polynomial even about a translated origin, the penultimate
// coefficient in each axis equals -degree*center times the leading one.
// Recover a candidate from just one row, then verify every translated
// coefficient over Q. A pure power on every axis makes the extremum
// strict even if its Hessian is singular or identically zero.
function centered(e:Equation){
  const shifts:Rational[]=[];
  for(let j=0;j<3;j++){
    const d=Math.max(...e.terms.map(t=>t.powers[j]));
    if(!d||d%2)return;
    const lead=e.terms.find(t=>t.powers[j]===d)!;
    const previous=e.terms.find(t=>t.powers[j]===d-1&&
      [0,1,2].every(k=>k===j||t.powers[k]===lead.powers[k]));
    shifts.push(previous?divide(coefficient(previous.coefficient),
      times(coefficient(lead.coefficient),[-BigInt(d),1n])):zero);
  }
  for(let i=0;i<3;i++){
    if(shifts[i][0])e=shiftAxis(e,i,shifts[i]);
    if(e.terms.length>128||e.terms.some(t=>t.powers[i]%2||t.coefficient.length>512))return;
  }
  return {e,shifts,center:shifts.map(x=>numeric(encode(x))) as [number,number,number]};
}

// Indefinite weighted-homogeneous case. An isolated higher-order node
// has two punctured components when P(u,v)=c*z^d, d even, P a positive
// even form. Every transverse ray then has one positive root at each
// nonzero height. Keep the two links distinct at the common apex.
function doubleTip(e:Equation,center:number[],r:number,n:number):Mesh[]|undefined{
  const field=surfaceGradient(e);
  const terms=e.terms.map(({powers:p,coefficient:c})=>({p,c:numeric(c)}));
  if(!center.every(x=>Math.abs(x)<r)||terms.some(t=>!t.c||!Number.isFinite(t.c)))return;
  for(let k=0;k<3;k++){
    const u=(k+1)%3,v=(k+2)%3;
    const axial=terms.filter(t=>t.p[k]);
    if(axial.length!==1||axial[0].p[u]||axial[0].p[v])continue;
    const {c,p}=axial[0],d=p[k],sign=Math.sign(c),form=terms.filter(t=>!t.p[k]);
    const x=form.find(t=>!t.p[v]),y=form.find(t=>!t.p[u]);
    if(!x||!y)continue;
    const m=x.p[u];
    if(!m||!form.every(t=>t.p[u]+t.p[v]===m&&t.c*sign<0))continue;
    const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
    const count=4*n,rows=m===d?1:n,gradient=[0,0,0];
    for(const side of [-1,1]){
      const height=r-side*center[k],level=Math.abs(c)*height**d;
      // Strictly contain both transverse extents. Partial angular
      // clipping needs a different chart and stays on the grid path.
      if(![x,y].every((t,i)=>Math.abs(center[i?v:u])+(level/Math.abs(t.c))**(1/m)<r))return;
      const rays=Array.from({length:count},(_,j)=>{
        const a=Math.cos(2*Math.PI*j/count),b=Math.sin(2*Math.PI*j/count);
        const value=form.reduce((s,t)=>s+Math.abs(t.c)*a**t.p[u]*b**t.p[v],0);
        const width=(level/value)**(1/m);
        return [a*width,b*width];
      });
      const apex=vertices.length/3;
      vertices.push(...center);
      normals.push(...center.map((_,j)=>j===k?side*sign:0));
      const triangle=(a:number,b:number,c:number)=>{
        if(side*sign>0)indices.push(a,b,c);else indices.push(a,c,b);
      };
      for(let i=1;i<=rows;i++){
        const t=i/rows,scale=t**Math.max(1,d/m),z=side*height*t**Math.max(1,m/d);
        const first=vertices.length/3;
        for(const [a,b] of rays){
          const q:[number,number,number]=[0,0,0];
          q[u]=scale*a;q[v]=scale*b;q[k]=z;
          const value=field.evaluate(...q,gradient,true),length=Math.hypot(...gradient);
          if(!(Math.abs(value)<1e-10*Math.abs(c*z**d)&&gradient[k]*side*sign>0&&Number.isFinite(length)))return;
          for(let j=0;j<3;j++){
            vertices.push(i===rows&&j===k?side*r:center[j]+q[j]);
            normals.push(gradient[j]/length);
          }
        }
        for(let j=0;j<count;j++){
          const a=first+j,b=first+(j+1)%count;
          triangle(i===1?apex:a-count,a,b);
          if(i>1)triangle(a-count,b,b-count);
        }
      }
    }
    return [{vertices,normals,indices}];
  }
}

export function flatWell(e:Equation,r:number,n:number,isolated?:(center:Rational[])=>boolean):Mesh[]|undefined{
  if(e.frame||e.degree<4||e.degree>12||e.degree%2||e.terms.length>96||
    e.terms.some(t=>t.coefficient.length>256)||!(r>0&&Number.isFinite(r)&&Number.isInteger(n)&&n>=8&&n<=96))return;
  let local;
  try{local=centered(e);}catch{return;}
  if(!local||!local.center.every(Number.isFinite))return;
  const {center}=local;
  const axes=new Set<number>(),quadratic=new Set<number>();
  let sign=0,constant=0;
  const pure:{axis:number;degree:number;c:number}[]=[];
  for(const {powers:p,coefficient:a} of local.e.terms){
    const c=numeric(a),d=p[0]+p[1]+p[2];
    if(!c||!Number.isFinite(c))return;
    if(!d){constant=c;continue;}
    if(sign&&c*sign<0)return doubleTip(local.e,center,r,n);
    sign=Math.sign(c);
    const axis=p.indexOf(d);
    if(axis<0||axis>2)continue;
    axes.add(axis);
    if(d===2)quadratic.add(axis);
    pure.push({axis,degree:d,c:Math.abs(c)});
  }
  if(axes.size!==3||quadratic.size===3)return;
  if(constant*sign>0)return [];
  if(!constant)return center.every(x=>Math.abs(x)<=r)&&(!isolated||isolated(local.shifts))?
    [{vertices:[],indices:[],normals:[],isolated:[center]}]:[];
  const radii=[Infinity,Infinity,Infinity],level=Math.abs(constant);
  for(const {axis,degree,c} of pure)radii[axis]=Math.min(radii[axis],(level/c)**(1/degree));
  if(!radii.every((w,i)=>w<r/n&&Math.abs(center[i])+w<r&&w>1e-10*Math.abs(center[i])))return;
  // Along every nonzero ray the signed field increases strictly.
  // Scaling each axis by its pure-power bound guarantees a bracket
  // [0,2] on the unit sphere since max |u_i| >= 1/sqrt(3).
  const f=surfaceGradient(local.e),vertices:number[]=[],normals:number[]=[],g=[0,0,0];
  let valid=true;
  const {indices}=unitShell(n,false,sign,u=>{
    if(!valid)return -1;
    const [x,y,z]=radii.map((a,i)=>a*u[i]);
    let a=0,b=2;
    for(let i=0;i<54;i++){
      const t=(a+b)/2;
      if(sign*f.evaluate(t*x,t*y,t*z)<0)a=t;else b=t;
    }
    const value=f.evaluate(b*x,b*y,b*z,g,true),length=Math.hypot(...g);
    if(!(Math.abs(value)<level*1e-11&&Number.isFinite(length)&&length>0)){
      valid=false;return -1;
    }
    vertices.push(center[0]+b*x,center[1]+b*y,center[2]+b*z);
    for(const t of g)normals.push(t/length);
    return vertices.length/3-1;
  });
  if(!valid)return;
  return [{vertices,normals,indices}];
}
