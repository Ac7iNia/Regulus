import type {Equation} from '@projective3d/contracts';
import {pullback} from './common-surface.ts';
import {independent,Ring,univariate} from './ideal.ts';
import {coefficient,numeric,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {centralQuadric} from './quadric-chart.ts';
import {add,common,compare,decompose,difference,divide,encode,negate,one,product,scale,zero,type Poly} from './roots.ts';
import {squareRoot} from './section-elimination.ts';
import {envelope,evaluator,prepareRadicalCurve,type Point,type RadicalChart} from './topology-radicals.ts';
import {conicQuadratic} from './topology-conic.ts';
import {matchesRows,rowRevision} from './equation-revision.ts';

// Check the displayed coordinates again in the small local chart. In a
// translated equation the scale of the expanded terms can hide the loss
// of a complete transverse axis. This guard can only decline a preview.
function resolved(actual:number,expected:number){
  const error=Math.abs(actual-expected);
  return error<=1e-11*Math.max(1,Math.abs(expected))&&(!expected||error<.01*Math.abs(expected));
}

// In lexicographic order v > u > t, seek a pair
//   (u-U(t))^m = H(t),    (v-V(t,u))^n = K(t).
// Only constant pivots and reductions modulo the first equation are
// allowed. Thus no exceptional fibers are divided out. Even when several
// sheets meet, (t,u,v) and the two centered radicals determine each other.
function power(r:Ring,p:P,axis:number,modulus?:P){
  if(!p.size)return;
  const {powers}=r.leading(p),d=powers[axis];
  if(d<2||d>12||powers.some((k,i)=>i!==axis&&k))return;
  p=r.monic(p);
  const center:P=new Map();
  for(const {powers:a,value} of p.values())if(a[axis]===d-1){
    const term=a.slice();term[axis]=0;
    r.append(center,term,times(value,[-1n,BigInt(d)]));
  }
  if(center.size>12)return;
  let delta:P;
  if(!center.size)delta=r.term(powers);
  else{
    const term=r.sub(r.variable(axis),center);
    delta=term;
    for(let i=1;i<d;i++){
      delta=r.mul(delta,term);
      if(modulus)delta=r.divide(delta,[modulus]).r;
    }
  }
  const remainder=r.sub(delta,p);
  if(!remainder.size||!independent(remainder,axis+1))return;
  return {center,remainder,d};
}

function triangular(r:Ring,base:P,other:P,t:number,u:number,v:number,shear:Q=zero):RadicalChart|undefined{
  const first=power(r,base,1);
  if(!first)return;
  const roots:RadicalChart['roots']=[{h:univariate(first.remainder,2),d:first.d}];
  const lift=r.divide(other,[base]).r;
  if(!lift.size)return;
  let center:P;
  if(r.leading(lift).powers.join()==='1,0,0'){
    // The existing quadratic graph chart has its own clipping and
    // precision guards. Here the free graph accompanies a higher power.
    if(first.d===2)return;
    center=r.sub(r.variable(0),r.monic(lift));
  }else{
    const second=power(r,lift,0,base);
    if(!second||!independent(second.remainder,2))return;
    center=second.center;
    roots.push({h:univariate(second.remainder,2),d:second.d});
  }
  const U=univariate(first.center,2),V:Poly[]=[];
  for(const {powers:[,i,j],value} of center.values()){
    while(V.length<=i)V.push([]);
    while(V[i].length<=j)V[i].push(zero);
    V[i][j]=value;
  }
  const shift=evaluator(U),rows=V.map(evaluator),slope=numberOf(shear);
  return {
    roots,transverse:!U.length&&!shear[0]?u:undefined,
    within(extent,[a,b=zero],radius){
      if(compare(extent,radius)>=0n)return false;
      const y=plus(envelope(U,extent),a);
      if(compare(y,radius)>=0n)return false;
      const z=plus(envelope(V.map(p=>envelope(p,extent)),y),b);
      return compare(z,radius)<0n&&compare(plus(y,times(magnitude(shear),z)),radius)<0n;
    },
    section(q,x){
      const c=shift(q,x),row=rows.map(f=>f(q,x));
      return (a,b)=>{
        const p:Point=[0,0,0];
        p[t]=x;p[u]=c+a;
        let z=0;
        for(let k=row.length-1;k>=0;k--)z=z*p[u]+row[k];
        p[v]=z+b;
        p[u]+=slope*p[v];
        if(!resolved(p[u]-slope*p[v]-c,a)||!resolved(p[v]-z,b))throw new RangeError('实片间距超出显示精度');
        return p;
      };
    },
  };
}

const magnitude=(x:Q)=>x[0]<0n?negate(x):x;
const numberOf=(x:Q)=>numeric(encode(x));
const pow=([x,y]:Q,n:number):Q=>[x**BigInt(n),y**BigInt(n)];
function dualBasis(columns:Q[][]){
  return columns.map((col,i)=>{
    const b=columns[(i+1)%3],c=columns[(i+2)%3];
    const v=[0,1,2].map(k=>{
      const j=(k+1)%3,l=(k+2)%3;
      return difference(times(b[j],c[l]),times(b[l],c[j]));
    });
    const det=col.reduce((s,x,k)=>plus(s,times(x,v[k])),zero);
    return v.map(x=>numberOf(divide(x,det)));
  });
}

// A rational point on u²+qv²=R need not be an axis intercept. A small
// height search supplies a seed, never an obstruction to real existence.
function rationalSeed(squared:Q[],intercepts:(Q|undefined)[]){
  for(const i of [0,1]){
    const a=intercepts[i];
    if(a)return {i,a,b:zero,ratio:divide(squared[i],squared[1-i])};
  }
  const ratio=divide(squared[0],squared[1]);
  for(let h=2;h<=12;h++)for(let j=1;j<h;j++){
    const a:Q=[BigInt(j),BigInt(h-j)];
    const b=squareRoot(divide(difference(squared[0],times(a,a)),ratio));
    if(b)return {i:0,a,b,ratio};
  }
}

function conicCharts(f:Equation,g:Equation){
  if(f.degree!==2||g.degree>12||g.terms.length>64)return;
  const q=centralQuadric([f]);
  if(!q||q.axes.length!==2||q.free.length!==1||!q.constant[0])return;
  const [D]=q.free,[A,B]=q.axes;
  const squared=q.axes.map(({weight})=>divide(negate(q.constant),weight));
  if(squared.some(x=>x[0]<=0n)||!g.terms.some(({powers:p})=>D.reduce((d,x,i)=>x[0]?d+p[i]:d,0)>=2))return;
  const intercepts=squared.map(squareRoot),seed=rationalSeed(squared,intercepts);
  if(!seed)return;
  const {i,a,b,ratio}=seed;
  const matrix=q.center.map((x,k)=>[A.direction[k],B.direction[k],D[k],x]);
  const local=pullback(g,[...matrix,[zero,zero,zero,one]],{left:24000});
  const r=new Ring(['s','u','v']),p:P=new Map();
  for(const {powers:[x,y,z],coefficient:c} of local.terms)r.append(p,[z,x,y],coefficient(c));
  const base=r.sub(r.sum(r.term([0,2,0],divide(one,squared[0])),r.term([0,0,2],divide(one,squared[1]))),r.scalar());
  const reduced=r.divide(p,[base]).r;
  if(!reduced.size)return;
  const fiber=power(r,reduced,0,base);
  if(!fiber&&r.leading(reduced).powers[0]!==2)return;

  // Enclose the whole ellipse in the transverse plane. The angular
  // parameter is absent from this check, so both reciprocal charts and
  // the points omitted by either one are bounded by the same calculation.
  const bounds=squared.map((v,j)=>{
    if(intercepts[j])return intercepts[j]!;
    const b:Q=[BigInt(Math.ceil(4096*Math.sqrt(numberOf(v)))),4096n];
    if(compare(pow(b,2),v)<0n)throw new Error('椭圆半径未包围');
    return b;
  });
  const bound=(p:P)=>{
    let b=zero;
    for(const {powers:[,x,y],value} of p.values())
      b=plus(b,times(magnitude(value),times(pow(bounds[0],x),pow(bounds[1],y))));
    return b;
  };
  function limit(box:Q){
    let available:Q|undefined;
    for(const [u,v,s,o] of matrix){
      let gap=difference(box,magnitude(o));
      gap=difference(gap,plus(times(magnitude(u),bounds[0]),times(magnitude(v),bounds[1])));
      if(gap[0]<=0n)return;
      if(!s[0])continue;
      const q=divide(gap,magnitude(s));
      if(!available||compare(q,available)<0n)available=q;
    }
    return available;
  }
  const rows=matrix.map(row=>row.map(numberOf));
  const dual=dualBasis([A.direction,B.direction,D]),lengths=squared.map(q=>Math.sqrt(numberOf(q)));
  if(!lengths.every(x=>x>0&&Number.isFinite(x)))return;
  function recover(p:Point,i:number,expected:number,tol:number){
    let coordinate=0,scale=0;
    for(let j=0;j<3;j++){
      coordinate+=dual[i][j]*(p[j]-rows[j][3]);
      scale+=Math.abs(dual[i][j])*(Math.abs(p[j])+Math.abs(rows[j][3]));
    }
    const error=Math.abs(coordinate-expected)+8*Number.EPSILON*scale;
    if(!(error<=tol))throw new RangeError('椭圆投影超出显示精度');
  }
  // The second parameter t'=-1/t has positive derivative at both
  // seams. W never vanishes, so clearing W neither flips a radical's
  // sign nor changes its order. These two chart interiors are disjoint.
  return [false,true].map((reverse):RadicalChart=>{
    // M²+qN²=W². The basis (a,b),(-qb,a) has determinant R>0.
    const M=reverse?[negate(ratio),zero,one]:[one,zero,negate(ratio)];
    const N:Poly=[zero,[reverse?-2n:2n,1n]];
    const U=add(scale(M,a),scale(N,negate(times(ratio,b))));
    const V=add(scale(M,b),scale(N,a));
    const W=reverse?[ratio,zero,one]:[one,zero,ratio];
    const coords=i?[V,U,W]:[U,V,W];
    const powers=coords.map(p=>{
      const rows:Poly[]=[[one]];
      return (k:number)=>{
        while(rows.length<=k)rows.push(product(rows.at(-1)!,p));
        return rows[k];
      };
    });
    function substitute(form:P){
      let degree=0,numerator:Poly=[];
      for(const {powers:[,u,v]} of form.values())degree=Math.max(degree,u+v);
      if(degree>18)throw new RangeError('圆锥图提升超出预算');
      for(const {powers:[,u,v],value} of form.values()){
        const term=product(product(powers[0](u),powers[1](v)),powers[2](degree-u-v));
        numerator=add(numerator,scale(term,value));
      }
      return {numerator,degree};
    }
    function ordinary({remainder,center,d}:NonNullable<typeof fiber>){
      const root=substitute(remainder),shift=substitute(center);
      const c=bound(center),h=bound(remainder),C=evaluator(shift.numerator);
      return {
        h:root.numerator,d,
        inside(L:Q){
          const gap=difference(L,c);
          return gap[0]>0n&&compare(pow(gap,d),h)>0n;
        },
        lift(t:Q,x:number,w:number){
          return {offset:C(t,x)/w**shift.degree,divisor:w**(root.degree/d)};
        },
      };
    }
    const fiberChart=fiber?ordinary(fiber):conicQuadratic(reduced,powers);
    const [X,Y,weight]=coords.map(evaluator);
    return {
      roots:[{h:fiberChart.h,d:fiberChart.d}],
      within(_extent,_roots,box){
        const l=limit(box);
        return !!l&&fiberChart.inside(l);
      },
      section(t,x){
        const w=weight(t,x),u=X(t,x)/w,v=Y(t,x)/w;
        const {offset,divisor}=fiberChart.lift(t,x,w);
        if(!(w>0&&divisor>0&&Number.isFinite(divisor)))throw new RangeError('圆锥图分母超出预算');
        return y=>{
          const delta=y/divisor,s=offset+delta;
          if(y&&!delta||!resolved(s-offset,delta))throw new RangeError('椭圆实片超出显示精度');
          const p=rows.map(([a,b,c,o])=>o+a*u+b*v+c*s) as Point;
          recover(p,0,u,1e-11*lengths[0]);
          recover(p,1,v,1e-11*lengths[1]);
          recover(p,2,s,Math.min(1e-11*Math.max(1,Math.abs(delta)),delta ? .01*Math.abs(delta) : Infinity));
          return p;
        };
      },
    };
  });
}

// If a transverse power is hidden by u = u' + k*v, its u^(d-1)*v
// coefficient determines k. Verify every other term by substitution.
function oblique(r:Ring,base:P,other:P,t:number,u:number,v:number){
  const d=Math.max(...Array.from(base.values(),x=>x.powers[1]));
  if(d<2||d>12||base.size+other.size>52)return;
  const lead=base.get('0,'+d+',0'),mixed=base.get('1,'+(d-1)+',0');
  if(!lead||!mixed||[...base.values()].some(({powers:[i,j]})=>i+j>d))return;
  const k=divide(negate(mixed.value),times(lead.value,[BigInt(d),1n]));
  const linear=r.sum(r.variable(1),r.scale(r.variable(0),k));
  const powers=[r.scalar(),linear];
  function substitute(form:P){
    let result:P=new Map();
    for(const {powers:[i,j,l],value} of form.values()){
      if(j>12)throw new RangeError('剪切超出次数预算');
      while(powers.length<=j)powers.push(r.mul(powers.at(-1)!,linear));
      result=r.sum(result,r.mul(powers[j],r.term([i,0,l],value)));
    }
    return result;
  }
  const a=substitute(base);
  if(independent(a,1))return triangular(r,a,substitute(other),t,u,v,k);
}

// A nonconstant leading coefficient may hide entire generators. First
// prove W=d*A is strictly positive on the whole real axis. Then match
// every nonconstant coefficient of (W*u+B)^d = d*W^(d-1)*P + H,
// where A and B are the top two coefficients of P(t,u).
function weighted(p:P,axis:number){
  const rows:Poly[]=[];
  for(const {powers,value} of p.values()){
    const i=powers[axis],j=powers[2];
    if(i>12||powers[1-axis]||j>36)return;
    while(rows.length<=i)rows.push([]);
    while(rows[i].length<=j)rows[i].push(zero);
    rows[i][j]=value;
  }
  const d=rows.length-1;
  if(d<2||!rows[d][0][0])return;
  if(rows[d][0][0]<0n)for(const row of rows)for(let i=0;i<row.length;i++)row[i]=negate(row[i]);
  const degree=BigInt(d),W=scale(rows[d],[degree,1n]),B=rows[d-1];
  const floor=times(W[0],[1n,2n]);
  if(W.length%2===0||W.at(-1)![0]<0n||decompose(add(W,[negate(floor)])).roots.length)return;
  let weight=[one],shift=B,binomial=degree;
  for(let i=d-2;i>=0;i--){
    weight=product(weight,W);
    shift=product(shift,B);
    if(!i)break;
    binomial=binomial*BigInt(i+1)/BigInt(d-i);
    if(add(scale(shift,[binomial,1n]),scale(product(weight,rows[i]),[-degree,1n])).length)return;
  }
  const h=add(shift,scale(product(weight,rows[0]),[-degree,1n]));
  if(!h.length)return;
  const den=evaluator(W),center=evaluator(B);
  return {
    root:{h,d},constant:W.length===1,
    within(extent:Q,max:Q,radius:Q){
      return compare(plus(max,envelope(B,extent)),times(radius,floor))<0n;
    },
    section(t:Q,x:number){
      const w=den(t,x),b=center(t,x);
      if(!(w>0))throw new RangeError('实片分母超出显示精度');
      return (a:number)=>{
        const y=(a-b)/w;
        if(!resolved(w*y+b,a))throw new RangeError('加权实片超出显示精度');
        return y;
      };
    },
  };
}
function weightedPair(base:P,other:P,t:number,u:number,v:number):RadicalChart|undefined{
  if([...other.values()].some(({powers})=>powers[1]))return;
  const a=weighted(base,1),b=a&&weighted(other,0);
  if(!a||!b||a.constant&&b.constant)return;
  return {
    roots:[a.root,b.root],
    within(extent,[x,y],radius){
      return compare(extent,radius)<0n&&a.within(extent,x,radius)&&b.within(extent,y,radius);
    },
    section(q,x){
      const U=a.section(q,x),V=b.section(q,x);
      return (s,h)=>{
        const p:Point=[0,0,0];
        p[t]=x;p[u]=U(s);p[v]=V(h);
        return p;
      };
    },
  };
}

function* charts(world:Equation[]){
  const r=new Ring(['v','u','t']);
  const degrees=world.map(e=>[0,1,2].map(i=>Math.max(...e.terms.map(term=>term.powers[i]))));
  for(const t of [0,1,2])for(const u of [(t+1)%3,(t+2)%3]){
    const v=3-t-u;
    if(degrees.every(p=>p[u]<2)||degrees.every(p=>!p[v]))continue;
    const [a,b]=degrees.map(p=>p[v]);
    if(Math.max(a,b)===1&&degrees.every(p=>p[u]<4))continue;
    const forms=world.map(e=>{
      const p:P=new Map();
      for(const {powers,coefficient:c} of e.terms)r.append(p,[powers[v],powers[u],powers[t]],coefficient(c));
      return p;
    });
    const other=forms[a?0:1];
    let base=forms[a?1:0];
    if(!other.size||!base.size)continue;
    if(a&&b){
      for(const [f,g] of [forms,[forms[1],forms[0]]]){
        const chart=oblique(r,f,g,t,u,v);
        if(chart)yield chart;
      }
      if(a!==b)continue;
      const f=r.leading(base),g=r.leading(other);
      if(f.powers.join()!==g.powers.join())continue;
      base=r.sub(base,r.scale(other,divide(f.value,g.value)));
      if(!independent(base,1))continue;
    }
    const chart=triangular(r,base,other,t,u,v)??weightedPair(base,other,t,u,v);
    if(chart)yield chart;
  }
}

// Two cylinders over one coordinate can have a *joint* fold. Grouping
// geometric edges at the common vertex loses which half-arcs continue
// each other. Only divert the pair from the ordinary quadric routines
// when both transverse quadratics have a simple common real event.
function jointFold(world:Equation[]){
  const used=world.map(e=>e.terms.reduce((mask,{powers:p})=>
    mask|(p[0]?1:0)|(p[1]?2:0)|(p[2]?4:0),0));
  if(used[0]===7||used[1]===7||(used[0]|used[1])!==7||!(used[0]&used[1]))return;
  for(const chart of charts(world)){
    if(chart.roots.length!==2)continue;
    if(!chart.roots.every(({d,h})=>d===2&&(h.length===2||h.length===3&&
      compare(times(h[1],h[1]),times([4n,1n],times(h[0],h[2])))>0n)))continue;
    return common(chart.roots[0].h,chart.roots[1].h).length>1?chart:undefined;
  }
}

// A bounded, successful event graph can be reused across worker copies
// or resolution changes. Test every ordered coefficient and exponent,
// not object identity. Each draw allocates its own paths and vertices.
let recent:{rows:ReturnType<typeof rowRevision>[];degrees:number[];draw:ReturnType<typeof prepareRadicalCurve>}|undefined;

// Optional complete finite chart. A declined chart leaves the original
// equations intact for clipping, other projections and ordinary sampling.
export function topologyCurve(world:Equation[],radius:number,n:number){
  if(world.length!==2||!(n>=1&&n<=256&&radius>0&&Number.isFinite(radius))||
    world.some(e=>e.frame||e.degree<2||e.degree>36||
      e.terms.length>80||e.terms.some(t=>t.coefficient.length>128)))return;
  const known=recent;
  if(known&&world.every((e,i)=>e.degree===known.degrees[i]&&matchesRows(e.terms,known.rows[i])))try{
    const result=known.draw(world,radius,n);
    if(result)return result;
  }catch{/* A different projection may fit this window. */}
  function attempt(charts:RadicalChart[]){
    const draw=prepareRadicalCurve(charts),result=draw(world,radius,n);
    if(result)recent={rows:world.map(e=>rowRevision(e.terms)),degrees:world.map(e=>e.degree),draw};
    return result;
  }
  if(world.every(e=>e.degree===2)){
    try{
      const chart=jointFold(world);
      return chart&&attempt([chart]);
    }catch{return;}
  }
  try{
    for(const chart of charts(world)){
      const mesh=attempt([chart]);
      if(mesh)return mesh;
    }
  }catch{/* The bounded display chart was not certified. */}
  const i=world.findIndex(e=>e.degree===2);
  if(i>=0)try{
    const pair=conicCharts(world[i],world[1-i]);
    if(pair)return attempt(pair);
  }catch{/* Preserve the ordinary cylinder and clipping paths. */}
}
