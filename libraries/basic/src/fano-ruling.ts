import type {ConstructionResult,Equation,ExactComplexInput as Z,GeometryValue,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,geometryRequest,output,plus,quadricCoefficients,Ring,times,univariate as poly,withRingBudget,type Rational as Q} from '@projective3d/library';
import {certifiedLineFamily} from './classic-lines.ts';
import {axes,basis,exactSurface,FormArithmetic,localCoordinates,pair,polynomial,type Form} from './singular-polynomial.ts';
import {Linear,tr,zero} from './projective/dynamics-linear.ts';
import {scroll,transversal,type Scroll} from './fano-scroll.ts';
import {fanoFactors} from './fano-components.ts';
import {algebraicTangent,DirectionField,directions} from './fano-directions.ts';
import {coneVertex,correspondence,throughCorrespondence} from './fano-correspondence.ts';

const infinite='过该点的曲面直线有无穷多条, 不能用序号选取';
const rational=(s:string)=>/^-?\d+(?:\/[1-9]\d*)?$/.test(s);

// A vertex V annihilates the entire polynomial by D_V, not just its value
// at P. Any second line through a smooth P would then sweep out the whole
// tangent plane together with V. One nonzero value there excludes this.
function coneLine(o:Linear,arith:FormArithmetic,form:Form,partials:Form[],grad:readonly Z[],p:H,work:Ring){
  const keys=new Set(partials.flatMap(f=>[...f.keys()]));
  const rows:string[][]=[];
  for(const key of keys){
    work.spend(100);
    const row=partials.map(f=>f.get(key)?.coefficient??'0');
    if(o.rank([...rows,row])>rows.length)rows.push(row);
    if(rows.length===4)return;
  }
  if(rows.length<3)throw new Error(infinite);
  const h=tr(o.basis(rows))[0],v:H=[h[0],h[1],h[2],h[3]];
  if(o.rank([p,v])===1)throw new Error(infinite);
  if(grad.every(zero))return;
  for(const x of tr(o.basis([grad]))){
    if(!zero(arith.at([x[0],x[1],x[2],x[3]])(form)))return [{u:p,v}];
  }
}

// Preserve the established tangent-pencil index at smooth points.
// For each line, Plücker minors with pivot i give the direction with
// Q_i=0. The first nonsingular pair k,l recovers the gradient pivot j.
function transversalFirst(p:Q[],generator:Q[],a:Q[],b:Q[]){
  const i=p.findIndex(q=>q[0]);
  const direction=(u:Q[],v:Q[])=>axes.map(h=>poly.difference(times(u[i],v[h]),times(v[i],u[h])));
  const g=direction(p,generator),t=direction(a,b);
  for(const j of axes)if(i!==j){
    const [k,l]=axes.filter(h=>h!==i&&h!==j);
    if(!poly.compare(times(g[k],t[l]),times(t[k],g[l])))continue;
    if(!g[k][0]||!t[k][0])return !g[k][0];
    return poly.compare(poly.divide(t[l],t[k]),poly.divide(g[l],g[k]))<0n;
  }
  throw new Error('母线和横截线的切方向未能分离');
}

