import {mathLimits,type ExactComplexInput as Coordinate,type IdealSolution} from '@projective3d/contracts';
import {constant,univariate,type Ring} from './ideal.ts';
import {coefficient,PolynomialBudgetError,type Polynomial as P} from './polynomial.ts';
import type {Pair} from './quadratic-values.ts';
import {squareFree} from './research-interval.ts';
import {compare,divide,encode,quadraticIntervals} from './roots.ts';
import {SelectedComplexField as Field} from './selected-complex.ts';
import {positiveRoot} from './selected-field.ts';

type Step={axis:number;center:P;square?:P};
type Real=IdealSolution['roots'][number];
type Point={values:Coordinate[];multiplicity:number;interval:Real['interval']};
type Solver=(r:Ring,basis:P[])=>IdealSolution;
const extended=(s:string)=>s.replace(/\balg\((?!extended;)/g,'alg(extended;');
const cost=(s:Coordinate)=>typeof s==='string'?s.length:s[0].length+s[1].length;
const real=(s:Coordinate)=>typeof s==='string'||s[1]==='0';

// A reducible projection can also supply a conjugate pair whose
// coordinates are rational except for a simple positive radical.
// Reuse that same embedding as the generator in the selected field.
function promote(s:Coordinate):Coordinate{
  if(typeof s==='string')return extended(s);
  if(s.some(v=>v.includes('alg(')))return [extended(s[0]),extended(s[1])];
  const root=/\bsqrt\((\d+(?:\/[1-9]\d*)?)\)/;
  for(const part of s){
    const match=root.exec(part);
    if(!match)continue;
    const [n,d]=coefficient(match[1]);
    const [lo,hi]=quadraticIntervals([-n,0n,d])[1];
    if(!compare(lo,hi))continue;
    const key='alg(extended;'+[-n,0n,d].join()+';'+encode(lo)+';'+encode(hi)+';0,1)';
    return [s[0].replaceAll(match[0],key),s[1].replaceAll(match[0],key)];
  }
  return s;
}

// A monic quadratic gives a free module of rank two, also over a thick
// base. When its discriminant is a unit on the support, every geometric
// fibre splits into two distinct points of the original local length.
// Linear graph rows are isomorphisms. Compute these facts before the
// optional complex lift so its budget cannot alter the certified counts.
function triangular(r:Ring,source:P[],allowBranching:boolean){
  if(source.length!==r.names.length||source.length>6)return;
  const axes=source.map(p=>{
    const used=new Set<number>();
    for(const t of p.values())t.powers.forEach((k,j)=>{if(k)used.add(j);});
    return [...used];
  });
  const start=source.findIndex((p,k)=>axes[k].length===1&&[...p.values()].some(t=>t.powers[axes[k][0]]>(allowBranching?2:6)));
  if(start<0)return;
  const axis=axes[start][0],known=new Set([axis]),linked=new Set([axis]);
  const indices=new Set(source.map((_,i)=>i));
  indices.delete(start);
  const order:{index:number;j:number;n:number}[]=[];
  let coupled=false;
  while(indices.size){
    const size=indices.size;
    for(const index of indices){
      const pending=axes[index].filter(i=>!known.has(i));
      if(pending.length!==1)continue;
      const j=pending[0],terms=[...source[index].values()];
      const n=Math.max(...terms.map(t=>t.powers[j]));
      if(n>2||!terms.some(t=>t.powers[j]===n&&t.powers.every((k,i)=>i===j||!k)))continue;
      if(terms.some(t=>t.powers[j]===n&&t.powers.some((k,i)=>i!==j&&k)))continue;
      if(axes[index].some(i=>linked.has(i))){
        linked.add(j);
        if(n===2)coupled=true;
      }
      order.push({index,j,n});
      known.add(j);
      indices.delete(index);
    }
    if(size===indices.size)return;
  }
  if(!coupled)return;
  const f=univariate(source[start],axis),sf=squareFree(f);
  const rank=2**order.filter(s=>s.n===2).length,count=rank*(sf.length-1);
  if(count>128)return;
  const base=r.fork([r.names[axis]],'lex');
  const polynomial=base.monic(f.reduce((p,c,k)=>base.sum(p,base.term([k],c)),new Map() as P));
  const support:P=new Map();
  sf.forEach((q,k)=>r.append(support,r.names.map((_,i)=>i===axis?k:0),q));
  const reduced=[support],steps:Step[]=[];
  for(const {index,j,n} of order){
    const parts=[new Map() as P,new Map() as P,new Map() as P];
    for(const t of source[index].values()){
      const powers=t.powers.slice(),k=powers[j];
      powers[j]=0;
      r.append(parts[k],powers,t.value);
    }
    const leading=r.leading(parts[n]).value;
    const a=r.scale(parts[0],divide([-1n,1n],leading));
    if(n===1)steps.push({axis:j,center:a});
    else{
      const center=r.scale(parts[1],divide([-1n,2n],leading)),square=r.sum(a,r.mul(center,center));
      // An independently solved quotient already gives the support
      // count. In that case handle ramification separately at each
      // point instead of demanding a unit discriminant everywhere.
      if(!allowBranching&&(!square.size||!constant(square)&&!r.basis([...reduced,square]).some(p=>p.size&&constant(p))))return;
      steps.push({axis:j,center,square});
    }
    reduced.push(source[index]);
  }
  // A late lift contributes coordinates only. Its caller keeps the
  // certified basis. Recomputing it in lex order can turn a pair of
  // quadratic fibres over degree 32 into a degree 128 polynomial.
  const basis=allowBranching?[]:r.basis(source).map(p=>r.print(p));
  const radicalBasis=allowBranching?undefined:f.length===sf.length?basis:r.basis(reduced).map(p=>r.print(p));
  return {axis,base,polynomial,steps,count:allowBranching?undefined:count,degree:rank*(f.length-1),basis,radicalBasis};
}

function evaluator(r:Ring,f:Field,values:Coordinate[]){
  const powers=values.map(v=>new Map<number,Pair>([[1,f.read(v)]]));
  function product(a:Pair,b:Pair){
    r.spend(1+f.dimension);
    return f.mul(a,b);
  }
  function power(i:number,n:number):Pair{
    const cache=powers[i],known=cache.get(n);
    if(known)return known;
    const half=power(i,n>>1),square=product(half,half);
    const result=n%2?product(square,power(i,1)):square;
    cache.set(n,result);
    return result;
  }
  return (p:P)=>{
    let result=f.read('0');
    for(const {powers,value} of p.values()){
      let term=f.read(encode(value));
      powers.forEach((k,i)=>{if(k)term=product(term,power(i,k));});
      result=f.add(result,term);
    }
    return result;
  };
}

function compact(f:Field,v:Pair):Coordinate{
  const [a,b]=f.encode(v);
  return b==='0'?a:[a,b];
}

// For a positive norm n, n^(2k+1)=a^2 with positive rational a
// proves sqrt(n)=n^(k+1)/a. Sparse power fibres often have this form.
// Failure to find the identity only costs a bounded number of products.
function modulus(r:Ring,f:Field,n:Pair){
  const [v]=n;
  if(v.length>1&&f.dimension<=64&&v.filter(([x])=>x).length<=6&&
      v.every(([x,d])=>x>-(1n<<128n)&&x<1n<<128n&&d<1n<<128n)){
    const square=f.mul(n,n);
    let odd=n,half=n;
    for(let k=1;k<=7;k++){
      r.spend(2*f.dimension);
      odd=f.mul(odd,square);
      half=f.mul(half,n);
      if(odd[0].length!==1||odd[0][0][0]<=0n)continue;
      const a=positiveRoot(odd[0][0]);
      if(!a)break;
      const root=f.div(half,f.read(encode(a)));
      if(f.realSign(root)>0n&&f.zero(f.sub(f.mul(root,root),n)))return f.encode(root)[0];
    }
  }
  return 'sqrt('+f.encode(n)[0]+')';
}

// If q=a+ib and b!=0, set u=sqrt((|q|+a)/2)>0. The other
// component is b/(2u), not a third independent square root.
// Reopen the selected embedding with these positive layers and verify
// the square and both signs exactly before descending the next fibre.
function liftStep(r:Ring,values:Coordinate[],step:Step){
  const f=new Field(values),at=evaluator(r,f,values),center=at(step.center);
  if(!step.square)return [compact(f,center)];
  const d=at(step.square),[a,b]=f.encode(d);
  let radical:Coordinate;
  if(b==='0'){
    const sign=f.realSign(d);
    if(!sign)return [compact(f,center)];
    radical=sign>0n?'sqrt('+a+')':['0','sqrt('+f.encode(f.sub(f.read('0'),d))[0]+')'];
  }else{
    const magnitude=modulus(r,f,f.mul(d,f.conjugate(d)));
    radical='sqrt(1/2*(('+magnitude+')+('+a+')))';
  }
  // Encoded coordinates can use a proper factor of the initial
  // generator. Evaluate the row again in the enlarged embedding
  // instead of assuming that its generator key is unchanged.
  const g=new Field([...values,radical]),u=g.read(radical),evaluate=evaluator(r,g,values);
  const q=evaluate(step.square),m=evaluate(step.center);
  const t=b==='0'?u:g.add(u,g.div(g.sub(q,g.conjugate(q)),g.mul(g.read('4'),u)));
  r.spend(8*g.dimension);
  if(g.zero(t)||!g.zero(g.sub(g.mul(t,t),q)))throw new Error('复平方根回代失败');
  return [compact(g,g.sub(m,t)),compact(g,g.add(m,t))];
}

function extract(r:Ring,source:P[],solve:Solver,plan:NonNullable<ReturnType<typeof triangular>>):IdealSolution|undefined{
  const {axis,base,polynomial,steps,count,degree,basis,radicalBasis}=plan;
  const main=solve(base,[polynomial]);
  if(main.status!=='finite'||!main.supportDegree||main.roots.some(p=>p.exact?.length!==1||!p.exact[0]))return;
  const roots:Real[]=[],complexRoots:NonNullable<IdealSolution['complexRoots']>=[];
  const pending:{point:Point;step:number}[]=[];
  let bytes=0;
  function visit(point:Point,k:number,nonreal:boolean){
    const {values,multiplicity,interval}=point;
    if(k<steps.length){
      const step=steps[k];
      const fibre=liftStep(r,values,step);
      // A monic quadratic gives a free module of rank two over
      // the local base. At a double root both lengths stay together.
      const weight=step.square&&fibre.length===1?2:1;
      for(const x of fibre){
        const next={...point,multiplicity:multiplicity*weight,values:values.slice()};
        next.values[step.axis]=x;
        if(!nonreal&&!real(x))pending.push({point:next,step:k+1});
        else visit(next,k+1,nonreal);
      }
      return;
    }
    bytes+=values.reduce((s,z)=>s+cost(z),0);
    if(bytes>mathLimits.requestBytes)throw new Error('三角回代坐标超过长度预算');
    // Reparse exactly what is published. A product of separately
    // admissible blocks is not necessarily an admissible common field.
    const field=new Field(values),at=evaluator(r,field,values);
    if(!source.every(row=>field.zero(at(row))))throw new Error('三角纤维未通过原式回代');
    if(nonreal)complexRoots.push({coordinates:values,multiplicity});
    else{
      let approximation:number[]|null=null;
      try{approximation=values.map(x=>field.realDisplay(field.read(x)));}catch{/* Exact point only. */}
      roots.push({exact:values.map(x=>typeof x==='string'?x:x[0]),multiplicity,interval,approximation});
    }
  }
  function seed(value:Coordinate,multiplicity:number,interval:Real['interval'],nonreal:boolean){
    const values=Array<Coordinate>(r.names.length).fill('0');
    values[axis]=promote(value);
    visit({values,multiplicity,interval},0,nonreal);
  }
  for(const p of main.roots)seed(p.exact![0],p.multiplicity,p.interval,false);
  const nonReal=degree-roots.reduce((n,p)=>n+p.multiplicity,0);
  const result:IdealSolution={status:'finite',degree,supportDegree:count,basis,radicalBasis,roots,nonReal};
  if(main.nonRealReason)return {...result,nonRealReason:main.nonRealReason};
  if(!main.complexRoots&&main.nonReal)return;
  try{
    for(const {point,step} of pending)visit(point,step,true);
    for(const p of main.complexRoots??[])seed(p.coordinates[0],p.multiplicity,['0','0'],true);
    const supportDegree=complexRoots.length+roots.length;
    if(count!==undefined&&supportDegree!==count||complexRoots.reduce((n,p)=>n+p.multiplicity,0)!==nonReal)
      throw new Error('二次纤维支撑个数或长度不符');
    return {...result,supportDegree,complexRoots};
  }catch(error){
    if(!(error instanceof Error)||error.constructor!==Error)throw error;
    return {...result,nonRealReason:'非实根的二次纤维提升未完成, '+error.message};
  }
}

export function complexFibres(r:Ring,source:P[],solve:Solver,allowBranching=false){
  try{
    // After the quotient is certified, a late recovery can spend part
    // of the coordinate reserve while leaving half for assembly.
    return r.optional(allowBranching?mathLimits.requestBytes/128:100000,()=>{
      const plan=triangular(r,source,allowBranching);
      if(plan)return extract(r,source,solve,plan);
    });
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&(!(error instanceof Error)||error.constructor!==Error))throw error;
    // An unavailable optional decomposition must not preclude the
    // existing primitive-element or quotient-based solver.
  }
}
