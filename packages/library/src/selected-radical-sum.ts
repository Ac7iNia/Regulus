import {fraction,gcd,type Rational as Q} from './polynomial.ts';
import {compare,integerRoot,one,selectedInterval,zero,type Interval,type Poly} from './roots.ts';

type Root={f:Poly;interval:Interval};
type Tools={
  small:(p:Poly,bits:bigint)=>boolean;
  sums:(p:Poly,n:number)=>Poly;
  fromSums:(s:Poly)=>Poly;
  interpolator:(f:Poly)=>(m:Poly)=>Poly;
  verifies:(g:Root,p:Poly,h:Root)=>boolean;
};
type Moments=Pick<Tools,'sums'|'fromSums'>;
type Form=Map<bigint,bigint>; // square-free radicand -> signed integer weight
const unit=1n<<128n;
const maxSum=4096n;
const intermediate=1n<<131072n;
const cumulants=[1n,-2n,16n,-272n,7936n,-353792n,22368256n];
// Only a fully reconstructed rank-seven radical sum may use the
// extended composite coefficient budget. Lower ranks keep 256 bits.
const bits=(f:Poly)=>f.length===129?768n:256n;
const integer=(x:bigint):Q=>[x,1n];
function choose(n:number,k:number){
  let c=1n;
  for(let i=1;i<=k;i++)c=c*BigInt(n+1-i)/BigInt(i);
  return c;
}

// Tr(g^j)/n is the j-th moment over all independent sign choices.
// Even cumulants add, so dividing by the cumulant of one random sign
// recovers the power sums of the *squared* terms. This only proposes
// a representation. Every coefficient and the chosen root are checked.
function radicands(f:Poly,{sums,fromSums}:Moments){
  const n=f.length-1,k=Math.log2(n);
  if(k<1||k>cumulants.length||!Number.isInteger(k)||!f[0][0]||compare(f[n],one)||
     f.some(([x,d],i)=>d!==1n||i%2&&x)||f[n-2][0]>=0n||-2n*f[n-2][0]>maxSum*BigInt(n))return;
  const traces=sums(f,2*k),moments=[1n],c=[0n],powers=[integer(BigInt(k))];
  for(let i=1;i<=k;i++){
    const [a,b]=traces[2*i];
    if(b!==1n||a%BigInt(n))return;
    let value=a/BigInt(n);
    moments.push(value);
    for(let j=1;j<i;j++)value-=choose(2*i-1,2*j-1)*c[j]*moments[i-j];
    c.push(value);
    const scale=cumulants[i-1];
    if(value%scale||value/scale<=0n)return;
    powers.push(integer(value/scale));
  }
  const candidate=fromSums(powers);
  if(candidate.some(([,d])=>d!==1n))return;
  // At most seven distinct positive integer roots, with bounded sum.
  const p=candidate.map(([x])=>x),values:bigint[]=[];
  for(let q=2n;q<=powers[1][0]&&values.length<k;q++){
    if(p[0]%q)continue;
    if(!p.reduceRight((v,a)=>v*q+a,0n))values.push(q);
  }
  if(values.length===k)return values;
}

function signedForm(g:Root,tools:Moments){
  const values=radicands(g.f,tools);
  if(!values)return;
  const weights:Form=new Map();
  for(let q of values){
    let w=1n;
    for(let j=2n;j*j<=q;j++)while(q%(j*j)===0n){q/=j*j;w*=j;}
    if(q===1n||weights.has(q))return;
    weights.set(q,w);
  }
  // Bracket overlap selects a candidate only. Even an unusually narrow
  // user bracket must not turn a rounded sample into a sign decision.
  const [[a,b],[x,y]]=g.interval,lower=values.map(q=>integerRoot(q<<256n));
  let found:number|undefined;
  for(let mask=0;mask<g.f.length-1;mask++){
    const lo=lower.reduce((s,v,i)=>mask&(1<<i)?s-v-1n:s+v,0n);
    const hi=lo+BigInt(lower.length);
    if(hi*b<=a*unit||lo*y>=x*unit)continue;
    if(found!==undefined)return;
    found=mask;
  }
  if(found===undefined)return;
  let i=0;
  for(const [q,w] of weights)if(found&(1<<i++))weights.set(q,-w);
  return weights;
}

// Square classes form an F_2-vector space. For each subset of the
// chosen basis store its product of positive roots as scale*sqrt(q).
// A new class doubles the span. An old one already has a unique mask.
// Only add independent axes to the sum, in the supplied order.
function span(classes:Iterable<bigint>){
  const axes:bigint[]=[],table=new Map([[1n,{mask:0,scale:1n}]]);
  for(const d of classes){
    if(table.has(d))continue;
    if(axes.length===cumulants.length)return;
    const bit=1<<axes.length;
    for(const [q,{mask,scale}] of [...table]){
      const h=gcd(q,d);
      table.set(q/h*(d/h),{mask:mask|bit,scale:scale*h});
    }
    axes.push(d);
  }
  return {axes,table};
}

