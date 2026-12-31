import {mathLimits,type ExactComplexInput,type GeometryValue,type HomogeneousInput,type Section} from '@projective3d/contracts';
import {pairLimit,quadraticPairs,type PairLift} from './complex-quadratic.ts';
import {radialChart,type RadialChart} from './radial-chart.ts';
import {unitOrbits} from './cyclotomic.ts';
import {rationalOrbits} from './selected-factor.ts';
import {Ring} from './ideal.ts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {add,common,compare,decompose,difference,divide,divRem,encode,isolatedCoordinates,
  midpoint,negate,one,product,quotient,rootTest,scale,valueAt,zero,type Interval,type Poly} from './roots.ts';

type Pair<T>=readonly [T,T];
type Layer=Section['factors'][number];
export class ComplexLiftUnavailable extends Error {}
const integer=(n:number):Q=>[BigInt(n),1n];
const choose=(n:number,k:number)=>{
  let v=1n;
  for(let i=1;i<=k;i++)v=v*BigInt(n-i+1)/BigInt(i);
  return [v,1n] as Q;
};
function powers(f:Poly,n:number){
  const d=f.length-1,s=[integer(d)];
  for(let k=1;k<=n;k++){
    let v=zero;
    for(let j=1;j<=Math.min(k,d);j++)v=difference(v,times(f[d-j],j===k?integer(j):s[k-j]));
    s.push(v);
  }
  return s;
}
function monic(s:Poly){
  const n=s.length-1,f=Array<Q>(n+1).fill(zero);f[n]=one;
  for(let k=1;k<=n;k++){
    let v=zero;
    for(let j=1;j<=k;j++)v=difference(v,times(s[j],f[n-k+j]));
    f[n-k]=divide(v,integer(k));
  }
  return f;
}
const sub=(a:Poly,b:Poly)=>add(a,b.map(negate));
function interpolate(p:Poly,derivative:Poly,moments:Poly){
  // The polynomial part of p(T) sum m_j/T^(j+1) has value
  // u_i p'(lambda_i) at every root lambda_i.
  const rhs=Array<Q>(p.length-1).fill(zero);
  for(let k=0;k<moments.length;k++)for(let j=k+1;j<p.length;j++)
    rhs[j-1-k]=plus(rhs[j-1-k],times(moments[k],p[j]));
  let a=p,b=derivative,u:Poly=[],v:Poly=[one];
  while(b.length){
    const {q,r}=divRem(a,b);
    [a,b]=[b,r];[u,v]=[v,sub(u,product(q,v))];
  }
  if(a.length!==1)throw new Error('分离参数有重根');
  return mulMod(scale(u,divide(one,a[0])),rhs,p);
}
function mulMod(a:Poly,b:Poly,p:Poly){
  // Reduce each Horner step. The representation degree is bounded by n(n-1).
  let ans:Poly=[];
  for(let i=b.length-1;i>=0;i--){
    ans=add([zero,...ans],scale(a,b[i]));
    if(ans.length>=p.length)ans=sub(ans,scale(p,ans.at(-1)!));
  }
  return ans;
}
function evaluate(f:Poly,[u,v]:Pair<Poly>,p:Poly):Pair<Poly>{
  let a:Poly=[],b:Poly=[];
  for(let i=f.length-1;i>=0;i--){
    [a,b]=[add([f[i]],sub(mulMod(a,u,p),mulMod(b,v,p))),add(mulMod(a,v,p),mulMod(b,u,p))];
  }
  return [a,b];
}

