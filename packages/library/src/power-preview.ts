import type {Equation} from '@projective3d/contracts';
import {pullback} from './common-surface.ts';
import {adaptiveRing,unitShell} from './ellipsoid-preview.ts';
import {checkAxisExtent} from './local-power-form.ts';
import {coefficient,constructionLimits,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {divide,encode,negate,one,zero} from './roots.ts';

export type Projection={axis:number;row:Q[]};
const numberOf=(q:Q)=>numeric(encode(q));
const axes=[0,1,2];

// Look for a translation after which every nonconstant monomial has
// even exponents and the same sign. The coefficient of x^(m-1) for
// each top power x^m determines the only possible translation in x.
// Verify the full expansion over Q before working with doubles.
function centered(e:Equation,free:number[]){
  if(e.degree%2||e.terms.some(({powers:p})=>!p[3]&&free.some(i=>p[i]%2)))return;
  const origin=[zero,zero,zero];
  for(const i of free){
    const top=e.terms.reduce((a,b)=>a.powers[i]>=b.powers[i]?a:b);
    const m=top.powers[i];
    if(!m||m%2)return;
    const next=e.terms.find(({powers:p})=>free.every(k=>p[k]===top.powers[k]-Number(k===i)));
    if(next)origin[i]=divide(negate(coefficient(next.coefficient)),times(coefficient(top.coefficient),[BigInt(m),1n]));
  }
  if(origin.some(q=>q[0])){
    const rows=axes.map(i=>[...axes.map(k=>k===i?one:zero),origin[i]]);
    e=pullback(e,[...rows,[zero,zero,zero,one]]);
  }
  const form=e.terms.filter(t=>t.powers[3]!==e.degree);
  const sign=coefficient(form[0].coefficient)[0]>0n?1:-1;
  if(form.some(({powers:p,coefficient:c})=>free.some(i=>p[i]%2)||(coefficient(c)[0]>0n)!==(sign>0)))return;
  if(free.some(i=>!form.some(({powers:p})=>p[i]+p[3]===e.degree)))return;
  const constant=e.terms.find(t=>t.powers[3]===e.degree);
  const level=constant?negate(coefficient(constant.coefficient)):zero;
  return {origin,form,sign,level};
}

// In scaled coordinates the level along a ray is a strictly increasing
// polynomial in r². Any nonzero term gives an upper bound on its root.
function rayRadius(a:number[]){
  let upper=Infinity,count=0;
  for(let i=1;i<a.length;i++)if(a[i]){
    upper=Math.min(upper,a[i]**(-1/i));count++;
  }
  if(count===1)return Math.sqrt(upper);
  let lower=0;
  for(let i=0;i<47;i++){
    const mid=(upper+lower)/2;
    let sum=0;
    for(let j=a.length-1;j>0;j--)sum=(sum+a[j])*mid;
    if(sum<1)lower=mid;else upper=mid;
  }
  return Math.sqrt(upper);
}

// For a separable shell sum((x_i/a_i)^m_i)=1 the signed powers
// s_i=sign(x_i)*|x_i/a_i|^(m_i/2) lie on a unit sphere, even for
// different m_i. Spread the cube-face lattice in angular coordinates
// on this sphere. A smooth start at the middle of each face tempers
// the inverse power near a zero, where a uniform angle gives long edges.
// Each edge is still indexed once by unitShell, including all cube seams.
export function powerShell(n:number,degree:number[],center:number[],extents:number[],sign:number,withNormals=true){
  const vertices:number[]=[],normals:number[]=[];
  const angle=(t:number)=>{
    const q=Math.abs(t);
    return Math.sign(t)*Math.tan(Math.PI/4*q*(1-(1-q)**3));
  };
  const direction=[0,0,0],normal=[0,0,0];
  function point(u:number[]){
    const max=Math.max(Math.abs(u[0]),Math.abs(u[1]),Math.abs(u[2]));
    // Signed coordinates keep the rim resolved even for very large powers.
    for(let i=0;i<3;i++)direction[i]=angle(u[i]/max);
    const length=Math.hypot(...direction),index=vertices.length/3;
    for(let i=0;i<3;i++){
      const s=direction[i]/length;
      const x=Math.sign(s)*Math.abs(s)**(2/degree[i])*extents[i];
      vertices.push(center[i]+x);
      if(withNormals)normal[i]=s===0?0:degree[i]*s*s/x;
    }
    if(!withNormals)return index;
    const scale=Math.hypot(...normal);
    if(!(scale>0&&Number.isFinite(scale)))throw new Error('法向超出显示精度');
    for(const v of normal)normals.push(sign*v/scale);
    return index;
  }
  return {vertices,normals,...unitShell(2*n,false,sign,point)};
}

export function powerPreview(e:Equation,radius:number,n:number,plane?:Projection,rounded=false){
  // Above the dense Horner budget only the sparse local power chart and
  // the scaled grid sampler are eligible. Never size an array by a user exponent.
  if(e.degree>constructionLimits.maxDegree)return;
  const free=axes.filter(i=>i!==plane?.axis);
  let chart;
  try{chart=centered(e,free);}catch{return;}
  if(!chart)return;
  const {origin,sign,level,form}=chart;
  const vertices:number[]=[],normals:number[]=[];
  if(level[0]*BigInt(sign)<=0n)return {vertices,normals,indices:[]};
  const extents=[Infinity,Infinity,Infinity];
  const terms=form.map(({powers:p,coefficient:c})=>{
    const degree=e.degree-p[3],weight=numberOf(divide(coefficient(c),level));
    for(const i of free)if(p[i]===degree)extents[i]=Math.min(extents[i],weight**(-1/degree));
    return {p,degree,weight};
  });
  if(plane){
    const {axis,row}=plane;
    origin[axis]=free.reduce((s,i)=>plus(s,times(origin[i],row[i])),row[3]);
    extents[axis]=free.reduce((s,i)=>s+Math.abs(numberOf(row[i]))*extents[i],0);
  }
  const center=origin.map(numberOf);
  if(center.some((x,i)=>Math.abs(x)+extents[i]>radius))return;
  checkAxisExtent(e,radius,origin,extents,free,level,form,rounded);
  const minExtent=Math.min(...free.map(i=>extents[i]));
  const precision=32*Number.EPSILON*Math.max(...extents,...center.map(Math.abs));
  // centered() requires a pure power on each free axis. With exactly
  // three terms on a surface these are all the terms.
  if(!plane&&terms.length===3){
    if(!(minExtent>precision))throw new Error('偶次曲面或截线过薄, 超出显示精度');
    const degree=axes.map(i=>terms.find(t=>t.p[i])!.p[i]);
    return powerShell(n,degree,center,extents,sign);
  }
  for(const term of terms)for(const i of free)term.weight*=extents[i]**term.p[i];
  const sums=Array<number>(e.degree/2+1),offset=[0,0,0],grad=[0,0,0],weights:number[]=[];
  const slopes=plane?.row.map(numberOf);
  function point(u:number[]){
    const index=vertices.length/3;
    for(let i=0;i<free.length;i++)offset[free[i]]=u[i];
    sums.fill(0);
    for(let k=0;k<terms.length;k++){
      const {p,degree,weight}=terms[k];
      let value=weight;
      for(const i of free)if(p[i])value*=offset[i]**p[i];
      sums[degree/2]+=value;
      weights[k]=value;
    }
    const r=rayRadius(sums);
    if(!(Number.isFinite(r)&&minExtent*r>precision))
      throw new Error('偶次曲面或截线过薄, 超出显示精度');
    for(const i of free)offset[i]*=r*extents[i];
    if(plane&&slopes)offset[plane.axis]=free.reduce((s,i)=>s+slopes[i]*offset[i],0);
    for(const i of axes)vertices.push(center[i]+offset[i]);
    if(!plane){
      grad.fill(0);
      for(let k=0;k<terms.length;k++){
        const {p,degree}=terms[k],value=weights[k]*r**degree;
        for(const i of axes)if(p[i]&&offset[i])grad[i]+=value*p[i]/offset[i];
      }
      const length=Math.hypot(...grad);
      for(const x of grad)normals.push(sign*x/length);
    }
    return index;
  }
  if(plane)return {vertices,normals,...adaptiveRing(n,Math.max(...extents),vertices,point)};
  return {vertices,normals,...unitShell(2*n,false,sign,point)};
}
