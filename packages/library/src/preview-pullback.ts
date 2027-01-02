import {displayRayLimits,needsRaySource,type DisplayMap,type Equation,type HomogeneousInput,type KernelPort} from '@projective3d/contracts';
import {displayVertices,inverseFrame} from './coordinate-frame.ts';
import {worldEquation} from './common-surface.ts';
import {equationRevision,frameRevision,worldConversions} from './equation-revision.ts';
import {shearHistory} from './shear-motion.ts';
import {integerPullback} from './form-factors-integer.ts';
import {boundedFrame,checkOrderedFrame,conditionedWeights,distinctRows} from './frame-conditioned.ts';
import {liftAffine,liftTerms,moreTermsThan,packWeightLift,restoredPreviewLift,termCount,weightRows} from './homogenize.ts';
import {isAlgebraicEquation} from './equations.ts';
import {algebraicChart} from './algebraic-preview.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,constructionLimits,gcd,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {difference,divide,encode,negate,one,zero} from './roots.ts';
import {binaryWindowCoordinate} from './window-extrema.ts';

// PreviewOnly. Numeric coefficients cannot be passed to an exact Equation API.
type Term={powers:readonly number[];coefficient:number;rational?:NonNullable<DisplayMap['polynomial']>[number]['rational']};
export type PreviewField={degree:number;terms:readonly Term[]};
const fields=new WeakMap<ReturnType<typeof equationRevision>,PreviewField>();

// A mixed leading term can add an entire second binomial row. Such a
// materialized layer is too long for boundedFrame but can still collapse
// to a few terms after the nearly parallel directions have been removed.
type Stage={basis:NonNullable<ReturnType<typeof conditionedWeights>>;left:number;order:number[]};
const stages=new WeakMap<ReturnType<typeof equationRevision>,Stage|null>();
const expandedStage=worldConversions();
function orderedStage(e:Equation,order:number[]){
  const frame=e.frame;
  if(!frame||order[3]===3)return e;
  return {degree:e.degree,frame:order.map(i=>frame[i]),
    terms:e.terms.map(t=>({powers:order.map(i=>t.powers[i]),coefficient:t.coefficient}))};
}
function prepareStage(e:Equation){
  if(!e.frame||e.sourceChart||e.degree<=12||e.degree>displayRayLimits.degree||liftTerms(e)||
    e.terms.length<=2*e.degree||e.terms.length>displayRayLimits.rows)return;
  const key=equationRevision(e),known=stages.get(key);
  if(known!==undefined)return known??undefined;
  if(!isAlgebraicEquation(e)&&distinctRows(e))try{
    // Eliminate the least used coordinate via sum(weights)=W. The
    // identical permutation is mandatory on the ordered frame columns.
    const axes=[0,1,2,3],high=axes.map(i=>Math.max(...e.terms.map(t=>t.powers[i])));
    const pivot=high.lastIndexOf(Math.min(...high));
    const order=[...axes.filter(i=>i!==pivot),pivot];
    const local=orderedStage(e,order);
    const work={left:8192,maxTerms:displayRayLimits.rows};
    const basis=conditionedWeights(local,work);
    if(basis&&basis.equation.terms.length<e.terms.length){
      const item={basis,left:work.left,order};
      stages.set(key,item);
      return item;
    }
  }catch{/* Ordinary bounded substitution may still fit. */}
  stages.set(key,null);
}

// The power recognizer also eliminates the last weight. Give it the
// same low-degree pivot without changing the source or the transfer.
export function stagedPowerInput(e:Equation){
  const stage=prepareStage(e);
  return stage?orderedStage(e,stage.order):e;
}

export function stagedDisplayBasis(e:Equation){
  const stage=prepareStage(e);
  if(!stage)return;
  const {equation,rows}=stage.basis;
  const matrix=rows.map(row=>row.map(q=>numeric(encode(q))));
  if(matrix.some((r,i)=>r.some((x,k)=>!Number.isFinite(x)||!x&&rows[i][k][0])))
    throw new Error('局部换基超出显示精度');
  return {rows:matrix,terms:equation.terms.map(t=>({powers:t.powers.slice(),coefficient:t.coefficient}))};
}

