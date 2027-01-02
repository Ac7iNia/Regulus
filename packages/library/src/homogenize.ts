import {affineWeight,inverseFrame,type Chart} from './coordinate-frame.ts';
import {mathLimits,type Equation,type HomogeneousInput} from '@projective3d/contracts';
import {one,zero} from './roots.ts';
import {integerPullback} from './form-factors-integer.ts';
import {recoverWeightRows} from './weight-recovery.ts';
import {add,coefficient,gcd,multiply,inputCoefficient,plus,times,constructionLimits,PolynomialBudgetError,type Polynomial,type PolynomialLimits} from './polynomial.ts';
import {parseEquation} from './equations.ts';
import {frameRevision,matchesRows,rowRevision} from './equation-revision.ts';


type Term={powers:number[];coefficient:string};
const degreeOf=(powers:readonly number[])=>powers.reduce((sum,k)=>sum+k,0);
const dense=(d:number)=>(d+1)*(d+2)*(d+3)>6*constructionLimits.maxTerms;
const axes=[0,1,2,3];
// On h=1 any weight is 1 minus the other three. When eliminating w
// would exceed the budget, use the least costly pivot. If the final
// lift itself is too dense and one axis is absent, omit that one before
// expansion. In this case no cancellation can lower the leading degree.
export function sparseOrder(terms:readonly {powers:readonly number[]}[]){
  if(!terms.some(t=>t.powers[3]))return;
  const degrees=axes.map(i=>Math.max(...terms.map(t=>t.powers[i])));
  const omit=degrees.lastIndexOf(Math.min(...degrees));
  if(omit===3)return;
  if(!dense(degrees[3])){
    if(degrees[omit])return;
    const sizes=terms.map(t=>degreeOf(t.powers));
    if(!dense(Math.max(...sizes)-Math.min(...sizes)))return;
  }
  return [...axes.filter(i=>i!==omit),omit];
}
export const restoreOrder=(powers:readonly number[],order:number[])=>axes.map(i=>powers[order.indexOf(i)]);
function monomial(axis:number,sign=1n):Polynomial{
  const powers=[0,0,0,0];
  if(axis>=0)powers[axis]=1;
  return new Map([[powers.join(),{powers,value:[sign,1n]}]]);
}

// On h=1, w is either 1 or 1-x-y-z. Eliminate it before measuring
// the affine degree, so a cancellation cannot add a component at infinity.
function affineTerms(terms:Equation['terms'],step:(p:Polynomial,h:Polynomial,q:Polynomial)=>Polynomial,weight=-1){
  const replacement=[monomial(0,-1n),monomial(1,-1n),monomial(2,-1n),monomial(weight)].reduce(add);
  const byW=new Map<number,Polynomial>();
  for(const t of terms){
    const powers=[...t.powers],k=powers[3];
    powers[3]=0;
    if(!byW.has(k))byW.set(k,new Map());
    const group=byW.get(k)!,key=powers.join(),old=group.get(key),value=coefficient(t.coefficient);
    group.set(key,{powers,value:old?plus(old.value,value):value});
  }
  // An input exponent may be as large as MAX_SAFE_INTEGER. Iterate
  // occupied layers only, and skip empty gaps after exact cancellation.
  const empty:Polynomial=new Map();
  if(!byW.has(0))byW.set(0,empty);
  const [top,...rest]=[...byW.keys()].sort((a,b)=>b-a);
  let p=byW.get(top)!,k=top;
  for(const target of rest){
    if(![...p.values()].some(t=>t.value[0]))p=byW.get(target)!;
    else{
      if(k-target>constructionLimits.maxProducts)throw new PolynomialBudgetError('重心齐次化超出展开预算');
      for(let i=k-1;i>=target;i--)p=step(p,replacement,i===target?byW.get(i)!:empty);
    }
    k=target;
  }
  return encodeTerms(p);
}
function encodeTerms(p:Polynomial){
  return [...p.values()].filter(t=>t.value[0]).map(({powers,value})=>({powers,coefficient:inputCoefficient(value)}));
}

// An affine source can be used without forcing the expanded getter.
// Once the getter has run, every reuse also checks all materialized rows.
type Rows=Equation['terms'];
type AlgebraicSource={input:string;limits?:Partial<PolynomialLimits>};
type WeightLift={degree:number;frame:NonNullable<Equation['frame']>;affine:Rows;termCount:number;
  denseWorld?:true;spatialPower?:true;algebraic?:AlgebraicSource};
type LiftSource=Omit<WeightLift,'frame'|'denseWorld'|'spatialPower'>&{minimum?:number};
type Provenance={rows:Rows;revision:ReturnType<typeof rowRevision>;getter?:()=>Rows};
type ChartSource={degree:number;revision:ReturnType<typeof rowRevision>;terms:Rows;cost:number;affine?:Rows};
const compact=new WeakMap<Rows,ChartSource>();
const pending=new WeakMap<Equation,LiftSource>();
const expanded=new WeakMap<Equation,Provenance>();
const packets=new WeakMap<Equation,{source:LiftSource;frame:string;packet:WeightLift}>();
const liftRatio=2;
const copyRows=(terms:Rows)=>terms.map(({coefficient,powers})=>({coefficient,powers:[...powers]}));
const savedRows=(terms:Rows)=>Object.freeze(terms.map(({coefficient,powers})=>
  Object.freeze({coefficient,powers:Object.freeze([...powers])})));

