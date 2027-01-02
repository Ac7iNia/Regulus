import type {DisplayVector3,Equation,SampledMap} from '@projective3d/contracts';
import {boxRadius,displayPosition} from './affine-trace.ts';
import {pullback} from './common-surface.ts';
import {rescaleRows} from './form-factors-integer.ts';
import {compressShear,conditionedWeights,distinctRows} from './frame-conditioned.ts';
import {compactWeightChart,liftTerms,weightRows} from './homogenize.ts';
import {oversizedCoefficient} from './ideal.ts';
import {coefficient,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,one,rationalRoots,zero} from './roots.ts';
import type {Projection} from './power-preview.ts';

const xyz=[0,1,2],xyzw=[...xyz,3];
const numberOf=(q:Q)=>numeric(encode(q));
const sign=(q:Q)=>q[0]<0n?-1:1;
const range=(n:number)=>Array.from({length:n},(_,i)=>i);
type Power={weight:Q;row:Q[]};

// The d-th root can be small even if the input ratio exceeds the entire
// exponent range of a double, for example an axis scaled by 3 at d=1024.
function root([a,b]:Q,d:number){
  const shift=(v:bigint)=>Math.max(0,v.toString(2).length-53);
  const left=shift(a),right=shift(b);
  const m=Number(a>>BigInt(left))/Number(b>>BigInt(right));
  return m**(1/d)*2**((left-right)/d);
}

// At most 3 unknowns, possibly several right hand sides. Keep the
// orientation from the exact pivots, including row permutations.
function solve(a:Q[][]){
  let orientation=1;
  for(let i=0;i<a.length;i++){
    const k=a.findIndex((r,j)=>j>=i&&r[i][0]!==0n);
    if(k<0)return;
    if(k!==i){[a[i],a[k]]=[a[k],a[i]];orientation*=-1;}
    orientation*=sign(a[i][i]);
    a[i]=a[i].map(x=>divide(x,a[i][i]));
    for(let j=0;j<a.length;j++)if(i!==j&&a[j][i][0])
      a[j]=a[j].map((x,k)=>difference(x,times(a[j][i],a[i][k])));
    if(a.some(r=>r.some(oversizedCoefficient)))throw new Error('局部换基超出系数预算');
  }
  return {rows:a.map(r=>r.slice(a.length)),orientation};
}

// Recover all the powers using the pivot coordinate. Normalize each
// linear form by setting its pivot coefficient to 1. The polarized
// coefficients along a transverse direction then have the form
// m[k] = sum_i weight_i * slope_i^k. Solve their short recurrence and
// the corresponding Vandermonde system over Q. These are only candidates.
function candidates(values:Map<string,Q>,degree:number,axis:number,others:number[],count:number){
  function tensor(indices:number[]){
    const p=[0,0,0,0];
    p[axis]=degree;
    let multinomial=1n;
    for(const i of indices)if(i!==axis)
      multinomial=multinomial*BigInt(p[axis]--)/BigInt(++p[i]);
    return divide(values.get(p.join())??zero,[multinomial,1n]);
  }
  const weight=tensor([]);
  if(!weight[0])return [];
  const row=xyzw.map(i=>divide(tensor([i]),weight));
  // For a single active form all transverse second moments factor.
  if(count===1||others.every(i=>!difference(tensor([i,i]),times(weight,times(row[i],row[i])))[0]))
    return [{row,weight}];
  const [b,c]=others;
  // Three independent forms give at most three pairwise collisions of
  // projected slopes. Try four directions, keeping the largest rank.
  let best:Power[]=[];
  for(const t of c===undefined?[0]:[0,1,-1,2]){
    function moment(k:number,suffix:number[]=[]):Q{
      if(!k)return tensor(suffix);
      const v=moment(k-1,[b,...suffix]);
      return !t?v:plus(v,times([BigInt(t),1n],moment(k-1,[c,...suffix])));
    }
    const m=range(2*count).map(k=>moment(k));
    for(let r=count;r>Math.max(1,best.length);r--){
      const hankel=solve(range(r).map(i=>[...m.slice(i,i+r),negate(m[i+r])]));
      if(!hankel)continue;
      const roots=rationalRoots([...hankel.rows.map(v=>v[0]),one]);
      if(roots.length!==r)break;
      let powers=roots.map(()=>one);
      const system=solve(range(r).map(k=>{
        const v=[...powers,...xyzw.map(j=>moment(k,[j]))];
        powers=powers.map((p,i)=>times(p,roots[i]));
        return v;
      }));
      if(!system||system.rows.some(v=>!v[axis][0]))break;
      best=system.rows.map(v=>({weight:v[axis],row:v.map(x=>divide(x,v[axis]))}));
      if(r===count)return best;
      break;
    }
  }
  return best;
}