// In a binary slice of U^(d-1)*L, normalize the pivot of U to 1.
// The coefficient divided by C(d,k) is m_k = A*a^k + k*B*a^(k-1).
// Its first ratio includes the slope of L. The repeated characteristic
// root a instead follows from m_(k+2) = 2*a*m_(k+1) - a^2*m_k.
// These few moments only propose a change of coordinates. Pull back
// the WHOLE equation over Q, including unrelated lower layers.
export function confluentShear(e:Equation){
  const {degree:d,terms}=e;
  if(e.frame||e.sourceChart||d<=12||d>displayRayLimits.degree||terms.length<=2*d||
     terms.length>displayRayLimits.rows||!distinctRows(e))return;
  try{
    const axes=[0,1,2,3],coefficients=new Map<string,string>();
    for(const {powers:p,coefficient:c} of terms){
      if(p[0]<d-4&&p[1]<d-4&&p[2]<d-4)continue;
      coefficients.set(p.join(),c);
    }
    const identity=axes.map(i=>axes.map((j):Q=>[i===j?1n:0n,1n]));
    pivot:for(const i of [0,1,2]){
      const p=axes.map(j=>i===j?d:0),head=coefficients.get(p.join());
      if(!head||head.length>160)continue;
      const a=coefficient(head);
      if(!a[0])continue;
      const row=identity[i].slice();
      let repeated=false;
      for(const j of axes)if(i!==j){
        const moments=[a];
        let n=1n;
        for(let k=1;k<=4;k++){
          p[i]=d-k;p[j]=k;
          n=n*BigInt(d+1-k)/BigInt(k);
          // At most four 160-digit fractions occur in a determinant.
          // Long unrelated lower layers still participate in the pullback.
          const c=coefficients.get(p.join());
          if(c&&c.length>160)continue pivot;
          moments.push(c?divide(coefficient(c),[n,1n]):zero);
        }
        p[i]=d;p[j]=0;
        const [,b,c,g]=moments,two:Q=[2n,1n];
        const det=difference(times(a,c),times(b,b));
        repeated||=!!det[0];
        const slope=det[0]?divide(difference(times(a,g),times(b,c)),times(two,det)):divide(b,a);
        if(slope.some(x=>x.toString(2).length*d>=4096))continue pivot;
        for(let k=2;k<=4;k++){
          const predicted=times(slope,difference(times(two,moments[k-1]),times(slope,moments[k-2])));
          if(difference(moments[k],predicted)[0])continue pivot;
        }
        row[j]=slope;
      }
      if(!repeated)continue;
      const rows=identity.slice(),inverse=identity.slice();
      rows[i]=row;
      inverse[i]=row.map((v,k)=>i===k?v:negate(v));
      const equation=integerPullback(e,inverse,{left:8192,maxTerms:displayRayLimits.rows});
      if(equation.terms.length*4<terms.length)return {equation,rows};
      return;
    }
  }catch{/* An unsuitable candidate leaves the ordinary chart available. */}
}

// A tiny positive gap at a tangency may pass any vertex residual test.
// Resolve uncertain lattice signs before the grid creates crossing edges.
// Use the actual binary64 site and a common positive homogeneous scale.
export function conditionedGridSign(e:Equation,shear?:ReturnType<typeof confluentShear>){
  const basis=shear??prepareStage(e)?.basis;
  if(!basis)return;
  const {equation,rows}=basis;
  const budget='局部换基格点符号超出预算';
  const integers=(v:Q[])=>{
    let scale=1n;
    for(const [,d] of v){
      if(d<=0n||(scale=scale/gcd(scale,d)*d)>=1n<<4096n)throw new Error(budget);
    }
    return v.map(([n,d])=>n*(scale/d));
  };
  let coefficients:bigint[]|undefined;
  return (x:number,y:number,z:number)=>{
    const p=[binaryWindowCoordinate(x),binaryWindowCoordinate(y),binaryWindowCoordinate(z),one];
    const u=integers(rows.map(row=>row.reduce((s,q,i)=>plus(s,times(q,p[i])),zero)));
    if(u.some(t=>t.toString(2).length*e.degree>65536))throw new Error(budget);
    const powers=u.map(()=>[1n]);
    coefficients??=integers(equation.terms.map(t=>coefficient(t.coefficient)));
    let sum=0n;
    for(let j=0;j<equation.terms.length;j++){
      let value=coefficients[j];
      for(let i=0;i<4;i++){
        const k=equation.terms[j].powers[i];
        value*=powers[i][k]??=u[i]**BigInt(k);
      }
      sum+=value;
    }
    return sum<0n?-1:sum>0n?1:0;
  };
}