// The trace of a square-free basis element is zero except at mask 0.
// A general product toggles a subset of bits and contributes the
// product on the overlap. Only a joint primitive may have dependent
// terms. The original generators must contain independent classes.
function traces(form:Form,targets:Form[]=[],mode:'auto'|'basis'|'joint'='auto'){
  const basis=span(form.keys());
  if(!basis||(mode!=='joint'&&basis.axes.length!==form.size))throw new Error('根式表示中的平方类不独立');
  const {axes,table}=basis,n=1<<axes.length;
  const product=Array<bigint>(n);
  for(const [q,{mask,scale}] of table)product[mask]=q*scale*scale;
  const steps=Array.from(form,([q,w])=>{
    const {mask,scale}=table.get(q)!;
    if(w%scale)throw new Error('根式幂表需要整数坐标');
    return {mask,w:w/scale};
  });
  // For a target w*sqrt(q), only the matching subset contributes to
  // the trace. Its unnormalized basis element is scale*sqrt(q), so
  // the constant term of the product is w*scale*q even for a composite
  // mask, e.g. sqrt(6)*sqrt(10)=2sqrt(15).
  const columns=targets.map(t=>Array.from(t,([q,w])=>{
    const term=table.get(q);
    if(!term)throw new Error('根式不在所选平方类空间中');
    return {mask:term.mask,weight:w*term.scale*q};
  }));
  const mixed:Poly[]=targets.map(()=>[]),powers:Poly=[];
  const vectors:bigint[][]=[];
  let v:bigint[]=Array(n).fill(0n);
  v[0]=1n;
  for(let j=0;j<=n;j++){
    powers.push(integer(BigInt(n)*v[0]));
    if(j===n)break;
    if(mode!=='auto'||n>=64&&targets.length)vectors.push(v);
    if(mode==='auto'&&n<64)for(const [k,t] of columns.entries()){
      const s=t.reduce((s,{mask,weight})=>s+v[mask]*weight,0n);
      mixed[k].push(integer(BigInt(n)*s));
    }
    const next:bigint[]=Array(n).fill(0n);
    for(let mask=0;mask<n;mask++)if(v[mask]){
      for(const t of steps)next[mask^t.mask]+=v[mask]*t.w*product[mask&t.mask];
    }
    v=next;
  }
  return {powers,mixed,vectors,columns,table,product};
}

// In a large field, inverting F' by Euclidean division and composing
// dense images by Horner both create large intermediate fractions.
// Use the square-class basis directly. Its multiplication rule is
// e_i e_j = e_(i xor j) * product(i and j).
function largeImages(f:Poly,{vectors,columns,product}:ReturnType<typeof traces>){
  const n=vectors.length;
  function multiply(a:bigint[],b:bigint[]){
    const out=Array<bigint>(a.length).fill(0n);
    for(let i=0;i<a.length;i++)if(a[i])
      for(let j=0;j<b.length;j++)if(b[j])out[i^j]+=a[i]*b[j]*product[i&j];
    return out;
  }
  // (a+b sqrt(d))^-1 = (a-b sqrt(d))/(a^2-d b^2). Remove the
  // integer content before every norm and after every return.
  function inverse(v:bigint[]):{values:bigint[];den:bigint}{
    const factor=v.reduce(gcd,0n);
    if(!factor)throw new Error('平方类插值分母为零');
    if(v.length===1)return {values:[v[0]/factor],den:factor};
    const m=v.length/2,a=v.slice(0,m).map(x=>x/factor),b=v.slice(m).map(x=>x/factor);
    const bb=multiply(b,b);
    const norm=multiply(a,a).map((x,i)=>x-product[m]*bb[i]);
    if(norm.some(x=>x>=intermediate||x<=-intermediate))throw new Error('平方类范数超出位长预算');
    const t=inverse(norm);
    const values=multiply(a,t.values).concat(multiply(b,t.values).map(x=>-x));
    const den=factor*t.den,common=values.reduce(gcd,den);
    return {values:values.map(x=>x/common),den:den/common};
  }
  const derivative=Array<bigint>(n).fill(0n);
  for(let i=1;i<=n;i++)if(f[i][0]){
    const c=BigInt(i)*f[i][0];
    for(let j=0;j<n;j++)derivative[j]+=c*vectors[i-1][j];
  }
  const inv=inverse(derivative);
  return columns.map(terms=>{
    const image=Array<bigint>(n).fill(0n),weighted=image.slice();
    for(const {mask,weight} of terms){
      // weight = target[mask] * product[mask]. Combining e_i with
      // e_mask cancels exactly the factors on the overlapping axes.
      image[mask]=weight*inv.den;
      for(let i=0;i<n;i++)weighted[i]+=inv.values[i^mask]*product[i&~mask]*weight;
    }
    // Lagrange interpolation: sum over the conjugates of
    // y F(T) / ((T-alpha) F'(alpha)). Only mask zero has nonzero trace.
    const moments=vectors.map(v=>BigInt(n)*v.reduce((s,x,i)=>s+x*weighted[i],0n));
    const raw=Array<bigint>(n).fill(0n);
    for(let j=0;j<n;j++)if(moments[j])
      for(let k=j+1;k<=n;k++)raw[k-1-j]+=f[k][0]*moments[j];
    // Re-evaluate the entire map in the independent basis. Equality
    // at every mask proves the exact signed image, not only its trace.
    // Both input polynomials and their unique signs were checked first.
    for(let i=0;i<n;i++){
      if(raw.reduce((s,x,j)=>s+x*vectors[j][i],0n)*product[i]!==image[i])
        throw new Error('未能核验平方类嵌入');
    }
    while(raw.length&&!raw.at(-1))raw.pop();
    return raw.map(x=>fraction(x,inv.den));
  });
}

