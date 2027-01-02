import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {worldEquation} from './common-surface.ts';
import {hasFrameShape,rationalScalar} from './coordinate-frame.ts';
import {equationMemo} from './equation-revision.ts';
import {liftTerms} from './homogenize.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,fraction,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,midpoint,negate,one,zero} from './roots.ts';

type Span=[Q,Q];
type Bounds=[string,string];
type Leaf={path:string;box:Bounds[]}&(
  |{kind:'excluded';equation:number;range:Bounds}
  |{kind:'regular';axes:number[];minor:Bounds;speed:string});
type Verified={status:'verified';radius:string;source:string[];target:string[];
  displacement:string;cells:number;leaves:Leaf[]};
type Options={maxCells?:number;maxDepth?:number;maxDisplacement?:string};
type Term={powers:number[];value:Q};
type Net={degree:number[];stride:number[];data:bigint[];den:bigint};
type Monomial={powers:number[];start:Q;delta:Q};
type Block=Net|Monomial;
type Row={range:Span;derivatives:Span[]};
type Work={left:number};
const axes=[0,1,2,3],space=[0,1,2];
const bits=1n<<4095n;
const invalid='扰动覆盖需要一或两个有理实多项式及有效显示范围';
const exhausted='扰动覆盖超出计算预算';
const unresolved='无法排除零点或认证窗口各层上的正则性';
function spend(w:Work,k:number){
  w.left-=k;
  if(w.left<0)throw new Error(exhausted);
}
function checked(x:bigint){
  if(x>=bits||x<=-bits)throw new Error(exhausted);
  return x;
}
function bounded(x:Q){
  if(oversizedCoefficient(x))throw new Error(exhausted);
  return x;
}
const low=(a:Q,b:Q)=>compare(a,b)<0n?a:b;
const high=(a:Q,b:Q)=>compare(a,b)>0n?a:b;
const abs=(q:Q)=>q[0]<0n?negate(q):q;
const upper=([a,b]:Span)=>high(abs(a),abs(b));
const lower=([a,b]:Span)=>a[0]>0n?a:b[0]<0n?negate(b):zero;
const print=([a,b]:Span):Bounds=>[encode(a),encode(b)];
const width=([a,b]:Span)=>difference(b,a);
// A dyadic power may have thousands of bits in lowest terms. Avoid
// recomputing a full gcd after adding zero or multiplying by an integer.
function add(a:Q,b:Q):Q{
  if(!a[0])return b;
  if(!b[0])return a;
  if(a[1]===1n)return [checked(a[0]*b[1]+b[0]),b[1]];
  if(b[1]===1n)return [checked(b[0]*a[1]+a[0]),a[1]];
  const g=gcd(a[1],b[1]),n=a[0]*(b[1]/g)+b[0]*(a[1]/g);
  const h=gcd(n,g);
  return [checked(n/h),checked((a[1]/h)*(b[1]/g))];
}
const sum=([a,b]:Span,[c,d]:Span):Span=>[add(a,c),add(b,d)];
function product([a,b]:Span,[c,d]:Span):Span{
  if(a===b)return scale([c,d],a);
  if(c===d)return scale([a,b],c);
  const values=[times(a,c),times(a,d),times(b,c),times(b,d)];
  return [bounded(values.reduce(low)),bounded(values.reduce(high))];
}
function minor(a:Span[],b:Span[],i:number,j:number):Span{
  const [l,h]=product(a[i],b[j]),[u,v]=product(a[j],b[i]);
  return [bounded(difference(l,v)),bounded(difference(h,u))];
}

