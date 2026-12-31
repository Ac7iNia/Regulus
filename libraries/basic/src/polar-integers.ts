import type {Equation,ExactComplexInput,HomogeneousInput} from '@projective3d/contracts';
import {coefficient,constructionLimits,encode,fraction,inverseFrame,plus,times,zero} from '@projective3d/library';
import {pair,rational,type Complex} from './singular-polynomial.ts';

type Frame=NonNullable<Equation['frame']>;
const frames=new WeakMap<Frame,{signature:string;rows:ReturnType<typeof inverseFrame>}>();
function smallRational(z:ExactComplexInput){
  const [a,b]=pair(z);
  return b==='0'&&a.length<=128&&rational.test(a);
}

// Use the library's exact inverse for a fixed rational frame. Normalize
// by the first nonzero weight, just as FrameCoordinates does, including
// when the sum of the weights vanishes. A changed vertex invalidates it.
export function rationalDirection(point:HomogeneousInput,frame?:Frame):Complex[]|undefined{
  if(!point.every(smallRational))return;
  const p=point.map(z=>coefficient(pair(z)[0]));
  let coordinates=p;
  if(frame){
    const signature=JSON.stringify(frame);
    let previous=frames.get(frame);
    if(previous?.signature!==signature){
      if(!frame.every(v=>v.every(smallRational)))return;
      try{previous={signature,rows:inverseFrame(frame)};}
      catch{return;}
      frames.set(frame,previous);
    }
    coordinates=previous.rows.map(row=>row.reduce((s,x,i)=>plus(s,times(x,p[i])),zero));
  }
  const first=coordinates.find(v=>v[0]);
  if(!first)return;
  return coordinates.map(([n,d])=>[encode(fraction(n*first[1],d*first[0])),'0']);
}

// Clear denominators once before differentiating. A large lcm can be
// much wider than any input. Leave that case to ordinary field arithmetic.
export function clearDenominators(input:readonly string[]){
  let denominator=1n;
  const values:bigint[]=[],divisors:bigint[]=[];
  for(const s of input){
    if(s.length>4096||!rational.test(s))return;
    const slash=s.indexOf('/');
    const a=BigInt(slash<0?s:s.slice(0,slash)),b=slash<0?1n:BigInt(s.slice(slash+1));
    if(b!==1n&&denominator%b){
      denominator=fraction(denominator,b)[0]*b;
      if(denominator>=1n<<13600n)return;
    }
    values.push(a);
    divisors.push(b);
  }
  let max=0n;
  for(let i=0;i<values.length;i++){
    if(denominator!==divisors[i])values[i]*=denominator/divisors[i];
    const abs=values[i]<0n?-values[i]:values[i];
    if(abs>max)max=abs;
  }
  const bits=max.toString(2).length;
  if(bits>13600)return;
  return {values,denominator,bits};
}

export function rationalText(n:bigint,d:bigint){
  let text:string;
  if(d===1n)text=String(n);
  else if(d<4294967296n){
    // After one BigInt remainder both Euclidean operands fit in 32 bits.
    let a=Number(d),b=Math.abs(Number(n%d));
    while(b){const r=a%b;a=b;b=r;}
    const q=Number(d)/a;
    text=String(n/BigInt(a))+(q===1?'':'/'+q);
  }else text=encode(fraction(n,d));
  if(text.length>4096)throw new Error('齐次式系数过大');
  return text;
}

type Term=Equation['terms'][number];
type Scaled=NonNullable<ReturnType<typeof clearDenominators>>;

function factorial(n:number){
  let f=1n;
  for(let i=2;i<=n;i++)f*=BigInt(i);
  return f;
}

