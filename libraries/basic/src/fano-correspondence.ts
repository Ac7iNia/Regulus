import type {Equation,ExactComplexInput as Z,HomogeneousInput as H} from '@projective3d/contracts';
import {absoluteFactors,changeVariables,coefficient,fraction,plus,Ring,times,univariate as poly,
  type Polynomial,type Rational as Q} from '@projective3d/library';
import {axes,FormArithmetic,rational} from './singular-polynomial.ts';
import {DirectionField} from './fano-directions.ts';
import {zero} from './projective/dynamics-linear.ts';
import {scroll,transversal} from './fano-scroll.ts';
import {fanoChartLength} from './fano-local.ts';
import type {SurfaceLine} from './classic-lines.ts';

const encode=(v:Q[])=>v.map(poly.encode) as unknown as H;
const unit=(i:number)=>axes.map(j=>i===j?poly.one:poly.zero);
const dot=(a:Q[],b:Q[])=>a.reduce((s,x,i)=>plus(s,times(x,b[i])),poly.zero);
const bound=1n<<4096n;
function checked(q:Q){
  if(q[0]>=bound||q[0]<=-bound||q[1]>=bound)throw new Error('直线族换基系数超出预算');
  return q;
}

function kernel(r:Ring,rows:Iterable<Q[]>,n:number){
  const pivots:Q[][]=[];
  let rank=0;
  for(const raw of rows){
    const row=raw.slice();
    for(let i=0;i<n;i++)if(row[i][0]){
      r.spend(n-i);
      const a=row[i],p=pivots[i];
      if(!p){
        pivots[i]=row.map(q=>checked(poly.divide(q,a)));
        if(++rank===n)return [];
        break;
      }
      for(let j=i;j<n;j++)row[j]=checked(poly.difference(row[j],times(a,p[j])));
    }
  }
  const out:Q[][]=[];
  for(let j=0;j<n;j++)if(!pivots[j]){
    const v=Array<Q>(n).fill(poly.zero);
    v[j]=poly.one;
    for(let i=n-1;i>=0;i--)if(pivots[i])v[i]=checked(poly.negate(dot(pivots[i],v)));
    out.push(v);
  }
  return out;
}

// Find either constant directions D_v F=0, or infinitesimal linear
// symmetries D_(Mx) F=0. A bigrading gives the latter by Euler's identity.
function symmetries(r:Ring,f:Polynomial,linear:boolean){
  const n=linear?16:4;
  const rows=new Map<string,Q[]>();
  for(const {powers:p,value} of f.values())for(const i of axes)if(p[i]){
    const a=times(value,[BigInt(p[i]),1n]);
    for(let j=0;j<(linear?4:1);j++){
      const k=axes.map(h=>p[h]- +(h===i)+ +(linear&&h===j)).join();
      let row=rows.get(k);
      // The n-entry zero vector is allocated once per derivative
      // monomial. The other contributions write a single column.
      r.spend(row?1:n);
      if(!row)rows.set(k,row=Array<Q>(n).fill(poly.zero));
      row[linear?4*i+j:i]=a;
    }
  }
  return kernel(r,rows.values(),n);
}

// The two eigenplanes must each have dimension two. Work over Q and
// independently check the full transformed polynomial for bihomogeneity.
function* candidates(r:Ring,f:Polynomial){
  for(const j of [1,2,3]){
    const pair=new Set([...f.values()].map(({powers:p})=>p[0]+p[j]));
    if(pair.size===1)yield [unit(0),unit(j),...axes.filter(i=>i&&i!==j).map(unit)];
  }
  for(const m of symmetries(r,f,true)){
    const mean=times(axes.reduce((a,i)=>plus(a,m[5*i]),poly.zero),[1n,4n]);
    const a=axes.map(i=>axes.map(j=>i===j?poly.difference(m[5*i],mean):m[4*i+j]));
    const [x,y]=dot(a[0],a.map(row=>row[0]));
    if(x<=0n)continue;
    const b=poly.integerRoot(x),c=poly.integerRoot(y);
    if(b*b!==x||c*c!==y)continue;
    const eigenspace=(q:Q)=>kernel(r,a.map((row,i)=>row.map((z,j)=>i===j?plus(z,q):z)),4);
    const left=eigenspace(fraction(b,c)),right=eigenspace(fraction(-b,c));
    if(left.length===2&&right.length===2)yield [...left,...right];
  }
}

