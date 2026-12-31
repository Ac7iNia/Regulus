import type {HomogeneousInput} from '@projective3d/contracts';
import {frameMatrix,inverseFrame,rationalScalar} from './coordinate-frame.ts';
import {Ring,oversizedCoefficient} from './ideal.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';

function check(r:Ring,p:P,homogeneous=false){
  r.spend(p.size+1);
  if(p.size>1200)throw new Error('换环项数超出预算');
  let degree:number|undefined;
  for(const [key,{powers,value}] of p){
    if(powers.length!==r.names.length||powers.join()!==key||
      powers.some(n=>!Number.isSafeInteger(n)||n<0))throw new Error('换环多项式与变量序列不匹配');
    const n=powers.reduce((a,b)=>a+b,0);
    if(n>64||oversizedCoefficient(value))throw new Error('换环次数或系数超出预算');
    if(!value[0]||value[1]<=0n)throw new Error('换环系数无效');
    if(homogeneous&&degree!==undefined&&degree!==n)throw new Error('射影换标架需要齐次多项式');
    degree=n;
  }
}

// Simultaneous substitution by variable index. Cache powers only within
// this call and perform every product and sum in the target ring.
export function changeVariables(from:Ring,forms:P[],to:Ring,replacements:P[]):P[]{
  if(replacements.length!==from.names.length)throw new Error('每个源变量都需要一个替换式');
  for(const p of replacements)check(to,p);
  const cache=replacements.map(p=>[to.scalar(),p]);
  const power=(i:number,k:number):P=>{
    const row=cache[i];
    if(row[k])return row[k];
    const half=power(i,Math.floor(k/2)),square=to.mul(half,half);
    row[k]=k%2?to.mul(square,row[1]):square;
    return row[k];
  };
  return forms.map(p=>{
    check(from,p);
    let result:P=new Map();
    for(const {powers,value} of p.values()){
      let term=to.scalar(value);
      for(let i=0;i<powers.length&&term.size;i++){
        if(powers[i])term=to.mul(term,power(i,powers[i]));
      }
      result=to.sum(result,term);
    }
    return result;
  });
}

function validatedInverse(r:Ring,frame:readonly HomogeneousInput[]){
  if(frame.length!==4)throw new Error('标架需要四个有限实点');
  for(const point of frame){
    if(point.length!==4)throw new Error('标架顶点需要四元齐次坐标');
    for(const coordinate of point){
      const text=typeof coordinate==='string'?coordinate:coordinate[0];
      // Bound conversion to BigInt before Gaussian elimination. Both
      // numerator and denominator obey the existing signed 4096-bit cap.
      if(text.length>2470)throw new Error('标架系数超出预算');
      const q=rationalScalar(coordinate);
      if(!q[1])throw new Error('标架坐标分母不能为零');
      if(oversizedCoefficient(q))throw new Error('标架系数超出预算');
    }
  }
  r.spend(4*4*8);
  return inverseFrame(frame);
}

// A frame matrix maps local columns to world columns. To express old
// equations in new variables substitute X_old = M_old^-1 M_new X_new.
export function reframeIdeal(r:Ring,forms:P[],oldFrame?:readonly HomogeneousInput[],
  newFrame?:readonly HomogeneousInput[]):P[]{
  if(r.names.length!==4)throw new Error('射影换标架需要四元多项式环');
  for(const f of forms)check(r,f,true);
  const inverse=oldFrame&&validatedInverse(r,oldFrame);
  const apply=(matrix:Q[][],variables:P[])=>matrix.map(row=>
    row.reduce<P>((p,q,i)=>q[0]?r.sum(p,r.scale(variables[i],q)):p,new Map()));
  let variables=r.names.map((_,i)=>r.variable(i));
  if(newFrame){
    validatedInverse(r,newFrame); // frameMatrix alone does not test rank.
    variables=apply(frameMatrix(newFrame),variables);
  }
  if(inverse)variables=apply(inverse,variables);
  return changeVariables(r,forms,r,variables);
}