function extract(e:Equation,free:number[]){
  const {degree}=e,values=new Map<string,Q>();
  for(const t of e.terms)values.set(t.powers.join(),coefficient(t.coefficient));
  const powers:Power[]=[],budget={left:400000};
  // With independent leading directions L_i, the w² layer of translated
  // powers is C(d,2) sum c_i b_i² L_i^(d-2). Its absence forces b_i=0.
  // Do not expand a fictitious translation from a lone w perturbation.
  const untranslated=free.length===3&&degree>=4&&!e.terms.some(t=>t.powers[3]===2);
  // Prove the identity by subtracting entire homogeneous powers, including
  // the translation and every mixed coefficient absent from the source.
  for(const axis of free){
    if(powers.length===free.length)break;
    const group=candidates(values,degree,axis,free.filter(i=>i!==axis),free.length-powers.length);
    for(const p of group){
      if(untranslated)p.row[3]=zero;
      const term={coefficient:encode(p.weight),powers:[degree,0,0,0]};
      const expansion=pullback({degree,terms:[term]},[p.row],budget);
      for(const t of expansion.terms){
        const key=t.powers.join(),q=difference(values.get(key)??zero,coefficient(t.coefficient));
        if(q[0])values.set(key,q);else values.delete(key);
      }
      powers.push(p);
    }
  }
  return {powers,values};
}

function localBasis(e:Equation){
  // Extraction indexes a coefficient by its exponent tuple. Duplicate
  // slots need additive substitution, never a last-write-wins map. Check
  // exposed input before any source-chart comparison or diagonal split.
  if(!Number.isSafeInteger(e.degree)||!(e.frame&&liftTerms(e))&&!distinctRows(e))
    throw new Error('幂曲面要求次数一致且无重复的齐次项');
  if(!e.frame&&!e.sourceChart)return;
  let local=compactWeightChart(e);
  if(!local||!e.sourceChart)return local;
  if(!distinctRows(local.equation))return;
  // A transformed or copied world polynomial can retain metadata from
  // the source. Verify the exact coefficients, including the global sign,
  // before using that optional representation for coverage and normals.
  try{
    // The exact world polynomial may already have cancelled a very
    // large row scale. Its source need not fit a second expansion.
    const work={left:400000};
    if(e.degree<=1024&&local.equation.terms.some(t=>t.coefficient.length>300)){
      local=rescaleRows(local.equation,local.rows,work,1024);
      if(local.equation.terms.some(t=>oversizedCoefficient(coefficient(t.coefficient))))return;
    }
    const world=pullback(local.equation,local.rows,work);
    if(world.terms.length!==e.terms.length)return;
    const terms=new Map(world.terms.map(t=>[t.powers.join(),t.coefficient]));
    if(e.terms.every(t=>terms.get(t.powers.join())===t.coefficient))return local;
  }catch{/* The defining world polynomial remains available. */}
}

function decompose(e:Equation,plane?:Projection,diagonal=false){
  const local=localBasis(e);
  if(e.frame&&!local)return;
  const free=xyz.filter(i=>i!==plane?.axis);
  const form=local?.equation??e;
  // Split in the exact affine chart, before projecting its axes into
  // world space. A top mixed moment can otherwise mimic a shear.
  const base=diagonal?form.terms.filter(t=>t.powers.slice(0,3).includes(e.degree)):form.terms;
  if(diagonal&&base.length!==free.length)return;
  const {powers,values}=extract({degree:e.degree,terms:base},free);
  if(diagonal){
    if(values.size)return;
    for(const t of form.terms)if(!base.includes(t))values.set(t.powers.join(),coefficient(t.coefficient));
    if(values.size+base.length!==form.terms.length)return;
  }
  const project=(row:Q[])=>!local?row:
    xyzw.map(j=>row.reduce((s,x,i)=>plus(s,times(x,local.rows[i][j])),zero));
  return {powers,values,project,local,free};
}