function scrollLines(chart:Scroll,p:H,point:Q[],arith:FormArithmetic,work:Ring){
  const {A,B,common,infinity,x,y,z,w,u,v,d,plane}=chart;
  work.spend(12*d);
  const a=point[y],b=point[w];
  const combine=(i:number,m:Q,n:Q)=>plus(times(u[i],m),times(v[i],n));
  const s=poly.difference(point[x],combine(x,a,b)),t=poly.difference(point[z],combine(z,a,b));
  const encoded=(row:Q[])=>row.map(poly.encode) as unknown as H;
  if(s[0]||t[0]){
    const at=(q:Q[])=>s[0]?poly.valueAt(q,poly.divide(t,s)):q[d-1]??poly.zero;
    const m=at(A),n=at(B);
    if(!m[0]&&!n[0])throw new Error(infinite);
    // The point can belong to the residual surface of a reducible
    // scroll. Its other lines still need the general direction test.
    if(plane)return;
    const generator=axes.map(i=>combine(i,n,poly.negate(m)));
    const rows=[{u:p,v:encoded(generator)}];
    const graph=transversal(chart);
    if(graph){
      const [h,j,k,l]=graph;
      if(!poly.compare(plus(times(s,h),times(t,j)),a)&&!poly.compare(plus(times(s,k),times(t,l)),b)){
        const lift=(index:number,r:Q,q:Q)=>axes.map(i=>plus(i===index?poly.one:poly.zero,combine(i,r,q)));
        const left=lift(x,h,k),right=lift(z,j,l);
        rows.push({u:encoded(left),v:encoded(right)});
        if(transversalFirst(point,generator,left,right))rows.reverse();
      }
    }
    return rows;
  }

  // Any line through an axis point, other than the axis itself, spans
  // one pencil plane with the axis. Its direction must satisfy aA+bB=0.
  // Discard repeated roots and fibres where the residual line coincides
  // with the axis. Check the omitted parameter (0:1) independently.
  if(plane)throw new Error(infinite);
  const h=poly.add(poly.scale(A,a),poly.scale(B,b));
  if(!h.length)throw new Error(infinite);
  work.spend(h.length*h.length);
  const derivative=h.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
  const distinct=poly.quotient(h,poly.common(h,derivative));
  const roots=poly.quotient(distinct,poly.common(distinct,common));
  return axisRows(chart,p,arith,!!b[0],directions(roots,!infinity&&h.length<d));
}

function axisRows(chart:Scroll,p:H,arith:FormArithmetic,useA:boolean,params:ReturnType<typeof directions>){
  const {u,v,A,B,C,d,x,z}=chart;
  const encoded=(row:Q[])=>row.map(poly.encode) as unknown as H;
  const rows=[{u:encoded(u),v:encoded(v)}];
  const [factor,shift]=useA?[A,u]:[B,v];
  for(const [r,q] of params){
    const at=arith.at([r,q,'0','0']);
    function evaluate(row:Q[],degree:number){
      const form:Form=new Map();
      row.forEach((c,i)=>{if(c[0])arith.accumulate(form,[degree-i,i,0,0],poly.encode(c));});
      return at(form);
    }
    const scale=evaluate(factor,d-1),offset=evaluate(C,d);
    if(zero(scale)){
      if(!zero(evaluate(useA?B:A,d-1)))throw new Error('母线参数未与退化纤维分离');
      if(zero(offset))throw new Error(infinite);
      continue;
    }
    // Q = factor(s,t) (s e_x + t e_z) - C(s,t) shift.  This avoids
    // division by an algebraic coordinate of a nonreal direction.
    const target=axes.map(i=>{
      const [a,b]=arith.complexProduct(scale,pair(i===x?r:i===z?q:'0'));
      const [c,d]=arith.complexProduct(offset,[poly.encode(poly.negate(shift[i])),'0']);
      return [arith.add(a,c),arith.add(b,d)] as const;
    }) as unknown as H;
    rows.push({u:p,v:target});
  }
  return rows;
}