function rememberChart(degree:number,rows:Rows,terms:Rows,cost:number,affine?:Rows){
  compact.set(rows,{degree,revision:rowRevision(rows),terms:copyRows(terms),cost,affine:affine&&savedRows(affine)});
}
function recoveredChart(e:Equation){
  const rows=e.terms,c=compact.get(rows);
  if(c&&e.degree===c.degree&&c.revision===rowRevision(rows))return c;
}
// A structured clone loses the deferred affine source. Retain at most
// one bounded, detached snapshot for display in this realm. It is not
// an input to exact arithmetic, where the original work charge applies.
let lastLift:{degree:number;frame:string;revision:ReturnType<typeof rowRevision>;affine:Rows}|undefined;
export function materializedLift<T extends Rows>(e:Equation,rows:T):T{
  const revision=rowRevision(rows);
  expanded.set(e,{rows,revision,getter:Object.getOwnPropertyDescriptor(e,'terms')?.get});
  const source=pending.get(e);
  if(source&&!source.algebraic&&source.degree===e.degree&&e.frame&&rows.length>=256&&rows.length<=8192&&
    source.affine.length*liftRatio<rows.length){
    const frame=frameRevision(e.frame);
    let size=frame.length+32*(rows.length+source.affine.length);
    for(const row of rows)size+=row.coefficient.length;
    for(const row of source.affine)size+=row.coefficient.length;
    if(size<=mathLimits.requestBytes/2)lastLift={degree:e.degree,frame,revision,affine:source.affine};
  }
  return rows;
}
export function restoredPreviewLift(e:Equation){
  const last=lastLift;
  if(!last||!e.frame||e.sourceChart||pending.has(e)||e.degree!==last.degree)return;
  const rows=Object.getOwnPropertyDescriptor(e,'terms')?.value as Rows|undefined;
  if(!rows||!matchesRows(rows,last.revision)||frameRevision(e.frame)!==last.frame)return;
  // Only borrow the coefficient data. Reconstruct a private equation
  // so that subsequent edits to either object cannot alias its rows.
  try{return unpackWeightLift({degree:e.degree,affine:last.affine,frame:e.frame,termCount:rows.length});}
  catch{return;}
}
function liftSource(e:Equation){
  const source=pending.get(e);
  if(!source||e.sourceChart)return;
  const known=expanded.get(e),descriptor=Object.getOwnPropertyDescriptor(e,'terms');
  // Before materialization the compact term list is authoritative, even
  // under a tracing accessor. Afterwards bind the actual exposed array
  // to that accessor, or to an explicit data property with the same rows.
  const same=descriptor&&('value' in descriptor?known?.rows===descriptor.value:
    !!descriptor.get&&(!known||known.getter===descriptor.get));
  if(e.degree===source.degree&&same&&
     (!known||known.revision===rowRevision(known.rows)))return source;
  pending.delete(e);
  packets.delete(e);
  expanded.delete(e);
}
export function rememberAlgebraicLift(e:Equation,affine:Rows,termCount:number,algebraic:AlgebraicSource){
  pending.set(e,{degree:e.degree,affine:savedRows(affine),termCount,algebraic});
}
export const liftTerms=(e:Equation)=>liftSource(e)?.affine;
export function termCount(e:Equation){
  // A changed coefficient cannot alter an already exposed array's
  // length. The full snapshot check belongs at actual chart reuse.
  const live=expanded.get(e);
  if(live){
    const descriptor=Object.getOwnPropertyDescriptor(e,'terms');
    if(descriptor?.get&&descriptor.get===live.getter)return live.rows.length;
  }
  return liftSource(e)?.termCount??e.terms.length;
}

function above(source:LiftSource,n:number){
  if(source.minimum!==undefined){
    if(source.minimum>n)return true;
    if(layerSize(source.degree)<=n)return false;
  }
  return source.termCount>n;
}
// Compare bounds only for an unexposed, validated lift. After materializing,
// even a length-only edit of the public rows must take effect immediately.
export function moreTermsThan(e:Equation,n:number){
  const source=!expanded.has(e)&&liftSource(e);
  return source?above(source,n):termCount(e)>n;
}

