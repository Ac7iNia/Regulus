import type {DisplayMap} from '@projective3d/contracts';
import {integers,primitive} from './publicationPlanes.ts';

// Base 16 exponents work for both world (x,y,z) and page (u,v) forms.
// The largest intermediate power in these bounded identities is twelve.
// All coefficients are dyadic snapshot data, never construction values.
export type Form=Map<number,bigint>;
export const constant=(x:bigint):Form=>x?new Map([[0,x]]):new Map();
export function accumulate(out:Form,k:number,x:bigint){
  const c=(out.get(k)??0n)+x;
  if(c)out.set(k,c);else out.delete(k);
}
export function sum(...parts:Form[]){
  const result:Form=new Map();
  for(const p of parts)for(const [i,x] of p)accumulate(result,i,x);
  return result;
}
export function times(p:Form,q:Form){
  const result:Form=new Map();
  for(const [i,x] of p)for(const [j,y] of q)accumulate(result,i+j,x*y);
  return result;
}
export function product(weight:bigint,...parts:Form[]){
  return parts.reduce(times,constant(weight));
}
const powers=(k:number)=>[k%16,(k>>4)%16,k>>8];
const degree=(k:number)=>(k%16)+(k>>4)%16+(k>>8);
const leading=(p:Form)=>Math.max(...p.keys());

function integerRoot(n:bigint){
  if(n<=0n)return;
  let v=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  for(;;){
    const next=(v+n/v)/2n;
    if(next>=v)return v*v===n?v:undefined;
    v=next;
  }
}

// Long square root in descending lexicographic order. The next term of
// the remainder must equal twice the leading root term times the new one.
function root(p:Form){
  if(!p.size)return constant(0n);
  const k=leading(p);
  if(k&0x111)return;
  const c=integerRoot(p.get(k)!);
  if(!c)return;
  const q:Form=new Map([[k/2,c]]);
  let rest=sum(p,product(-1n,q,q));
  while(rest.size&&q.size<16){
    const i=leading(rest),value=rest.get(i)!;
    if(value%(2n*c)||powers(i).some((v,j)=>v<powers(k/2)[j]))return;
    const key=i-k/2;
    if(q.has(key)||degree(key)>6)return;
    q.set(key,value/(2n*c));
    rest=sum(p,product(-1n,q,q));
  }
  if(!rest.size)return q;
}

// A perfect square in the projected resultant defines the very same
// event locus as its square root, even along an entire shared generator.
// This reduction affects discovery only, not the ordered ray hits.
export function eventSupport(p:Form){
  while(p.size&&leading(p)>0){
    const k=leading(p);
    if(k&0x111)break;
    const q=root(product(p.get(k)!,p));
    if(!q)break;
    p=q;
  }
  return p;
}

function candidate(p:Form,axis:number){
  const rows=Array.from({length:5},()=>constant(0n));
  for(const [k,c] of p){
    const n=Math.floor(k/axis)%16;
    rows[n].set(k-n*axis,c);
  }
  const [e,d,c,b,a]=rows,x:Form=new Map([[axis,1n]]);
  if(!a.size&&!b.size&&c.size===1&&c.has(0)){
    // Complete the square in a direction along which both quadrics are
    // affine linear. The other two coordinates may include mixed powers.
    const h=c.get(0)!;
    const diff=root(sum(times(d,d),product(-4n*h,e)));
    if(diff)return {center:sum(product(2n*h,x),d),diff,scale:4n*h};
  }
  const l=a.get(0);
  if(!l)return;
  // Depress the quartic with t=4*l*x+b. For an even depressed quartic
  // use either (t²+A)(t²+B) or (t²+A+Bt)(t²+A-Bt).
  const t=sum(product(4n*l,x),b);
  const u=sum(product(16n*l,c),product(-6n,b,b));
  if(sum(product(8n,b,b,b),product(-32n*l,b,c),product(64n*l*l,d)).size)return;
  const scale=256n*l*l*l;
  const v=sum(product(scale,e),product(-64n*l*l,b,d),product(16n*l,b,b,c),product(-3n,b,b,b,b));
  const delta=root(sum(times(u,u),product(-4n,v)));
  if(delta)return {center:sum(product(2n,t,t),u),diff:delta,scale:4n*scale};
  const m=root(v);
  if(m)for(const sign of [1n,-1n]){
    const w=root(sum(product(2n*sign,m),product(-1n,u)));
    if(w)return {center:sum(times(t,t),product(sign,m)),diff:times(t,w),scale};
  }
}