// The axis and the unique possible transversal are rational even if P
// is not. Work with the actual homogeneous pair (s,t), without choosing
// a real embedding for the line or normalizing an infinite direction.
function algebraicScroll(chart:Scroll,p:H,arith:FormArithmetic,work:Ring){
  const {x,y,z,w,u,v,d,A,B,plane,common,infinity}=chart;
  const K=new DirectionField(arith),a=p[y],b=p[w];
  const combine=(i:number,h:Z,j:Z)=>K.add(K.mul(poly.encode(u[i]),h),K.mul(poly.encode(v[i]),j));
  const s=K.sub(p[x],combine(x,a,b)),t=K.sub(p[z],combine(z,a,b));
  work.spend(d*12);
  if(zero(s)&&zero(t)){
    if(plane)throw new Error(infinite);
    const left=poly.quotient(A,common),right=poly.quotient(B,common);
    const h=Array.from({length:Math.max(left.length,right.length)},(_,i)=>
      K.add(K.mul(a,poly.encode(left[i]??poly.zero)),K.mul(b,poly.encode(right[i]??poly.zero))));
    const atInfinity=!infinity&&zero(K.add(K.mul(a,poly.encode(A[d-1]??poly.zero)),
      K.mul(b,poly.encode(B[d-1]??poly.zero))));
    return axisRows(chart,p,arith,!zero(b),K.roots(h,atInfinity));
  }
  const at=arith.at([s,t,'0','0']);
  function evaluate(row:Q[]){
    const form:Form=new Map();
    row.forEach((q,i)=>{if(q[0])arith.accumulate(form,[d-1-i,i,0,0],poly.encode(q));});
    return at(form);
  }
  const m=evaluate(A),n=evaluate(B);
  if(zero(m)&&zero(n))throw new Error(infinite);
  if(plane)return;
  const generator=axes.map(i=>combine(i,n,K.mul('-1',m))) as unknown as H;
  const lines=[{u:p,v:generator}];
  const graph=transversal(chart);
  if(graph){
    const [h,j,k,l]=graph.map(poly.encode);
    if(zero(K.sub(a,K.add(K.mul(s,h),K.mul(t,j))))&&zero(K.sub(b,K.add(K.mul(s,k),K.mul(t,l))))){
      const lift=(index:number,r:string,q:string)=>axes.map(i=>
        K.add(i===index?'1':'0',combine(i,r,q))) as unknown as H;
      lines.push({u:lift(x,h,k),v:lift(z,j,l)});
    }
  }
  return lines;
}

function through(kernel:KernelPort,e:Equation,p:H):{u:H;v:H}[]{
  const arith=new FormArithmetic(kernel),form=polynomial(e),at=arith.at(p);
  if(!zero(at(form)))throw new RangeError('指定点不在曲面上');
  const o=new Linear(kernel),work=new Ring(['t']);
  const real=p.map(z=>pair(z));
  const rationalPoint=real.every(([a,b])=>b==='0'&&rational(a));
  if(e.degree>=3){
    const chart=scroll(e);
    const rows=chart&&(rationalPoint?scrollLines(chart,p,real.map(([s])=>coefficient(s)),arith,work):
      algebraicScroll(chart,p,arith,work));
    if(rows)return rows;
  }
  const partials=basis.map(axis=>arith.derivative(form,axis)),gradient=partials.map(at);
  const cone=coneLine(o,arith,form,partials,gradient,p,work);
  if(cone)return cone;
  if(gradient.every(zero)){
    const family=correspondence(e);
    if(family)return throughCorrespondence(family,p,arith,work);
    const v=coneVertex(e);
    if(v){
      if(o.rank([p,v])===1)throw new Error(infinite);
      return [{u:p,v}];
    }
  }
  if(!rationalPoint||e.terms.some(t=>!rational(t.coefficient)))
    return algebraicTangent(e,p,gradient,arith,work);
  const point=real.map(([a])=>a),grad=gradient.map(([a])=>a);
  const i=point.findIndex(a=>a!=='0');
  const j=grad.findIndex((a,h)=>h!==i&&a!=='0');
  if(j<0){
    if(!arith.derivative(form,point).size)throw new Error(infinite);
    // F|_L is a product in the domain C[s,t]. A line through an
    // intersection point therefore lies in at least one factor passing
    // through P. Keep geometric support here, independent of powers.
    const factors=fanoFactors(e);
    if(factors?.every(f=>f.equation.degree<e.degree)){
      const lines:{u:H;v:H}[]=[];
      for(const {equation:g} of factors){
        if(!zero(at(polynomial(g))))continue;
        if(g.degree===1)throw new Error(infinite);
        for(const line of through(kernel,g,p)){
          work.spend(1+lines.length*32);
          if(!lines.some(x=>o.rank([x.u,x.v,line.u,line.v])===2))lines.push(line);
        }
      }
      return lines;
    }
    throw new Error('奇点的母线方向尚未分离');
  }
  // Every line through a smooth point lies in the tangent plane. Subtract
  // a multiple of P from its second generator to get Q_i=0. Then (u:v)
  // determines Q_k=u, Q_l=v, Q_j=a*u+b*v without affine assumptions.
  const [k,l]=axes.filter(h=>h!==i&&h!==j);
  const slope=(h:number)=>poly.divide(poly.negate(coefficient(grad[h])),coefficient(grad[j]));
  const a=slope(k),b=slope(l);
  const powers:poly.Poly[]=[[poly.one]];
  function row(form:Form,degree:number){
    const result:poly.Poly=Array(degree+1).fill(poly.zero);
    for(const {powers:n,coefficient:c} of form.values()){
      if(n[i])continue;
      while(powers.length<=n[j]){
        const prev=powers.at(-1)!;
        work.spend(powers.length);
        powers.push(poly.add(poly.scale(prev,a),[poly.zero,...poly.scale(prev,b)]));
      }
      const scale=coefficient(c),power=powers[n[j]];
      work.spend(power.length+1);
      power.forEach((q,h)=>{const t=h+n[l];result[t]=plus(result[t],times(scale,q));});
    }
    return poly.trim(result);
  }
  // Up to nonzero factorials, the coefficients of F(Q+sP) are the
  // successive polars D_P^r F(Q). Keep their simultaneous zero set.
  let g:poly.Poly=[],infinity=true,current=form;
  for(let degree=e.degree;degree>=2&&current.size;degree--){
    work.spend(degree+current.size);
    const f=row(current,degree);
    if(f.length){
      if(f.length===degree+1)infinity=false;
      work.spend(g.length*f.length);
      g=g.length?poly.common(g,f):f;
      if(g.length===1&&!infinity)break;
    }
    if(degree>2)current=arith.derivative(current,point);
  }
  if(!g.length)throw new Error(infinite);
  return directions(g,infinity).map(([u,v])=>{
    const q:[Z,Z,Z,Z]=['0','0','0','0'];
    q[k]=u;q[l]=v;q[j]=o.dot([poly.encode(a),poly.encode(b)],[u,v]);
    return {u:p,v:q};
  });
}