function displayBasis(e:Equation,rows:Q[][],terms:Equation['terms']){
  if(e.frame){
    const basis=weightRows(e.frame);
    const world=rows.map(row=>xyzw.map(j=>row.reduce((s,q,i)=>plus(s,times(q,basis[i][j])),zero)));
    const scaled=rescaleRows({degree:e.degree,terms},world,{left:400000},512);
    terms=scaled.equation.terms;
    rows=scaled.rows;
  }
  const matrix=rows.map(row=>row.map(numberOf));
  if(matrix.flat().every(Number.isFinite))return {terms,rows:matrix};
}

function shearBasis(e:Equation){
  const basis=compressShear(e,{left:8192,maxTerms:8192},!!e.frame);
  if(basis)return displayBasis(e,basis.rows,basis.equation.terms);
}

export function scaledWeightBasis(e:Equation){
  const basis=conditionedWeights(e,{left:8192,maxTerms:8192});
  if(!basis)return;
  const {rows:m,equation:local}=basis;
  const matrix=m.map(row=>row.map(numberOf));
  if(matrix.some((r,i)=>r.some((x,h)=>!Number.isFinite(x)||!x&&m[i][h][0])))
    throw new Error('局部换基超出显示精度');
  return {terms:local.terms,rows:matrix};
}

// A nonlinear remainder precludes the radial parameterization. If the
// entire leading form is a sum of independent powers, make these the
// coordinates of the ordinary grid sampler instead. Only the remainder
// needs to be expanded in the inverse chart. Every step takes place in Q.
export function mixedPowerBasis(e:Equation){
  if(e.degree<=12||e.degree>1024||e.frame&&liftTerms(e)||e.terms.length<=e.degree)return;
  if(e.frame&&(e.terms.length>4*e.degree||e.terms.some(t=>t.powers[3])))return;
  try{
    const local=localBasis(e);
    if(local&&local.equation.terms.length<e.terms.length){
      const rows=local.rows.map(row=>row.map(numberOf));
      if(rows.flat().every(Number.isFinite))return {terms:local.equation.terms,rows};
    }
    // A contaminated last direction can exceed the coefficient budget
    // when raised to d. A single shear needs no such candidate power.
    let expansion;
    try{expansion=extract(e,xyz);}
    catch{return shearBasis(e);}
    const {powers,values}=expansion;
    if(powers.length!==3||powers.length+values.size>=e.terms.length)return shearBasis(e);
    const rows=[...powers.map(p=>p.row),[zero,zero,zero,one]];
    const inverse=solve(rows.map((row,i)=>[...row,...xyzw.map(j=>i===j?one:zero)]));
    if(!inverse)return;
    const rest=Array.from(values,([key,c])=>({powers:key.split(',').map(Number),coefficient:encode(c)}));
    if(rest.some(t=>!t.powers[3]))return shearBasis(e);
    const max=e.terms.length-4;
    // A homogeneous cone can have three independent forms of mixed
    // signs and no remainder. Zero needs no polynomial substitution.
    let transformed:Equation['terms'];
    try{
      transformed=rest.length?pullback({degree:e.degree,terms:rest},inverse.rows,
        {left:400000,maxTerms:max}).terms:[];
    }catch{return shearBasis(e);}
    const terms=powers.map((p,i)=>({
      powers:xyzw.map(j=>i===j?e.degree:0),coefficient:encode(p.weight)
    }));
    terms.push(...transformed.map(t=>({...t,powers:[...t.powers]})));
    // A translated frame can turn three powers into a dense world
    // polynomial. Compose their independent linear forms over Q first.
    return displayBasis(e,rows,terms);
  }catch{/* Keep the original equation and its independent residual guard. */}
}

export function powerCoordinates(e:Equation,plane?:Projection,diagonal=false){
  const form=decompose(e,plane,diagonal);
  if(!form||form.powers.length!==form.free.length)return;
  const rows=form.powers.map(p=>form.project(p.row));
  if(plane)rows.push(plane.row.map((x,j)=>difference(j===plane.axis?one:zero,x)));
  const result=solve(rows.map((r,i)=>[...r.slice(0,3),...xyz.map(j=>i===j?one:zero),negate(r[3])]));
  if(!result)return;
  return {...form,rows,inverse:result.rows,orientation:result.orientation};
}