// Curves and surfaces share one exact snapshot of a fully cloned lift.
// Never expand a deferred packet for a key. Compare all ordered scalars,
// including the frame, and never retain a caller's mutable result.
let lastExpansion:{key:string;world:string}|undefined;
const snapshotLimit=131072;
const movingShear=shearHistory();
function snapshotKey(e:Equation,affine?:Equation['terms']){
  if(!e.frame||e.frame.some(row=>row.some(x=>typeof x!=='string'||x.length>128)))return;
  // Rational strings contain neither ':' nor '|'. Charge the actual
  // ordered text, not the overhead of repeated JSON property names.
  const rows=[(affine?'affine:':'full:')+e.degree+':'+frameRevision(e.frame)];
  let size=rows[0].length;
  for(const t of affine??e.terms){
    if(t.coefficient.length>256)return;
    const row=t.powers.join()+':'+t.coefficient;
    if((size+=row.length+1)>snapshotLimit)return;
    rows.push(row);
  }
  return rows.join('|');
}

// A single shear can change a whole binomial row on every slider tick.
// Clear denominators once for the entire lift, including all lower layers.
function shearLift(e:Equation,affine:Equation['terms']){
  const d=e.degree;
  if(!e.frame||d<16||d>64||affine.length<32||affine.length>256||
     !moreTermsThan(e,Math.max(2*d,affine.length)))return;
  const rows=weightRows(e.frame),entries=rows.flat().filter(([a])=>a);
  // An invertible matrix with five entries has only one binomial row.
  // Even the direct substitution uses <=65 terms per product and fewer
  // than 256*4*66 + 4*12*25 + 4*64*65 operations (budget 400000).
  if(entries.length!==5)return;
  // Bound every partial rational sum in the direct algorithm too. A common
  // denominator divides the product of distinct input denominators times
  // all five matrix denominators to power d. On that scale use max(|a|,b)
  // for each a/b, 2^d for the binomial, eight sum bits and one sign bit.
  let bits=9+d*(1+entries.reduce((s,[a,b])=>s+Math.max(a.toString(2).length,b.toString(2).length),0));
  const denominators=new Set<string>();
  let numerator=0;
  for(const {coefficient:c} of affine){
    const k=c.indexOf('/');
    numerator=Math.max(numerator,k<0?c.length:k);
    if(k>=0)denominators.add(c.slice(k+1));
  }
  for(const b of denominators)bits+=4*b.length;
  if(bits+4*numerator>4096)return;
  try{
    const convert=()=>integerPullback(liftAffine(d,affine,[0,1,2]),rows,{left:8192,maxTerms:constructionLimits.maxTerms});
    // The union of the binomial rows fits even before any cancellation.
    return (d+1)*affine.length<=constructionLimits.maxTerms?movingShear(e,affine,convert):convert();
  }catch{/* Keep the ordinary ordered conversion for other lifts. */}
}
export function previewWorldEquation(e:Equation){
  checkOrderedFrame(e);
  if(!e.frame||e.sourceChart)return worldEquation(e);
  const source=restoredPreviewLift(e)??e,affine=liftTerms(source);
  const stage=prepareStage(source);
  if(stage)try{
    const {basis,left}=stage;
    return expandedStage(source,undefined,()=>integerPullback(basis.equation,basis.rows,{left,maxTerms:displayRayLimits.rows}));
  }catch{/* Keep the existing conversion for other support distributions. */}
  if((!affine&&source.terms.length<256)||isAlgebraicEquation(source))return worldEquation(source);
  // Reuse a small world result only for the same complete lift or the
  // same validated affine rows. The two keys have disjoint prefixes.
  const key=snapshotKey(source,affine);
  if(key&&lastExpansion?.key===key)return JSON.parse(lastExpansion.world) as Equation;
  const result=(key&&affine?shearLift(source,affine):undefined)??worldEquation(source);
  if(key&&result.terms.length<=128&&result.terms.every(t=>t.coefficient.length<=256)){
    const world=JSON.stringify(result);
    if(key.length+world.length<=snapshotLimit)lastExpansion={key,world};
  }
  return result;
}

