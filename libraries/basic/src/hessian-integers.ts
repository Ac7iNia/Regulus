import type {Equation} from '@projective3d/contracts';
import {constructionLimits} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';
import {clearDenominators,rationalText} from './polar-integers.ts';

type IntegerForm={keys:number[];values:bigint[]};
type Product={left:IntegerForm;right:IntegerForm;sign:number};
const empty=():IntegerForm=>({keys:[],values:[]});
const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];

// Wedge two rows before superposing their monomials. A source term
// contributes c p_i (p-e_i) to row i. The six minors of each row
// pair therefore share a single scalar product and a single key.
function wedgeMinors(source:Equation,values:bigint[],keys:number[],low:number[],high:number[],
  volume:number,spend:(n:number)=>void){
  if(volume>65536||new Set(keys).size!==keys.length)return;
  const terms=source.terms;
  const rows=axes.map(i=>{
    let peak=0;
    const data:number[]=[];
    for(let t=0;t<keys.length;t++){
      const p=terms[t].powers;
      if(!p[i])continue;
      const v=Number(values[t])*p[i];
      peak=Math.max(peak,Math.abs(v));
      data.push(keys[t],v,p[0]-Number(i===0),p[1]-Number(i===1),p[2]-Number(i===2),p[3]-Number(i===3));
    }
    return {peak,data};
  });
  // Bound each 2 by 2 determinant on the exponent box. For an output
  // key, the exponent of either input uniquely determines the other.
  const lo=(i:number,k:number)=>Math.max(0,low[k]-Number(k===i));
  const hi=(i:number,k:number)=>Math.max(0,high[k]-Number(k===i));
  let work=0;
  for(const i of [0,2]){
    const j=i+1,a=rows[i],b=rows[j];
    let bound=1;
    for(const [k,l] of pairs)bound=Math.max(bound,
      hi(i,k)*hi(j,l)-lo(i,l)*lo(j,k),hi(i,l)*hi(j,k)-lo(i,k)*lo(j,l));
    if(!Number.isSafeInteger(a.peak*b.peak*bound*(Math.min(a.data.length,b.data.length)/6)))return;
    work+=a.data.length/6*b.data.length;
  }
  if(work>constructionLimits.maxProducts/2)return;
  spend(work);
  const sums=new Float64Array(6*volume),used=new Uint8Array(volume);
  function wedge(i:number){
    const a=rows[i].data,b=rows[i+1].data;
    const touched:number[]=[];
    for(let u=0;u<a.length;u+=6)for(let v=0;v<b.length;v+=6){
      const key=a[u]+b[v],t=key*6,z=a[u+1]*b[v+1];
      if(!used[key]){used[key]=1;touched.push(key);}
      sums[t]+=z*(a[u+2]*b[v+3]-a[u+3]*b[v+2]);
      sums[t+1]+=z*(a[u+2]*b[v+4]-a[u+4]*b[v+2]);
      sums[t+2]+=z*(a[u+2]*b[v+5]-a[u+5]*b[v+2]);
      sums[t+3]+=z*(a[u+3]*b[v+4]-a[u+4]*b[v+3]);
      sums[t+4]+=z*(a[u+3]*b[v+5]-a[u+5]*b[v+3]);
      sums[t+5]+=z*(a[u+4]*b[v+5]-a[u+5]*b[v+4]);
    }
    const out=pairs.map(empty);
    for(const key of touched){
      used[key]=0;
      for(let j=0;j<6;j++){
        const t=key*6+j;
        if(!sums[t])continue;
        out[j].keys.push(key);
        out[j].values.push(BigInt(sums[t]));
        sums[t]=0;
      }
    }
    return out;
  }
  const left=wedge(0),right=wedge(2);
  return left.map((entry,k)=>({left:entry,right:right[5-k],sign:k===1||k===4?-1:1}));
}