// For the ordered pairs of distinct roots r_i,r_j, put u=(r_i+r_j)/2,
// v=(r_i-r_j)/(2i) and choose lambda=u+k v separating all pairs. Complex
// conjugation sends (i,j) to (conj(j),conj(i)), so a real lambda picks
// exactly a pair of non-real conjugates. No approximate root matching.
function separate(f:Poly,count:number){
  const n=(f.length-1)*(f.length-2);
  if(n<2)throw new Error('非实根计数与消元多项式不符');
  if(n>30)throw new ComplexLiftUnavailable('提取非实根时, 除去有理根后剩余无重因子的次数不能超过六次');
  if(f.some(([a,b])=>a.toString(2).length+b.toString(2).length>256))throw new ComplexLiftUnavailable('非实根提取的系数超过预算');
  const s=powers(f,n);
  for(const k of [1,2,3,4,5,6]){
    const real:Poly=[one],imag:Poly=[zero],c=integer(k),half:Q=[1n,2n];
    // Powers of (1-ik)/2 and its conjugate. Subtract the diagonal i=j.
    for(let i=0;i<n;i++){
      real.push(times(half,plus(real[i],times(c,imag[i]))));
      imag.push(times(half,difference(imag[i],times(c,real[i]))));
    }
    function trace(m:number,shift:number){
      let sum=negate(s[m+shift]);
      for(let j=0;j<=m;j++){
        const re=plus(times(real[j],real[m-j]),times(imag[j],imag[m-j]));
        sum=plus(sum,times(times(choose(m,j),re),times(s[j+shift],s[m-j])));
      }
      return sum;
    }
    const p=monic(Array.from({length:n+1},(_,i)=>trace(i,0)));
    const derivative=p.slice(1).map((v,i)=>times(v,integer(i+1)));
    if(common(p,derivative).length!==1)continue;
    const u=interpolate(p,derivative,Array.from({length:n},(_,i)=>trace(i,1)));
    const v=scale(sub([zero,one],u),divide(one,c));
    const z=[u,v] as const;
    if(evaluate(f,z,p).some(x=>x.length))throw new Error('非实根代回原因子未通过');
    const {roots,factors}=decompose(p);
    if(roots.length!==count||roots.some(r=>r.multiplicity!==1))throw new Error('非实根计数不一致');
    return {k,p,z,roots,factors};
  }
  throw new ComplexLiftUnavailable('尚未找到能区分所有非实根的线性参数');
}

// v cannot vanish at a root of the separating polynomial, since the
// diagonal pairs were removed. Use exact interval refinement for its sign.
function negativeImaginary(p:Poly,v:Poly){
  const derivative=v.slice(1).map((c,i)=>times(c,integer(i+1)));
  const crosses=rootTest(quotient(v,common(v,derivative)));
  const contains=rootTest(p);
  return ([lo,hi]:Interval)=>{
    for(let i=0;i<192;i++){
      const val=valueAt(v,hi)[0];
      if(val&&!crosses([lo,hi]))return val<0n;
      const mid=midpoint(lo,hi);
      if(!valueAt(p,mid)[0])return valueAt(v,mid)[0]<0n;
      if(contains([lo,mid]))hi=mid;else lo=mid;
    }
    throw new ComplexLiftUnavailable('非实根的虚部判号超出预算');
  };
}
// For a reciprocal polynomial of degree 2m, f(z)/z^m is a degree-m
// polynomial in u=(z+1/z)/2. Each real u strictly inside (-1,1) yields a
// conjugate pair u +/- i sqrt(1-u^2). Some reciprocal polynomials also
// have nonreal roots off the circle: use this map only for a complete lift.
function unitPairs(f:Poly,layer:Layer,map:Poly[],radius?:RadialChart){
  const m=(f.length-1)/2;
  if(!Number.isInteger(m)||m>18||f.some((q,i)=>compare(q,f[2*m-i])!==0n))return;
  const two=integer(2);
  let a=[two],b=[zero,two],p:Poly=[f[m]];
  // S_k=z^k+z^(-k) satisfies S_(k+1)=2u S_k-S_(k-1).
  for(let i=1;i<=m;i++){
    p=add(p,scale(b,f[m+i]));
    [a,b]=[b,sub([zero,...scale(b,two)],a)];
  }
  p=scale(p,divide(one,p.at(-1)!));
  const {roots,factors}=decompose(p);
  const inside=roots.filter(({interval:[lo,hi]})=>compare(lo,negate(one))>=0n&&compare(hi,one)<=0n&&
    compare(lo,one)<0n&&compare(hi,negate(one))>0n);
  if(inside.length*2!==layer.nonReal||inside.some(r=>r.multiplicity!==1))return;
  // Keep the imaginary part as B(u)*sqrt(1-u^2). Multiplication by z
  // maps (A,B) to (u*A-(1-u^2)*B,A+u*B), in the same real embedding.
  const shift=(q:Poly)=>q.length?divRem([zero,...q],p).r:[];
  function atZ(q:Poly){
    let re:Poly=[],im:Poly=[];
    for(let i=q.length-1;i>=0;i--){
      const t=shift(im);
      [re,im]=[add([q[i]],sub(add(shift(re),shift(t)),im)),add(re,t)];
    }
    return [re,im];
  }
  if(atZ(f).some(q=>q.length))throw new Error('互反多项式的共轭根回代失败');
  const radicand=divRem([one,zero,negate(one)],p).r;
  const rows=[radicand,[zero,one],[one],...map.flatMap(atZ)];
  const joined=radius&&radialChart(radius,p,rows);
  if(radius&&!joined)return;
  const extract=isolatedCoordinates(factors,rows);
  return inside.flatMap(({interval:[lo,hi]})=>{
    const values=joined?joined(lo,hi):compare(lo,hi)===0n?rows.map(q=>encode(valueAt(q,lo))):extract(1,encode(lo),encode(hi));
    if(!values)throw new ComplexLiftUnavailable('非实根的精确坐标超出长度限制');
    return ['-',''].map(sign=>{
      const pair=(i:number):ExactComplexInput=>{
        const b=values[2*i+2];
        const im=b==='0'?'0':sign+(b==='1'?'':'('+b+')*')+'sqrt('+values[0]+')';
        if(im.length>mathLimits.scalar)throw new ComplexLiftUnavailable('非实根的精确坐标超出长度限制');
        return [values[2*i+1],im];
      };
      return {coordinates:map.map((_,i)=>pair(i+1)),parameter:pair(0),weight:0,multiplicity:layer.multiplicity};
    });
  });
}