// A short homogeneous input can contain a full binomial row. Evaluating
// it on large, opposite weights first loses the very coordinate that
// survives their sum. Apply exact shears one at a time, so (x+y)^d
// can collapse before scaling the other axes. Limit both intermediate
// support and packed operations on this optional display path.
export function sparseWorldChart(e:Equation,denseRay=false){
  if(!e.frame||e.degree<3||e.degree>constructionLimits.maxDegree||liftTerms(e)||
    e.terms.length>(denseRay?4:2)*e.degree||isAlgebraicEquation(e))return;
  try{
    // A ray already admitted to dense expansion can retain the whole
    // homogeneous layer. Never use this allowance to enlarge a mesh job.
    const d=e.degree;
    if(!denseRay||d>24&&e.terms.length<=2*d)return boundedFrame(e)?.world;
    const maxTerms=denseRay&&d<=24?(d+1)*(d+2)*(d+3)/6:Math.max(64,2*e.terms.length);
    return integerPullback(e,inverseFrame(e.frame),{left:8192,maxTerms});
  }catch{/* Keep the bounded chart evaluator for more expensive changes. */}
}

export function inverse(frame:readonly HomogeneousInput[],kernel?:KernelPort){
  let vertices:number[][];
  try{
    vertices=frame.map(point=>{
      const v=point.map(x=>{
        if(typeof x!=='string'&&x[1]!=='0')throw new Error('需要实标架');
        const value=typeof x==='string'?x:x[0];
        if(!/^[-+]?\d+(?:\/\d+)?$/.test(value))throw new Error('需要实数预览');
        return numeric(value);
      });
      if(!v[3])throw new Error('标架顶点必须有限');
      return v.map(x=>x/v[3]);
    });
  }catch(error){
    if(!kernel)throw error;
    vertices=displayVertices(frame,kernel).map(([x,y,z])=>[x,y,z,1]);
  }
  // The columns are affine-normalized vertices. The four inverse rows
  // express the original weights in world x,y,z,w (including the last one).
  if(vertices.length!==4||vertices.some(v=>!v.every(Number.isFinite)))throw new Error('标架超出显示范围');
  const m=vertices.map((_,i)=>[...vertices.map(v=>v[i]),...vertices.map((_,j)=>Number(i===j))]);
  for(let i=0;i<4;i++){
    let pivot=i;
    for(let j=i+1;j<4;j++)if(Math.abs(m[j][i])>Math.abs(m[pivot][i]))pivot=j;
    [m[i],m[pivot]]=[m[pivot],m[i]];
    const scale=m[i][i];
    // Reject unstable display pivots without making an exact rank decision.
    const magnitude=Math.max(...m[i].slice(0,4).map(Math.abs));
    if(!Number.isFinite(scale)||Math.abs(scale)<=Number.EPSILON*magnitude)throw new Error('无法显示退化标架');
    for(let j=i;j<8;j++)m[i][j]/=scale;
    for(let k=0;k<4;k++)if(i!==k){
      const weight=m[k][i];
      for(let j=i;j<8;j++)m[k][j]-=weight*m[i][j];
    }
  }
  const rows=m.map(row=>row.slice(4));
  if(rows.some(r=>!r.every(Number.isFinite)))throw new Error('标架超出显示范围');
  return rows;
}

function expand(e:Equation,rows:number[][]):Term[]{
  // In a homogeneous layer the fourth power follows from total degree.
  // Two bounded scratch layers suffice for every product of linear forms.
  const d=e.degree,s=d+1,area=s*s;
  if(!Number.isInteger(d)||d<0||d>24||e.terms.length*(d+1)**4>32_000_000)
    throw new Error('数值换基超过显示上限');
  const sum=new Float64Array(s**3);
  let a=new Float64Array(sum.length),b=new Float64Array(sum.length);
  for(const t of e.terms){
    a.fill(0);
    a[0]=numeric(t.coefficient);
    let degree=0;
    for(let i=0;i<4;i++){
      const [x,y,z,w]=rows[i];
      for(let n=0;n<t.powers[i];n++){
        b.fill(0);
        for(let u=0;u<=degree;u++)for(let v=0;v<=degree-u;v++)for(let h=0;h<=degree-u-v;h++){
          const k=u*area+v*s+h,c=a[k];
          if(c===0)continue;
          b[k+area]+=x*c;b[k+s]+=y*c;b[k+1]+=z*c;b[k]+=w*c;
        }
        [a,b]=[b,a];
        degree++;
      }
    }
    for(let i=0;i<sum.length;i++)sum[i]+=a[i];
  }
  const terms:Term[]=[];
  for(let i=d;i>=0;i--)for(let j=d-i;j>=0;j--)for(let k=d-i-j;k>=0;k--){
    const coefficient=sum[i*area+j*s+k];
    if(!Number.isFinite(coefficient))throw new Error('系数超出显示范围');
    if(coefficient)terms.push({powers:[i,j,k,d-i-j-k],coefficient});
  }
  return terms;
}

