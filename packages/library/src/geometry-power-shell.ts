import type {Equation} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {numeric} from './polynomial.ts';

// Experimental chart for a complete, axis-aligned positive even-power
// shell. Dividing by the level and scaling all three axes gives
// X^d + Y² + Z² = 1. Reject partial or noncompact charts here.
export function powerShell(e:Equation,radius:number,n:number,check:()=>void,
  reserve:(cells:number,bytes:number)=>void){
  const d=e.degree;
  if(d<=12||d%2||e.terms.length!==4)return;
  const axis=e.terms.find(t=>t.powers.slice(0,3).includes(d))?.powers.indexOf(d);
  if(axis===undefined)return;
  const j=(axis+1)%3,k=(axis+2)%3;
  const field=e.terms.some(t=>t.coefficient.includes('alg('))?new CoefficientField(e.terms.map(t=>t.coefficient)):undefined;
  const coefficients=[0,0,0,0];
  for(const {powers:p,coefficient} of e.terms){
    const i=p.findIndex((v,a)=>a<3&&v>0);
    if(i>=0&&(p[i]!==(i===axis?d:2)||p[3]!==d-p[i]))return;
    coefficients[i<0?3:i]=numeric(field?field.display(field.read(coefficient)):coefficient);
  }
  const level=-coefficients[3],sign=Math.sign(level);
  const scales=coefficients.slice(0,3).map((c,i)=>c*level>0?(level/c)**(i===axis?1/d:.5):NaN);
  if(!scales.every(s=>s>=1e-8&&s<=radius&&s<=1e8))return;
  const sides=Math.max(12,4*n),cos=Math.cos(Math.PI/sides),sag=Math.sin(Math.PI/sides)**2;
  type Row={angle:number;x:number;r:number};
  const rows:Row[]=[{angle:0,x:1,r:0}];
  // Every triangle point lies between adjacent meridians. The axial
  // interpolation defect is bounded by sup|F''|/8. The angular defect
  // is at most r_max² sin²(pi/sides). The radial gradient component
  // stays above 2 r_min cos(pi/sides) even inside the angular chord.
  function split(a:Row,b:Row,depth:number):boolean{
    check();
    const dx=a.x-b.x,dr=b.r-a.r;
    const loss=d*(d-1)*a.x**(d-2)*dx*dx/8+dr*dr/4+b.r*b.r*sag;
    if(loss*n*n<=Math.hypot(d*b.x**(d-1),2*a.r*cos)){rows.push(b);return true;}
    if(depth>=24||rows.length>=2048)return false;
    const angle=(a.angle+b.angle)/2,x=Math.cos(angle),r=Math.sqrt(-Math.expm1(d*Math.log(x)));
    const m={angle,x,r};
    return split(a,m,depth+1)&&split(m,b,depth+1);
  }
  if(!split(rows[0],{angle:Math.PI/2,x:0,r:1},0))return;
  // Verify the scaled intercepts against the original display equation.
  // Extreme coefficients can overflow or underflow even on a compact shell.
  const factors=scales.map((value,i)=>coefficients[i]*value**(i===axis?d:2)/level);
  if(!factors.every(t=>Math.abs(t-1)<1e-10))return;
  const count=(2*rows.length-3)*sides+2;
  reserve((2*rows.length-2)*sides,8*(6*count+6*(count-2)));
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const emit=(a:number,b:number,c:number)=>sign>0?indices.push(a,b,c):indices.push(a,c,b);
  let previous=0;
  for(let s=0;s<=2*rows.length-2;s++){
    check();
    const north=s<rows.length,{x,r}=rows[north?s:2*rows.length-2-s];
    const start=vertices.length/3;
    const p=[0,0,0],g=[0,0,0];
    p[axis]=(north?x:-x)*scales[axis];
    g[axis]=sign*(north?1:-1)*d*x**(d-1)/scales[axis];
    for(let m=0;m<(r?sides:1);m++){
      const angle=2*Math.PI*m/sides,y=r*Math.cos(angle),z=r*Math.sin(angle);
      p[j]=y*scales[j];p[k]=z*scales[k];
      g[j]=2*sign*y/scales[j];g[k]=2*sign*z/scales[k];
      const length=Math.hypot(...g);
      vertices.push(...p);
      normals.push(g[0]/length,g[1]/length,g[2]/length);
    }
    if(s)for(let m=0;m<sides;m++){
      const next=(m+1)%sides;
      if(s===1)emit(0,start+m,start+next);
      else if(!r)emit(previous+m,start,previous+next);
      else{
        emit(previous+m,start+m,start+next);
        emit(previous+m,start+next,previous+next);
      }
    }
    previous=start;
  }
  // Check actual coordinates after scaling and rounding. In particular a
  // thin shell must not emit a collapsed or inverted fan at a pole.
  for(let i=0;i<indices.length;i+=3){
    if(i%768===0)check();
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2];
    const center=(q:number)=>(vertices[a+q]+vertices[b+q]+vertices[c+q])/(3*scales[q]);
    const x=center(axis),y=center(j),z=center(k);
    const defect=Math.abs(factors[axis]*x**d+factors[j]*y*y+factors[k]*z*z-1);
    if(!(defect*n*n<Math.hypot(d*x**(d-1),2*y,2*z)))return;
    const dx=vertices[b]-vertices[a],dy=vertices[b+1]-vertices[a+1],dz=vertices[b+2]-vertices[a+2];
    const ex=vertices[c]-vertices[a],ey=vertices[c+1]-vertices[a+1],ez=vertices[c+2]-vertices[a+2];
    const nx=dy*ez-dz*ey,ny=dz*ex-dx*ez,nz=dx*ey-dy*ex;
    for(const p of [a,b,c])if(!(nx*normals[p]+ny*normals[p+1]+nz*normals[p+2]>0))return;
  }
  return {vertices,normals,indices};
}