function source(e:Equation,r:Ring){
  if(e.degree<3||e.degree>36||e.terms.length>500||!e.terms.length||
    e.terms.some(t=>!rational.test(t.coefficient)||t.coefficient.length>1200))return;
  const f:Polynomial=new Map();
  // Already collected monomials do not need another growing sum
  // for each term. Keep duplicate cancellation for raw input.
  r.spend(e.terms.length);
  for(const t of e.terms){
    const powers=[...t.powers],key=powers.join(),value=checked(coefficient(t.coefficient));
    if(f.has(key))r.append(f,powers,value);
    else if(value[0])f.set(key,{powers,value});
  }
  if(f.size)return f;
}

function irreducible(r:Ring,f:Polynomial){
  const a=absoluteFactors(r,f);
  return a.complete&&a.factors.length===1&&a.factors[0].modulus.length===2&&a.factors[0].multiplicity===1;
}

export type Correspondence={basis:Q[][];dual:Q[][];form:Polynomial;degrees:[number,number]};

// Both projections of any line have rank 0, 1 or 2. Rank 0 gives one
// of the axes. Ranks (1,2) or (2,1) would force a linear factor, and
// (2,2) would give the graph of an automorphism of P¹, a (1,1) divisor.
// These are excluded by absolute irreducibility and a,b>=2. The entire
// remaining family consists of joins over the curve F=0 in P¹ x P¹.
// This argument does not require that parameter curve to be rational.
export function correspondence(e:Equation):Correspondence|undefined{
  if(e.degree<4)return;
  const r=new Ring([...'xyzw']);
  try{return r.optional(420000,()=>{
    const f=source(e,r);
    if(!f)return;
    for(const basis of candidates(r,f)){
      const change=axes.map(i=>basis.reduce((p,v,j)=>r.sum(p,r.scale(r.variable(j),v[i])),r.scalar(poly.zero)));
      const [form]=changeVariables(r,[f],r,change);
      const a=r.leading(form).powers.slice(0,2).reduce((u,v)=>u+v,0);
      if(a<2||e.degree-a<2||[...form.values()].some(t=>t.powers[0]+t.powers[1]!==a))continue;
      if(!irreducible(r,form))return;
      const dual=basis.map((v,j)=>{
        const [w]=kernel(r,basis.filter((_,i)=>i!==j),4),q=dot(v,w);
        return w.map(z=>checked(poly.divide(z,q)));
      });
      return {basis,dual,form,degrees:[a,e.degree-a] as [number,number]};
    }
  });}
  catch(error){if(!(error instanceof Error)||!error.message.includes('预算'))throw error;}
}

export function connector(K:DirectionField,{basis}:Correspondence,u:readonly Z[],v:readonly Z[]):SurfaceLine{
  const point=(a:readonly Z[],j:number)=>axes.map(i=>
    K.add(K.mul(a[0],poly.encode(basis[j][i])),K.mul(a[1],poly.encode(basis[j+1][i])))) as unknown as H;
  return {u:point(u,0),v:point(v,2)};
}