// Evaluate an arbitrary coordinate map, not its source text, on all
// basis masks. Only integral sums of independent signed square roots
// within the existing size limits enter the specialized certificate.
function coordinate(p:Poly,{vectors,table}:ReturnType<typeof traces>){
  if(p.length>vectors.length)return;
  let d=1n;
  const limit=1n<<8192n;
  for(const [a,b] of p){
    if(b<=0n||b>=limit||a<=-limit||a>=limit)return;
    d=d/gcd(d,b)*b;
    if(d>=limit)return;
  }
  const row=p.map(([a,b])=>a*(d/b)),form:Form=new Map();
  let sum=0n;
  for(const [q,{mask,scale}] of table){
    const a=row.reduce((s,x,j)=>s+x*vectors[j][mask],0n)*scale;
    if(!a)continue;
    if(q===1n||a%d)return;
    const w=a/d;
    sum+=q*w*w;
    if(sum>maxSum)return;
    form.set(q,w);
  }
  const basis=span(form.keys());
  if(form.size&&basis?.axes.length===form.size)return {form,table:basis.table};
}

// A sum of distinct square classes generates the field of their span:
// an automorphism fixing the sum must fix each nonzero coefficient
// separately, because the square-free radicals are linearly independent.
// Choose x+w*y with no cancellation. Starting with X as the first axes,
// clear the denominators of any composite Y masks by the integer w.
function jointSum(x:Form,y:Form){
  const basis=span([...x.keys(),...y.keys()]);
  if(!basis)return;
  let step=1n;
  for(const [q,w] of y){
    const {scale}=basis.table.get(q)!;
    const required=scale/gcd(scale,w);
    step=step/gcd(step,required)*required;
  }
  for(let j=1n;j<=BigInt(x.size+1);j++){
    const weight=step*(j%2n?(j+1n)/2n:-j/2n);
    if(weight>128n||weight< -128n)return;
    const form=new Map(x);
    for(const [q,w] of y)form.set(q,(x.get(q)??0n)+weight*w);
    if([...form.values()].every(Boolean))return {form,weight:Number(weight)};
  }
}

// If y=(a/b)x, the monomials y^j already give the required right
// pivots. This also covers the full 128-dimensional intersection
// without constructing an inverse change of basis for every class.
function proportional(x:Form,y:Form,tools:Moments){
  const [q,w]=[...x][0],t=y.get(q);
  if(!t||x.size!==y.size||[...x].some(([k,v])=>(y.get(k)??0n)*w!==v*t))return;
  const [a,b]=fraction(t,w),weight=a>0n?1:-1,c=b+BigInt(weight)*a;
  const minimal=tools.fromSums(traces(x).powers),n=minimal.length-1;
  const scaled=(u:bigint)=>minimal.map(([v],i)=>fraction(v*u**BigInt(n-i),b**BigInt(n-i)));
  const basis=Array.from({length:n},(_,j)=>{
    const zeros=Array<Q>(j).fill(zero);
    return {left:[...zeros,fraction(a**BigInt(j),b**BigInt(j))],right:[...zeros,one]};
  });
  return {leftMinimal:minimal,rightMinimal:scaled(a),minimal,basis,
    primitive:{left:[zero,one],right:[zero,fraction(b,a)]},
    joint:{weight,minimal:scaled(c),left:[zero,fraction(b,c)],right:[zero,fraction(a,c)]}};
}

