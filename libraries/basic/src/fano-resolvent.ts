import {fraction,Ring,univariate as poly} from '@projective3d/library';
import {eliminate} from './fano-quotient.ts';
import {plus,root,times,type Box} from './fano-interval.ts';

export type P=poly.Poly;
export const {zero,one,add,scale,trim,encode}=poly;
export const constant=(n:number):P=>n?[[BigInt(n),1n]]:[];
export const neg=(p:P)=>p.map(poly.negate);
export const sub=(p:P,q:P)=>add(p,neg(q));
export const monomial=(n:number):P=>[...Array(n).fill(zero),one];
export const blocks=(size:number,p:P)=>Array.from({length:Math.ceil(p.length/size)},(_,i)=>trim(p.slice(i*size,(i+1)*size)));
export const flatten=(size:number,p:P[])=>trim(p.flatMap(q=>[...q,...Array(size-q.length).fill(zero)]));
export type Algebra={size:number;x:P;mul:(a:P,b:P)=>P};

export function baseAlgebra(p:P):Algebra{
  return {size:p.length-1,x:monomial(1),mul:(a,b)=>poly.divRem(poly.product(a,b),p).r};
}

// Carry coefficients in the small triangular basis until every line
// restriction has been checked. The final one-generator basis can be dense.
export function extend(base:Algebra,relation:P[]):Algebra{
  const n=base.size,d=relation.length;
  function mul(a:P,b:P):P{
    if(!a.length||!b.length)return [];
    if(a.length===1)return scale(b,a[0]);
    if(b.length===1)return scale(a,b[0]);
    if(a.length<=n&&b.length<=n)return base.mul(a,b);
    const A=blocks(n,a),B=blocks(n,b);
    const out:P[]=Array.from({length:A.length+B.length-1},()=>[]);
    A.forEach((p,i)=>B.forEach((q,j)=>{if(p.length&&q.length)out[i+j]=add(out[i+j],base.mul(p,q));}));
    for(let i=out.length-1;i>=d;i--)if(out[i].length)
      relation.forEach((p,j)=>{if(p.length)out[i-d+j]=add(out[i-d+j],base.mul(out[i],p));});
    return flatten(n,out.slice(0,d));
  }
  return {size:n*d,x:monomial(n),mul};
}

export function inverse(ring:Ring,k:Algebra,a:P){
  if(a.length===1)return [poly.divide(one,a[0])];
  const cols=Array.from({length:k.size},(_,i)=>k.mul(a,monomial(i)));
  const matrix=cols.map((_,i)=>[...cols.map(c=>c[i]??zero),i?zero:one]);
  if(eliminate(ring,matrix,true).rank!==k.size)throw new Error('判别式的坐标分离元退化');
  return trim(matrix.map(row=>row.at(-1)!));
}

// Exact sign at an isolated simple root. Homogeneous interval Horner
// avoids constructing a Sturm chain of dense interpolated coefficients.
export function selectedRoot(f:P,interval:poly.Interval){
  const integers=(p:P)=>{
    const d=p.reduce((d,q)=>d*fraction(q[1],d)[0],1n);
    return {coefficients:p.map(([n,m])=>n*(d/m)),denominator:d};
  };
  const F=integers(f).coefficients;
  let [[l,m],[r,n]]=interval,d=m*n;
  l*=n;r*=m;
  function value(x:bigint){
    let y=0n,h=1n;
    for(let j=F.length-1;j>=0;j--){y=y*x+F[j]*h;h*=d;}
    return y;
  }
  const negative=value(l)<0n;
  return (p:P,scaled=false)=>{
    if(!p.length)return 0n;
    const {coefficients:a,denominator}=integers(p);
    for(let k=0;k<=4096;k++){
      let u=0n,v=0n,h=1n;
      for(let j=a.length-1;j>=0;j--){
        const low=u*(u<0n?r:l),high=v*(v<0n?l:r),c=a[j]*h;
        if(l>=0n){u=low+c;v=high+c;}
        else {
          const other=v*(v<0n?r:l),upper=u*(u<0n?l:r);
          u=(low<other?low:other)+c;v=(high>upper?high:upper)+c;
        }
        h*=d;
      }
      if(scaled){
        const scale=h/d*denominator;
        if(((v-u)<<64n)<scale)return ((u+v)<<63n)/scale;
      }else{
        if(u>0n)return 1n;
        if(v<0n)return -1n;
      }
      if(l===r)return 0n;
      const mid=l+r;
      l*=2n;r*=2n;d*=2n;
      const y=value(mid);
      if(!y){l=mid;r=mid;}
      else if((y<0n)===negative)l=mid;
      else r=mid;
      if(!scaled&&k===64&&poly.rootTest(poly.common(p,f))(interval))return 0n;
    }
    throw new Error('判别式的符号分离超出预算');
  };
}

