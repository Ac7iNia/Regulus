import type {Equation} from '@projective3d/contracts';
import {coefficient,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {difference,divide,encode,negate,one,zero} from './roots.ts';

type Axis={direction:Q[];weight:Q};
function bounded(x:Q){
  if(x.some(v=>v.toString(2).length>4096))throw new Error('二次式配方超出预览预算');
  return x;
}
function subtract(p:Q[],v:Q[],scale:Q){
  return p.map((x,j)=>bounded(difference(x,times(scale,v[j]))));
}

// In the world affine chart choose a basis for all space, or the carrier
// plane with its strongest normal component eliminated. The last column
// always has W=1. The other columns have W=0.
function basis(plane?:Equation){
  const unit=[0,1,2,3].map(i=>[0,1,2,3].map(j=>i===j?one:zero));
  if(!plane)return unit;
  const row=[zero,zero,zero,zero];
  for(const t of plane.terms)row[t.powers.indexOf(1)]=bounded(coefficient(t.coefficient));
  let pivot=0;
  for(const j of [1,2]){
    const [a,b]=row[j],[c,d]=row[pivot];
    if(a*a*d*d>c*c*b*b)pivot=j;
  }
  if(!row[pivot][0])return;
  return unit.flatMap((col,j)=>j===pivot?[]:[subtract(col,unit[pivot],divide(row[j],row[pivot]))]);
}

// Rational congruence, including indefinite forms with no diagonal pivot.
// In coordinates P=center+sum(t_i direction_i)+null vector, 2F(P) equals
// constant+sum(weight_i t_i²). Decline if a free direction has a linear
// term (parabolic case). Never classify using an approximate determinant.
export function centralQuadric(world:readonly Equation[]){
  if(world.some(e=>e.frame)||world.length>2)return;
  const quadric=world.find(e=>e.degree===2),plane=world.find(e=>e.degree===1);
  if(!quadric||world.length===2&&!plane)return;
  const vectors=basis(plane);
  if(!vectors)return;
  const terms=quadric.terms.map(({powers,coefficient:c})=>({
    i:powers.findIndex(Boolean),j:powers.findLastIndex(Boolean),v:bounded(coefficient(c)),
  }));
  function form(a:Q[],b:Q[]){
    let sum=zero;
    for(const {i,j,v} of terms)sum=plus(sum,times(v,plus(times(a[i],b[j]),times(a[j],b[i]))));
    return bounded(sum);
  }
  let origin=vectors.pop()!;
  const axes:Axis[]=[];
  while(vectors.length){
    let i=vectors.findIndex(v=>form(v,v)[0]!==0n);
    if(i===-1){
      const j=vectors.findIndex(a=>vectors.some(b=>form(a,b)[0]!==0n));
      if(j===-1)break;
      const b=vectors.find(v=>form(vectors[j],v)[0]!==0n)!;
      vectors[j]=vectors[j].map((x,k)=>bounded(plus(x,b[k])));
      i=j;
    }
    const [direction]=vectors.splice(i,1),weight=form(direction,direction);
    const orthogonal=(v:Q[])=>subtract(v,direction,divide(form(direction,v),weight));
    origin=orthogonal(origin);
    for(let j=0;j<vectors.length;j++)vectors[j]=orthogonal(vectors[j]);
    axes.push({direction:direction.slice(0,3),weight});
  }
  if(vectors.some(v=>form(v,origin)[0]!==0n))return;
  return {center:origin.slice(0,3),axes,free:vectors.map(v=>v.slice(0,3)),constant:form(origin,origin)};
}
export type CentralQuadric=NonNullable<ReturnType<typeof centralQuadric>>;

// The extent in coordinate j is the norm of row j of the linear map
// from the unit sphere (circle for sections). Sum squared lengths exactly
// before rounding, including on a very oblique plane.
export function ellipsoidChart(chart:CentralQuadric){
  try{
    if(chart.free.length||!chart.constant[0])return;
    const {axes,constant}=chart;
    if(axes.some(a=>a.weight[0]*constant[0]>0n))return;
    const lengths=axes.map(({direction,weight})=>{
      const k=divide(negate(constant),weight);
      return direction.map(x=>bounded(times(k,times(x,x))));
    });
    const bounds=chart.center.map((x,j)=>({
      center:numeric(encode(x)),
      extent:Math.sqrt(numeric(encode(lengths.reduce((s,v)=>bounded(plus(s,v[j])),zero)))),
    }));
    const vectors=lengths.map((v,i)=>v.map((square,j)=>
      (axes[i].direction[j][0]<0n?-1:1)*Math.sqrt(numeric(encode(square)))));
    return {bounds,vectors,sign:constant[0]>0n?-1:1};
  }catch{/* The uncropped grid is still available. */}
}
