import {mathLimits,type ExactComplexInput,type IdealSolution} from '@projective3d/contracts';
import {complexCoordinates,complexSlots} from './complex-roots.ts';
import {CoefficientField} from './equations.ts';
import {constant,type Ring} from './ideal.ts';
import {standardBoxes} from './ag-invariants.ts';
import {coefficient,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {common,decompose,divRem,encode,integerRoot} from './roots.ts';
import {powerBounds,rational} from './selected-field.ts';
import {gradedRatios,layerLengths,localLengthLayers,localLengthRatios} from './trace-quotient.ts';
import {transverseFiltration} from './infinity-filtration.ts';
import {selectedLengthLayers} from './infinity-selected.ts';

type Bounds=readonly [bigint,bigint];
type Box=readonly [Bounds,Bounds];
type Layers=ReturnType<typeof localLengthLayers>;
const zero:Bounds=[0n,0n];
const sum=([a,b]:Bounds,[c,d]:Bounds):Bounds=>[a+c,b+d];
const scale=([a,b]:Bounds,[n,d]:Q):Bounds=>{
  const lo=n<0n?b*n:a*n,hi=n<0n?a*n:b*n;
  return [lo/d-(lo%d<0n?1n:0n),hi/d+(hi%d>0n?1n:0n)];
};

// Points of a Cartesian block may use unrelated selected roots in each
// coordinate. Bound each separately, without choosing any new conjugates
// or trying to construct their compositum. All endpoints are integers
// with a common implicit denominator 2^bits.
function rectangles(r:Ring,bits:bigint){
  const unit=1n<<bits,one:Bounds=[unit,unit],limit=unit<<16384n;
  const cache=new Map<string,Bounds>();
  function real(s:string,depth=0):Bounds{
    if(rational.test(s))return scale(one,coefficient(s));
    const old=cache.get(s);
    if(old)return old;
    r.spend(s.length+1);
    if(depth>64||!s)throw new Error('局部坐标的根式层数超出预算');
    // Only read the scalar forms emitted by selectedCoordinates and
    // reciprocal lifts. In particular sqrt(a)+sqrt(b) is a sum, and
    // sqrt(a+b) has a single radicand. No floating-point parser is used.
    const inner=(x:string)=>real(x,depth+1);
    let level=0,multiply=-1;
    for(let i=0;i<s.length;i++){
      if(s[i]==='(')level++;
      else if(s[i]===')')level--;
      else if(!level&&s[i]==='+')return sum(inner(s.slice(0,i)),inner(s.slice(i+1)));
      else if(!level&&s[i]==='*')multiply=i;
      if(level<0)throw new Error('局部坐标括号不匹配');
    }
    if(level)throw new Error('局部坐标括号不匹配');
    if(multiply>=0)return product(inner(s.slice(0,multiply)),inner(s.slice(multiply+1)));
    if(s[0]==='-'){
      const [a,b]=inner(s.slice(1));return [-b,-a];
    }
    if(s.startsWith('(')&&s.endsWith(')'))return inner(s.slice(1,-1));
    if(s.startsWith('sqrt(')&&s.endsWith(')')){
      const [lo,hi]=inner(s.slice(5,-1));
      if(hi<0n)throw new Error('非实坐标的根式未通过实性检查');
      return [integerRoot((lo>0n?lo:0n)*unit),integerRoot(hi*unit)+1n];
    }
    const field=new CoefficientField([s]),p=field.read(s);
    r.spend(field.f.length*Number(bits/8n)+p.length);
    const bounds=powerBounds(field.f,field.interval,bits);
    const result=p.reduce<Bounds>((v,q,i)=>sum(v,scale(bounds[i],q)),zero);
    cache.set(s,result);
    return result;
  }
  const point=(x:ExactComplexInput):Box=>typeof x==='string'?[real(x),zero]:[real(x[0]),real(x[1])];
  function product([a,b]:Bounds,[c,d]:Bounds):Bounds{
    const p=[a*c,a*d,b*c,b*d];
    const lo=p.reduce((x,y)=>x<y?x:y)>>bits,hi=-((-p.reduce((x,y)=>x>y?x:y))>>bits);
    if(lo < -limit||hi>limit)throw new Error('局部长度分层的区间位长超出预算');
    return [lo,hi];
  }
  function mul([a,b]:Box,[c,d]:Box):Box{
    r.spend(Number(bits/16n));
    const [l,h]=product(b,d);
    return [sum(product(a,c),[-h,-l]),sum(product(a,d),product(b,c))];
  }
  function evaluate(terms:ReturnType<typeof localLengthRatios>,coordinates:ExactComplexInput[]):Box{
    let u=zero,v=zero;
    for(const {q,powers} of terms){
      let term:Box=[scale(one,q),zero];
      for(const [i,n] of powers){
        const x=point(coordinates[i]);
        for(let k=0;k<n;k++)term=mul(term,x);
      }
      u=sum(u,term[0]);v=sum(v,term[1]);
    }
    return [u,v];
  }
  function local(terms:ReturnType<typeof localLengthRatios>,coordinates:ExactComplexInput[],multiplicity:number,allowZero=false){
    const [[a,b],[c,d]]=evaluate(terms,coordinates),m=BigInt(multiplicity);
    // Local lengths are positive integers. Ceil the lower endpoint
    // and floor the upper one, including negative or straddling bounds.
    const low=-((-a*m)>>bits),high=(b*m)>>bits;
    if(c>0n||d<0n||low>high)throw new Error('局部长度未通过实整数校验');
    if(low===high&&low>=(allowZero?0n:1n)&&high<=BigInt(Number.MAX_SAFE_INTEGER))return Number(low);
  }
  return {local};
}

// Low-degree layers are normally lifted lazily by ComplexSectionPoint.
// A projective length needs a slot for each point. Keep the original
// univariate map and order, and never install a partial list.
export function liftChartPoints(solution:IdealSolution){
  const {complex,complexRoots,supportDegree,roots}=solution;
  if(!complex||complexRoots||solution.nonRealReason||!supportDegree)return;
  try{
    const map=complex.map.map(p=>p.map(coefficient));
    const lifted=complex.factors.flatMap(f=>f.nonReal?
      complexCoordinates(f,map,false).map(({coordinates,multiplicity})=>({coordinates,multiplicity})):[]);
    if(lifted.length+roots.length===supportDegree&&lifted.reduce((n,p)=>n+p.multiplicity,0)===solution.nonReal)
      solution.complexRoots=lifted;
  }catch{/* A certified count remains useful without individual coordinates. */}
}

type Profile=NonNullable<IdealSolution['nonRealLengthLayers']>;

// A common separating element labels every geometric point, even when
// its real/imaginary parts have no encodable joint extension. Intersect
// both square-free partitions on that SAME element. Each nonreal root
// of the gcd has the stated pair of lengths, not their average.
function separators(r:Ring,data:Layers,pivot:number,solution:IdealSolution,length:number){
  const descriptors:Profile=[];
  const coordinateMap=data.coords.slice(pivot,2);
  let support=0,degree=0,total=0,bytes=0;
  for(const slice of data.sliceFactors()){
    for(const layer of data.factors){
      r.spend(slice.coefficients.length*layer.coefficients.length);
      const f=common(slice.coefficients.map(coefficient),layer.coefficients.map(coefficient));
      if(f.length<2)continue;
      const {factors}=decompose(f);
      if(factors.length!==1||factors[0].multiplicity!==1)return;
      if(layer.multiplicity<slice.multiplicity)return;
      support+=f.length-1;
      degree+=(f.length-1)*slice.multiplicity;
      total+=(f.length-1)*layer.multiplicity;
      if(!factors[0].nonReal)continue;
      const map=coordinateMap.map(p=>divRem(p,f).r.map(encode));
      const descriptor={count:factors[0].nonReal,multiplicity:slice.multiplicity,
        localMultiplicity:layer.multiplicity,proof:'separator' as const,coefficients:f.map(encode),map};
      bytes+=JSON.stringify(descriptor).length;
      if(bytes>mathLimits.requestBytes)return;
      descriptors.push(descriptor);
    }
  }
  if(support===solution.supportDegree&&degree===solution.degree&&total===length)return descriptors;
}

function refineComplex(r:Ring,descriptors:Profile,solution:IdealSolution,mode?:'tower'|'extended'){
  const roots:NonNullable<IdealSolution['complexRoots']>=[];
  for(const item of descriptors){
    const factor={coefficients:item.coefficients!,multiplicity:1,nonReal:item.count};
    const map=item.map!.map(p=>p.map(coefficient));
    for(const {coordinates} of complexSlots(factor,map,mode&&{ring:r,mode}))
      roots.push({coordinates,multiplicity:item.multiplicity,localMultiplicity:item.localMultiplicity});
  }
  if(roots.length+solution.roots.length!==solution.supportDegree||
    roots.reduce((n,p)=>n+p.multiplicity,0)!==solution.nonReal)return;
  return roots;
}

// Install only a complete certificate. The measured total, all known
// real lengths and both slice counts are independent consistency checks.
// A single remaining conjugate pair has equal local lengths because
// complex conjugation preserves the original real ideal and its slice.
function certifyMissing(solution:IdealSolution,layers:Profile|undefined,uniform:()=>number|undefined){
  const {degree,supportDegree,nonReal,projectiveLength,roots}=solution;
  if(!degree||!supportDegree||!nonReal||!projectiveLength||!solution.nonRealReason||
    solution.complexRoots||roots.some(p=>!p.localMultiplicity))return;
  const count=supportDegree-roots.length;
  const real=roots.reduce((s,p)=>s+p.localMultiplicity!,0);
  if(count===2){
    layers=[{count,multiplicity:nonReal/2,localMultiplicity:(projectiveLength-real)/2,proof:'conjugate-pair'}];
  }else if(!layers&&nonReal===count){
    // Nonreal multiplicities are positive, so equality of the weighted
    // and unweighted counts proves every slice point is simple.
    const localMultiplicity=uniform();
    if(localMultiplicity)layers=[{count,multiplicity:1,localMultiplicity,proof:'uniform-ratio'}];
  }
  const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
  if(!layers?.length||JSON.stringify(layers).length>mathLimits.requestBytes||
    layers.some(l=>![l.count,l.multiplicity,l.localMultiplicity].every(positive)||
      l.count%2||l.localMultiplicity<l.multiplicity))return;
  if(layers.reduce((n,l)=>n+l.count,0)!==count||
    layers.reduce((n,l)=>n+l.count*l.multiplicity,0)!==nonReal||
    roots.reduce((n,p)=>n+p.multiplicity,0)+nonReal!==degree||
    layers.reduce((n,l)=>n+l.count*l.localMultiplicity,real)!==projectiveLength)return;
  solution.nonRealLengthLayers=layers;
}

const precisions=[96n,192n,384n,768n,1536n];

// If the only relation containing Z is monic in Z of degree d, the
// quotient is finite free of rank d over the remaining coordinates.
// Each local factor above a fixed base point is free of rank equal to
// its fibre multiplicity (idempotents lift over the Artin base). That
// rank is unchanged by setting earlier coordinates to zero, so it
// cancels from the full/slice length ratio, even at ramified points.
function compressedRatios(r:Ring,full:P[],away:P[],previous:P[],length:number,pivot:number){
  function remove(rows:P[],axis:number){
    const involved=rows.filter(p=>{
      r.spend(p.size+1);
      return [...p.values()].some(t=>t.powers[axis]);
    });
    if(involved.length!==1)return;
    const [relation]=involved,terms=[...relation.values()];
    const d=Math.max(...terms.map(t=>t.powers[axis]));
    if(d<2||!terms.every(t=>t.powers[axis]!==d||t.powers.every((k,i)=>i===axis||!k)))return;
    const reduced=r.basis([r.variable(axis),...rows.filter(p=>p!==relation)]);
    if(standardBoxes(r,reduced).degree*BigInt(d)!==standardBoxes(r,rows).degree)return;
    return {d,reduced};
  }
  for(let axis=pivot;axis<2;axis++){
    const next=remove(full,axis);
    if(!next||length%next.d)continue;
    if(!away.some(constant)){
      const other=remove(away,axis);
      if(!other||other.d!==next.d)continue;
      away=other.reduced;
    }
    full=next.reduced;
    length/=next.d;
  }
  return localLengthRatios(r,full,away,previous,length);
}

type LocalPoint=IdealSolution['roots'][number]|NonNullable<IdealSolution['complexRoots']>[number];
function pointLengths(points:LocalPoint[],bounds:ReturnType<typeof rectangles>[],ratio:ReturnType<typeof localLengthRatios>,
    pivot:number,selected?:string[],filtration?:{base:number}){
  const variable=ratio.some(t=>t.powers.some(([i])=>i>=pivot&&i<2));
  const pending:[LocalPoint,number][]=[];
  for(const p of points){
    const exact=variable?('coordinates' in p?p.coordinates:p.exact):Array<string>(2-pivot).fill('0');
    if(!exact||exact.length!==2-pivot)continue;
    const coordinates:ExactComplexInput[]=[...Array<string>(pivot).fill('0'),...exact,'0',...selected??[]];
    for(const box of bounds){
      const contribution=box.local(ratio,coordinates,filtration?1:p.multiplicity,!!filtration);
      if(contribution===undefined)continue;
      const m=contribution+(filtration?.base??0)*p.multiplicity;
      if(m<p.multiplicity||p.localMultiplicity!==undefined&&p.localMultiplicity!==m)
        throw new Error('局部长度与截片重数不一致');
      pending.push([p,m]);break;
    }
  }
  return pending;
}

// The X=1 chart has only W as a transverse coordinate. A proved W^d
// generator rules out all off-slice points. Require every coordinate
// and the total before publishing the optional fast path.
export function assignGradedInfinity(r:Ring,source:P[],solution:IdealSolution){
  if(!solution.degree||solution.degree<=128||!solution.supportDegree||solution.nonRealReason)return;
  try{
    const degree=solution.degree;
    return r.optional(250000,()=>{
      const data=gradedRatios(r,source,2,degree);
      if(!data)return;
      const copy={...solution};
      liftChartPoints(copy);
      const points=[...copy.roots,...copy.complexRoots??[]];
      const pending=pointLengths(points,precisions.map(bits=>rectangles(r,bits)),data.ratio,0);
      if(pending.length!==solution.supportDegree||pending.reduce((n,[,m])=>n+m,0)!==data.length)return;
      for(const [p,m] of pending)p.localMultiplicity=m;
      if(copy.complexRoots)solution.complexRoots=copy.complexRoots;
      solution.projectiveLength=data.length;
      return true;
    });
  }catch(error){if(!(error instanceof Error)||error.constructor!==Error)throw error;}
}

export function assignInfinityLengths(r:Ring,full:P[],away:P[],previous:P[],pivot:number,
    solution:IdealSolution,length:number,selected?:string[],mode?:'tower'|'extended'){
  const filtration=!selected&&pivot===0&&away.some(constant)&&solution.degree&&solution.supportDegree&&
    !solution.nonRealReason?transverseFiltration(r,full,solution.degree,solution.supportDegree,length):undefined;
  const ratio=filtration?layerLengths(r,filtration.reduced,solution.supportDegree!,filtration.rows):
    (solution.degree??0)>128?compressedRatios(r,full,away,previous,length,pivot):
    localLengthRatios(r,full,away,previous,length);
  const bounds=precisions.map(bits=>rectangles(r,bits));
  const variable=ratio.some(t=>t.powers.some(([i])=>i>=pivot&&i<2));
  let refined:IdealSolution['complexRoots'];
  let descriptors:Profile|undefined;
  // A constant multiplier on simple slice points needs no separator.
  // Repeated points can still have different local lengths in that case.
  if(!selected&&!solution.complexRoots&&solution.nonRealReason&&solution.nonReal&&solution.supportDegree&&
    (variable||solution.nonReal!==solution.supportDegree-solution.roots.length)){
    try{
      r.optional(40000,()=>{
        const data=localLengthLayers(r,full,away,previous,solution.supportDegree!,length);
        descriptors=separators(r,data,pivot,solution,length);
        if(variable&&data.factors.length>1&&descriptors)refined=refineComplex(r,descriptors,solution,mode);
      });
    }catch{/* A missing complex lift must not suppress other local lengths. */}
  }
  const points=[...solution.roots,...refined??solution.complexRoots??[]];
  const pending=pointLengths(points,bounds,ratio,pivot,selected,filtration);
  // The auxiliary quotient includes all conjugate embeddings. Only
  // complete matches in the chosen embedding can give the chart total.
  const sum=pending.reduce((n,[,m])=>n+m,0);
  if(sum>length||!selected&&pending.length===solution.supportDegree&&sum!==length)
    throw new Error('局部长度之和与全片长度不一致');
  if(selected&&pending.length===solution.supportDegree)solution.projectiveLength=sum;
  else if(selected&&!variable&&solution.degree){
    // The ratio is constant over the chosen coefficient fibre. This
    // proves the total even if some coordinates cannot be encoded.
    for(const box of bounds){
      const total=box.local(ratio,['0','0','0',...selected],solution.degree);
      if(total===undefined)continue;
      if(total<sum||total<solution.degree||total>length)throw new Error('所选纤维总长度不一致');
      solution.projectiveLength=total;break;
    }
  }
  for(const [p,m] of pending)p.localMultiplicity=m;
  if(refined){
    solution.complexRoots=refined;
    delete solution.nonRealReason;
    return;
  }
  if(!selected&&solution.projectiveLength!==length)return;
  function constantLength(multiplicity:number){
    if(variable||filtration)return;
    for(const box of bounds){
      const value=box.local(ratio,['0','0','0',...selected??[]],multiplicity);
      if(value!==undefined)return value;
    }
  }
  if(selected&&!variable&&solution.nonRealReason&&!solution.complexRoots&&solution.supportDegree&&
    solution.supportDegree-solution.roots.length>2&&solution.nonReal!==solution.supportDegree-solution.roots.length){
    try{descriptors=r.optional(10000,()=>selectedLengthLayers(r,full,pivot,selected,solution,constantLength));}
    catch{/* The selected total is independent of this optional partition. */}
  }
  certifyMissing(solution,descriptors,()=>constantLength(1));
}
