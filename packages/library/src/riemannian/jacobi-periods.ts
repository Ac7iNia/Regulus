import {compare,divide,encode,integerRoot,negate,one,quadraticIntervals} from '../roots.ts';
import {fraction,plus,times,type Rational as Q} from '../polynomial.ts';
import {rationalWords,units} from '../numeric/binary-source.ts';
import {dd,ddSub,type DD} from '../numeric/dd.ts';

// Machin's identity. Each integer division truncates by less than one
// unit. The omitted alternating tail is bounded by its first term.
function atan(n:bigint,scale:bigint){
  let sum=0n,p=n;
  for(let k=0n;;k++){
    const a=scale/(p*(2n*k+1n));
    if(!a)return {sum,error:k+1n};
    sum+=k%2n?-a:a;
    p*=n*n;
  }
}
const bounds=new Map<bigint,{scale:bigint;lo:bigint;hi:bigint}>();
function piBounds(bits:bigint){
  const previous=bounds.get(bits);
  if(previous)return previous;
  const scale=1n<<bits,a=atan(5n,scale),b=atan(239n,scale);
  const pi=16n*a.sum-4n*b.sum,error=16n*a.error+4n*b.error;
  const result={scale,lo:pi-error,hi:pi+error};
  bounds.set(bits,result);
  return result;
}

export type SeparateTimes={distinctCount:2;rationalIntervals:{left:string;right:string}[]};
type Spectrum={trace:Q;determinant:Q;slope:Q};
type Split={times:SeparateTimes;ddCollapsed:boolean};
function transform(t:Q,beta:Q){
  const d=plus(one,times(t,beta));
  if(d[0]>0n)return divide(t,d);
}

type Root={lo:Q;hi:Q;square?:Q;multiple?:boolean};
// On a certified invariant subspace, count ALL positive half periods
// in the window. Equal lower and upper integer parts prove the index
// of both endpoints. A nonzero endpoint is strictly inside these bounds
// since both directed bounds of pi are strict.
function periods({trace,determinant,slope}:Spectrum,left:Q,right:Q){
  const [a,b]=trace,[c,d]=determinant;
  if(a<=0n||c<=0n||a*a*d<=4n*c*b*b||left[0]<0n||compare(left,right)>0n)return;
  // Positive affine factor on [0,right] ensures an increasing time
  // change with no intervening pole. Its inverse has opposite slope.
  const start=transform(left,slope),stop=transform(right,slope);
  if(!start||!stop)return;
  const inverse=negate(slope);
  precision:for(const bits of [256n,512n,1024n,2048n]){
    // Use the exact characteristic polynomial. Enclose both eigenvalues,
    // even when its discriminant is not a square in the rationals.
    const modes=quadraticIntervals([b*c,-a*d,b*d],bits),pi=piBounds(bits);
    const roots:Root[]=[];
    for(const [low,high] of modes){
      if(low[0]<=0n)continue precision;
      function index([u,v]:Q){
        const scaled=(u*pi.scale)**2n;
        const lo=integerRoot(scaled*low[0]/((v*pi.hi)**2n*low[1]));
        const hi=integerRoot(scaled*high[0]/((v*pi.lo)**2n*high[1]));
        if(lo===hi)return lo;
      }
      const first=index(start),last=index(stop);
      if(first===undefined||last===undefined)continue precision;
      if(last-first>128n)return;
      for(let k=first+1n;k<=last;k++){
        const at=(p:bigint,[n,d]:Q)=>integerRoot((k*p)**2n*d/n);
        const lower=fraction(at(pi.lo,high),pi.scale),upper=fraction(at(pi.hi,low)+1n,pi.scale);
        if(compare(start,lower)>=0n||compare(upper,stop)>=0n)continue precision;
        const lo=transform(lower,inverse),hi=transform(upper,inverse);
        if(!lo||!hi)continue precision;
        roots.push({lo,hi,square:compare(low,high)===0n?divide(fraction(k*k),low):undefined});
      }
    }
    roots.sort((x,y)=>compare(x.lo,y.lo)<0n?-1:compare(x.lo,y.lo)>0n?1:0);
    const separated:Root[]=[];
    for(const y of roots){
      const x=separated.at(-1);
      if(!x||compare(x.hi,y.lo)<0n)separated.push(y);
      else if(x.square&&y.square&&compare(x.square,y.square)===0n)x.multiple=true;
      else continue precision;
    }
    return separated;
  }
}

const interval=(t:Root)=>({left:encode(t.lo),right:encode(t.hi)});
export function periodWitness(spectrum:Spectrum,left:Q,right:Q):'commensurate'|Split|undefined{
  const pair=periods(spectrum,left,right);
  if(pair?.length===1&&pair[0].multiple)return 'commensurate';
  if(pair?.length!==2||pair.some(x=>x.multiple))return;
  // Only skip the DD search if the *outer* endpoints round to the
  // same high word and the same residual word, both monotone here.
  const first=rationalWords(...pair[0].lo,true),last=rationalWords(...pair[1].hi,true);
  const times:SeparateTimes={distinctCount:2,rationalIntervals:pair.map(interval)};
  return {times,ddCollapsed:first.hi===last.hi&&first.lo===last.lo};
}

const rational=(x:DD)=>fraction(units(x.hi)+units(x.lo),1n<<1074n);
function outward(x:Q,sign:number){
  const {hi,lo}=rationalWords(...x,true);
  const delta=2**Math.max(-1074,Math.floor(Math.log2(Math.abs(lo)))-51);
  const y=dd(hi,lo+sign*delta);
  if(BigInt(sign)*compare(rational(y),x)>0n)return y;
}

// An unresolved numerical pivot can occur inside a window far narrower
// than the default target. Retain the exact intervals alongside DD bounds.
export function periodWindow(spectrum:Spectrum,a:DD,b:DD){
  const roots=periods(spectrum,rational(a),rational(b));
  if(!roots)return;
  const output:{left:DD;right:DD;multiplicity:1|2;proof:'spectral'|'commensurate';
    rationalIntervals:ReturnType<typeof interval>[]}[]=[];
  for(const z of roots){
    let left=outward(z.lo,-1),right=outward(z.hi,1);
    if(!left||!right)return;
    if(ddSub(left,a).hi<0)left=a;
    if(ddSub(right,b).hi>0)right=b;
    if(ddSub(right,left).hi<=0||output.length&&ddSub(left,output.at(-1)!.right).hi<=0)return;
    output.push({left,right,multiplicity:z.multiple?2:1,proof:z.multiple?'commensurate':'spectral',rationalIntervals:[interval(z)]});
  }
  return output;
}
