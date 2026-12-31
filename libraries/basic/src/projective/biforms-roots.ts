import type {ExactComplexInput,GeometryValue as Value,KernelPort,MatrixValue} from '@projective3d/contracts';
import {compute,encode,plus,times,univariate as U} from '@projective3d/library';
import {Limited,div,factors,matrix,mul,neg,parameter,scalar,sub,type Poly} from './biforms-field.ts';
import {field,singularRoots} from './quartics-field.ts';

const zero=(z:ExactComplexInput)=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';

// A nonsplit quadratic still has exact parameter columns when its two
// radicals fit the kernel's supported field. Compute both and verify
// the original quadratic a+b*t+c*t² in that field before exposing either.
function quadratic([a,b,c]:Poly,kernel:KernelPort){
  const center=div(neg(b),mul(scalar(2),c));
  const [x,y]=sub(mul(center,center),div(a,c));
  let re:string,im:string;
  if(!y[0]){
    re=x[0]>0n?'sqrt('+encode(x)+')':'0';
    im=x[0]<0n?'sqrt('+encode(U.negate(x))+')':'0';
  }else{
    const modulus='sqrt('+encode(plus(times(x,x),times(y,y)))+')';
    re='sqrt(('+modulus+'+('+encode(x)+'))/2)';
    im=(y[0]<0n?'-':'')+'sqrt(('+modulus+'-('+encode(x)+'))/2)';
  }
  const op=(tool:string,...matrices:MatrixValue[])=>
    (compute(kernel,{protocolVersion:1,op:'construct',tool,matrices}) as Value).matrix!;
  const values=['+','-'].map(sign=>[
    '('+encode(center[0])+')'+sign+'('+re+')',
    '('+encode(center[1])+')'+sign+'('+im+')',
  ] as const);
  const row=op('Matrix',{entries:[values],dimension:0});
  const q=matrix([[a,b,c]]).matrix!;
  return row.entries[0].map(t=>{
    const square=op('MatrixMultiply',{entries:[[t]],dimension:0},{entries:[[t]],dimension:0}).entries[0][0];
    const check=op('MatrixMultiply',q,{entries:[['1'],[t],[square]],dimension:0});
    if(!zero(check.entries[0][0]))throw new Limited('二次根未通过原式回代');
    return {kind:'matrix',points:[],matrix:{dimension:0,entries:[[t],[['1','0']]]}} as Value;
  });
}

// The singular pencil helper represents an affine root by [1:t].
// Our ascending coefficients instead use [t:1]. Factors passed here
// are square-free and have no root at infinity. Check each embedding
// against the entire specialized polynomial in the kernel.
function algebraic(q:Poly,p:Poly,kernel:KernelPort):Value[]{
  const d=q.at(-1)!;
  const coefficients=q.map(a=>{
    const [r,i]=div(a,d);
    if(i[0])throw new Limited('高次纤维的无重因子需要射影有理系数');
    return encode(r);
  });
  const roots=singularRoots(coefficients),o=field(kernel);
  if(roots.length!==q.length-1)throw new Limited('纤维根数与无重因子次数不符');
  const row=matrix([p]).matrix!.entries[0];
  return roots.map(({s,t,m})=>{
    if(s!=='1'||m!==1)throw new Limited('无重因子出现无穷根或重根');
    const x:ExactComplexInput=typeof t==='string'?[t,'0']:t;
    const v=row.reduceRight((a,c)=>o.lin(a,[x],'1',[c])[0],'0' as ExactComplexInput);
    if(!zero(v))throw new Limited('代数根未通过原纤维回代');
    return {kind:'matrix',points:[],matrix:{dimension:0,entries:[[x],[['1','0']]]}};
  });
}

export function rootColumns(p:Poly,kernel:KernelPort,explicit=false):Value[]{
  const cache=new Map<Poly,Value[]>();
  return factors(p).flatMap(q=>{
    if(q.length===2)return [matrix(parameter([neg(q[0]),q[1]]).map(x=>[x]))];
    if(q.length===3)return quadratic(q,kernel);
    if(explicit){
      if(!cache.has(q))cache.set(q,algebraic(q,p,kernel));
      return cache.get(q)!;
    }
    throw new Limited('部分根超出当前精确数域, 可查看齐次系数及重数分解');
  });
}
