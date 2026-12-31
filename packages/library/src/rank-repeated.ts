import {times,type Rational as Q} from './polynomial.ts';
import {add,common,divRem,divide,extensionProduct,negate,one,quotient,scale,trim,type Poly} from './roots.ts';

const bound=1n<<4096n;
function check(p:Poly){
  if(p.some(([n,d])=>n>=bound||n<=-bound||d>=bound))throw new Error('重根秩分层的精确系数超出预算');
  return p;
}

// A simple determinant root has corank one by the adjugate identity.
// For the repeated locus, reduce the original pencil in Q[t]/(h), h
// square-free. A candidate pivot not invertible at every root splits h
// into two coprime factors. Each leaf thus proves a common specialization
// rank for ALL its roots, without inferring nullity from multiplicity.
export function regularLevels(rows:bigint[][],det:Poly){
  const n=rows.length,levels=Array<Poly>(n).fill([one]);
  const derivative=det.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
  const repeated=common(det,derivative),radical=common(quotient(det,repeated),[]);
  levels[n-1]=radical;
  let budget=8_000_000;
  function spend(n:number){
    if((budget-=n)<0)throw new Error('重根秩分层的商环消元超出预算');
  }
  function visit(h:Poly):void{
    if(h.length<=1)return;
    function reduce(p:Poly){return p.length<h.length?p:check(divRem(p,h).r);}
    function mul(a:Poly,b:Poly){
      if(!a.length||!b.length)return [];
      spend(a.length*b.length);
      return reduce(check(extensionProduct(a,b)));
    }
    function sub(a:Poly,b:Poly){
      spend(1+a.length+b.length);
      return check(add(a,b.map(negate)));
    }
    function inverse(p:Poly){
      let a=h,b=p,u:Poly=[],v:Poly=[one];
      while(b.length>1){
        const {q,r}=divRem(a,b);
        [a,b]=[b,check(r)];
        [u,v]=[v,sub(u,mul(q,v))];
      }
      if(!b.length)throw new Error('重根秩分层的枢轴未通过可逆性校验');
      const result=check(scale(v,divide(one,b[0])));
      if(sub(mul(result,p),[one]).length)throw new Error('重根秩分层的枢轴乘回失败');
      return result;
    }
    spend(n*n*h.length);
    const a=rows.map(row=>Array.from({length:n},(_,j)=>
      reduce(trim([row[n+j],row[j]].map((z):Q=>[z,1n])))));
    let rank=0;
    for(let j=0;j<n&&rank<n;j++){
      let k=-1;
      for(let i=rank;i<n;i++)if(a[i][j].length&&(k<0||a[i][j].length<a[k][j].length))k=i;
      if(k<0)continue;
      const pivot=a[k],g=common(pivot[j],h);
      if(g.length>1){
        visit(g);visit(quotient(h,g));return;
      }
      [a[k],a[rank]]=[a[rank],a[k]];
      const inv=inverse(pivot[j]);
      for(let c=j+1;c<n;c++)pivot[c]=mul(pivot[c],inv);
      for(let i=rank+1;i<n;i++){
        const row=a[i],factor=row[j];
        if(!factor.length)continue;
        for(let c=j+1;c<n;c++)if(pivot[c].length)row[c]=sub(row[c],mul(factor,pivot[c]));
      }
      rank++;
    }
    if(rank===n)throw new Error('重根秩分层与原行列式不一致');
    for(let i=rank;i<n-1;i++)levels[i]=check(extensionProduct(levels[i],h));
  }
  visit(common(repeated,radical));
  return levels;
}
