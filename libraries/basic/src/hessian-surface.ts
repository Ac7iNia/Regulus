import type {Equation} from '@projective3d/contracts';
import {coefficient,constructionLimits,encode,plus,times,zero,type Rational} from '@projective3d/library';
import {axes,basis,equation,polynomial,rational,type Form,type FormArithmetic} from './singular-polynomial.ts';
import {integerHessian} from './hessian-integers.ts';

export function hessianSurface(source:Equation,ops:FormArithmetic,limit=12){
  const degree=4*(source.degree-2);
  if(degree<=0)throw new RangeError('Hessian 曲面要求原方程至少三次');
  const ceiling=4*(constructionLimits.maxDegree-2);
  if(!Number.isSafeInteger(limit)||limit<1||limit>ceiling)throw new RangeError('结果次数预算须介于 1 和 '+ceiling+' 之间');
  if(degree>limit)throw new Error('Hessian 行列式总次数超出 '+limit+' 次预算');
  // A missing coordinate gives a zero row regardless of the cost of
  // forming the other minors, including high-degree nonbinary cones.
  if(axes.some(i=>source.terms.every(t=>!t.powers[i])))return equation(new Map(),degree,source.frame);
  const blocks=binaryDeterminant(source,ops);
  if(blocks)return equation(blocks,degree,source.frame);
  const exact=integerHessian(source);
  if(exact)return exact;
  const f=polynomial(source);
  const gradient=basis.map(v=>ops.derivative(f,v));
  const hessian=gradient.map(p=>basis.map(v=>ops.derivative(p,v)));
  return equation(determinant4(hessian,ops),degree,source.frame);
}

// A second-order recurrence of the normalized coefficients c_i =
// b_i/binom(d,i) means the form lies in the span of two d-th powers
// (including their confluent limit). If c_(i+2)=S c_(i+1)-P c_i, the
// binary Hessian is d²(d-1)²(c_0 c_2-c_1²)(y²+Sxy+Px²)^(d-2).
// Verify the recurrence to the last coefficient. Clear denominators
// before the check and use Q H'=(d-2)Q' H to expand H in linear work.
function recurrentBlock(d:number,input:{i:number;c:Rational}[],values:Rational[]){
  if(input.length<5||input.some(t=>t.c[1]!==1n))return false;
  const b=Array<bigint>(d+1).fill(0n);
  for(const {i,c} of input)b[i]=c[0];
  const k=d-2;
  const a=b[0]*BigInt(d*(d-1)*k),h=b[1]*BigInt((d-1)*k),c=b[2]*BigInt(2*k),e=b[3]*6n;
  const delta=a*c-h*h,s=a*e-h*c,p=h*e-c*c;
  if(!delta)return false;
  for(let i=0;i<=k;i++)if(delta*BigInt((i+1)*(i+2))*b[i+2]!==s*BigInt((i+1)*(d-i-1))*b[i+1]-
    p*BigInt((d-i)*(d-i-1))*b[i])return false;
  let previous=0n,current=delta/BigInt(k*k);
  for(let i=0;i<=2*k;i++){
    values[i]=[current,1n];
    const numerator=BigInt(k-i)*s*current+BigInt(2*k-i+1)*p*previous;
    const denominator=delta*BigInt(i+1),next=numerator/denominator;
    if(next*denominator!==numerator)throw new Error('二元 Hessian 递推校验失败');
    previous=current;current=next;
  }
  return true;
}

// In disjoint binary coordinates the determinant is the product of
// two binary Hessians. For B=y^d b(x/y) Euler's identity gives
// det Hess(B)=(d-1)y^(2d-4)[d b b''-(d-1)(b')²]. Pair (i,j) and
// (j,i) before multiplying, and never form the cancelling top powers.
function binaryDeterminant(source:Equation,ops:FormArithmetic){
  const {terms,degree:d}=source;
  if(terms.length<=8||terms.some(t=>t.coefficient.length>1024||!rational.test(t.coefficient)))return;
  const split=[1,2,3].find(k=>terms.every(({powers:p})=>p[0]+p[k]===d||p[0]+p[k]===0));
  if(!split)return;
  const max=1n<<8192n;
  let work=650000;
  function block([a,b]:number[]){
    const input=terms.filter(t=>t.powers[a]+t.powers[b]===d)
      .map(t=>({i:t.powers[a],c:coefficient(t.coefficient)}));
    const values=Array<Rational>(2*d-3).fill(zero);
    if(!recurrentBlock(d,input,values))for(const [k,{i,c}] of input.entries())for(let l=k;l<input.length;l++){
      const {i:j,c:e}=input[l];
      const q=k===l?i*(i-d):d*((i-j)**2-i-j)+2*i*j;
      if(!q)continue;
      if(--work<0)throw new Error('二元 Hessian 展开超出预算');
      const value=plus(values[i+j-2],times(times(c,e),[BigInt(q*(d-1)),1n]));
      if(value[0]<=-max||value[0]>=max||value[1]>=max)throw new Error('二元 Hessian 系数超出预算');
      values[i+j-2]=value;
    }
    const result:Form=new Map();
    values.forEach((c,i)=>{
      if(c[0])ops.accumulate(result,axes.map(k=>k===a?i:k===b?2*d-4-i:0),encode(c));
    });
    return result;
  }
  const left=block([0,split]),right=block(axes.filter(i=>i!==0&&i!==split));
  if(left.size*right.size>4096)throw new Error('Hessian 行列式项数超出预算');
  return ops.multiply(left,right);
}

// Compute each minor once. Subset expansion needs no pivot or division
// in the polynomial ring, even when an entire diagonal vanishes.
export function determinant4(matrix:Form[][],ops:FormArithmetic):Form{
  const minors=new Map<number,Form>();
  function det(row:number,mask:number):Form{
    const cached=minors.get(mask);
    if(cached)return cached;
    const result:Form=new Map();
    let sign='1';
    for(const j of axes)if(mask&(1<<j)){
      const entry=matrix[row][j];
      if(entry.size){
        const term=row===3?entry:ops.multiply(entry,det(row+1,mask^(1<<j)));
        ops.combine(result,term.values(),sign);
      }
      sign=sign==='1'?'-1':'1';
    }
    minors.set(mask,result);
    return result;
  }
  return det(0,15);
}