function identify(e:Equation,plane?:Projection){
  const form=powerCoordinates(e,plane);
  if(!form)return;
  const {powers,values,project,rows,inverse,orientation}=form;
  // Preserve any affine remainder exactly. The center must be strictly
  // inside the level set, so every ray still has just one positive root.
  const affine=project(xyzw.map(i=>{
    const key=[0,0,0,e.degree-1];
    key[i]++;
    const q=values.get(key.join())??zero;
    values.delete(key.join());
    return q;
  }));
  if(values.size)return;
  const level=negate(xyz.reduce((s,i)=>plus(s,times(affine[i],inverse[i][3])),affine[3]));
  if(powers.some(p=>sign(p.weight)!==sign(level[0]?level:powers[0].weight)))return;
  if(!level[0]&&affine.some(x=>x[0]))return;
  const linear=xyz.map(j=>level[0]?divide(xyz.reduce((s,i)=>plus(s,times(affine[i],inverse[i][j])),zero),level):zero);
  return {powers,rows,level,linear,inverse,orientation};
}

export function localPowerForm(e:Equation,plane?:Projection){
  if(e.degree<4||e.degree%2)return;
  let form;
  try{form=identify(e,plane);}catch{return;}
  if(!form)return;
  const {level,rows,inverse,orientation}=form;
  const extent=form.powers.map(({weight})=>level[0]?root(divide(level,weight),e.degree):1);
  if(plane)extent.push(1);
  const matrix=rows.map((r,i)=>xyz.map(j=>numberOf(r[j])/extent[i]));
  const vectors=inverse.map(r=>xyz.map(j=>numberOf(r[j])*extent[j]));
  const center=inverse.map(r=>numberOf(r[3]));
  const tilt=form.linear.map((x,i)=>numberOf(x)*extent[i]);
  if(![...matrix.flat(),...vectors.flat(),...center,...tilt].every(Number.isFinite)||
    form.linear.some((q,i)=>q[0]&&!tilt[i]))
    throw new Error('幂曲面或截线超出显示精度');
  return {matrix,vectors,center,orientation,sign:sign(level),degree:e.degree,curve:!!plane,exact:form,
    tilt:tilt.some(Boolean)?tilt:undefined};
}

export type PowerForm=NonNullable<ReturnType<typeof localPowerForm>>;

const ambiguous='窗口边界超出幂曲面或截线的显示精度';
const tolerance=(radius:number,c:number,bound:number)=>32*Number.EPSILON*Math.max(radius,Math.abs(c),bound);
function exactPower(q:Q,degree:number):Q{
  if(q.some(x=>((x<0n?-x:x).toString(2).length-1)*degree>=4096))throw new Error(ambiguous);
  return [q[0]**BigInt(degree),q[1]**BigInt(degree)];
}

const displayCorner=(mask:number,r:number):DisplayVector3=>[mask&1?r:-r,mask&2?r:-r,mask&4?r:-r];

// After division by the level all three even powers have positive
// weights and independent linear parts. Strict convexity therefore
// excludes every non-vertex of the box when its eight vertices are in
// the sublevel set. This includes a nonzero affine remainder.
export function cornerContacts({exact,curve,degree}:PowerForm,radius:number,rounded:boolean){
  if(curve||!exact.level[0])return;
  const {rows,powers,linear,level}=exact;
  const points:DisplayVector3[]=[];
  let smallCap=false;
  try{
    const r=boxRadius(radius),signs=[negate(r),r];
    const weights=powers.map(p=>divide(p.weight,level));
    for(let mask=0;mask<8;mask++){
      const point=xyz.map(j=>signs[(mask>>j)&1]);
      let value=zero;
      for(let i=0;i<3;i++){
        const q=xyz.reduce((s,j)=>plus(s,times(rows[i][j],point[j])),rows[i][3]);
        const pure=times(weights[i],exactPower(q,degree));
        value=plus(value,plus(pure,times(linear[i],q)));
        if(oversizedCoefficient(value))return;
      }
      const delta=difference(value,one);
      if(delta[0]>0n){
        // Only a positive exact difference can produce a cap. When no
        // cap exceeds coordinate resolution, refuse a mesh instead of
        // converting that positive difference into a tangency.
        if(compare(delta,[BigInt(128*degree),1n<<52n])>0n)return;
        smallCap=true;
      }else if(!delta[0])points.push(displayCorner(mask,radius));
    }
  }catch{return;}
  if(rounded||smallCap)throw new Error(ambiguous);
  if(!points.length)throw new Error('幂曲面位于显示范围外');
  return points;
}