// Convert both endpoints to world coordinates before interpolation.
// A change of sign or scale of just one endpoint changes the homotopy.
function read(rows:Equation['terms'],degree:number,affine=false):Term[]{
  if(!Array.isArray(rows)||!rows.length||rows.length>8192)throw new Error(invalid);
  const seen=new Set<string>(),out:Term[]=[];
  for(const {powers:p,coefficient:c} of rows){
    if(!Array.isArray(p)||p.length!==4||typeof c!=='string'||c.length>2500||
      !/^[+-]?\d+(?:\/\d+)?$/.test(c))throw new Error(invalid);
    let total=0;
    for(const k of p){
      if(!Number.isSafeInteger(k)||k<0||k>degree)throw new Error(invalid);
      total+=k;
    }
    const key=p.join();
    if((affine?total>degree:total!==degree)||seen.has(key))throw new Error(invalid);
    seen.add(key);
    const q=bounded(coefficient(c));
    if(!q[0]||!q[1])throw new Error(invalid);
    out.push({powers:p.slice(0,3),value:fraction(...q)});
  }
  return out;
}
// Cache only private rational copies. The revision includes each ordered
// coefficient, exponent and frame coordinate. A changed materialized lift
// invalidates its compact source before testing the revision.
const convertedRows=equationMemo((e:Equation)=>{
  if(e.frame===undefined)return read(e.terms,e.degree);
  for(const point of e.frame)for(const x of point)bounded(rationalScalar(x));
  const source=liftTerms(e);
  read(source??e.terms,e.degree,!!source);
  const converted=worldEquation(e);
  return read(converted.terms,converted.degree);
});
function world(e:Equation){
  if(!Number.isSafeInteger(e.degree)||e.degree<0||e.degree>128||
    e.frame!==undefined&&!hasFrameShape(e.frame))throw new Error(invalid);
  const source=e.frame&&liftTerms(e);
  const rows=source??e.terms;
  if(!Array.isArray(rows)||!rows.length||rows.length>8192)throw new Error(invalid);
  // Revision matching compares the four indexed entries. A plain object
  // with a forged length must not stand in for a polynomial exponent array.
  for(const t of rows)if(!Array.isArray(t.powers)||t.powers.length!==4)throw new Error(invalid);
  return convertedRows(e,source);
}
const signature=(row:Term[])=>row.map(t=>t.powers.join()+'='+encode(t.value)).sort().join('|');
const lcm=(a:bigint,b:bigint)=>checked((a/gcd(a,b))*b);
function choose(n:number){
  const row=[1n];
  for(let j=1;j<=n;j++)row.push(row[j-1]*BigInt(n-j+1)/BigInt(j));
  return row;
}

// For x=r(2u-1), expand (u-(1-u))^p (u+(1-u))^(d-p).
// Its j-th coefficient divided by C(d,j) is the Bernstein ordinate
// of (x/r)^p. Clear all denominators before taking tensor products.
function basis(w:Work,d:number){
  const bin=choose(d),den=bin.reduce(lcm),cache=new Map<number,bigint[]>();
  function controls(p:number){
    const old=cache.get(p);
    if(old)return old;
    spend(w,(p+1)*(d-p+1)+d+1);
    const result=Array<bigint>(d+1).fill(0n);
    const a=choose(p),b=choose(d-p);
    for(let i=0;i<=p;i++)for(let j=0;j<=d-p;j++)
      result[i+j]+=((p-i)%2?-a[i]:a[i])*b[j];
    for(let i=0;i<=d;i++)result[i]*=den/bin[i];
    cache.set(p,result);
    return result;
  }
  return {den,controls};
}
export {basis as bernsteinAxis};

// For a single monomial all variables are independent, so the hull is
// exactly the product of their power ranges. For an even power include
// its interior minimum at zero. This avoids quadratic de Casteljau work
// on long sparse axes and cubic tensor allocation for mixed high powers.
function power([a,b]:Span,n:number):Span{
  const k=BigInt(n);
  const at=([p,q]:Q):Q=>bounded([p**k,q**k]);
  return n%2?[at(a),at(b)]:[at(lower([a,b])),at(upper([a,b]))];
}
function scale([a,b]:Span,q:Q):Span{
  if(!q[0])return [zero,zero];
  if(q[0]===q[1])return [a,b];
  const multiply=([n,d]:Q):Q=>{
    const g=gcd(n,q[1]),h=gcd(q[0],d);
    return [checked((n/g)*(q[0]/h)),checked((d/h)*(q[1]/g))];
  };
  const x=multiply(a),y=multiply(b);
  return q[0]<0n?[y,x]:[x,y];
}
function monomial(w:Work,{powers,start,delta}:Monomial,box:Span[]):Row{
  spend(w,128+powers.reduce((s,n)=>s+n,0));
  const [a,b]=box[3].map(t=>bounded(plus(start,times(delta,t))));
  const c:Span=delta[0]<0n?[b,a]:[a,b];
  const factors=powers.map((n,i)=>n?power(box[i],n):undefined);
  function multiply(x:Span,except=-1){
    for(const i of space){
      const f=factors[i];
      if(f&&i!==except)x=product(x,f);
    }
    return x;
  }
  const value=multiply([one,one]);
  const derivatives=space.map((i):Span=>{
    const n=powers[i];
    if(!n)return [zero,zero];
    const v=multiply(power(box[i],n-1),i);
    return scale(delta[0]?product(v,c):scale(v,start),[BigInt(n),1n]);
  });
  derivatives.push(scale(value,delta));
  return {range:delta[0]?product(value,c):scale(value,start),derivatives};
}

