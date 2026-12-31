import type {Equation,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {displayVertices,inverseFrame} from './coordinate-frame.ts';
import {worldEquation} from './common-surface.ts';
import {equationRevision,frameRevision} from './equation-revision.ts';
import {integerPullback} from './form-factors-integer.ts';
import {liftTerms,packWeightLift,restoredPreviewLift,termCount} from './homogenize.ts';
import {isAlgebraicEquation} from './equations.ts';
import {constructionLimits,numeric} from './polynomial.ts';

// PreviewOnly. Numeric coefficients cannot be passed to an exact Equation API.
type Term={powers:readonly number[];coefficient:number};
export type PreviewField={degree:number;terms:readonly Term[]};
const fields=new WeakMap<ReturnType<typeof equationRevision>,PreviewField>();

// Curves and surfaces share one exact snapshot of a fully cloned lift.
// Never expand a deferred packet for a key. Compare all ordered scalars,
// including the frame, and never retain a caller's mutable result.
let lastExpansion:{key:string;world:string}|undefined;
const snapshotLimit=131072;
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
export function previewWorldEquation(e:Equation){
  if(!e.frame||e.sourceChart)return worldEquation(e);
  const source=restoredPreviewLift(e)??e,affine=liftTerms(source);
  if((!affine&&source.terms.length<256)||isAlgebraicEquation(source))return worldEquation(source);
  // Reuse a small world result only for the same complete lift or the
  // same validated affine rows. The two keys have disjoint prefixes.
  const key=snapshotKey(source,affine);
  if(key&&lastExpansion?.key===key)return JSON.parse(lastExpansion.world) as Equation;
  const result=worldEquation(source);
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

export function previewField(e:Equation,kernel?:KernelPort):PreviewField{
  // A sparse contour can have a valid mesh even when expanding every
  // picking ray in the renderer would be quadratic in a huge exponent.
  if(e.degree>constructionLimits.maxDegree||termCount(e)>constructionLimits.maxTerms)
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
    if(lift&&!lift.denseWorld)try{
      const world=worldEquation(e);
      if(exceeds||world.terms.length*4<lift.termCount){
        field=previewField(world,kernel);
        if(key)fields.set(key,field);
        return field;
      }
    }catch{/* A failed exact chart still permits the bounded numeric path. */}
    if(exceeds)throw new Error('数值换基超过显示上限');
    const terms=e.frame?expand(e,inverse(e.frame,kernel)):
      e.terms.map(t=>({powers:t.powers.slice(),coefficient:numeric(t.coefficient)}));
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