export function packWeightLift(e:Equation):WeightLift|undefined{
  if(!e.frame||e.sourceChart)return;
  let source=liftSource(e);
  if(!source){
    const chart=recoveredChart(e);
    if(!chart?.affine)return;
    const rows=e.terms;
    source={affine:chart.affine,degree:e.degree,termCount:rows.length};
    expanded.set(e,{rows,revision:chart.revision,getter:Object.getOwnPropertyDescriptor(e,'terms')?.get});
    pending.set(e,source);
  }
  const {affine,degree,algebraic}=source;
  if(!above(source,Math.max(255,affine.length*liftRatio)))return;
  const frame=frameRevision(e.frame),cached=packets.get(e);
  if(cached?.source===source&&cached.frame===frame)return cached.packet;
  // A d-th power of a row with four nonzero coefficients already covers
  // the entire world layer. Avoid expanding it just to transmit a chart.
  let denseWorld=false,spatialPower=false;
  try{
    const rows=weightRows(e.frame);
    denseWorld=rows.some((row,i)=>row.every(x=>x[0])&&affine.some(t=>t.powers[i]===degree));
    // A power involving all three spatial coordinates takes at least
    // C(d+2,2) products to expand before any cross-term cancellations.
    // This is only a transport hint. The sampling worker reconstructs
    // the ordered source, then verifies the chart and its full residual.
    if(!denseWorld&&!algebraic&&degree>12&&degree<=128&&degree%2===0&&
        (degree+1)*(degree+2)/2>=Math.max(128,4*affine.length))
      spatialPower=rows.some((row,i)=>row.slice(0,3).every(x=>x[0])&&affine.some(t=>t.powers[i]===degree));
  }catch{denseWorld=true;}
  // Never expose a writable reference to the source or the user's frame.
  const detached=structuredClone(e.frame);
  for(const row of detached){
    for(const value of row)if(typeof value!=='string')Object.freeze(value);
    Object.freeze(row);
  }
  // Most local display calls need only the two hints. Cloning or writing
  // the packet always obtains its exact, immutable count.
  const snapshot=source;
  const packet:WeightLift={degree,frame:Object.freeze(detached),affine,get termCount(){return snapshot.termCount;},
    ...denseWorld&&{denseWorld:true},...spatialPower&&{spatialPower:true}};
  if(algebraic){
    const {input,limits}=algebraic;
    packet.algebraic=Object.freeze({input,limits:limits&&Object.freeze({...limits})});
  }
  Object.freeze(packet);
  packets.set(e,{source,frame,packet});
  return packet;
}
export function unpackWeightLift(packet:WeightLift):Equation{
  const {degree,affine,termCount:count}=packet,frame=structuredClone(packet.frame);
  const scalar=(x:unknown)=>typeof x==='string'&&!!x.length&&x.length<=mathLimits.scalar;
  if(!Array.isArray(frame)||frame.length!==4||!Array.from(frame).every(p=>
    Array.isArray(p)&&p.length===4&&Array.from(p).every(x=>scalar(x)||
      Array.isArray(x)&&x.length===2&&scalar(x[0])&&scalar(x[1]))))
    throw new Error('重心方程的传输标架无效');
  if(packet.algebraic){
    // An isolated generator is identified by its original interval, not
    // by a numeric approximation or a new choice among conjugates.
    const {input,limits}=packet.algebraic;
    const e=parseEquation(input,frame,limits),restored=packWeightLift(e);
    if(!restored?.algebraic||e.degree!==degree||restored.termCount!==count||
       JSON.stringify(restored.affine)!==JSON.stringify(affine))throw new Error('代数重心方程的传输项不符');
    return e;
  }
  if(!Number.isSafeInteger(degree)||degree<=0||!Number.isSafeInteger(count)||count<256||
    count>constructionLimits.maxTerms||!affine.length||affine.length*liftRatio>=count||
    affine.some(t=>t.powers.length!==4||t.powers[3]!==0||degreeOf(t.powers)>degree||
      t.powers.some(k=>!Number.isSafeInteger(k)||k<0)||t.coefficient.length>mathLimits.scalar||
      !/^[-]?[1-9]\d*(?:\/[1-9]\d*)?$/.test(t.coefficient))||
    new Set(affine.map(t=>t.powers.join())).size!==affine.length||
    Math.max(...affine.map(t=>degreeOf(t.powers)))!==degree)
    throw new Error('重心方程的传输项无效');
  // Reuse construction's exact count, including cancellations. For a
  // deferred lift the count never allocates the ordered homogeneous rows.
  const restored=Object.assign(homogenize(copyRows(affine),'tetrahedron'),{frame});
  if(restored.degree!==degree||termCount(restored)!==count)
    throw new Error('重心方程的传输次数或项数不符');
  return restored;
}
// Constant shifts of a homogeneous form are frequent in slider gestures.
// Expand h^d once in lexicographic order using the multinomial formula.
// The last layer is the entire cache. Never retain any user coefficient.
type Weight={key:string;powers:number[];value:bigint;negative:string;slot:number};
let layer:{degree:number;rows:Weight[];top:Map<string,Weight>;distinct:Weight[]}|undefined;
function weights(d:number){
  if(layer?.degree===d)return layer.rows;
  if(dense(d))throw new PolynomialBudgetError('重心齐次化超出项数预算');
  const rows:Weight[]=[],factorial=[1n],slots=new Map<bigint,number>();
  const top=new Map<string,Weight>(),distinct:Weight[]=[];
  for(let i=1;i<=d;i++)factorial.push(factorial[i-1]*BigInt(i));
  for(let x=d;x>=0;x--)for(let y=d-x;y>=0;y--)for(let z=d-x-y;z>=0;z--){
    const w=d-x-y-z,powers=[x,y,z,w];
    const value=factorial[d]/(factorial[x]*factorial[y]*factorial[z]*factorial[w]);
    if(!slots.has(value))slots.set(value,slots.size);
    const row={key:powers.join(),powers,value,negative:String(-value),slot:slots.get(value)!};
    rows.push(row);
    if(!w)top.set(row.key,row);
    if(!distinct[row.slot])distinct.push(row);
  }
  layer={degree:d,rows,top,distinct};
  return rows;
}