// Keys are additive under multiplication. Use a compact array for a
// small rectangular support, otherwise only visit occupied exponents.
// Both layouts use exact integer products, including during cancellation.
function convolution(volume:number,bits:number){
  let remaining=constructionLimits.maxProducts;
  const cost=Math.max(1,Math.ceil((bits+20)/128));
  const dense=volume<=65536?Array<bigint|undefined>(volume):undefined;
  const sparse=new Map<number,bigint>();
  const touched:number[]=[];
  function spend(n:number){
    remaining-=n*cost;
    if(remaining<0)throw new Error('Hessian 行列式展开超出预算');
  }
  function add(a:IntegerForm,b:IntegerForm,sign:number){
    if(!a.keys.length||!b.keys.length)return;
    spend(a.keys.length*b.keys.length);
    for(let i=0;i<a.keys.length;i++){
      const x=a.keys[i],v=sign>0?a.values[i]:-a.values[i];
      if(dense){
        for(let j=0;j<b.keys.length;j++){
          const key=x+b.keys[j],old=dense[key];
          if(old===undefined){touched.push(key);dense[key]=v*b.values[j];}
          else dense[key]=old+v*b.values[j];
        }
      }else{
        for(let j=0;j<b.keys.length;j++){
          const key=x+b.keys[j];
          sparse.set(key,(sparse.get(key)??0n)+v*b.values[j]);
        }
        if(sparse.size>65536)throw new Error('Hessian 行列式中间项数超出预算');
      }
    }
  }
  function take():IntegerForm{
    const result=empty();
    if(dense){
      for(const k of touched){
        const value=dense[k];
        if(value){result.keys.push(k);result.values.push(value);}
        dense[k]=undefined;
      }
      touched.length=0;
    }else{
      for(const [k,v] of sparse)if(v){result.keys.push(k);result.values.push(v);}
      sparse.clear();
    }
    return result;
  }
  return {add,take,spend};
}

// A coefficient of a minor is at most one value per key. For any
// output exponent there can be at most min(|A|,|B|) contributing
// pairs from A*B. Splitting into 20-bit limbs gives at most three
// products per limb and pair. Requiring fewer than 8192 contributions
// bounds EVERY partial sum strictly below 2^53, even with signed input.
// Outside this range use the unbounded integer convolution above.
function packedProducts(volume:number,products:Product[],spend:(n:number)=>void){
  if(volume>65536)return;
  let work=0,pairs=0;
  for(const {left,right} of products){
    work+=left.keys.length*right.keys.length;
    pairs+=Math.min(left.keys.length,right.keys.length);
  }
  if(work<4096||pairs*3>=8192)return;
  const base=2**20,mask=base-1;
  let wide=false;
  for(const {left,right} of products)for(const f of [left,right])for(const v of f.values){
    const n=Number(v);
    if(!Number.isSafeInteger(n))return;
    if(Math.abs(n)>=base*base)wide=true;
  }
  spend(work);
  const width=wide?5:3;
  const out=new Float64Array(volume*width);
  for(const {left,right,sign} of products){
    const n=right.keys.length,limbs=new Int32Array(4*n);
    for(let j=0,t=0;j<n;j++,t+=4){
      const b=Number(right.values[j]),h=Math.floor(b/base);
      limbs[t]=width*right.keys[j];
      limbs[t+1]=b&mask;
      limbs[t+2]=wide?h&mask:h;
      limbs[t+3]=Math.floor(h/base);
    }
    for(let i=0;i<left.keys.length;i++){
      const x=width*left.keys[i],a=Number(left.values[i])*sign,h=Math.floor(a/base);
      const a0=a&mask,a1=wide?h&mask:h,a2=Math.floor(h/base);
      for(let j=0;j<limbs.length;j+=4){
        const t=x+limbs[j],b0=limbs[j+1],b1=limbs[j+2];
        out[t]+=a0*b0;
        out[t+1]+=a0*b1+a1*b0;
        if(wide){
          const b2=limbs[j+3];
          out[t+2]+=a0*b2+a1*b1+a2*b0;
          out[t+3]+=a1*b2+a2*b1;
          out[t+4]+=a2*b2;
        }else out[t+2]+=a1*b1;
      }
    }
  }
  const result=empty();
  for(let key=volume-1;key>=0;key--){
    const t=key*width;
    let j=width-1;
    while(j>=0&&!out[t+j])j--;
    if(j<0)continue;
    let v=BigInt(out[t+j]);
    while(j>0){j--;v=(v<<20n)+BigInt(out[t+j]);}
    if(v){result.keys.push(key);result.values.push(v);}
  }
  return result;
}