// For c + sum a_p x^p, equality in |c| <= sum |a_p| r^|p|
// requires every active variable to attain its bound and each term to
// oppose c. This also works for odd powers and mixed monomials. If a
// coordinate is missing the contact set can be positive dimensional.
export function monomialCorners(e:Equation,radius:number):SampledMap|undefined{
  if(e.frame)return;
  const constant=e.terms.find(t=>t.powers[3]===e.degree);
  if(!constant)return;
  const points:DisplayVector3[]=[];
  try{
    const r=boxRadius(radius),cache=new Map<number,Q>();
    const c=coefficient(constant.coefficient);
    let remaining=c[0]<0n?negate(c):c,active=0,allowed=255;
    for(const term of e.terms){
      if(term===constant)continue;
      const p=term.powers,k=e.degree-p[3],a=coefficient(term.coefficient);
      if(!a[0])continue;
      if(!cache.has(k))cache.set(k,exactPower(r,k));
      remaining=difference(remaining,times(a[0]<0n?negate(a):a,cache.get(k)!));
      if(remaining[0]<0n||oversizedCoefficient(remaining))return;
      for(const j of xyz)if(p[j])active|=1<<j;
      for(let mask=0;mask<8;mask++)if(allowed&(1<<mask)){
        let s=sign(a);
        for(const j of xyz)if(!(mask&(1<<j))&&p[j]%2)s=-s;
        if(s===sign(c))allowed&=~(1<<mask);
      }
    }
    if(remaining[0]||active!==7)return;
    for(let mask=0;mask<8;mask++)if(allowed&(1<<mask))points.push(displayCorner(mask,radius));
  }catch{return;}
  if(!points.length)throw new Error('曲面位于显示范围外');
  return {vertices:[],normals:[],indices:[],isolated:points,coverage:{status:'verified',unresolved:0}};
}

// The older centered chart also supports unequal axis degrees. Positive
// mixed terms vanish on the axis, so its pure terms decide containment.
export function checkAxisExtent(e:Equation,radius:number,origin:Q[],extents:number[],free:number[],
  level:Q,form:Equation['terms'],rounded:boolean){
  if(e.degree<=12)return;
  for(const i of free){
    const c=numberOf(origin[i]);
    if(radius-Math.abs(c)-extents[i]>tolerance(radius,c,extents[i]))continue;
    if(rounded)throw new Error(ambiguous);
    const gap=difference(boxRadius(radius),c<0?negate(origin[i]):origin[i]);
    let value=zero;
    for(const {powers:p,coefficient:k} of form)if(p[i]&&p[i]+p[3]===e.degree)
      value=plus(value,times(divide(coefficient(k),level),exactPower(gap,p[i])));
    if(gap[0]<=0n||compare(value,one)<0n)throw new Error(ambiguous);
  }
}

// At high degree, moving the extreme coordinate by less than one ulp
// can remove a large, nearly flat cap. Only use a rounding bound to
// trigger the exact comparison, never as a test for tangency.
export function powerWindow({exact,degree,center,tilt}:PowerForm,radius:number,bounds:number[],rounded:boolean){
  if(!exact.level[0]){
    if(rounded)throw new Error(ambiguous);
    const point=exact.inverse.map(row=>row[3]),r=boxRadius(radius);
    if(point.some(q=>compare(q,r)>0n||compare(q,negate(r))<0n))throw new Error('孤立实点位于显示范围外');
    return {fits:true,contact:displayPosition(point)};
  }
  if(tilt&&tilt.some(x=>Math.abs(x)>32*degree*Number.EPSILON))return {fits:false};
  const {inverse,powers,level}=exact;
  const outside='幂曲面或截线位于显示范围外';
  let fits=!tilt;
  for(const j of xyz){
    const gap=radius-Math.abs(center[j]),bound=bounds[j];
    const uncertainty=tolerance(radius,center[j],bound);
    if(gap>bound+uncertainty)continue;
    if(gap< -bound-uncertainty)throw new Error(outside);
    if(Math.abs(gap)<bound-uncertainty){fits=false;continue;}
    const active=powers.map((_,i)=>i).filter(i=>inverse[j][i][0]);
    const r=boxRadius(radius),c=inverse[j][3],margin=difference(r,c[0]<0n?negate(c):c);
    if(!active.length){
      if(margin[0]<0n)throw new Error(outside);
      continue;
    }
    // A rounded coefficient or a tilt below the resolution of the
    // extreme coordinate cannot establish which side of the box it is on.
    if(tilt||rounded)throw new Error(ambiguous);
    // When m chart axes contribute to this coordinate, give each 1/m
    // of the available distance. If every such displacement consumes
    // at least 1/m of the level, Hölder bounds their sum by the margin.
    // For one active axis this compares the full support exactly.
    const count:Q=[BigInt(active.length),1n];
    const q=active.map(i=>divide(c[0]<0n?negate(margin):margin,times(count,inverse[j][i])));
    const sides=active.map((k,i)=>compare(exactPower(q[i],degree),divide(level,times(count,powers[k].weight))));
    if(sides.some(side=>side<0n))throw new Error(ambiguous);
    if(margin[0]>=0n)continue;
    // External equality forces all inactive coordinates to vanish.
    if(sides.some(side=>side>0n))throw new Error(outside);
    const point=inverse.map(row=>active.reduce((s,k,i)=>plus(s,times(q[i],row[k])),row[3]));
    if(point.some(x=>compare(x,r)>0n||compare(x,negate(r))<0n))throw new Error(outside);
    return {fits:false,contact:displayPosition(point)};
  }
  return {fits};
}