// For even powers, opposite roots share a centre. Instead write Z=R*U
// with R the positive root of R^d=|c| and U^d=sign(c). Remove the two
// real unit roots if present. The rest is reciprocal, and the unit-circle
// certificate checks every branch. Reuse the same R for all coordinates.
function scaledUnitPairs(f:Poly,layer:Layer,map:Poly[],options:PairLift,grouped=false){
  const d=f.length-1;
  if(!f[0][0]||f.slice(1,-1).some(q=>q[0]))return;
  // Preserve all previously supported slots. Try the new grouped
  // order only after the former lift, rational splits and symmetries.
  if(!grouped&&(d%2||d*layer.nonReal>pairLimit(options)))return;
  const positive=f[0][0]<0n,radius=f.slice();
  if(!positive)radius[0]=negate(radius[0]);
  const lifted=radialPairs(d,positive,radius,map.map(p=>divRem(p,f).r),layer.multiplicity,options);
  if(lifted?.pairs.length===layer.nonReal)return lifted.pairs;
}

// The largest orbit has degree phi(d) or phi(2d). Every other order
// divides this one, so its totient is a divisor of the same degree.
export function radialFits(d:number,positive:boolean,m:number,options:PairLift){
  const limit=pairLimit(options),angular=d-(d%2?1:positive?2:0);
  if(angular*m<=limit)return true;
  if(options.mode!=='extended'||2*m>limit)return false;
  let n=positive?d:2*d,degree=n;
  for(let i=2;i*i<=n;i++)if(n%i===0){
    degree-=degree/i;
    while(n%i===0)n/=i;
  }
  if(n>1)degree-=degree/n;
  return m*degree<=limit;
}