// Gather the four predecessors of each exponent. Increasing packed
// index lets the same buffer hold both degrees: the w predecessor is
// the current cell and the other three have not been read yet.
function densePolar(f:Equation,k:number,source:Scaled,p:Scaled,denominator:bigint){
  const d=f.degree,degree=d-k,y=d+1,x=y*y;
  const dir=p.values.slice(0,4).map(Number);
  const maxDirection=Math.max(...dir.map(Math.abs));
  const data=new Float64Array(x*y);
  let peak=0;
  for(let i=0;i<f.terms.length;i++){
    const [a,b,c]=f.terms[i].powers;
    const v=Number(source.values[i]);
    const t=a*x+b*y+c;
    data[t]+=v;
    if(!Number.isSafeInteger(data[t]))throw new Error('极曲面输入系数超出预算');
    peak=Math.max(peak,Math.abs(data[t]));
  }
  let step=1;
  // The divided powers D^s/s! have integral coefficients by the
  // binomial theorem. All partial sums are bounded by the previous
  // peak times sum_i (alpha_i+1) |p_i|. Test BEFORE every layer so
  // exact machine integers never depend on rounding or cancellation.
  for(;step<=k;step++){
    const q=d-step;
    if(!Number.isSafeInteger(peak*((q+4)*maxDirection)))break;
    peak=0;
    for(let i=0;i<=q;i++)for(let j=0;j<=q-i;j++){
      const a=(i+1)*dir[0],b=(j+1)*dir[1],last=q-i-j;
      let t=i*x+j*y;
      for(let l=0;l<=last;l++,t++){
        const n=(a*data[t+x]+b*data[t+y]+(l+1)*dir[2]*data[t+1]+(last-l+1)*dir[3]*data[t])/step;
        data[t]=n;
        peak=Math.max(peak,Math.abs(n));
      }
    }
  }
  const scale=factorial(step-1);
  let wide:bigint[]|undefined;
  if(step<=k){
    // Transfer exactly once, without recomputing the preceding layers.
    wide=Array.from(data,v=>BigInt(v));
    const [a,b,c,h]=p.values.slice(0,4).map(v=>Array.from({length:y},(_,i)=>BigInt(i)*v));
    for(;step<=k;step++){
      const q=d-step;
      for(let i=0;i<=q;i++)for(let j=0;j<=q-i;j++){
        let t=i*x+j*y;
        for(let l=0;l<=q-i-j;l++,t++)
          wide[t]=a[i+1]*wide[t+x]+b[j+1]*wide[t+y]+c[l+1]*wide[t+1]+h[q-i-j-l+1]*wide[t];
      }
    }
  }
  const terms:Term[]=[];
  for(let i=degree;i>=0;i--)for(let j=degree-i;j>=0;j--)for(let l=degree-i-j;l>=0;l--){
    const t=i*x+j*y+l,n=wide?wide[t]:BigInt(data[t]);
    if(n)terms.push({powers:[i,j,l,degree-i-j-l],coefficient:rationalText(n*scale,denominator)});
  }
  return terms;
}

type Gaussian={re:bigint;im:bigint};
const one:Gaussian={re:1n,im:0n};
const product=(a:Gaussian,b:Gaussian):Gaussian=>({
  re:a.re*b.re-a.im*b.im,im:a.re*b.im+a.im*b.re
});

// With only two active coordinates, every choice of the two fixed
// exponents is independent. In a binary layer of degree m, multiply
// c_i by i!(m-i)! once. Contract that row with the k+1 coefficients
// of (a t + b)^k and divide each output by r!(m-k-r)! exactly.
// This evaluates D^k itself, without constructing lower polar layers.
function binaryPolar(f:Equation,k:number,source:Scaled,p:Scaled,denominator:bigint){
  if(f.degree<64||f.terms.length<64||p.values.slice(4).some(Boolean))return;
  const axes=[0,1,2,3],active=axes.filter(i=>p.values[i]);
  if(active.length!==2)return;
  const [x,y]=active,[z,h]=axes.filter(i=>!p.values[i]);
  const fact=[1n];
  for(let i=1;i<=f.degree;i++)fact.push(fact[i-1]*BigInt(i));
  const bits=source.bits+fact.at(-1)!.toString(2).length+k*(p.bits+1)+Math.ceil(Math.log2(k+1));
  if(bits>27200)return;
  const a=p.values[x],b=p.values[y],weights=[b**BigInt(k)];
  for(let i=0;i<k;i++)weights.push(weights[i]*a*BigInt(k-i)/(b*BigInt(i+1)));
  const radix=f.degree+1,groups=new Map<number,number[]>();
  for(const [i,t] of f.terms.entries()){
    if(t.powers[x]+t.powers[y]<k)continue;
    const key=t.powers[z]*radix+t.powers[h];
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(i);
  }
  let work=constructionLimits.maxProducts;
  const terms:Term[]=[],cost=Math.ceil(bits/2048);
  for(const [key,indices] of groups){
    const powers=[0,0,0,0];
    powers[z]=Math.floor(key/radix);powers[h]=key%radix;
    const degree=f.degree-k-powers[z]-powers[h];
    const row=Array<bigint>(degree+1).fill(0n);
    for(const i of indices){
      const t=f.terms[i].powers,u=t[x];
      const lo=Math.max(0,u-k),hi=Math.min(u,degree);
      if((work-=cost*(hi-lo+1))<0)throw new Error('极曲面展开超出预算');
      const c=source.values[i]*fact[u]*fact[t[y]];
      for(let r=lo;r<=hi;r++)row[r]+=c*weights[u-r];
    }
    for(const [r,value] of row.entries())if(value){
      powers[x]=r;powers[y]=degree-r;
      const n=value/(fact[r]*fact[degree-r]);
      terms.push({powers:powers.slice(),coefficient:rationalText(n,denominator)});
      if(terms.length>4096)throw new Error('齐次式项数超出预算');
    }
  }
  return terms.sort((s,t)=>s.powers.reduce((cmp,n,i)=>cmp||t.powers[i]-n,0));
}