// A structured clone loses the WeakMap entry. For F_d + c*h^d every
// term involving w must be the corresponding multinomial times c. Check
// ALL such rows in their generated order. Only the w-free layer needs
// subtraction, including pure powers that canceled in the input.
function constantLift(e:Equation,charge:(n:number)=>void){
  const d=e.degree;
  if(dense(d)||e.terms.length<d*(d+1)*(d+2)/6||e.terms.at(-1)?.powers[3]!==d)return;
  const rows=weights(d),c=coefficient(e.terms.at(-1)!.coefficient);
  charge(rows.length);
  const unit=c[0]===-1n&&c[1]===1n,scaled:string[]=[];
  let i=0;
  const top=new Map<string,string>();
  // The generator emits the non-cancelled input layer first, then all
  // untouched rows. Stream the latter directly, including zero checks.
  while(i<e.terms.length&&!e.terms[i].powers[3]){
    const t=e.terms[i++];
    top.set(t.powers.join(),t.coefficient);
  }
  const terms:Term[]=[];
  for(const row of rows){
    const p=row.powers,q=e.terms[i]?.powers;
    if(q&&p[0]===q[0]&&p[1]===q[1]&&p[2]===q[2]&&p[3]===q[3]){
      const expected=unit?row.negative:(scaled[row.slot]??=inputCoefficient(times(c,[row.value,1n])));
      if(e.terms[i++].coefficient!==expected)return;
    }else{
      if(p[3])return;
      const original=top.get(row.key);
      const value=plus(original?coefficient(original):zero,times(c,[-row.value,1n]));
      if(value[0])terms.push({powers:p.slice(),coefficient:inputCoefficient(value)});
    }
  }
  if(i!==e.terms.length)return;
  terms.push({powers:[0,0,0,d],coefficient:e.terms.at(-1)!.coefficient});
  return terms;
}
// A reopened mixed lift need not resemble a single multinomial layer.
// Apply w -> h-x-y-z by three integer shears. Unlike rational Horner,
// this clears the denominators just once, before the large cancellations.
function mixedBasis(e:Equation,charge:(n:number)=>void){
  if(e.degree<6||e.degree>64||e.terms.length<128||e.terms.length>constructionLimits.maxTerms||
    !e.terms.some(t=>t.powers[3]))return;
  const limit=constructionLimits.maxProducts,work={left:limit,maxTerms:constructionLimits.maxTerms};
  const minus:typeof one=[-1n,1n];
  let result:Equation;
  charge(e.terms.length);
  try{
    result=recoverWeightRows(e,work)??integerPullback(e,[[one,zero,zero,zero],[zero,one,zero,zero],
      [zero,zero,one,zero],[minus,minus,minus,one]],work);
  }catch{
    // Unrelated denominators can exceed the integer bit budget even
    // when the ordered rational expansion still fits.
    return;
  }finally{charge(limit-work.left);}
  return result.terms;
}
export function weightBasis(e:Equation,charge:(n:number)=>void):Equation{
  const packet=liftSource(e);
  if(packet)return liftAffine(e.degree,packet.affine,[0,1,2]);
  const known=recoveredChart(e);
  // A recovered chart must leave the same elimination budget after a
  // second call. Original pre-lift packets require no recovery work.
  if(known){
    if(known.cost)charge(known.cost);
    return {degree:e.degree,terms:copyRows(known.terms)};
  }
  let cost=0;
  const spend=(n:number)=>{charge(n);cost+=n;};
  const terms=constantLift(e,spend)??mixedBasis(e,spend)??affineTerms(e.terms,(p,h,q)=>{
    spend(p.size*h.size+q.size);
    const row=add(multiply(p,h,e.degree,true),q);
    if(row.size>constructionLimits.maxTerms)throw new PolynomialBudgetError('换基超出项数预算');
    return row;
  },3);
  if(terms.length<e.terms.length)rememberChart(e.degree,e.terms,terms,cost);
  return {degree:e.degree,terms};
}