// Certify an empty neighbourhood at a box face before rejecting a
// nearly flat cap in the generic sampler. For even monomials extrema
// on a rectangular box use the coordinatewise min/max absolute values.
function emptyFace(e:Equation,radius:number,axis:number){
  try{
    const r=boxRadius(radius),edge=times(r,[1n,16n]),inner=times(r,[15n,16n]);
    let lo=zero,hi=zero;
    for(const {powers:p,coefficient:c} of e.terms){
      let a=coefficient(c),b=a;
      for(const i of xyz)if(p[i]){
        a=i===axis?times(a,exactPower(inner,p[i])):zero;
        b=times(b,exactPower(i===axis?r:edge,p[i]));
      }
      lo=plus(lo,b[0]<0n?b:a);
      hi=plus(hi,b[0]<0n?a:b);
      if(oversizedCoefficient(lo)||oversizedCoefficient(hi))return false;
    }
    return lo[0]>0n||hi[0]<0n;
  }catch{return false;}
}

// A nonlinear remainder may defeat the radial parametrization while the
// extracted powers still give a much more stable representation. Check
// fallback vertices against this independent, coefficient-exact rewrite.
export function checkPowerFallback(e:Equation,mesh:SampledMap,radius:number,plane?:Projection){
  if(e.degree<=12||e.frame)return mesh;
  if(e.terms.length<=64&&e.terms.every(t=>xyz.every(i=>t.powers[i]%2===0))){
    const v=mesh.vertices;
    for(const j of xyz)for(let i=0;i<v.length;i+=3){
      // Use only the inner half of the exact box to leave a rounding margin.
      if(Math.abs(v[i+j])<31*radius/32||Math.abs(v[i+(j+1)%3])>radius/32||Math.abs(v[i+(j+2)%3])>radius/32)continue;
      if(emptyFace(e,radius,j))throw new Error(ambiguous);
      break;
    }
  }
  if(e.terms.length<e.degree)return mesh;
  let form;
  try{form=decompose(e,plane);}catch{return mesh;}
  if(!form||!form.powers.length||form.values.size+form.powers.length>=e.terms.length)return mesh;
  const powers=form.powers.map(p=>({weight:numberOf(p.weight),row:p.row.map(numberOf)}));
  const rest=Array.from(form.values,([key,c])=>({powers:key.split(',').map(Number),c:numberOf(c)}));
  const rows=form.local?.rows.map(row=>row.map(numberOf));
  const v=mesh.vertices;
  for(let i=0;i<v.length;i+=3){
    const input=[v[i],v[i+1],v[i+2],1];
    const coords=rows?rows.map(r=>r.reduce((s,x,j)=>s+x*input[j],0)):input;
    let f=0,size=0;
    for(const p of powers){
      const a=p.row.reduce((s,x,j)=>s+x*coords[j],0);
      const t=p.weight*a**e.degree;
      f+=t;size+=Math.abs(t);
    }
    for(const p of rest){
      const t=p.powers.reduce((s,k,j)=>s*coords[j]**k,p.c);
      f+=t;size+=Math.abs(t);
    }
    if(!Number.isFinite(size)||!(Math.abs(f)<=1e-8*size))
      throw new Error('幂曲面或截线回代误差过大');
  }
  return mesh;
}
