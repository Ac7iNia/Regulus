import {mathLimits,type ExactComplexInput} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {fraction,type Rational as Q} from './polynomial.ts';
import {add,encode,integerRoot,negate,one,scale,selectedInterval,trim,zero,type Poly} from './roots.ts';
import {encodeSelected} from './selected-content.ts';
import {enclose,powerBounds} from './selected-field.ts';
import {interpolationQuotient} from './selected-quotient.ts';
import {echelon} from './trace-quotient.ts';

const sparse=(p:Poly)=>new Map(p.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));

// A conjugate pair computed by quadratic projection shares a single
// positive radical sqrt(D) in an already isolated real field K. Choose
// s in K so S=s²D generates the coefficient algebra. T=sqrt(S)>0 then
// carries both K and the selected sqrt(D)=T/|s| in a single certificate.
function basis(r:Ring,k:CoefficientField,d:Poly){
  const n=k.dimension;
  if(2*n>mathLimits.extendedIsolatedDegreeLimit||k.sign(d)<=0n)return;
  const mul=(a:Poly,b:Poly)=>{
    r.spend(1+a.length*b.length);
    const v=k.mul(a,b);
    if(v.some(oversizedCoefficient))throw new Error('二次扩张的分离元超过位长预算');
    return v;
  };
  for(const s of [[one],[zero,one],[one,one],[negate(one),one]]){
    if(!k.sign(s))continue;
    const square=mul(mul(s,s),d),reduce=echelon(r),powers:Poly[]=[];
    let p=[one];
    for(let j=0;j<n;j++){
      if(reduce(sparse(p),true))break;
      powers.push(p);
      p=mul(p,square);
    }
    if(powers.length!==n)continue;
    function coordinates(v:Poly){
      const row=reduce(sparse(v));
      if(!row)throw new Error('二次扩张的坐标换基失败');
      let rest=v;
      for(const [j,c] of row.entries())if(c[0]){
        r.spend(powers[j].length);
        rest=add(rest,scale(powers[j],negate(c)));
      }
      if(rest.length)throw new Error('二次扩张的坐标回代失败');
      return row;
    }
    const last=coordinates(p);
    if(!last[0]?.[0])continue;
    const modulus=Array<Q>(2*n+1).fill(zero);
    last.forEach((q,j)=>modulus[2*j]=negate(q));
    modulus[2*n]=one;
    const inverse=interpolationQuotient(k.f,[one],s);
    if(add(mul(s,inverse),[negate(one)]).length)continue;
    const rec=k.sign(s)<0n?inverse.map(negate):inverse;
    return {modulus,square,map(a:Poly,b:Poly){
      const out=Array<Q>(2*n).fill(zero);
      coordinates(a).forEach((q,j)=>out[2*j]=q);
      coordinates(mul(b,rec)).forEach((q,j)=>out[2*j+1]=q);
      return trim(out);
    }};
  }
}

function bracket(r:Ring,k:CoefficientField,square:Poly,f:Poly){
  for(const bits of [96n,192n,384n,768n]){
    r.spend(Number(bits)*k.dimension+f.length*f.length);
    const [lo,hi]=enclose(square,powerBounds(k.f,k.interval,bits));
    if(lo<=0n)continue;
    const unit=1n<<bits;
    const a=fraction(integerRoot(lo*unit)-1n,unit),b=fraction(integerRoot(hi*unit)+1n,unit);
    try{
      selectedInterval(f,a,b);
      return 'alg(extended;'+f.map(encode).join(',')+';'+encode(a)+';'+encode(b)+';';
    }catch(error){
      if(!(error instanceof Error)||error.constructor!==Error)throw error;
    }
  }
  throw new Error('二次扩张正根未能隔离');
}

// Only the coordinates produced by complexSlots enter here. Preserve
// the ordinary (non-nested) grammar and the order of all existing slots.
export function quadraticLift(r:Ring,values:ExactComplexInput[]):ExactComplexInput[]{
  const entries=values.flatMap(v=>typeof v==='string'?[v]:[v[0],v[1]]);
  const radicals=new Set(entries.flatMap(s=>[...s.matchAll(/sqrt\(alg\([^()]*\)\)/g)].map(m=>m[0])));
  if(!radicals.size)return values;
  if(radicals.size!==1)throw new Error('复截线含多个独立二次扩张');
  const radical=[...radicals][0],field=new CoefficientField(entries);
  const lift=basis(r,field,field.read(radical.slice(5,-1)));
  if(!lift)throw new Error('复截线的二次扩张未能认证');
  const prefix=bracket(r,field,lift.square,lift.modulus);
  function convert(s:string){
    const rows=field.parse(s.replaceAll(radical,'u'),['u']);
    const pair:Poly[]=[[],[]];
    for(const {powers:[j],value} of rows){
      if(j>1)throw new Error('二次扩张坐标未约化');
      pair[j]=value;
    }
    const p=lift!.map(pair[0],pair[1]);
    const value=p.length<2?encode(p[0]??zero):encodeSelected(prefix,p,true);
    if(value.length>mathLimits.scalar)throw new Error('二次扩张坐标编码过长');
    return value;
  }
  return values.map(v=>typeof v==='string'?convert(v):[convert(v[0]),convert(v[1])]);
}
