import {fraction,gcd,plus,times} from './polynomial.ts';
import {add,compare,divRem,negate,one,selectedInterval,zero,type Interval,type Poly} from './roots.ts';
import {enclose,powerBounds} from './selected-field.ts';
import {joinedGenerators,reciprocalValues} from './selected-join.ts';
import {residueProduct} from './selected-quotient.ts';
import {coordinateAlgebra} from './selected-basis.ts';
import {signAtRoot} from './research-finite.ts';

type Generator={f:Poly;interval:Interval};
function small(p:Poly,bits:bigint){
  const bound=1n<<bits;
  return p.every(([x,d])=>x>-bound&&x<bound&&d<bound);
}

// Reopening many saved powers of one binomial root introduces no
// independent charts. The ordinary verified power join uses the LCM
// of their degrees, bounded here by an existing parent degree.
export function onePowerFamily(fields:Generator[]){
  const n=Math.max(...fields.map(g=>g.f.length-1));
  return fields.every(({f})=>f.length>2&&n%(f.length-1)===0&&f[0][0]&&
    small([f[0]],32n)&&!compare(f[0],fields[0].f[0])&&f.slice(1,-1).every(q=>!q[0]));
}

// For F=H(B), choose B monic with B(0)=0. Its other coefficients
// are uniquely fixed by F and d=deg H, independently of the value
// coordinate. Compare the highest terms of F'=d B' B^(d-1)+...
// via the formal d-th root at infinity. This avoids a new generator
// for every affine or nonlinear expression in the same subfield.
function inner(f:Poly,d:number){
  const n=f.length-1,s=n/d,b:Poly=[one];
  for(let k=1;k<s;k++){
    let q=zero;
    for(let j=1;j<=k;j++)if(f[n-j][0]&&b[k-j][0])
      q=plus(q,times(times(f[n-j],b[k-j]),fraction(BigInt((d+1)*j-d*k),BigInt(d*k))));
    b.push(q);
  }
  return [...b,zero].reverse();
}
// Repeated Euclidean division with constant remainders proves the
// polynomial identity, with no irreducibility assumption or sampling.
function outer(p:Poly,b:Poly){
  const result:Poly=[];
  while(p.length){
    const {q,r}=divRem(p,b);
    if(r.length>1)return;
    result.push(r[0]??zero);
    p=q;
  }
  return result;
}

function imageInterval(g:Generator,b:Poly,f:Poly):Interval{
  if(g.f.length>21){
    // Here B=T^k and B^d=c. Its sign selects the unique real root
    // on that side, and |B| < 1+|c|. No high-degree bisection.
    const radius=plus(one,f[0][0]<0n?negate(f[0]):f[0]);
    return b.length%2===0&&signAtRoot(g.f,g.interval,[zero,one])<0n?
      [negate(radius),zero]:[zero,radius];
  }
  const bits=96n,unit=1n<<bits;
  const [lo,hi]=enclose(b,powerBounds(g.f,g.interval,bits));
  return [fraction(lo-1n,unit),fraction(hi+1n,unit)];
}
function verified(g:Generator,b:Poly,f:Poly,maps:Poly[],bracket?:Interval){
  if(f.length>=g.f.length||!small(f,256n)||maps.some(p=>!small(p,8192n)))return;
  try{
    const interval=selectedInterval(f,...(bracket??imageInterval(g,b,f)));
    // A later expression can also contain the original root. Require
    // recovery of exactly this coordinate without enlarging that chart.
    const back=joinedGenerators([g,{f,interval}]);
    const [x,y]=back.maps;
    if(back.f.length!==g.f.length||!small(x,256n))return;
    const image=x.length===2&&!x[0][0]&&!compare(x[1],one)?b:
      b.reduceRight<Poly>((r,c)=>add(residueProduct(back.f,r,x),[c]),[]);
    if(!add(image,y.map(negate)).length)return {f,interval,maps};
  }catch{/* The checked ambient coordinate remains available. */}
}

// Project all coordinates of the same source together. A request that
// includes the original generator must keep the original power basis.
export function selectedValues(g:Generator,values:Poly[]){
  const n=g.f.length-1;
  if(n<4||!values.some(p=>p.length>=3)||values.some(p=>p.length===2))return;
  const low=small(g.f,32n),binomial=!g.f.slice(1,n).some(q=>q[0]);
  if(!binomial){
    for(const {b,f,maps,bracket} of reciprocalValues(g,values,low&&n<=20)){
      const chart=verified(g,b,f,maps,bracket);
      if(chart)return chart;
    }
    if(n>20)return;
  }
  if(!low)return;
  if(n>20){
    // For T^n=c keep only the powers of T^k that actually occur in
    // the entire group. No power matrix or generator search is needed.
    let k=n;
    for(const p of values)for(let i=1;i<p.length;i++)if(p[i][0]){
      k=Number(gcd(BigInt(k),BigInt(i)));
      if(k===1)return;
    }
    const compress=(p:Poly)=>p.filter((_,i)=>i%k===0);
    return verified(g,[...Array(k).fill(zero),one],compress(g.f),values.map(compress));
  }
  let composite=false,direct:ReturnType<typeof verified>;
  for(let d=2;d*2<=n;d++){
    if(n%d)continue;
    composite=true;
    if(values.some(p=>p.length&&(p.length-1)%(n/d)))continue;
    const b=inner(g.f,d);
    if(!small(b,64n))continue;
    const maps=values.map(p=>outer(p,b));
    if(!maps.every((q):q is Poly=>!!q))continue;
    const f=outer(g.f,b);
    direct=f&&verified(g,b,f,maps);
    if(direct)break;
  }
  // Even a valid composition can hide a smaller, non-compositional
  // image. Keep the first chart if that second proof cannot be made.
  if(!composite||direct&&direct.f.length<=4)return direct;
  try{
    const chart=coordinateAlgebra(g.f,values);
    if(chart&&(!direct||chart.f.length<direct.f.length))
      return verified(g,chart.b,chart.f,chart.maps)??direct;
  }catch{/* The closure budget does not limit arithmetic in the original chart. */}
  return direct;
}