function attachRaySource(e:Equation,terms:Term[],errorBits=0){
  const header=errorBits?'~'+errorBits+'|':'';
  const size=e.terms.reduce((n,t)=>n+t.coefficient.length+2+t.powers.join().length,header.length);
  if(size>displayRayLimits.source){
    if(errorBits)throw new Error('代数系数射线超出显示预算');
    return;
  }
  // A change of a low integer digit can round to the same double.
  // Keep one bounded ordered source for the entire display field.
  const source=header+e.terms.map(t=>t.powers.join()+':'+t.coefficient+'|').join('');
  for(const [i,t] of terms.entries())t.rational=Object.freeze({
    value:e.terms[i].coefficient,powers:Object.freeze(t.powers.slice()),...i===0&&{source,...errorBits&&{errorBits}}
  });
}

export function previewField(e:Equation,kernel?:KernelPort):PreviewField{
  checkOrderedFrame(e);
  // A sparse contour can have a valid mesh even when expanding every
  // picking ray in the renderer would be quadratic in a huge exponent.
  if(e.degree>constructionLimits.maxDegree||moreTermsThan(e,constructionLimits.maxTerms))
    throw new Error('射线多项式超出显示预算');
  // Reopened lifts lack the transfer packet. Reuse the exact reduction
  // before deciding that a fully expanded numeric ray is too expensive.
  // Mutable clones must repeat the snapshot check on every revision.
  const exceeds=e.frame&&(e.degree>24||termCount(e)*(e.degree+1)**4>32_000_000);
  const reopened=e.frame&&e.degree<=64&&!liftTerms(e)&&e.terms.length>=256&&!isAlgebraicEquation(e);
  if(reopened)try{
    const world=previewWorldEquation(e);
    // An edited lift may now be dense. If the exact conversion already
    // fit, reuse it rather than attempting an over-budget second expansion.
    if(exceeds||world.terms.length*4<e.terms.length)return previewField(world,kernel);
  }catch{/* Keep the bounded numeric path for non-compact forms. */}
  const key=reopened?undefined:equationRevision(e,liftTerms(e));
  let field=key&&fields.get(key);
  if(!field){
    if(e.degree>=3&&isAlgebraicEquation(e)){
      const {world,errorBits}=algebraicChart(e);
      const terms:Term[]=world.terms.map(t=>({powers:Object.freeze(t.powers.slice()),coefficient:numeric(t.coefficient)}));
      attachRaySource(world,terms,errorBits);
      for(const term of terms)Object.freeze(term);
      field=Object.freeze({degree:e.degree,terms:Object.freeze(terms)});
      if(key)fields.set(key,field);
      return field;
    }
    const sparse=sparseWorldChart(e,!exceeds);
    if(sparse&&(!exceeds||sparse.terms.length<=termCount(e))){
      field=previewField(sparse,kernel);
      if(key)fields.set(key,field);
      return field;
    }
    // A rational affine lift already gives the low-cost exact world
    // polynomial used for sampling. It avoids expanding thousands of
    // cancelling terms when the main thread builds its ray query.
    const lift=e.frame&&packWeightLift(e);
    // A non-compact mixed lift can also shrink after exact cancellation.
    // Only admit a new high-degree ray if it fits the source support.
    const mixed=e.frame&&!lift&&e.degree>64&&termCount(e)>2*e.degree&&
      (liftTerms(e)??e.terms).some(t=>t.coefficient.length>1200)&&!isAlgebraicEquation(e);
    if(lift&&!lift.denseWorld||mixed)try{
      const world=lift?previewWorldEquation(e):worldEquation(e);
      if(lift?exceeds||world.terms.length*4<lift.termCount:world.terms.length<=termCount(e)){
        field=previewField(world,kernel);
        if(key)fields.set(key,field);
        return field;
      }
    }catch{/* A failed exact chart still permits the bounded numeric path. */}
    // A translated mixed form may have many more world terms than
    // its local representation. Use an exact bounded expansion for
    // the ray, leaving the sampled mesh in its stable local chart.
    if(e.frame&&!lift&&e.degree>12&&e.degree<=displayRayLimits.degree&&e.terms.length>=3&&!isAlgebraicEquation(e)){
      try{
        const world=previewWorldEquation(e);
        if(world.terms.length<=displayRayLimits.rows){
          field=previewField(world,kernel);
          if(key)fields.set(key,field);
          return field;
        }
      }catch{/* The ordinary precision and expansion guards still apply. */}
    }
    if(exceeds)throw new Error('数值换基超过显示上限');
    // Even if each denominator fits, their LCM need not. A shear raised
    // to d can amplify a single discarded bit to an entire monomial.
    // Require a bounded exact pullback before converting such rays.
    const rows=e.frame&&inverse(e.frame,kernel);
    if(rows&&!isAlgebraicEquation(e)&&(rows.some(row=>row.some(x=>Math.abs(x)>2**(53/e.degree)))||
      (liftTerms(e)??e.terms).some(t=>t.coefficient.length>1200&&oversizedCoefficient(coefficient(t.coefficient))))){
      try{field=previewField(worldEquation(e),kernel);}
      catch{throw new Error('射线换基超出显示精度');}
      if(key)fields.set(key,field);
      return field;
    }
    const terms:Term[]=rows?expand(e,rows):
      e.terms.map(t=>({powers:t.powers.slice(),coefficient:numeric(t.coefficient)}));
    // A translated power can lose every low bit when its world
    // coefficients are rounded separately. Preserve an independent
    // copy of each exponent vector to detect edited display buffers.
    if(e.degree>=3&&e.degree<=displayRayLimits.degree&&terms.length>=3&&
       terms.length<=displayRayLimits.rows&&terms.every(t=>t.powers.length===4)&&!isAlgebraicEquation(e)){
      const values=terms.map(t=>Math.abs(t.coefficient));
      if(needsRaySource(e.degree,terms,Math.min(...values),Math.max(...values))){
        // Dense local lifts can collapse to a few mixed world layers.
        // Never attach the local coefficient text to the expanded rows.
        if(rows){
          const world=previewWorldEquation(e);
          if(world.frame||world.terms.length>displayRayLimits.rows)throw new Error('射线换基超出显示精度');
          field=previewField(world,kernel);
          if(key)fields.set(key,field);
          return field;
        }
        attachRaySource(e,terms);
      }
    }
    for(const term of terms){
      Object.freeze(term.powers);
      Object.freeze(term);
    }
    field=Object.freeze({degree:e.degree,terms:Object.freeze(terms)});
    if(key)fields.set(key,field);
  }
  return field;
}