// Work from the caller's actual chart and coordinates. No previous
// join, root order or cached presentation is evidence for this API.
export function radicalIntersection(g:Root,left:Poly,right:Poly,tools:Moments){
  if(g.f.length!==65&&g.f.length!==129)return;
  const bound=1n<<bits(g.f);
  if(g.f.some(([x])=>x<=-bound||x>=bound))return;
  const ambient=signedForm(g,tools);
  if(!ambient)return;
  const data=traces(ambient,[],'basis');
  if(data.table.size!==g.f.length-1||tools.fromSums(data.powers).some((q,i)=>compare(q,g.f[i])))return;
  selectedInterval(g.f,...g.interval);
  const a=coordinate(left,data),b=coordinate(right,data);
  if(!a||!b)return;
  const direct=proportional(a.form,b.form,tools);
  if(direct)return direct;
  // In the common ambient basis the intersection is exactly the
  // coordinate subspace supported on both sets of square classes.
  const common=[...a.table.keys()].filter(q=>b.table.has(q)).sort((x,y)=>Number(x-y));
  // Unlike proportional maps, a dense change to monic right pivots
  // requires quadratic elimination on both sets of rational images.
  if(common.length>16)return;
  const axes=span(common)!.axes;
  const primitive:Form=new Map(axes.map(q=>[q,1n]));
  if(!axes.length)primitive.set(1n,1n);
  const joint=jointSum(a.form,b.form);
  if(!joint)return;
  const targets=common.map(q=>new Map([[q,1n]])).concat(primitive);
  const project=(form:Form,targets:Form[],mode:'basis'|'joint'='basis')=>{
    const chart=traces(form,targets,mode),minimal=tools.fromSums(chart.powers);
    return {minimal,maps:largeImages(minimal,chart)};
  };
  const x=project(a.form,targets),y=project(b.form,targets);
  const z=project(joint.form,[a.form,b.form],'joint');
  const pair=(i:number)=>({left:x.maps[i],right:y.maps[i]});
  const minimal=axes.length?tools.fromSums(traces(primitive).powers):[integer(-1n),integer(1n)];
  return {leftMinimal:x.minimal,rightMinimal:y.minimal,basis:common.map((_,i)=>pair(i)),
    primitive:pair(common.length),minimal,
    joint:{weight:joint.weight,minimal:z.minimal,left:z.maps[0],right:z.maps[1]}};
}

function order(a:Root,b:Root){
  if(a.f.length!==b.f.length)return a.f.length-b.f.length;
  for(let i=0;i<a.f.length;i++)if(compare(a.f[i],b.f[i]))return Number(compare(a.f[i],b.f[i]));
  return Number(compare(a.interval[0],b.interval[0])||compare(a.interval[1],b.interval[1]));
}

export function radicalSums(tools:Tools){
  const {small,fromSums,interpolator,verifies}=tools;
  return (a:Root,b:Root)=>{
    if(Math.max(a.f.length,b.f.length)<9||Math.max(a.f.length,b.f.length)>129||
       !small(a.f,bits(a.f))||!small(b.f,bits(b.f)))return;
    const x=signedForm(a,tools),y=x&&signedForm(b,tools);
    if(!x||!y)return;
    // The intersection has rank dim X + dim Y - dim(X+Y). It can be
    // nontrivial without a single common literal radicand. Ascending
    // greedy selection keeps the previous chart for independent unions.
    const axes=span([...x.keys(),...y.keys()].sort((u,v)=>Number(u-v)))?.axes;
    if(!axes||axes.length===x.size+y.size||axes.reduce((s,d)=>s+d,0n)>maxSum)return;
    const parent=axes.length===Math.max(x.size,y.size)?(order(a,b)>0?a:b):undefined;
    const form:Form=parent===a?x:parent===b?y:new Map(axes.map(q=>[q,1n]));
    const data=traces(form,[x,y]),f=fromSums(data.powers);
    for(const [root,t] of [[a,x],[b,y]] as const){
      const p=t===form?f:fromSums(traces(t).powers);
      if(p.some((q,i)=>compare(q,root.f[i])))return;
    }
    if(!small(f,bits(f)))return;
    const lo=axes.reduce((s,q)=>s+integerRoot(q<<256n),0n);
    const field=parent??{f,interval:selectedInterval(f,fraction(lo-1n,unit),fraction(lo+BigInt(axes.length)+1n,unit))};
    if(data.vectors.length){
      // Each complete input polynomial has exactly the independent
      // sign choices as roots. Its certified bracket intersects just
      // one of their outward enclosures, fixing the signed target.
      const maps=largeImages(f,data);
      if(maps.every(p=>small(p,2048n)))return {...field,maps};
      return;
    }
    const project=interpolator(f);
    const maps=[a,b].map((g,i)=>g===parent?[zero,one]:project(data.mixed[i]));
    if(maps.every((p,i)=>small(p,2048n)&&verifies(field,p,i?b:a)))return {...field,maps};
  };
}
