import type {DisplayVector3 as V,GeometryValue} from '@projective3d/contracts';
import type {Triple} from './numeric-dd-basic-source.ts';

// Fitting and diagonalization can leave roundoff in leading entries of
// an axis or form. A fit may supply a backward check on the original
// constraints. Never edit the model, or carry evidence between updates.
const leading=new WeakMap<readonly number[],number>();
export function fitPivot(values:readonly number[],round:number){
  const scale=Math.max(...values.map(Math.abs));
  return values.findIndex(x=>Math.abs(x)>16*round*scale);
}

export function checkFitPivot(values:readonly number[],round:number,verify:(prefix:number,limit:number)=>boolean){
  const pivot=fitPivot(values,round);
  if(pivot>0&&values.slice(0,pivot).some(x=>x!==0)&&verify(pivot,16*round))leading.set(values,pivot);
}

export function negligibleTerms(q:readonly number[],terms:readonly number[],prefix:number,limit:number){
  let total=0,dropped=0;
  for(const [i,t] of terms.entries()){
    const weight=Math.abs(t*q[i]);
    total+=weight;
    if(i<prefix)dropped+=weight;
  }
  return Number.isFinite(total)&&dropped<=limit*total;
}

// In a rotated conic chart, bound the change to each fitted local
// coordinate. A tangent contributes both endpoints and its unit direction.
export function checkFitAxis(chart:NonNullable<GeometryValue['previewConic']>,round:number,
  offsets:()=>readonly (readonly number[])[]){
  const axis=-chart.f/chart.a>=-chart.f/chart.c?chart.x:chart.y;
  checkFitPivot(axis,round,(prefix,limit)=>offsets().every(p=>{
    let dropped=0;
    for(let i=0;i<prefix;i++)dropped+=Math.abs(p[i]*axis[i]);
    return dropped<=limit;
  }));
}

// A world axis uses the first nonzero coordinate. An unresolved nonzero
// coordinate cannot be skipped in favor of a more convenient later one.
export function orientation(direction:readonly number[],resolution:number){
  const index=leading.get(direction);
  const pivot=index===undefined?direction.find(x=>x!==0):direction[index];
  if(!pivot||!Number.isFinite(pivot)||!(Math.abs(pivot)>resolution))
    throw new Error('当前精度无法分辨分支方向');
  return Math.sign(pivot);
}

// The intersection of two planes uses the last free spatial coordinate.
// Separate normalizations can destroy an exact cancellation. Recheck the
// determinant before normalization on the original support points. This
// only verifies a structural zero of the stored numbers, never a predicate
// on the underlying exact objects or a higher precision certificate.
type Basis=readonly (V|Triple)[];
const supports=new WeakMap<object,Basis>();
export function rememberPlane(carrier:object,points:Basis){
  if(points.length>=3)supports.set(carrier,points.slice(0,3));
}
function rawIntersection(basis:Basis|undefined,normal:V|Triple,plane:Basis){
  // All finite double words live on the 2^-1074 lattice. Use integers
  // only for this rare cancellation check on the two cross products.
  function binary(x:number){
    if(!x)return 0n;
    const e=Math.max(-1074,Math.floor(Math.log2(Math.abs(x)))-53);
    return BigInt(x/2**e)<<BigInt(1074+e);
  }
  const components=(p:V|Triple)=>p.map(x=>typeof x==='number'?binary(x):binary(x.hi)+binary(x.lo));
  const cross=(a:bigint[],b:bigint[])=>a.map((_,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    return a[j]*b[k]-a[k]*b[j];
  });
  function rawNormal(points:Basis){
    const [p,q,r]=points.map(components);
    return cross(q.map((x,i)=>x-p[i]),r.map((x,i)=>x-p[i]));
  }
  return cross(basis?rawNormal(basis):components(normal),rawNormal(plane));
}
export function sectionOrientation(line:V,resolution:number,round:number,carrier:object|undefined,normal:V|Triple,plane:Basis){
  const reversed=line.toReversed();
  const first=reversed.find(x=>x!==0);
  const basis=carrier&&supports.get(carrier);
  const nonzero=(v:V[number]|Triple[number])=>typeof v==='number'?v!==0:v.hi!==0;
  // A computed zero from cancellation can also hide a true signed term.
  const cancelled=basis&&line[2]===0&&nonzero(normal[0])&&nonzero(normal[1]);
  if(cancelled||first&&Math.abs(first)<=16*round){
    const source=rawIntersection(basis,normal,plane).reverse();
    if(source.some(x=>x!==0n)){
      for(let i=0;i<3&&Math.abs(reversed[i])<=16*round;i++){
        if(source[i]!==0n)throw new Error('当前精度无法分辨分支方向');
        reversed[i]=0;
      }
    }
  }
  return orientation(reversed,resolution);
}

export function checkQuadricOrientation(v:GeometryValue){
  // A supplied matrix already has its own signed representative. Only
  // fitted world forms use a canonical coefficient for their +/- slots.
  if(v.approximate&&v.previewQuadric&&!v.previewMatrix)
    orientation(v.previewQuadric,v.precision?.errorBound??128*Number.EPSILON);
}