// Summing block hulls is conservative. Subdivision converges for every
// block, including mixed terms and cancellations between the endpoints.
function nets(w:Work,start:Term[],end:Term[],r:Q){
  const groups=new Map<string,(Term&{side:number})[]>();
  const sparse=new Map<string,Monomial>();
  for(const [side,row] of [start,end].entries())for(const {powers,value} of row){
    const k=BigInt(powers.reduce((s,x)=>s+x,0));
    if(k>=12n){
      const key=powers.join(),u=sparse.get(key)??{powers,start:zero,delta:zero};
      if(!side)u.start=value;
      u.delta=bounded(difference(side?value:zero,u.start));
      sparse.set(key,u);
      continue;
    }
    const scaled=bounded(times(value,[r[0]**k,r[1]**k]));
    const key=powers.map(x=>Number(x>0)).join();
    const group=groups.get(key)??[];
    group.push({powers,value:scaled,side});
    groups.set(key,group);
  }
  const blocks:Block[]=[...groups.values()].map(terms=>{
    const degree=[...space.map(i=>Math.max(...terms.map(t=>t.powers[i]))),1];
    let size=1;
    const stride=degree.map(d=>{const s=size;size*=d+1;return s;});
    if(size>16384)throw new Error(exhausted);
    spend(w,size*(1+terms.length));
    const rows=space.map(i=>basis(w,degree[i]));
    const common=terms.reduce((q,t)=>lcm(q,t.value[1]),1n);
    const den=rows.reduce((q,a)=>checked(q*a.den),common);
    const data=Array<bigint>(size).fill(0n);
    for(const {powers,value,side} of terms){
      const [X,Y,Z]=rows.map((a,i)=>a.controls(powers[i]));
      let k=side*stride[3];
      const c=checked(value[0]*(common/value[1]));
      for(const z of Z)for(const y of Y){
        const yz=c*y*z;
        for(const x of X){data[k]=checked(data[k]+x*yz);k++;}
      }
    }
    return {data,degree,stride,den};
  });
  return blocks.concat([...sparse.values()]);
}

// Integer de Casteljau subdivision at 1/2. Both children retain the
// common face. All comparisons later include both s=0 and s=1.
function split(w:Work,net:Block,i:number):[Block,Block]{
  if('powers' in net)return [net,net];
  const {data,degree,stride}=net,d=degree[i],h=stride[i];
  if(!d)return [net,net];
  spend(w,(d+2)*data.length);
  const den=checked(net.den<<BigInt(d));
  const left=Array<bigint>(data.length),right=Array<bigint>(data.length);
  const line=Array<bigint>(d+1);
  for(let base=0;base<data.length;base+=h*(d+1))for(let k=base;k<base+h;k++){
    for(let j=0;j<=d;j++)line[j]=data[k+j*h];
    for(let t=d;t>=0;t--){
      left[k+(d-t)*h]=checked(line[0]<<BigInt(t));
      right[k+t*h]=checked(line[t]<<BigInt(t));
      for(let j=0;j<t;j++)line[j]+=line[j+1];
    }
  }
  return [{degree,stride,data:left,den},{degree,stride,data:right,den}];
}

function hull(w:Work,blocks:Block[],widths:Q[],box:Span[]):Row{
  let range:Span=[zero,zero];
  const derivatives=axes.map(():Span=>[zero,zero]);
  for(const block of blocks){
    if('powers' in block){
      const row=monomial(w,block,box);
      range=sum(range,row.range);
      for(const i of axes)derivatives[i]=sum(derivatives[i],row.derivatives[i]);
      continue;
    }
    const {data,den,degree,stride}=block;
    spend(w,5*data.length);
    let lo=data[0],hi=lo;
    for(const x of data){if(x<lo)lo=x;if(x>hi)hi=x;}
    range=sum(range,[fraction(lo,den),fraction(hi,den)]);
    for(const i of axes)if(degree[i]){
      const h=stride[i],d=degree[i];
      lo=hi=data[h]-data[0];
      for(let base=0;base<data.length;base+=h*(d+1))for(let k=base;k<base+d*h;k++){
        const delta=data[k+h]-data[k];
        if(delta<lo)lo=delta;
        if(delta>hi)hi=delta;
      }
      const scale=BigInt(d)*widths[i][1],divisor=den*widths[i][0];
      derivatives[i]=sum(derivatives[i],[fraction(lo*scale,divisor),fraction(hi*scale,divisor)]);
    }
  }
  return {range,derivatives};
}