// The sum of the normalized barycentric coordinates is exactly world W.
// Use it as a fourth local coordinate only with the corresponding rows.
// The defining equation itself always retains its ordinary xyzw semantics.
export function weightAxes(affine:Equation['terms']){
  const omit=axes.findLast(i=>affine.every(t=>!t.powers[i]));
  if(omit===undefined)throw new Error('重心仿射项没有消去一个权重');
  return axes.filter(i=>i!==omit);
}
export function weightRows(frame:readonly HomogeneousInput[],active=[0,1,2]){
  const rows=inverseFrame(frame);
  return [...active.map(i=>rows[i]),[zero,zero,zero,one]];
}
export function liftAffine(degree:number,affine:Equation['terms'],active:number[]):Equation{
  return {degree,terms:affine.map(({powers,coefficient})=>{
    const p=active.map(i=>powers[i]);
    return {powers:[...p,degree-degreeOf(p)],coefficient};
  })};
}
export function compactWeightChart(e:Equation){
  try{
    if(e.sourceChart){
      const {affine,frame}=e.sourceChart;
      const active=weightAxes(affine);
      return {equation:liftAffine(e.degree,affine,active),rows:weightRows(frame,active)};
    }
    if(!e.frame||e.degree<2)return;
    if(!liftSource(e)&&!recoveredChart(e)&&e.terms.length<=2*e.degree)return;
    let remaining=constructionLimits.maxProducts;
    const equation=weightBasis(e,n=>{
      if((remaining-=n)<0)throw new PolynomialBudgetError('换基超出展开预算');
    });
    if(equation.terms.length<termCount(e))return {equation,rows:weightRows(e.frame)};
  }catch{/* An unavailable local chart never changes the defining equation. */}
}

export function homogenize(terms:Term[],chart:Chart,overflow?:(degree:number,affine:Term[])=>Equation):Equation{
  let degree=Math.max(0,...terms.map(t=>degreeOf(t.powers)));
  if(!degree)throw new Error('方程须为非恒定多项式');
  // A homogeneous input is projective, even when h is one of its factors.
  if(terms.every(t=>degreeOf(t.powers)===degree))return {degree,terms};
  // w=1 is a projection of exponent vectors. Fold collisions before
  // measuring the degree, then lift by editing a single exponent.
  if(chart==='world'){
    const p:Polynomial=new Map();
    for(const term of terms){
      const powers=[...term.powers.slice(0,3),0],key=powers.join(),old=p.get(key);
      const c=coefficient(term.coefficient);
      p.set(key,{powers,value:old?plus(old.value,c):c});
    }
    terms=encodeTerms(p);
    degree=Math.max(0,...terms.map(t=>degreeOf(t.powers)));
    if(!degree)throw new Error(terms.length?'方程在仿射片上为非零常数':'方程在仿射片上恒等为零');
    for(const {powers} of terms)powers[3]=degree-degreeOf(powers);
    return {degree,terms};
  }
  let work=constructionLimits.maxProducts;
  function step(p:Polynomial,h:Polynomial,q:Polynomial){
    if((work-=p.size*h.size)<0)throw new PolynomialBudgetError('重心齐次化超出展开预算');
    const next=add(multiply(p,h,degree,true),q);
    if(next.size>constructionLimits.maxTerms)throw new PolynomialBudgetError('重心齐次化超出项数预算');
    return next;
  }
  const order=overflow&&sparseOrder(terms);
  if(order)terms=terms.map(t=>({...t,powers:order.map(i=>t.powers[i])}));
  if(terms.some(t=>t.powers[3])){
    terms=affineTerms(terms,step);
    degree=Math.max(0,...terms.map(t=>degreeOf(t.powers)));
    if(!degree)throw new Error(terms.length?'方程在仿射片上为非零常数':'方程在仿射片上恒等为零');
  }
  if(order&&overflow)return overflow(degree,terms.map(t=>({...t,powers:restoreOrder(t.powers,order)})));
  // W has already been eliminated. A term of degree k now needs a
  // four-variable power h^(degree-k). When that single layer exceeds
  // the expansion budget, first try the equivalent exact world chart.
  const padding=degree-Math.min(...terms.map(t=>degreeOf(t.powers)));
  if(overflow&&dense(padding))return overflow(degree,terms);
  try{return lift(terms,degree,chart,step,work);}
  catch(error){
    if(overflow&&error instanceof PolynomialBudgetError)return overflow(degree,terms);
    throw error;
  }
}
export const layerSize=(n:number)=>(n+1)*(n+2)*(n+3)/6;
type Monomials=readonly {powers:readonly number[]}[];

