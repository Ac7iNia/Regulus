import {Ring,changeVariables,coefficient,encode,intersectIdeals,univariate as uni,
  type Polynomial as P,type Rational} from '@projective3d/library';
import {fail,matrix,type Mat,type Z} from './dynamics-linear.ts';

// Polynomial coordinates use the original ordered frame. Input and output
// coefficient matrices have one coordinate per row in descending lex order.
export const variables=(r:Ring)=>r.names.map((_,i)=>r.variable(i));
export const ring=(n:number)=>new Ring(['x','y','z','w'].slice(0,n));
export const rational=(x:Z):Rational=>{
  const s=typeof x==='string'?x:x[1]==='0'?x[0]:'';
  if(!/^-?\d+(\/[1-9]\d*)?$/.test(s)||s.length>2470)fail('多项式复合目前需要预算内的有理系数','unsupported');
  return coefficient(s);
};
export function action(r:Ring,m:Mat,x:P[]){
  return m.map(row=>row.reduce<P>((p,z,i)=>r.sum(p,r.scale(x[i],rational(z))),new Map()));
}
function monomials(n:number,d:number):number[][]{
  if(n===1)return [[d]];
  const result:number[][]=[];
  for(let i=d;i>=0;i--)for(const a of monomials(n-1,d-i))result.push([i,...a]);
  return result;
}
const degree=(p:P)=>p.size?[...p.values()][0].powers.reduce((a,b)=>a+b,0):0;
export const formDegree=(forms:P[])=>Math.max(...forms.map(degree));
export function decode(r:Ring,rows:Mat){
  const n=r.names.length;
  // Matrix literals are limited to 8 by 8. A sparse tuple can express
  // degree-three four-variable maps using four rows and eight columns.
  // The ambiguous 3 by 6 shape keeps the dense planar quadratic convention.
  if((n===4||rows.length!==3)&&rows.length&&rows.every(row=>row.length===2*n)){
    const result=variables(r).map(()=>new Map() as P);
    let d:number|undefined;
    for(const row of rows){
      const powers=row.slice(0,n).map(z=>{
        const [a,b]=rational(z);
        if(b!==1n||a<0n||a>12n)fail('稀疏坐标组的幂次须为 0 至 12 的整数');
        return Number(a);
      });
      const total=powers.reduce((a,b)=>a+b,0);
      if(total<1||total>12||d!==undefined&&d!==total)fail('稀疏坐标组须同次, 次数为 1 至 12');
      d=total;
      result.forEach((f,i)=>r.append(f,powers,rational(row[i+n])));
    }
    return result;
  }
  if(rows.length!==n||rows.some(row=>row.length!==rows[0].length))fail('每行应为一个齐次坐标的系数');
  let powers:number[][]=[];
  for(let d=1;d<=12;d++){
    powers=monomials(n,d);
    if(powers.length>=rows[0].length)break;
  }
  if(powers.length!==rows[0].length)fail('矩阵列数须等于 1 至 12 次的全部同次单项式数');
  return rows.map(row=>{
    const f:P=new Map();
    row.forEach((v,i)=>r.append(f,powers[i],rational(v)));
    return f;
  });
}
export function coefficientMatrix(r:Ring,forms:P[]){
  const d=formDegree(forms);
  if(d>12)fail('齐次系数矩阵超过 12 次','unsupported');
  const keys=monomials(r.names.length,d).map(p=>p.join());
  if(keys.length>8){
    const data=sparse(forms),rows=data.matrix!.entries;
    if(forms.length!==3||rows.length!==3)return data;
    // Reserve 3 x 6 for dense planar quadratics. Include one unused
    // monomial of the same degree with all zero coefficients so that this
    // sparse representation can itself be passed to CremonaPair.
    const unused=keys.find(k=>forms.every(p=>!p.has(k)))!;
    return matrix([...rows,[...unused.split(','),'0','0','0']]);
  }
  return matrix(forms.map(f=>keys.map(k=>encode(f.get(k)?.value??uni.zero))));
}
// Local charts and pullbacks may have different total degrees. Sparse rows
// record the exponents first, then one coefficient for each coordinate.
export function sparse(forms:P[]){
  const terms=new Map<string,number[]>();
  for(const f of forms)for(const [k,v] of f)terms.set(k,v.powers);
  if(!terms.size)fail('坐标组恒为零');
  return matrix([...terms].map(([k,p])=>[...p.map(String),...forms.map(f=>encode(f.get(k)?.value??uni.zero))]));
}
export function identity(r:Ring,forms:P[]){
  const x=variables(r);
  return forms.some(f=>f.size)&&forms.every((f,i)=>!r.sub(r.mul(f,x[0]),r.mul(forms[0],x[i])).size);
}
function exactQuotient(r:Ring,p:P,q:P){
  const {q:[result],r:remainder}=r.divide(p,[q]);
  if(remainder.size)fail('齐次公因子整除核验失败','unsupported');
  return result;
}
// Test on an exact binary slice. A common homogeneous divisor would either
// vanish on the whole slice or restrict to a non-constant binary form. The
// degree check retains a possible root at infinity.
function coprime(r:Ring,forms:P[]){
  const line=r.fork(['s','t']);
  for(const k of [1,3,7]){
    const v=variables(r).map((_,i)=>line.sum(line.scale(line.variable(0),[BigInt(k+i),1n]),
      line.scale(line.variable(1),[BigInt((i+1)**2+k),1n])));
    const parts=changeVariables(r,forms,line,v).map(p=>{
      const poly:uni.Poly=[];
      for(const {powers,value} of p.values()){
        while(poly.length<=powers[0])poly.push(uni.zero);
        poly[powers[0]]=value;
      }
      return poly;
    });
    if(parts.some((p,i)=>p.length===degree(forms[i])+1)&&parts.reduce(uni.common).length===1)return true;
  }
  return false;
}
export function reduce(r:Ring,forms:P[]){
  if(forms.some(f=>!f.size))fail('齐次坐标组缺失分量, 无法双有理');
  const min=r.names.map((_,i)=>Math.min(...forms.map(f=>Math.min(...[...f.values()].map(t=>t.powers[i])))));
  let g=r.term(min);
  const rest=forms.map(f=>exactQuotient(r,f,g));
  if(!coprime(r,rest)){
    // In a UFD (f) intersect (g) is generated by lcm(f,g). Run AG-02's
    // certified elimination only when specialization did not settle it.
    let h=rest[0];
    for(const p of rest.slice(1)){
      if(!degree(h))break;
      const [lcm,...extra]=intersectIdeals(r,[h],[p]);
      if(!lcm||extra.length)fail('共同因子的消元结果未能认证','unsupported');
      h=exactQuotient(r,r.mul(h,p),lcm);
    }
    g=r.mul(g,r.monic(h));
  }
  return {factor:g,forms:forms.map(f=>exactQuotient(r,f,g))};
}
export function jacobian(r:Ring,forms:P[]){
  function det(a:P[][]):P{
    if(a.length===1)return a[0][0];
    return a[0].reduce<P>((p,q,i)=>{
      const term=r.mul(q,det(a.slice(1).map(row=>row.filter((_,j)=>i!==j))));
      return i%2?r.sub(p,term):r.sum(p,term);
    },new Map());
  }
  return det(forms.map(f=>r.names.map((_,i)=>r.derivative(f,i))));
}