// A quadratic gap is nonnegative on the remaining two coordinates iff
// its homogenized symmetric matrix is positive semidefinite. Check all
// principal minors of twice the matrix, including point and line contacts.
function nonnegative(gap:Form,axis:number){
  const [x,y]=[1,16,256].filter(i=>i!==axis);
  const at=(k:number)=>gap.get(k)??0n;
  const a=2n*at(2*x),b=2n*at(2*y),c=2n*at(0),d=at(x+y),e=at(x),f=at(y);
  return a>=0n&&b>=0n&&c>=0n&&a*b>=d*d&&a*c>=e*e&&b*c>=f*f&&
    a*b*c+2n*d*e*f>=a*f*f+b*e*e+c*d*d;
}

type Terms=NonNullable<DisplayMap['polynomial']>;
function verified(terms:Terms,level:number,graphs=false){
  const coefficients=primitive(integers([...terms.map(t=>t.c),level]));
  const p=constant(-coefficients[terms.length]);
  for(const [i,{powers:[x,y,z]}] of terms.entries())accumulate(p,x+16*y+256*z,coefficients[i]);
  if(![...p.keys()].some(k=>degree(k)===4))return;
  for(const axis of [1,16,256]){
    if(graphs&&p.has(4*axis))continue;
    const hit=candidate(p,axis);
    if(!hit)continue;
    const {center,diff,scale}=hit;
    const left=sum(center,diff),right=sum(center,product(-1n,diff));
    if(!left.size||!right.size||[...left.keys(),...right.keys()].some(k=>degree(k)>2))continue;
    // Test in the original three variables. No rounded coefficients or
    // fitted surface are allowed to drop a nonzero term, however small.
    if(sum(times(left,right),product(-scale,p)).size)continue;
    if(graphs){
      if(!diff.size||!nonnegative(diff,axis))continue;
      // On left=0 the other factor is -2*diff, on right=0 it is
      // +2*diff. Extend each signed regular differential across contact.
      return scale>0n?[product(-1n,left),right]:[left,product(-1n,right)];
    }
    return diff.size?[left,right]:[left];
  }
}

export function quarticFactors(terms:Terms,level:number){
  return verified(terms,level)?.map(q=>[...q].map(([k,c])=>({powers:powers(k),c})));
}

// Two distinct ordered graphs keep two continuous contributions on
// their common tangent generator. Repeated factors, transverse crossings
// and rounded coefficients must use the original polynomial instead.
type RayMap=Pick<DisplayMap,'polynomial'|'cut'|'clip'|'rayLayers'>;
function graphMaps(m:DisplayMap):RayMap[]{
  const terms=m.polynomial;
  if(!terms||m.rayLayers||terms.length>64||
    !terms.some(({powers:[x,y,z]})=>x+y+z===4)||
    terms.some(({powers:p,c})=>!Number.isFinite(c)||p.length<3||p[0]+p[1]+p[2]>4||
      p.slice(0,3).some(k=>!Number.isInteger(k)||k<0)))return [m];
  const pair=verified(terms,0,true);
  if(!pair)return [m];
  const result:RayMap[]=[];
  for(const q of pair){
    const coefficients=primitive([...q.values()]).map(Number);
    if(!coefficients.every(Number.isSafeInteger))return [m];
    const polynomial=[...q.keys()].map((k,i)=>({powers:powers(k),c:coefficients[i]}));
    result.push({polynomial,clip:m.clip,cut:m.cut});
  }
  return result;
}
const cache=new WeakMap<DisplayMap,RayMap[]>();
export function publicationPolynomials(m:DisplayMap){
  let parts=cache.get(m);
  if(!parts)cache.set(m,parts=graphMaps(m));
  return parts;
}