// Prove the old Horner pass fits before deferring it. At each step its
// support is contained in both the layer after removing the common
// monomial and the union of the individual translated h^k simplices.
// Use sums of their sizes as bounds, never as exact nonzero counts.
export function fitsLift(terms:Monomials,degree:number,padding:number,work:number,maxTerms=constructionLimits.maxTerms,ratio=8){
  if(dense(padding)||terms.length*ratio>=constructionLimits.maxTerms)return false;
  const gaps=terms.map(t=>degree-degreeOf(t.powers));
  const width=degree-axes.reduce((n,i)=>n+Math.min(...terms.map(t=>t.powers[i])),0);
  const sum=(k:number)=>gaps.reduce((n,g)=>g<k?n:n+layerSize(g-k),0);
  const size=(k:number)=>Math.min(layerSize(width-k),sum(k));
  if(size(0)<256||size(0)<=terms.length*ratio||size(0)>Math.min(maxTerms,constructionLimits.maxTerms)||
      sum(0)>constructionLimits.maxProducts)return false;
  for(let k=padding;k>0;k--)if((work-=4*size(k))<0)return false;
  return true;
}
// Clearing the common denominator makes each Horner step an integer
// sum. Keep the original groups and multiply/add sequence, including
// temporarily cancelled slots. Only the final rows need reduction.
function clearLiftDenominator(groups:Polynomial[]){
  const limit=1n<<8192n;
  let denominator=1n;
  for(const p of groups)for(const {value:[,b]} of p.values()){
    if(b<=0n||b>=limit)return;
    if(denominator%b)denominator=denominator/gcd(denominator,b)*b;
    if(denominator>=limit)return;
  }
  if(denominator<(1n<<64n))return;
  for(const p of groups)for(const {value:[a]} of p.values())if(a>=limit||a<=-limit)return;
  // Every scaled numerator has at most 16384 bits. Horner adds at
  // most 2*padding + log2(maxTerms) bits, checked before deferral.
  if(16384+2*groups.length+16>=mathLimits.scalar)return;
  for(const p of groups)for(const t of p.values())t.value=[t.value[0]*(denominator/t.value[1]),1n];
  return denominator;
}

// For decimal input, powers of two and five account for most of the
// denominator. Remove them in logarithmically many divisibility tests.
// An unrelated remaining denominator still uses the ordinary exact gcd.
function liftReducer(d:bigint){
  const twos=d&-d,fives:bigint[]=[];
  let other=d/twos;
  for(let k=5n;other%k===0n;k*=k)fives.push(k);
  fives.reverse();
  for(const k of fives)if(other%k===0n)other/=k;
  return (a:bigint):typeof one=>{
    if(!a)return zero;
    const v=a&-a;
    let g=v<twos?v:twos;
    if(fives.length&&a%5n===0n){
      let f=1n;
      for(const k of fives)if(d%(f*k)===0n&&a%(f*k)===0n)f*=k;
      g*=f;
    }
    if(other!==1n)g*=gcd(a,other);
    return [a/g,d/g];
  };
}
function fitsMixed(terms:Term[],degree:number,padding:number,work:number,cleared:boolean){
  if(cleared)return fitsLift(terms,degree,padding,work,constructionLimits.maxTerms,liftRatio);
  if(!fitsLift(terms,degree,padding,work,constructionLimits.maxTerms,liftRatio))return false;
  // A common denominator divides the product of all denominators.
  // The scaled numerator is bounded by n * 4^padding * 10^digits
  // at every step. Outside this sufficient bound check the actual pass.
  const digits=terms.reduce((n,t)=>n+t.coefficient.length,0);
  return 2*digits+padding+8<mathLimits.scalar;
}

// Only consumers of the exact count need this pass. Slice by x, y and
// z, accumulating the translated multinomial coefficients at common
// denominator. No ordered coefficient strings or full layer are stored.
export function measureLift<T>(terms:Monomials,degree:number,padding:number,
    accumulate:(prev:T|undefined,i:number,factor:bigint)=>T,nonzero:(value:T)=>boolean,skipSingle=false){
  const choose:bigint[][]=[[1n]];
  for(let i=1;i<=padding;i++){
    const row=choose[i-1];
    choose.push([1n,...row.slice(1).map((c,k)=>c+row[k]),1n]);
  }
  type Row={index:number;gap:number;weight:bigint};
  // For exact rational counting only, split the axis with the most
  // distinct exponents first. This permutation never affects expansion
  // order, algebraic arithmetic, or construction's original work charge.
  const order=[0,1,2];
  if(skipSingle){
    const counts=order.map(i=>new Set(terms.map(t=>t.powers[i])).size);
    order.sort((a,b)=>counts[b]-counts[a]);
  }
  function count(rows:Row[],axis:number):number{
    if(skipSingle&&rows.length){
      const {index,gap:k}=rows[0],p=terms[index].powers;
      // A common remaining monomial times the same power of the sum
      // has either its entire simplex or no support after cancellation.
      if(rows.length===1||rows.every(r=>r.gap===k&&order.every((j,i)=>i<axis||terms[r.index].powers[j]===p[j]))){
        if(rows.length>1){
          let value:T|undefined;
          for(const r of rows)value=accumulate(value,r.index,r.weight);
          if(!nonzero(value!))return 0;
        }
        return axis===0?layerSize(k):axis===1?(k+1)*(k+2)/2:k+1;
      }
    }
    if(axis===2){
      const z=new Map<number,T>();
      for(const {index,gap,weight} of rows)for(let i=0;i<=gap;i++){
        const key=terms[index].powers[order[2]]+i;
        z.set(key,accumulate(z.get(key),index,weight*choose[gap][i]));
      }
      let size=0;
      for(const value of z.values())if(nonzero(value))size++;
      return size;
    }
    const slices=new Map<number,Row[]>();
    for(const {index,gap,weight} of rows)for(let i=0;i<=gap;i++){
      const key=terms[index].powers[order[axis]]+i;
      if(!slices.has(key))slices.set(key,[]);
      slices.get(key)!.push({index,gap:gap-i,weight:weight*choose[gap][i]});
    }
    let size=0;
    for(const slice of slices.values())size+=count(slice,axis+1);
    return size;
  }
  return count(terms.map(({powers},index)=>({index,gap:degree-degreeOf(powers),weight:1n})),0);
}

