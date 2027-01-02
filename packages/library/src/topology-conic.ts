import {times,type Polynomial,type Rational as Q} from './polynomial.ts';
import {add,negate,one,product,rootTest,scale,valueAt,type Poly} from './roots.ts';
import {evaluator} from './topology-radicals.ts';

const minus=negate(one);
const positive=(p:Poly)=>{
  if(!p.length||p.some(q=>q.some(v=>v.toString(2).length>4096)))return false;
  if(valueAt(p,minus)[0]<=0n||valueAt(p,one)[0]<=0n)return false;
  return p.length===1||!rootTest(p)([minus,one]);
};

// Along a rational conic chart, clear the SAME positive denominator
// W^n in A*s²+B*s+C. A change of chart then multiplies the centered
// coordinate 2*A*s+B by a positive analytic unit, preserving its sign
// and its zero order on both seams.
export function conicQuadratic(p:Polynomial,powers:((k:number)=>Poly)[]){
  const n=Math.max(...Array.from(p.values(),({powers:[,i,j]})=>i+j));
  if(n>9)throw new RangeError('圆锥图判别式超出次数预算');
  const rows:Poly[]=[[],[],[]];
  for(const {powers:[k,i,j],value} of p.values()){
    const term=product(product(powers[0](i),powers[1](j)),powers[2](n-i-j));
    rows[k]=add(rows[k],scale(term,value));
  }
  if(!rows[2][0]?.[0])throw new RangeError('圆锥图首项为零');
  const [C,B,A]=rows[2][0][0]<0n?rows.map(q=>scale(q,minus)):rows;
  if(!positive(A))throw new RangeError('圆锥图首项未证严格同号');
  const h=add(product(B,B),scale(product(A,C),[-4n,1n]));
  if(!h.length)throw new RangeError('圆锥图纤维恒重');
  const a=evaluator(A),b=evaluator(B);
  return {
    h,d:2,
    // With positive leading coefficient, the values at +/-L must
    // lie above zero and the vertex strictly between the two ends.
    // Thus every real fiber is inside (-L,L), including double roots.
    inside(L:Q){
      const derivative=scale(A,times([2n,1n],L));
      const height=add(scale(A,times(L,L)),C);
      return [one,minus].every(s=>positive(add(derivative,scale(B,s)))&&
        positive(add(height,scale(B,times(s,L)))));
    },
    lift(t:Q,x:number){
      const divisor=2*a(t,x);
      if(!(divisor>0&&Number.isFinite(divisor)))throw new RangeError('圆锥图分母超出显示精度');
      return {offset:-b(t,x)/divisor,divisor};
    },
  };
}
