import type {Equation,KernelPort,SampledMap} from '@projective3d/contracts';
import {boxRadius,planeMesh,planeTrace} from './affine-trace.ts';
import {formEquation,formPolynomial,worldEquation} from './common-surface.ts';
import {displayEquation,normalized} from './coordinate-frame.ts';
import {isAlgebraicEquation} from './equations.ts';
import {equationMemo} from './equation-revision.ts';
import {liftTerms,packWeightLift} from './homogenize.ts';
import {leading,oversizedCoefficient} from './ideal.ts';
import {checkedPoint,checkLinearSupport,checkOddSupport,checkSegment} from './support-residual.ts';
import {coefficient,multiply,times,type Polynomial} from './polynomial.ts';
import {powerPreview} from './power-preview.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';

const coordinate=(i:number)=>[0,1,2,3].map(j=>Number(i===j));

// If F=c L^d, the active coordinates are exactly its pure powers.
// The multinomial support size and the identity p_j F[p] =
// (p_i+1) L_j F[p+e_i-e_j] for one pivot L_i=1 characterize every
// coefficient. Verify the recurrence without expanding a dense power.
function linearPower(e:Equation){
  const d=e.degree;
  if(d<13||packWeightLift(e)||e.terms.length!==1&&e.terms.length<=d)return;
  const axes=e.terms.filter(t=>t.powers.includes(d)).map(t=>t.powers.indexOf(d));
  if(!axes.length||axes.length>4)return;
  let count=1;
  for(let j=1;j<axes.length;j++)count=count*(d+j)/j;
  if(count!==e.terms.length||isAlgebraicEquation(e)||e.terms.some(t=>t.coefficient.length>512))return;
  const rows=new Map(e.terms.map(t=>[t.powers.join(),coefficient(t.coefficient)]));
  if(rows.size!==count)return;
  const i=axes[0],top=coordinate(i).map(x=>x*d),lead=rows.get(top.join())!;
  const scale=times(lead,[BigInt(d),1n]);
  const slopes=axes.map(j=>{
    if(j===i)return one;
    const p=top.slice();p[i]--;p[j]++;
    return divide(rows.get(p.join())??zero,scale);
  });
  if(slopes.some(x=>!x[0]))return;
  for(const {powers} of e.terms){
    const j=powers.findIndex((k,a)=>k&&a!==i);
    if(j===-1)continue;
    const k=axes.indexOf(j);
    if(k<0)return;
    const p=powers.slice();p[i]++;p[j]--;
    const prev=rows.get(p.join());
    if(!prev||compare(times(rows.get(powers.join())!,[BigInt(powers[j]),1n]),
      times(times(slopes[k],prev),[BigInt(p[i]),1n]))!==0n)return;
  }
  const terms=axes.map((j,k)=>({powers:coordinate(j),coefficient:encode(lead[0]<0n?negate(slopes[k]):slopes[k])}));
  return worldEquation({degree:1,frame:e.frame,terms});
}
const linearPowers=equationMemo(e=>{
  try{return linearPower(e);}catch{return;}
},x=>x?[x]:[]);
export function powerPlane(e:Equation){
  return e.degree>=13?linearPowers(e,liftTerms(e)):undefined;
}
export function powerPlanePreview(e:Equation,radius:number,n:number,plane?:Equation):SampledMap|undefined{
  const support=powerPlane(e);
  if(!support)return;
  const mesh=plane?planeTrace([plane,support],radius):planeMesh(support,radius,n);
  if(mesh){
    checkLinearSupport(support,mesh.vertices);
    return {...mesh,preserveVertexPrecision:true,coverage:{status:'verified',unresolved:0}};
  }
  throw new Error('显示范围内没有可见的平面片段或截线');
}

// With common sign and even powers every summand has to vanish. A pure
// power forces its coordinate to vanish. Verify that these constraints
// suffice for every remaining mixed term before drawing a single locus.
function coordinateSupport(e:Equation,radius:number,kernel?:KernelPort):SampledMap|undefined{
  const axes=new Set<number>(),negative=e.terms[0].coefficient.startsWith('-');
  const limit=e.frame?4:3;
  let constant=false;
  for(const {powers:p,coefficient:c} of e.terms){
    if(c.startsWith('-')!==negative||!/^[-+]?[1-9]\d*(?:\/[1-9]\d*)?$/.test(c))return;
    const row=p.slice(0,limit);
    if(row.some(x=>x%2))return;
    const i=row.findIndex(Boolean);
    if(i<0)constant=true;
    else if(row.filter(Boolean).length===1)axes.add(i);
  }
  if(constant)throw new Error('当前仿射片内没有实点');
  if(axes.size<2||e.terms.some(t=>!t.powers.some((x,i)=>x&&axes.has(i))))return;
  if(axes.size===4)throw new Error('当前仿射片内没有实点');
  const coverage:SampledMap['coverage']={status:isAlgebraicEquation(e)?'unverified':'verified',unresolved:0};
  const {frame}=displayEquation(e,kernel);
  if(axes.size===2){
    const planes=[...axes].map(i=>worldEquation({degree:1,frame,terms:[{powers:coordinate(i),coefficient:'1'}]}));
    const line=planeTrace(planes,radius);
    if(!line)throw new Error('显示范围内没有可见线段');
    checkSegment({...e,frame},line.vertices);
    return {...line,coverage,preserveVertexPrecision:true};
  }
  const index=[0,1,2,3].find(i=>!axes.has(i))!;
  const p=frame?normalized(frame[index]).slice(0,3):[zero,zero,zero],r=boxRadius(radius);
  if(p.some(x=>compare(x,r)>0n||compare(x,negate(r))<0n))throw new Error('孤立实点位于显示范围外');
  return {vertices:[],indices:[],normals:[],isolated:[checkedPoint({...e,frame},p)],coverage};
}