// Solve D_x H v = -D_s H by Cramer's rule. Only use columns whose
// coordinates stay strictly inside the original cube. Thus v vanishes
// normally to every face, edge or corner met by the closed cell.
function velocity(rows:Row[],active:number[]){
  const [a,b]=rows.map(row=>row.derivatives);
  let best:{axes:number[];minor:Span;speed:Q}|undefined;
  function tryAxes(axes:number[],det:Span,numerator:Q){
    const l=lower(det);
    if(!l[0])return;
    const speed=bounded(divide(numerator,l));
    if(!best||compare(speed,best.speed)<0n)best={axes,minor:det,speed};
  }
  for(const i of active){
    if(!b)tryAxes([i],a[i],upper(a[3]));
    else for(const j of active)if(i<j){
      const numerator=plus(upper(minor(a,b,i,3)),upper(minor(a,b,3,j)));
      tryAxes([i,j],minor(a,b,i,j),numerator);
    }
  }
  return best;
}

// A split choice is not evidence. Scale each row once on the root box,
// so shrinking one coordinate eventually gives other axes priority.
function direction(rows:Row[],widths:Q[],scales:Q[],active:number[],r:Q){
  // First separate a strong transverse direction from the window faces.
  // Otherwise, e.g. on z=x^32/4, splitting x first can leave only a
  // near-zero x derivative as a legal pivot. This preference lasts for
  // at most three spatial halvings per axis. It cannot certify a leaf.
  const preferred=velocity(rows,space)?.axes.filter(i=>
    !active.includes(i)&&compare(plus(widths[i],widths[i]),r)>=0n);
  const choices=preferred?.length?[...preferred,3]:axes;
  let score=zero,index=-1;
  rows.forEach(({derivatives},k)=>{
    for(const i of choices){
      // Scores are compared only, so no gcd is needed for the ratio.
      const [n,d]=upper(derivatives[i]),s=scales[k];
      const a:Q=[widths[i][0]*n*s[1],widths[i][1]*d*s[0]];
      if(compare(a,score)>0n){score=a;index=i;}
    }
  });
  if(index<0)throw new Error(unresolved);
  return index;
}

// Only recurse through the shape of the trusted witness. Do not invoke
// a caller-provided toJSON method or infer completeness from leaf count.
function same(expected:unknown,input:unknown):boolean{
  if(expected===input)return true;
  if(!expected||!input||typeof expected!=='object'||typeof input!=='object')return false;
  if(Array.isArray(expected)!==Array.isArray(input))return false;
  if(Array.isArray(expected)&&expected.length!==(input as unknown[]).length)return false;
  const keys=Object.keys(expected);
  return keys.length===Object.keys(input).length&&keys.every(k=>Object.hasOwn(input,k)&&
    same((expected as Record<string,unknown>)[k],(input as Record<string,unknown>)[k]));
}