export function rulingLine(kernel:KernelPort,surface:GeometryValue,point:GeometryValue,args:readonly string[]):ConstructionResult{
  if(args.length!==1||!/^\d+$/.test(args[0])||!Number.isSafeInteger(+args[0])||+args[0]<1)
    throw new RangeError('母线序号须为正整数');
  if(!point.coordinates||point.approximate||point.precision&&point.precision.tier!=='exact')
    throw new Error('请选择精确点');
  const e=exactSurface(surface),p=localCoordinates(kernel,point.coordinates,e.frame);
  return withRingBudget(()=>{
    const lines=through(kernel,e,p);
    if(!lines.length)throw new RangeError('过该点没有曲面直线');
    const result=certifiedLineFamily(kernel,e,lines,'local');
    if(result.status!=='valid')return result;
    const member=result.value.lineFamily!.members[+args[0]-1];
    if(!member)throw new RangeError('母线序号超出范围');
    const line=compute(kernel,geometryRequest('PluckerLine',[],member.plucker)) as GeometryValue;
    return output(kernel,{...line,extent:'line'});
  });
}

export function rulingFamily(kernel:KernelPort,surface:GeometryValue,point:GeometryValue,args:readonly string[]):ConstructionResult{
  const e=exactSurface(surface);
  if(e.degree!==2)throw new Error('仅支持光滑隐式二次曲面上的两族母线');
  const quadric=compute(kernel,{protocolVersion:1,op:'construct',tool:e.frame?'BaryQuadric':'QuadricForm',
    points:e.frame,scalars:quadricCoefficients(e)}) as GeometryValue;
  if(quadric.rank!==4)throw new Error('退化二次曲面没有两族非退化 Regulus');
  const line=rulingLine(kernel,surface,point,args);
  if(line.status!=='valid')return line;
  // Polarity determines the ruling's Klein plane from the certified line.
  // Keep all constraints so OppositeRegulus and MemberLine work directly.
  const value=compute(kernel,geometryRequest('Klein:QuadricRegulus',[quadric,line.value])) as GeometryValue;
  if(value.lineFamily?.type!=='regulus'||value.lineFamily.degenerate)
    throw new Error('无法认证二次曲面上的母线族');
  return {status:'valid',value,display:[]};
}