// Divide by the leading coefficient first, so the root is monic even
// for a non-square or negative scalar. Given its leading monomial T and
// a known prefix H, the next term U is forced by LT(F-H^m)=m*T^(m-1)U.
// A candidate is used only after the entire residual vanishes over Q.
function root(e:Equation){
  if(e.terms.length<3||e.terms.length>128||e.terms.some(t=>t.coefficient.length>256)||
    e.terms.every(t=>t.powers.includes(e.degree))||isAlgebraicEquation(e))return;
  const maxima=[0,1,2,3].map(i=>Math.max(...e.terms.map(t=>t.powers[i])));
  const exponents=[2,3,5,7,11,13].filter(m=>m<e.terms.length&&e.degree%m===0&&maxima.every(x=>x%m===0));
  if(!exponents.length)return;
  const f=formPolynomial(formEquation(formPolynomial(e),true)),top=leading(f).powers;
  let budget=16000;
  for(const m of exponents){
    if(top.some(k=>k%m))continue;
    const powers=top.map(k=>k/m);
    const base:Polynomial=new Map([[powers.join(),{powers,value:one}]]);
    while(base.size<=24){
      let product=base;
      for(let j=1;j<m;j++){
        if((budget-=product.size*base.size)<0)return;
        product=multiply(product,base,e.degree);
      }
      const residual=new Map(f);
      for(const [key,t] of product){
        const value=difference(residual.get(key)?.value??zero,t.value);
        if(!value[0])residual.delete(key);
        else if(oversizedCoefficient(value))return;
        else residual.set(key,{powers:t.powers,value});
      }
      if(!residual.size)return {...formEquation(base),frame:e.frame};
      const row=leading(residual),p=row.powers.map((k,i)=>k-(m-1)*powers[i]);
      if(p.some(k=>k<0)||base.has(p.join()))break;
      base.set(p.join(),{powers:p,value:divide(row.value,[BigInt(m),1n])});
    }
  }
}

export const reducedPowerSupport=equationMemo(e=>{
  try{return root(e);}catch{return;}
},x=>x?[x]:[]);

// Real odd powers are injective. Keep the original high-degree complex
// equation in the construction and render only its real carrier plane.
function oddPlane(e:Equation,radius:number,n:number):SampledMap|undefined{
  if(e.terms.length!==2||e.degree%2===0||e.terms.some(t=>!t.powers.includes(e.degree))||isAlgebraicEquation(e))return;
  const [a,b]=e.terms.map(t=>coefficient(t.coefficient));
  const sign=compare(a,b)===0n?'1':compare(a,negate(b))===0n?'-1':undefined;
  if(!sign)return;
  const terms=e.terms.map((t,j)=>({powers:coordinate(t.powers.indexOf(e.degree)),coefficient:j?sign:'1'}));
  const support=worldEquation({degree:1,frame:e.frame,terms});
  const plane=planeMesh(support,radius,n);
  if(plane){
    checkLinearSupport(support,plane.vertices);
    checkOddSupport(e,sign==='1',plane.vertices);
    return {...plane,preserveVertexPrecision:true,coverage:{status:'verified',unresolved:0}};
  }
}

export function sparseSupport(e:Equation,radius:number,n:number,kernel?:KernelPort):SampledMap|Equation|undefined{
  if(e.terms.length<2||!Number.isInteger(n)||n<2||n>160||!(radius>0&&Number.isFinite(radius)))return;
  const lower=coordinateSupport(e,radius,kernel)??oddPlane(e,radius,n);
  if(lower)return lower;
  const support=reducedPowerSupport(e);
  if(!support||support.degree>=e.degree)return;
  if(support.degree===1){
    const linear=worldEquation(support),plane=planeMesh(linear,radius,n);
    if(plane){
      checkLinearSupport(linear,plane.vertices);
      return {...plane,preserveVertexPrecision:true,coverage:{status:'verified',unresolved:0}};
    }
  }
  if(!support.frame&&support.degree<=12&&support.degree%2===0){
    const mesh=powerPreview(support,radius,n);
    if(mesh?.indices.length)return {...mesh,coverage:{status:'verified',unresolved:0}};
  }
  return support;
}