function cover(source:readonly Equation[],target:readonly Equation[],radius:number,
  {maxCells=32767,maxDepth=64,maxDisplacement}:Options,replay?:Verified):Verified{
  if(!Array.isArray(source)||!Array.isArray(target)||source.length<1||source.length>2||
    target.length!==source.length||typeof radius!=='number'||
    !Number.isSafeInteger(maxCells)||maxCells<1||maxCells>32767||
    !Number.isSafeInteger(maxDepth)||maxDepth<0||maxDepth>64)throw new Error(invalid);
  let requested:Q|undefined;
  if(maxDisplacement!==undefined){
    if(typeof maxDisplacement!=='string'||maxDisplacement.length>2500||
      !/^\d+(?:\/\d+)?$/.test(maxDisplacement))throw new Error(invalid);
    requested=bounded(fraction(...coefficient(maxDisplacement)));
  }
  const w={left:16_000_000},r=boxRadius(radius);
  const a=Array.from(source,world),b=Array.from(target,world);
  const proof:Verified={status:'verified',radius:encode(r),source:a.map(signature),
    target:b.map(signature),displacement:'0',cells:0,leaves:[]};
  for(const row of [...proof.source,...proof.target])spend(w,row.length);
  if(replay&&(!same(proof.source,replay.source)||!same(proof.target,replay.target)||
    replay.radius!==proof.radius||!Array.isArray(replay.leaves)||
    replay.leaves.length>16384))throw new Error(invalid);
  const root=a.map((row,i)=>nets(w,row,b[i],r));
  if(root.flat().reduce((s,n)=>s+('data' in n?n.data.length:1),0)>32768)throw new Error(exhausted);
  let max=zero,scales:Q[]=[];
  const emit=(leaf:Leaf)=>{
    if(replay&&!same(leaf,replay.leaves[proof.leaves.length]))throw new Error(invalid);
    spend(w,JSON.stringify(leaf).length);
    proof.leaves.push(leaf);
  };
  function visit(path:string,box:Span[],blocks:Block[][]){
    if(++proof.cells>maxCells)throw new Error(exhausted);
    const widths=box.map(width);
    const rows=blocks.map(row=>hull(w,row,widths,box));
    const j=rows.findIndex(row=>!!lower(row.range)[0]);
    if(j>=0)return emit({path,box:box.map(print),kind:'excluded',equation:j,range:print(rows[j].range)});
    const active=space.filter(i=>compare(box[i][0],negate(r))>0n&&compare(box[i][1],r)<0n);
    const field=velocity(rows,active);
    const next=replay?.leaves[proof.leaves.length]?.path;
    if(field&&(replay?next===path:!requested||compare(field.speed,requested)<=0n)){
      max=high(max,field.speed);
      return emit({path,box:box.map(print),kind:'regular',axes:field.axes,
        minor:print(field.minor),speed:encode(field.speed)});
    }
    if(path.length>=maxDepth)throw new Error(field?'无法证实所需的微扰位移上界':unresolved);
    let axis:number;
    if(replay){
      if(typeof next!=='string'||next.length>maxDepth||!next.startsWith(path)||
        !/^[0246]$/.test(next[path.length]??''))throw new Error(invalid);
      axis=Number(next[path.length])/2;
    }else{
      if(!path)scales=rows.map(row=>upper(row.range));
      axis=direction(rows,widths,scales,active,r);
    }
    const [l,h]=box[axis],m=midpoint(l,h);
    const halves=blocks.map(row=>row.map(net=>split(w,net,axis)));
    for(const side of [0,1]){
      const child=box.slice();
      child[axis]=side?[m,h]:[l,m];
      visit(path+(2*axis+side),child,halves.map(row=>row.map(pair=>pair[side])));
    }
  }
  visit('',[[negate(r),r],[negate(r),r],[negate(r),r],[zero,one]],root);
  proof.displacement=encode(max);
  if(replay&&!same(proof,replay))throw new Error(invalid);
  return proof;
}

/**
 * Certify a linear coefficient homotopy of real zero sets in the closed
 * world cube [-radius,radius]^3. The radius uses its decimal spelling.
 * The bound is a two-sided Hausdorff displacement, not a mesh certificate.
 * A separately certified source mesh error rho therefore transfers as
 * rho + displacement. Supply maxDisplacement as a nonnegative rational
 * string to require a specific bound before accepting any regular cell.
 *
 * A strict minor on a closed cell extends to an open collar avoiding every
 * cube face disjoint from that cell. For any epsilon>0 take these collars
 * small enough that each local L1 speed is <= displacement+epsilon. They
 * cover the compact zero set. A smooth partition of unity combines their
 * velocities, preserving D_x H v + D_s H=0, the speed bound and tangency
 * to every boundary stratum. Integration in either direction transports
 * all zeros through [0,1]. Let epsilon tend to zero for the distance bound.
 */
export function perturbationCover(source:readonly Equation[],target:readonly Equation[],
  radius=4,options:Options={}):Verified|{status:'unknown';reason:string}{
  try{return cover(source,target,radius,options);}
  catch(error){return {status:'unknown',reason:error instanceof Error?error.message:invalid};}
}

/** Paths use 2*axis+side with axes x,y,z,s. Traverse both closed children
 * of every declared split and recompute every local inequality. */
export function verifyPerturbationCover(source:readonly Equation[],target:readonly Equation[],
  radius:number,certificate:unknown):boolean{
  if(!certificate||typeof certificate!=='object')return false;
  try{cover(source,target,radius,{},certificate as Verified);return true;}
  catch{return false;}
}