// The positive radius is isolated by R^m-q, m=d for rational
// powers or m=2d for a selected c with rational square. Odd powers
// have a single real direction, either +1 or -1 in the chosen fibre.
export function radialPairs(d:number,positive:boolean,radius:Poly,rows:Poly[],multiplicity:number,options:PairLift){
  const angular=d-(d%2?1:positive?2:0),m=radius.length-1;
  if(!radialFits(d,positive,m,options))return;
  const grouped=angular*m>pairLimit(options);
  options.ring.spend(m*m*(rows.length+1));
  const unit=[positive?negate(one):one,...Array<Q>(d-1).fill(zero),one];
  const {roots,factors}=decompose(radius);
  const root=roots.find(({interval:[lo,hi]})=>lo[0]>=0n&&hi[0]>0n);
  if(!root||roots.length!==(m%2?1:2))return;
  const [lo,hi]=root.interval;
  const indices=[...new Set([1,...rows.flatMap(p=>p.flatMap((q,k)=>q[0]?[k]:[]))])];
  const powers=indices.map(k=>[...Array<Q>(k).fill(zero),one]);
  const radial=compare(lo,hi)?isolatedCoordinates(factors,powers)(1,encode(lo),encode(hi)):
    powers.map(p=>encode(valueAt(p,lo)));
  if(!radial)return;
  const residual=d%2?quotient(unit,[unit[0],one]):positive?quotient(unit,[negate(one),zero,one]):unit;
  const directions:{coordinates:ExactComplexInput[];joined:boolean}[]=[];
  const orbits=grouped?unitOrbits(d,positive,n=>options.ring.spend(n)):[residual];
  for(const p of orbits){
    const degree=p.length-1;
    if(degree===1)continue; // real directions +/-1
    if(degree%2||m*degree>pairLimit(options))return;
    if(grouped)options.ring.spend(degree*degree*(powers.length+1));
    const layer={coefficients:p.map(encode),multiplicity,nonReal:degree};
    const joined=grouped&&degree>2&&!!compare(lo,hi);
    const part=unitPairs(p,layer,powers,joined?{ring:options.ring,radius,interval:root.interval,indices}:undefined);
    if(!part||part.length!==degree)return;
    directions.push(...part.map(({coordinates})=>({coordinates,joined})));
  }
  if(directions.length!==angular)return;
  let bytes=0;
  const pairs=directions.map(({coordinates,joined})=>{
    const component=(row:Poly,i:number)=>{
      const terms:string[]=[];
      for(const [k,q] of row.entries())if(q[0]){
        const j=indices.indexOf(k),x=coordinates[j],z=typeof x==='string'?(i?'0':x):x[i];
        if(z==='0')continue;
        const factors=[encode(q),joined?'1':radial[j],z].filter(s=>s!=='1');
        const term=factors.length>1?factors.map(s=>'('+s+')').join('*'):factors[0]??'1';
        terms.push(term);
      }
      const s=(terms.join('+')||'0').replaceAll(/alg\((?!extended;)/g,'alg(extended;');
      bytes+=s.length;
      if(bytes>mathLimits.requestBytes||s.length>mathLimits.scalar)throw new Error('幂根坐标编码超出预算');
      return s;
    };
    function pair(row:Poly):ExactComplexInput{
      const re=component(row,0),im=component(row,1);
      return im==='0'?re:[re,im];
    }
    return {coordinates:rows.map(pair),parameter:pair([zero,one]),weight:0,multiplicity,
      ...(grouped&&{block:true as const})};
  });
  return {pairs,roots,factors};
}

// A conjugate pair cannot straddle two rational factors. When the full
// pair algebra is too large, certify it one orbit at a time. New slots
// follow degree and then exact monic coefficients (constant first), with
// the existing conjugate order inside each orbit. No global real-part sort.
function orbitPairs(f:Poly,layer:Layer,map:Poly[],options:PairLift){
  const d=f.length-1,limit=pairLimit(options);
  if(options.mode!=='extended'||d>64)return;
  const small=d*(d-1)<=limit;
  const orbits=rationalOrbits(f,n=>options.ring.spend(n),small?30000:240000);
  if(!orbits||orbits.length<2||small&&orbits.some(p=>p.length>3))return;
  orbits.sort((a,b)=>{
    if(a.length!==b.length)return a.length-b.length;
    for(let i=0;i<a.length;i++){
      const sign=compare(a[i],b[i]);
      if(sign)return sign<0n?-1:1;
    }
    return 0;
  });
  const groups:{p:Poly;local:Layer}[]=[];
  let rest=f,count=0;
  for(const p of orbits){
    const n=p.length-1;
    if(n<1||compare(p[n],one))return;
    // Exact division connects each local quadratic certificate to the
    // original square-free layer, including any stripped rational roots.
    options.ring.spend(p.length*rest.length+n*n);
    const {q,r}=divRem(rest,p);
    if(r.length)return;
    rest=q;
    const {factors,roots}=decompose(p);
    if(factors.length!==1||factors[0].multiplicity!==1)return;
    const nonReal=n-roots.length;
    if(!nonReal)continue;
    if(nonReal%2||n*(n-1)>limit)return;
    count+=nonReal;
    groups.push({p,local:{...factors[0],multiplicity:layer.multiplicity}});
  }
  if(rest.length!==1||compare(rest[0],one)||count!==layer.nonReal)return;
  const points:ReturnType<typeof quadraticPairs>=[];
  let bytes=0;
  for(const {p,local} of groups){
    options.ring.spend(p.length*map.reduce((n,row)=>n+row.length,0));
    const lifted=scaledUnitPairs(p,local,map,options)??quadraticPairs(p,local,map,options);
    for(const point of lifted){
      for(const v of [point.parameter,...point.coordinates])
        bytes+=typeof v==='string'?v.length:v[0].length+v[1].length;
      if(bytes>mathLimits.requestBytes)throw new Error('共轭对坐标编码超出预算');
      points.push(point);
    }
  }
  // There is no single separating parameter for a concatenation of orbits.
  if(points.length===count)return points.map(p=>({...p,block:true as const}));
}

export function complexCoordinates(layer:Layer,map:Poly[],reciprocal=true,pairLift?:PairLift){
  const original=layer.coefficients.map(coefficient);
  const normalized=scale(original,divide(one,original.at(-1)!));
  let f=normalized;
  for(const {interval:[a,b]} of decompose(f).roots)if(!compare(a,b))f=quotient(f,[negate(a),one]);
  if(reciprocal&&f.length>7&&f.every(([a,b])=>a.toString(2).length+b.toString(2).length<=256)){
    const lifted=unitPairs(f,layer,map);
    if(lifted)return lifted;
  }
  if(pairLift&&f.length>7){
    // Preserve room for the other Cartesian factors and their exact
    // coordinates, at one unit per 64 characters of the output budget.
    try{return pairLift.ring.optional(mathLimits.requestBytes/64,()=>
      scaledUnitPairs(normalized,layer,map,pairLift)??
        quadraticPairs(f,layer,map,pairLift,normalized,()=>orbitPairs(f,layer,map,pairLift),
          ()=>scaledUnitPairs(normalized,layer,map,pairLift,true)));}
    catch(error){
      if(!(error instanceof Error)||error.constructor!==Error||error.name!=='Error')throw error;
      throw new ComplexLiftUnavailable('非实根提升未完成, '+error.message);
    }
  }
  const {k,p,z,roots,factors}=separate(f,layer.nonReal);
  const rows=[z,...map.map(q=>evaluate(q,z,p))].flat();
  // Keep both conjugates in one embedding. Otherwise a simple line through
  // them would demand the tensor product of two copies of the same field.
  const negative=negativeImaginary(p,z[1]);
  const lower=roots.filter(({interval})=>negative(interval));
  if(lower.length*2!==layer.nonReal)throw new Error('非实根未能成对分离');
  const conjugates=[rows,rows.map((q,i)=>i%2?q.map(negate):q)]
    .map(coords=>({coords,extract:isolatedCoordinates(factors,coords)}));
  return lower.flatMap(({interval:[lo,hi]})=>conjugates.map(({coords,extract})=>{
    const values=compare(lo,hi)===0n?coords.map(r=>encode(valueAt(r,lo))):extract(1,encode(lo),encode(hi));
    if(!values)throw new ComplexLiftUnavailable('非实根的精确坐标超出长度限制');
    const pair=(i:number):ExactComplexInput=>[values[2*i],values[2*i+1]];
    return {coordinates:map.map((_,i)=>pair(i+1)),
      parameter:pair(0),weight:k,multiplicity:layer.multiplicity};
  }));
}

// Drawing indices and materialised ideal results must agree, including
// on a later reopen. Low-level projections have their own natural order.
function extendedScalar(s:string){
  const value=s.replace(/\balg\((?!extended;)/g,'alg(extended;');
  if(value.length>mathLimits.scalar)throw new ComplexLiftUnavailable('非实根的精确坐标超出长度限制');
  return value;
}
function extendedCoordinate(v:ExactComplexInput):ExactComplexInput{
  return typeof v==='string'?extendedScalar(v):[extendedScalar(v[0]),extendedScalar(v[1])];
}
export function complexSlots(layer:Layer,map:Poly[],pairLift?:PairLift){
  const points=complexCoordinates(layer,map,true,pairLift&&{...pairLift,order:'slots'});
  // A reciprocal shortcut and the small separating algebra can both
  // return ordinary certificates. Keep the requested field on the
  // parameter and on every coordinate, independent of sibling layers.
  if(pairLift?.mode!=='extended')return points;
  return points.map(p=>({...p,parameter:extendedCoordinate(p.parameter),
    coordinates:p.coordinates.map(extendedCoordinate)}));
}

function lift(layer:Layer,map:Poly[],extended:boolean){
  if(map.length!==4)throw new Error('射影坐标需要四个分量');
  const policy:PairLift|undefined=extended?{mode:'extended',ring:new Ring(['t'])}:undefined;
  const points=policy?complexSlots(layer,map,policy):complexCoordinates(layer,map,false);
  return points.map(p=>{
    for(const value of [p.parameter,...p.coordinates])if(typeof value!=='string')Object.freeze(value);
    return Object.freeze({...p,coordinates:Object.freeze(p.coordinates) as unknown as HomogeneousInput});
  });
}

// Compute only on explicit extraction, once per layer per evaluation. The
// map and layer are exact result data, never reconstructed from a preview.
type Entry={rows:string[][];count:number;multiplicity:number;roots:ReturnType<typeof lift>};
const cache=new WeakMap<Layer,Entry>(),extendedCache=new WeakMap<Layer,Entry>();
type ComplexRoot=ReturnType<typeof lift>[number]&Pick<GeometryValue,'multiplicityScope'>&{block?:true};
export function complexSectionPoint(value:GeometryValue,index:number,extended=false):ComplexRoot|undefined{
  if(!Number.isSafeInteger(index)||index<1)return;
  const {section,system}=value;
  function choose(factors:Section['factors'],map:readonly (readonly string[])[],useExtended=extended){
    for(const layer of factors){
      if(index>layer.nonReal){index-=layer.nonReal;continue;}
      const slots=useExtended?extendedCache:cache;
      const rows=[layer.coefficients,...map];
      let entry=slots.get(layer);
      if(!entry||entry.count!==layer.nonReal||entry.multiplicity!==layer.multiplicity||
          entry.rows.length!==rows.length||entry.rows.some((r,i)=>
            r.length!==rows[i].length||r.some((s,j)=>s!==rows[i][j]))){
        const roots=lift(layer,map.map(p=>p.map(coefficient)),useExtended);
        entry={rows:rows.map(r=>r.slice()),count:layer.nonReal,multiplicity:layer.multiplicity,roots};
        slots.set(layer,entry);
      }
      return entry.roots[index-1];
    }
  }
  if(section?.complexMap)return choose(section.factors,section.complexMap);
  // A norm can count the nonreal roots in the selected embedding without
  // providing a certified map to their coordinates. Count distinct slots.
  if(section&&index>0&&index<=section.factors.reduce((n,f)=>n+f.nonReal,0))
    throw new Error('已计数的非实根尚不能精确提取');
  for(const [i,{complex,complexRoots,complexExtended,nonRealReason,supportDegree,roots}] of system?.charts.entries()??[]){
    const pivot=[3,0,1,2][i];
    if(nonRealReason){
      // Without a count we cannot locate the first slot of a later chart.
      if(supportDegree===undefined)throw new ComplexLiftUnavailable(nonRealReason);
      const count=supportDegree-roots.length;
      if(index<=count)throw new Error(nonRealReason);
      index-=count;
      continue;
    }
    // Local lengths at infinity may also materialise the coordinates
    // of a univariate layer. Keep its original separating parameter.
    if(complexRoots&&!complex){
      if(index>complexRoots.length){index-=complexRoots.length;continue;}
      const point=complexRoots[index-1];
      if(!point)return;
      const v=extended||complexExtended?point.coordinates.map(extendedCoordinate):point.coordinates;
      const h=pivot===3?[...v,'1']:[...Array<string>(pivot).fill('0'),'1',...v.slice(0,2-pivot),'0'];
      // A Cartesian product has no global separating parameter. The chosen
      // coordinate labels a block only, not an ordering of the full set.
      const parameter=v.find(x=>typeof x!=='string'&&x[1]!=='0');
      if(!parameter||h.length!==4)throw new Error('非实根缺少复坐标');
      return {coordinates:[h[0],h[1],h[2],h[3]],multiplicity:point.multiplicity,block:true,
        parameter,weight:1,...(pivot!==3&&{multiplicityScope:'infinity-slice' as const})};
    }
    if(!complex)continue;
    const v=complex.map;
    const map=pivot===3?[...v,['1']]:[...Array<string[]>(pivot).fill([]),['1'],...v.slice(0,2-pivot),[]];
    const point=choose(complex.factors,map,extended||complexExtended);
    if(point)return pivot===3?point:{...point,multiplicityScope:'infinity-slice'};
  }
}