// Certify a primitive element by inverting its full power matrix. The
// inverse expresses every coefficient and every radical in the SAME root.
export function embeddings(ring:Ring,k:Algebra){
  const n=k.size,powers=[constant(1)];
  for(let i=0;i<n;i++)powers.push(k.mul(powers[i],k.x));
  const rows=powers.slice(0,n).map((_,i)=>[
    ...powers.map(p=>p[i]??zero),...Array.from({length:n},(_,j)=>i===j?one:zero)]);
  const {rank,numerators,denominator}=eliminate(ring,rows,'scaled');
  if(rank!==n)throw new Error('判别式的坐标分离元未能区分所有分支');
  const f=[...numerators.map(row=>fraction(-row[n],denominator)),one];
  const {roots,factors}=poly.decompose(f);
  if(factors.length!==1||factors[0].multiplicity!==1)throw new Error('判别式的分离多项式有重根');
  const cache=new Map<string,P>();
  function project(p:P){
    if(p.length<=1)return p;
    const key=p.map(encode).join(','),known=cache.get(key);
    if(known)return known;
    const d=p.reduce((d,q)=>d*fraction(q[1],d)[0],1n);
    const w=p.map(([a,b])=>a*(d/b));
    const result=trim(numerators.map(row=>fraction(w.reduce((sum,x,i)=>sum+x*row[n+1+i],0n),d*denominator)));
    cache.set(key,result);
    return result;
  }
  return roots.map(({interval})=>{
    const [a,b]=interval;
    const selected=selectedRoot(f,interval);
    const rational=!poly.compare(a,b);
    const prefix='alg(extended;'+f.map(encode).join(',')+';'+encode(a)+';'+encode(b)+';';
    return {
      sign:(p:P)=>Number(selected(project(p))),
      enclose(radicals:P[]){
        const roots:Box[]=[];
        function enclose(p:P){
          return blocks(n,p).reduce<Box>((sum,q,i)=>{
            if(!q.length)return sum;
            const c=selected(project(q),true);
            // The enclosed primitive coefficient has width below one
            // unit. Truncating its midpoint adds less than another unit.
            let y:Box=[c-2n,c+2n];
            roots.forEach((x,j)=>{if(i&(1<<j))y=times(y,x);});
            return plus(sum,y);
          },[0n,0n]);
        }
        for(const p of radicals)roots.push(root(enclose(p)));
        return enclose;
      },
      // Display only. Evaluate coefficient blocks by exact interval Horner
      // before combining radicals. Dense interpolants can lose hundreds
      // of bits if the isolated root is converted to a double first.
      preview(radicals:P[]){
        const roots:number[]=[];
        function approximate(p:P){
          return blocks(n,p).reduce((sum,q,i)=>{
            let y=Number(selected(project(q),true))*2**-64;
            roots.forEach((x,j)=>{if(i&(1<<j))y*=x;});
            return sum+y;
          },0);
        }
        for(const p of radicals)roots.push(Math.sqrt(approximate(p)));
        return approximate;
      },
      encode(radicals:P[]){
        function lift(p:P){
          const projected=blocks(n,p).map(project);
          if(rational)return trim(projected.map(q=>poly.valueAt(q,a)));
          return flatten(n,projected);
        }
        const bases=radicals.map(lift);
        const body=[prefix,...bases.map(q=>q.map(encode).join(',')+';')];
        const symbols:string[]=[];
        function expression(q:P):string{
          if(q.length<=1)return encode(q[0]??zero);
          const terms:string[]=[];
          q.forEach((c,i)=>{
            if(c[0])terms.push([encode(c),...symbols.filter((_,j)=>i&(1<<j))].join('*'));
          });
          return '('+terms.join('+')+')';
        }
        if(rational)for(const q of bases)symbols.push('sqrt('+expression(q)+')');
        return (p:P)=>{
          const q=lift(p);
          if(rational||q.length<=1)return expression(q);
          const count=Math.max(0,Math.ceil(Math.log2(q.length/n)));
          const s=body.slice(0,count+1).join('')+q.map(encode).join(',')+')';
          if(s.length>131072)throw new Error('母线的精确编码超出预算');
          return s;
        };
      }
    };
  });
}