// Remove a common lowest monomial. In the remaining simplex, a nonzero
// residue proves that the corresponding integer coefficient is nonzero.
// Zero residues always go back to the exact cancellation count.
// Reuse a bounded zero-padded layer. The extra coordinate on each low
// face makes all three predecessors valid, even on an axis. This scratch
// store holds only residues and is never shared with an Equation.
let residueLayer=new Float64Array(0);
function fullLift(terms:Monomials,scaled:bigint[],lowest:number,padding:number){
  if(terms.length<32||terms.length>256||padding>34)return false;
  const modulus=4000003,m=BigInt(modulus),s=padding+2,area=s*s,origin=area+s+1;
  if(scaled[lowest]%m===0n)return false;
  const base=terms[lowest].powers;
  if(residueLayer.length<area*s)residueLayer=new Float64Array(area*s);
  else residueLayer.fill(0,0,area*s);
  const layer=residueLayer;
  for(let i=0;i<terms.length;i++){
    const p=terms[i].powers;
    // The common exponent can itself be near MAX_SAFE_INTEGER.
    const k=origin+(p[0]-base[0])*area+(p[1]-base[1])*s+(p[2]-base[2]);
    layer[k]+=Number(scaled[i]%m);
  }
  // Descending xyz leaves the three predecessors untouched. The slot
  // itself holds the previous w contribution or the new w-free term.
  // Initial sums are <256*2^22. At most 11 steps before each reduction
  // keep all additions below 2^52. The quotient fits a signed word.
  for(let d=1;d<=padding;d++){
    const reduce=d%11===0||d===padding;
    for(let x=d;x>=0;x--)for(let y=d-x;y>=0;y--){
      const start=origin+x*area+y*s;
      for(let k=start+d-x-y;k>=start;k--){
        const value=layer[k]+layer[k-area]+layer[k-s]+layer[k-1];
        layer[k]=reduce?value-Math.trunc(value/modulus)*modulus:value;
        if(d===padding&&!layer[k])return false;
      }
    }
  }
  return true;
}
function mixedCount(groups:Polynomial[],degree:number,padding:number){
  // Horner's private groups already contain the checked rationals, or
  // their common integer scaling. Counting never changes their order.
  const terms=groups.flatMap(p=>[...p.values()]);
  const denominator=terms.reduce((d,{value:[,b]})=>d%b?d/gcd(d,b)*b:d,1n);
  const scaled=terms.map(({value:[a,b]})=>b===denominator?a:a*(denominator/b));
  // If the lowest monomial divides every other one, its h^padding
  // layer covers the whole support. A cancelled entry would force
  // G/gcd(G,c) to divide its multinomial coefficient, hence padding!,
  // where c is its scaled coefficient and G divides every other one.
  const i=terms.findIndex(t=>degree-degreeOf(t.powers)===padding);
  if(i>=0&&scaled[i]&&terms.every(t=>t.powers.every((k,j)=>k>=terms[i].powers[j]))){
    let g=0n;
    for(let j=0;j<scaled.length&&g!==1n;j++)if(i!==j)g=gcd(g,scaled[j]);
    if(g>1n){
      const divisor=g/gcd(g,scaled[i]);
      let factorial=1n;
      for(let k=2;k<=padding;k++)factorial*=BigInt(k);
      if(factorial%divisor)return layerSize(padding);
    }
    if(fullLift(terms,scaled,i,padding))return layerSize(padding);
  }
  return measureLift<bigint>(terms,degree,padding,(prev,i,n)=>(prev??0n)+scaled[i]*n,v=>!!v,true);
}

// Algebraic lifting inserts the translated powers in source order. A
// power h^k is in descending lexicographic order within its own group.
export function visitLift(terms:Monomials,degree:number,visit:(powers:number[],index:number,factor:bigint)=>void){
  const layers=new Map<number,Weight[]>();
  for(const [index,{powers}] of terms.entries()){
    const k=degree-degreeOf(powers);
    if(!layers.has(k))layers.set(k,weights(k));
    for(const row of layers.get(k)!)visit(row.powers.map((n,i)=>n+powers[i]),index,row.value);
  }
}