// For sparse forms, including a complex pole at infinity, extract
// [t^k] F(X+tP) directly. Never materialize the middle polars.
function sparsePolar(f:Equation,k:number,source:Scaled,p:Scaled,denominator:bigint,bits:number){
  const degree=f.degree-k,radix=degree+1;
  const powers=p.values.slice(0,4).map((re,i)=>[one,{re,im:p.values[i+4]}]);
  const choose=new Map<number,bigint[]>();
  let work=constructionLimits.maxProducts;
  const weight=Math.ceil(bits/256);
  function power(i:number,j:number):Gaussian{
    if(powers[i][j])return powers[i][j];
    const h=power(i,Math.floor(j/2)),square=product(h,h);
    return powers[i][j]=j%2?product(square,powers[i][1]):square;
  }
  function binomial(n:number,j:number){
    let row=choose.get(n);
    if(!row){row=[1n];choose.set(n,row);}
    j=Math.min(j,n-j);
    while(row.length<=j){
      if(--work<0)throw new Error('极曲面展开超出预算');
      row.push(row.at(-1)!*BigInt(n+1-row.length)/BigInt(row.length));
    }
    return row[j];
  }
  const result=new Map<number,Gaussian>();
  for(let index=0;index<f.terms.length;index++){
    const e=f.terms[index].powers;
    const suffix=[0,0,0,0,0];
    for(let i=3;i>=0;i--)suffix[i]=suffix[i+1]+(p.values[i]||p.values[i+4]?e[i]:0);
    if(suffix[0]<k)continue;
    function visit(i:number,left:number,key:number,c:Gaussian){
      if(i===4){
        const old=result.get(key);
        if(old){old.re+=c.re;old.im+=c.im;}
        else result.set(key,c);
        if(result.size>65536)throw new Error('极曲面展开超出预算');
        return;
      }
      const hi=Math.min(left,suffix[i]-suffix[i+1]);
      for(let j=Math.max(0,left-suffix[i+1]);j<=hi;j++){
        if((work-=weight)<0)throw new Error('极曲面展开超出预算');
        const next=i===3?key:key*radix+e[i]-j;
        if(!j){visit(i+1,left,next,c);continue;}
        const m=binomial(e[i],j),v=product(c,power(i,j));
        visit(i+1,left-j,next,{re:m*v.re,im:m*v.im});
      }
    }
    visit(0,k,0,{re:source.values[index],im:0n});
  }
  const phase=[...result.values()].find(t=>t.im);
  const scale=factorial(k),terms:Term[]=[];
  for(const key of [...result.keys()].sort((a,b)=>b-a)){
    const {re,im}=result.get(key)!;
    if(phase&&phase.re*im!==phase.im*re)throw new Error('当前隐式曲面不支持非实极方程');
    const n=phase?im:re;
    if(!n)continue;
    const a=Math.floor(key/(radix*radix)),b=Math.floor(key/radix)%radix,c=key%radix;
    terms.push({powers:[a,b,c,degree-a-b-c],coefficient:rationalText(n*scale,denominator)});
  }
  return terms;
}

export function integerPolar(f:Equation,a:string[],b:string[],k:number):Equation|undefined{
  const d=f.degree;
  if(d>constructionLimits.maxDegree)return;
  const p=clearDenominators([...a,...b]);
  if(!p)return;
  const source=clearDenominators(f.terms.map(t=>t.coefficient));
  if(!source)return;
  const bits=source.bits+k*(Math.ceil(Math.log2(d))+p.bits+2);
  if(bits>27200||p.denominator.toString(2).length*k>13600)return;
  const denominator=source.denominator*p.denominator**BigInt(k);
  const size=(d+1)*(d+2)*(d+3)/6;
  const dense=!p.values.slice(4).some(Boolean)&&d<=39&&size<=5*f.terms.length&&
    source.bits<=48&&p.bits<=48&&size*k*4<=constructionLimits.maxProducts;
  const terms=dense?densePolar(f,k,source,p,denominator):
    binaryPolar(f,k,source,p,denominator)??sparsePolar(f,k,source,p,denominator,bits);
  if(terms.length>4096)throw new Error('齐次式项数超出预算');
  return {degree:d-k,terms,...(f.frame&&{frame:f.frame})};
}