// Let M_ij = X_i X_j F_ij. Its (i,j) entry has exactly the source
// exponents, with weights p_i (p_j-[i=j]). In every permutation the
// extra monomial is (xyzw)^2. Subtract its powers only after summation,
// so the identity is polynomial and no division at X_i=0 is required.
export function integerHessian(source:Equation):Equation|undefined{
  const {terms,degree:d,frame}=source;
  if(!terms.length||d>constructionLimits.maxDegree)return;
  const scaled=clearDenominators(terms.map(t=>t.coefficient));
  if(!scaled)return;
  const low=[d,d,d,d],high=[0,0,0,0];
  for(const {powers:p} of terms)for(const i of axes){
    if(p[i]<low[i])low[i]=p[i];
    if(p[i]>high[i])high[i]=p[i];
  }
  // Homogeneity determines the fourth power. Mixed radices include
  // every possible sum of four shifted source exponents without carry.
  const radix=high.map((v,i)=>4*(v-low[i])+1);
  const y=radix[2],x=y*radix[1],volume=x*radix[0];
  const cells=terms.map(({powers:p})=>(p[0]-low[0])*x+(p[1]-low[1])*y+p[2]-low[2]);
  const conv=convolution(volume,scaled.bits);
  const products=wedgeMinors(source,scaled.values,cells,low,high,volume,conv.spend)??
    bigMinors(source,scaled.values,cells,conv);
  const packed=packedProducts(volume,products,conv.spend);
  if(!packed)for(const {left,right,sign} of products)conv.add(left,right,sign);
  const {keys,values}=packed??conv.take();
  if(keys.length>4096)throw new Error('Hessian 行列式项数超出预算');
  const degree=4*(d-2),denominator=scaled.denominator**4n;
  const out=keys.map((key,i)=>{
    const a=Math.floor(key/x)+4*low[0]-2;
    const b=Math.floor(key%x/y)+4*low[1]-2;
    const c=key%y+4*low[2]-2;
    const powers=[a,b,c,degree-a-b-c];
    if(powers.some(v=>v<0))throw new Error('Hessian 行列式指数核验失败');
    return {powers,coefficient:rationalText(values[i],denominator)};
  });
  if(!packed)out.sort((a,b)=>b.powers[0]-a.powers[0]||b.powers[1]-a.powers[1]||b.powers[2]-a.powers[2]);
  return {degree,terms:out,...(frame&&{frame})};
}

function bigMinors({terms}:Equation,values:bigint[],cells:number[],conv:ReturnType<typeof convolution>){
  const matrix=axes.map(()=>axes.map(empty));
  for(let t=0;t<terms.length;t++){
    const p=terms[t].powers;
    const key=cells[t];
    for(const i of axes)if(p[i])for(let j=i;j<4;j++){
      const weight=p[i]*(p[j]-Number(i===j));
      if(!weight)continue;
      const entry=matrix[i][j];
      entry.keys.push(key);
      entry.values.push(BigInt(weight)*values[t]);
    }
  }
  for(const i of axes)for(let j=0;j<i;j++)matrix[i][j]=matrix[j][i];
  function minor(i:number,j:number,a:number,b:number){
    conv.add(matrix[i][a],matrix[j][b],1);
    conv.add(matrix[i][b],matrix[j][a],-1);
    return conv.take();
  }
  // Laplace expansion along two rows. The complementary off-diagonal
  // 2 by 2 minors are transposes, so their product is one square.
  return pairs.map(([i,j],k)=>{
    const left=minor(0,1,i,j);
    const [a,b]=pairs[5-k];
    const right=k===5?left:minor(2,3,a,b);
    return {left,right,sign:k===1||k===4?-1:1};
  });
}