// If the first nonlinear affine layer has degree k+1, all xyz exponents
// j of total degree <= k come from (c*h+L)*h^(d-1) alone. After dividing
// by the multinomial coefficient their values are c + dot(j,L)/d.
// A strict bound proves a whole prefix nonzero, independent of the rest.
function prefixSize(groups:Polynomial[],degree:number){
  if(degree>34||degree<11||groups.length!==degree+1)return;
  const k=groups.findIndex((p,i)=>i>=2&&p.size>0)-1;
  if(k<10)return;
  const c=groups[0].values().next().value?.value;
  if(!c?.[0])return;
  const magnitude=(x:bigint)=>x<0n?-x:x;
  const bound=BigInt(degree)*magnitude(c[0]);
  for(const {value:[a,b]} of groups[1].values()){
    if(BigInt(k)*magnitude(a*c[1])>=bound*magnitude(b))return;
  }
  return layerSize(k);
}

function lift(terms:Term[],degree:number,chart:Chart,step:(p:Polynomial,h:Polynomial,q:Polynomial)=>Polynomial,work:number){
  const h=affineWeight(chart,[0,1,2,3].map(i=>monomial(i)),parts=>parts.reduce(add));
  const first=Math.min(...terms.map(t=>degreeOf(t.powers)));
  if(degree-first>constructionLimits.maxTerms)throw new PolynomialBudgetError('重心齐次化超出展开预算');
  const groups=Array.from({length:degree-first+1},():Polynomial=>new Map());
  // Both lazy getters must see the same private input, including the
  // powers held by the Horner layers. A caller may reuse its buffers.
  terms=copyRows(terms);
  let merged=false;
  for(const {powers,coefficient:c} of terms){
    const group=groups[degreeOf(powers)-first],key=powers.join(),old=group.get(key),value=coefficient(c);
    if(old||!value[0])merged=true;
    group.set(key,{powers,value:old?plus(old.value,value):value});
  }
  // Cancellation can lower the affine degree. Re-enter with the
  // canonical nonzero support only once, before publishing a packet.
  if(merged)return homogenize(groups.flatMap(encodeTerms),chart);
  // Horner evaluation of F_0 h^n + F_1 h^(n-1) + ... + F_n.
  if(!first&&groups[0].size&&groups.slice(1,-1).every(p=>!p.size)){
    const top=groups[degree],c=groups[0].values().next().value!.value;
    const unit=c[0]===-1n&&c[1]===1n,scaled:string[]=[];
    // Only w-free rows can collide after eliminating w. Check each
    // distinct multiplier once: by permutation every value occurs also
    // in a row with w>0, hence at least one untouched coefficient.
    const rows=weights(degree),current=layer!;
    for(const [key,old] of top)old.value=plus(old.value,times(c,[current.top.get(key)!.value,1n]));
    if(!unit)for(const row of current.distinct)scaled[row.slot]=inputCoefficient(times(c,[row.value,1n]));
    const prefix=encodeTerms(top),count=rows.length-top.size+prefix.length;
    const large=count>=256&&terms.length*8<count;
    function expand(){
      const lifted=prefix.slice();
      for(const row of weights(degree))if(!top.has(row.key))
        lifted.push({powers:row.powers.slice(),coefficient:unit?row.negative:scaled[row.slot]});
      rememberChart(degree,lifted,terms.map(t=>degreeOf(t.powers)?t:{...t,powers:[0,0,0,degree]}),0,large?terms:undefined);
      return lifted;
    }
    if(!large)return {degree,terms:expand()};
    let expanded:Term[]|undefined;
    const e={degree,get terms():Term[]{return expanded??=materializedLift(e,expand());}};
    pending.set(e,{degree,affine:savedRows(terms),termCount:count});
    return e;
  }
  const denominator=clearLiftDenominator(groups);
  function expand(){
    // Keep the historical multiplication and insertion order, including
    // intermediate cancellations, when a full representation is needed.
    let p=groups[0];
    for(let k=1;k<groups.length;k++)p=step(p,h,groups[k]);
    if(denominator){
      const reduce=liftReducer(denominator);
      for(const t of p.values())t.value=reduce(t.value[0]);
    }
    const lifted=encodeTerms(p);
    if(lifted.length>2*degree&&terms.length<lifted.length){
      const transferable=lifted.length>=256&&terms.length*8<lifted.length;
      rememberChart(degree,lifted,terms.map(({coefficient,powers})=>({
        coefficient,powers:[...powers.slice(0,3),degree-degreeOf(powers)]
      })),0,transferable?terms:undefined);
    }
    return lifted;
  }
  const padding=degree-first;
  if(!fitsMixed(terms,degree,padding,work,!!denominator))return {degree,terms:expand()};
  let expanded:Term[]|undefined,size:number|undefined;
  const e={degree,get terms():Term[]{
    if(!expanded){
      const rows=expand();
      size=rows.length;
      expanded=materializedLift(e,rows);
    }
    return expanded;
  }};
  pending.set(e,{degree,affine:savedRows(terms),minimum:prefixSize(groups,degree),get termCount(){
    return size??=mixedCount(groups,degree,padding);
  }});
  return e;
}