// A squared quadric has no sign-changing edges. Recover a display field
// from the coefficients of u^4, u^3 v and u^2 v w, then check every term
// of its square. This never certifies a factor or changes ray coefficients.
export function squaredQuadric(field:PreviewField):PreviewField|undefined{
  if(field.degree!==4)return;
  const pure=field.terms.filter(t=>t.powers.includes(4)).sort((a,b)=>Math.abs(b.coefficient)-Math.abs(a.coefficient))[0];
  if(!pure)return;
  const u=pure.powers.indexOf(4),axes=[0,1,2,3].filter(i=>i!==u);
  const weight=[1,5,25,125];
  const key=(p:readonly number[])=>p.reduce((s,n,i)=>s+n*weight[i],0);
  const coefficients=new Map(field.terms.map(t=>[key(t.powers),t.coefficient/pure.coefficient]));
  const read=(i:number,j:number)=>coefficients.get(2*weight[u]+weight[i]+weight[j])??0;
  const terms:Term[]=[];
  function add(i:number,j:number,c:number){
    if(c){
      const powers=[0,0,0,0];powers[i]++;powers[j]++;
      terms.push({powers,coefficient:c});
    }
  }
  add(u,u,1);
  for(const i of axes){
    const a=read(u,i)/2;
    add(u,i,a);
    for(const j of axes)if(j>=i)add(i,j,(read(i,j)-a*read(u,j)*(i===j?0.5:1))/2);
  }
  const bounds=new Map<number,number>();
  for(const a of terms)for(const b of terms){
    const k=key(a.powers)+key(b.powers);
    coefficients.set(k,(coefficients.get(k)??0)-a.coefficient*b.coefficient);
    bounds.set(k,(bounds.get(k)??0)+Math.abs(a.coefficient*b.coefficient));
  }
  for(const [k,error] of coefficients)
    if(!Number.isFinite(error)||Math.abs(error)>64*Number.EPSILON*(bounds.get(k)??0))return;
  return {degree:2,terms};
}