export function throughCorrespondence(chart:Correspondence,p:H,arith:FormArithmetic,work:Ring):SurfaceLine[]{
  const K=new DirectionField(arith);
  const q=chart.dual.map(row=>row.reduce<Z>((s,x,i)=>K.add(s,K.mul(poly.encode(x),p[i])),'0'));
  const u=q.slice(0,2),v=q.slice(2);
  if(!u.every(zero)&&!v.every(zero))return [connector(K,chart,u,v)];
  // A point on one axis also belongs to the axis itself. Specialise
  // the other pair homogeneously, including the omitted direction.
  const side=u.every(zero)?0:1,j=2*side,k=2-j;
  const degree=chart.degrees[side];
  const h=Array<Z>(degree+1).fill('0');
  for(const {powers:a,value} of chart.form.values()){
    let t:Z=poly.encode(value);
    work.spend(1+a[k]+a[k+1]);
    for(const i of [k,k+1])for(let n=0;n<a[i];n++)t=K.mul(t,q[i]);
    h[a[j+1]]=K.add(h[a[j+1]],t);
  }
  const roots=K.roots(h,zero(h[degree]));
  return [{u:encode(chart.basis[k]),v:encode(chart.basis[k+1])},
    ...roots.map(w=>side?connector(K,chart,u,w):connector(K,chart,w,v))];
}

export type RuledSupport={generic:number;isolated:SurfaceLine[]};
export function coneBase(e:Equation,r:Ring,multiple=false){
  const form=source(e,r);
  if(!form)return;
  const vertices=symmetries(r,form,false);
  if(vertices.length!==1)return;
  if(multiple){
    // A plane component could also carry lines missing the vertex.
    const split=absoluteFactors(r,form);
    if(!split.complete||split.factors.some(f=>
      f.coefficients.every(row=>[...row.values()].every(t=>t.powers.reduce((s,k)=>s+k,0)<2))))return;
  }else if(!irreducible(r,form))return;
  return {vertex:vertices[0],form};
}

export function coneVertex(e:Equation){
  const r=new Ring([...'xyzw']);
  try{return r.optional(410000,()=>{
    const cone=coneBase(e,r,true);
    if(cone)return encode(cone.vertex);
  });}
  catch(error){if(!(error instanceof Error)||!error.message.includes('预算'))throw error;}
}

export function ruledSupport(e:Equation):RuledSupport|undefined{
  // A cone over an integral non-linear curve has no lines avoiding
  // its vertex. At a smooth nonflex base point the first two equations
  // remove the normal displacements. The second directional derivative
  // kills the square of the remaining tangent displacement, giving 2.
  const r=new Ring([...'xyzw']);
  if(coneBase(e,r))return {generic:2,isolated:[]};
  const chart=scroll(e);
  if(chart&&!chart.plane){
    // With a nonconstant map [A:B], the moving line has three
    // independent transverse derivatives at a general parameter.
    const {u,v,x,z,A,B,common,infinity}=chart;
    if(!A.length||!B.length||common.length===Math.max(A.length,B.length))return;
    const isolated:SurfaceLine[]=[];
    // A common parameter of A and B makes the residual line equal
    // to the axis itself. It then belongs to the closed moving curve.
    if(!infinity&&common.length===1)isolated.push({u:encode(u),v:encode(v)});
    const g=transversal(chart);
    if(g){
      const lift=(j:number,a:Q,b:Q)=>encode(axes.map(i=>
        plus(i===j?poly.one:poly.zero,plus(times(a,u[i]),times(b,v[i])))));
      isolated.push({u:lift(x,g[0],g[2]),v:lift(z,g[1],g[3])});
    }
    return {generic:1,isolated};
  }
  const pair=correspondence(e);
  if(!pair)return;
  // At a general join the two partials of F on P¹ x P¹ are nonzero.
  // The two off-axis coordinates and the base equation therefore
  // supply three independent linear terms in the restriction ideal.
  // The verified linear change is an isomorphism of the full Fano
  // schemes. In this basis the axis ideals are homogeneous already.
  const model={degree:e.degree,terms:[...pair.form.values()].map(({powers,value})=>({powers,coefficient:poly.encode(value)}))};
  const point=axes.map(()=>poly.zero);
  const isolated=([0,2] as const).map(i=>({
    u:encode(pair.basis[i]),v:encode(pair.basis[i+1]),
    multiplicity:fanoChartLength(r,model,i===0?{i:0,j:1,k:2,l:3,point}:{i:2,j:3,k:0,l:1,point})
  }));
  return {generic:1,isolated};
}
