import {mathLimits,type IdealSolution} from '@projective3d/contracts';
import {standardBoxes} from './ag-invariants.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {powerRows} from './power-quotient.ts';
import {squareRoot} from './section-elimination.ts';
import {coefficient,fraction,gcd,numeric,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,common,compare,decompose,divide,divRem,encode,isolatedCoordinates,midpoint,negate,
  one,quotient,rationalRoots,rootTest,scale,selectedInterval,valueAt,zero,type Interval,type Poly} from './roots.ts';

type Exponents=number[];
const sum=(a:Exponents,b:Exponents)=>a.map((k,i)=>k+b[i]);
const divides=(a:Exponents,b:Exponents)=>a.every((v,i)=>v<=b[i]);
const degree=(a:Exponents)=>a.reduce((s,k)=>s+k,0);
function checked(q:Q){
  if(oversizedCoefficient(q))throw new Error('迹配对的精确系数过大');
  return q;
}

type Column=Map<number,Q>;
function accumulate(to:Column,i:number,q:Q){
  const c=checked(plus(to.get(i)??zero,q));
  if(c[0])to.set(i,c);else to.delete(i);
}
function addScaled(to:Column,from:Column,q:Q){
  for(const [i,x] of from)accumulate(to,i,times(q,x));
}
function dense(v:Column){
  const row:Poly=[];
  for(const [i,q] of v){
    while(row.length<=i)row.push(zero);
    row[i]=q;
  }
  return row;
}

// Incremental elimination, retaining the coordinates in the independent
// input vectors. No positive definiteness of the trace form is assumed.
export function echelon(r:Ring){
  type Row={pivot:number;vector:Column;map:Column;index:number};
  const rows:Row[]=[],pivots=new Map<number,Row>();
  function reduce(v:Column,insert=false){
    r.spend(v.size+1);
    const a=new Map(v),coefficients:Column=new Map();
    function eliminate({pivot,vector,map}:Row){
      const q=a.get(pivot);
      if(!q)return;
      // Large rational pivots also pay for gcd and cross-products. A
      // dense unlucky projection must not monopolise a request.
      const words=q[1]<1n<<64n?1:Math.ceil(q[1].toString(2).length/64);
      r.spend((vector.size+map.size)*words**2);
      addScaled(a,vector,negate(q));
      addScaled(coefficients,map,q);
    }
    // Reductions never introduce earlier pivots. Sparse cyclic quotients
    // often touch only one row, even when there are thousands of points.
    let first=0;
    while(a.size&&a.size*4<rows.length-first){
      r.spend(a.size);
      let next:Row|undefined;
      for(const k of a.keys()){
        const row=pivots.get(k);
        if(row&&(!next||row.index<next.index))next=row;
      }
      if(!next){first=rows.length;break;}
      eliminate(next);first=next.index+1;
    }
    if(a.size){
      r.spend(rows.length-first);
      for(let i=first;i<rows.length&&a.size;i++)eliminate(rows[i]);
    }
    if(!a.size)return dense(coefficients);
    if(!insert)return;
    const [pivot,q]=a.entries().next().value!;
    const factor=divide(one,q),map:Column=new Map([[rows.length,factor]]);
    for(const [i,x] of a)a.set(i,checked(times(x,factor)));
    addScaled(map,coefficients,negate(factor));
    const row={pivot,vector:a,map,index:rows.length};
    rows.push(row);pivots.set(pivot,row);
  }
  return reduce;
}

// Standard monomials of the graded basis. Memoise products in the finite
// quotient, including the border reductions shared by all variables.
function traceTable(r:Ring,basis:P[],length:number){
  const reducers=basis.map(p=>{
    const h=r.leading(p);
    return {powers:h.powers,tail:[...p.values()].filter(t=>t!==h)};
  });
  const indices=new Map<string,number>(),monomials=[r.names.map(()=>0)];
  const edges:{parent:number;axis:number}[]=[];
  indices.set(monomials[0].join(),0);
  for(const [parent,m] of monomials.entries())for(let i=0;i<m.length;i++){
    const h=m.slice();h[i]++;
    if(indices.has(h.join())||reducers.some(p=>divides(p.powers,h)))continue;
    indices.set(h.join(),monomials.length);monomials.push(h);
    edges.push({parent,axis:i});
  }
  if(monomials.length!==length)throw new Error('标准单项式数与商代数长度不一致');
  const cache=new Map<string,Column>();
  for(const [key,i] of indices)cache.set(key,new Map([[i,one]]));
  function normal(m:Exponents,depth=0):Column{
    const key=m.join(),known=cache.get(key);
    if(known)return known;
    if(depth>512)throw new Error('商代数乘法约化超过递归预算');
    const p=reducers.find(t=>divides(t.powers,m))!;
    r.spend(1+p.tail.length);
    const shift=m.map((v,i)=>v-p.powers[i]),out:Column=new Map();
    for(const term of p.tail){
      const smaller=normal(sum(shift,term.powers),depth+1);
      r.spend(smaller.size);
      addScaled(out,smaller,negate(term.value));
    }
    cache.set(key,out);
    return out;
  }
  // Store each transposed action by source index. A sparse moment
  // vector then touches only the edges incident with its support.
  const matrices=r.names.map((_,axis)=>{
    const rows=monomials.map(()=>new Map<number,Q>());
    monomials.forEach((m,i)=>{
      const h=m.slice();h[axis]++;
      const column=normal(h);
      r.spend(1+column.size);
      for(const [j,q] of column)rows[j].set(i,q);
    });
    return rows;
  });
  function apply(v:Column,axis:number,out:Column=new Map(),weight:Q=one){
    for(const [i,q] of v){
      const row=matrices[axis][i];
      r.spend(1+row.size);
      addScaled(out,row,times(q,weight));
    }
    return out;
  }
  // Sparse powers of the dual coordinate actions. Store only rows
  // visited by the separator, never the full squared operator.
  const jumps=new Map<number,Column>();
  function jump(axis:number,i:number,bit:number):Column{
    if(!bit)return matrices[axis][i];
    const key=(axis*32+bit)*length+i,known=jumps.get(key);
    if(known)return known;
    const out:Column=new Map();
    r.spend(1);
    for(const [j,v] of jump(axis,i,bit-1)){
      const row=jump(axis,j,bit-1);
      r.spend(1+row.size);addScaled(out,row,v);
    }
    jumps.set(key,out);
    return out;
  }
  function power(v:Column,axis:number,k:number){
    for(let bit=0;k;bit++,k>>=1)if(k&1){
      const next:Column=new Map();
      for(const [i,q] of v){
        const row=jump(axis,i,bit);
        r.spend(1+row.size);addScaled(next,row,q);
      }
      v=next;
    }
    return v;
  }
  // Tr(h) = sum_m [m](m*h), with [m] the coefficient functional on
  // the quotient. Fold these dual basis elements up the monomial tree.
  // An edge parent -> x_i*parent contributes exactly one transposed
  // action. This needs n-1 applications and no table of n^2 products.
  const dual=monomials.map((_,i)=>new Map<number,Q>([[i,one]]));
  for(let j=length-1;j>0;j--){
    const {parent,axis}=edges[j-1];
    apply(dual[j],axis,dual[parent]);
    dual[j].clear();
  }
  const trace=dual[0];
  if(compare(trace.get(0)??zero,[BigInt(length),1n]))throw new Error('恒等算子的迹与商代数长度不符');
  return {trace,apply,power,edges};
}

// The kernel of (a,b) -> Tr(ab) is precisely the nilradical in
// characteristic zero. Enumerate the reduced staircase directly in
// graded reverse lexicographic order. Each rejected border monomial
// supplies one relation for the radical, with no new S-pairs.
function radical(r:Ring,{trace,apply}:ReturnType<typeof traceTable>){
  const reduce=echelon(r),standard:Exponents[]=[],heads:Exponents[]=[],basis:P[]=[];
  const queue=[{powers:r.names.map(()=>0),vector:trace}],seen=new Set<string>();
  while(queue.length){
    const {powers,vector}=queue.shift()!;
    if(heads.some(h=>divides(h,powers)))continue;
    const map=reduce(vector,true);
    if(map){
      const p=r.term(powers);
      map.forEach((q,i)=>{if(q[0])r.append(p,standard[i],negate(q));});
      heads.push(powers);basis.push(p);
    }else{
      standard.push(powers);
      for(let i=0;i<powers.length;i++){
        const next=powers.slice();next[i]++;
        const key=next.join();
        if(seen.has(key)||heads.some(h=>divides(h,next)))continue;
        seen.add(key);queue.push({powers:next,vector:apply(vector,i)});
      }
      queue.sort(({powers:a},{powers:b})=>{
        const d=degree(a)-degree(b);if(d)return d;
        for(let i=a.length-1;i>=0;i--)if(a[i]!==b[i])return b[i]-a[i];
        return 0;
      });
    }
  }
  return {size:standard.length,basis,standard,reduce};
}

// Tr(1/(T-L)) = sum_P length(P)/(T-L(P)). For a separating L, the
// polynomial numerator at L(P) is length(P) times the derivative of the
// square-free denominator. GCD extracts each length layer without forming
// a degree-length characteristic polynomial.
function lengthPartition(r:Ring,f:Poly,moments:Poly,length:number){
  const derivative=f.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
  const numerator=Array<Q>(derivative.length).fill(zero);
  for(let j=1;j<f.length;j++)if(f[j][0]){
    r.spend(j);
    for(let k=0;k<j;k++)if(moments[k][0])
      numerator[j-k-1]=checked(plus(numerator[j-k-1],times(f[j],moments[k])));
  }
  const average=length/derivative.length;
  const uniform=Number.isInteger(average)&&!add(numerator,scale(derivative,[-BigInt(average),1n])).length;
  function split(){
    if(uniform)return [{layer:f,m:average}];
    const result:{layer:Poly;m:number}[]=[];
    let remaining=f,total=0;
    for(let m=1;remaining.length>1&&m<=length;m++){
      r.spend((remaining.length-1)*f.length);
      const layer=common(remaining,add(numerator,scale(derivative,[-BigInt(m),1n])));
      if(layer.length<2)continue;
      result.push({layer,m});
      total+=m*(layer.length-1);
      remaining=quotient(remaining,layer);
    }
    if(total!==length||remaining.length!==1)throw new Error('局部商代数总长度校验失败');
    return result;
  }
  return {derivative,numerator,uniform,average,split};
}

function layers(r:Ring,f:Poly,moments:Poly,length:number){
  const {derivative,numerator,uniform,average,split}=lengthPartition(r,f,moments,length);
  const factors:NonNullable<IdealSolution['complex']>['factors']=[];
  const tests:{multiplicity:number;test:ReturnType<typeof rootTest>}[]=[];
  // A binomial and its derivative have a constant-length remainder
  // sequence. Reserve a dense elimination budget for other large rows.
  const large=derivative.length>mathLimits.extendedIsolatedDegreeLimit;
  if(large)r.spend(f.filter(q=>q[0]).length===2?8*f.length:f.length**2);
  const {roots,factors:distinct}=decompose(f);
  if(distinct.length!==1||distinct[0].multiplicity!==1)throw new Error('分离多项式有重根');
  // Equal local lengths are especially common for thickened covers.
  // The numerator identity certifies uniformity without one gcd per layer.
  if(uniform)
    return {factors:[{...distinct[0],multiplicity:average}],roots:roots.map(p=>({...p,multiplicity:average}))};
  // If f=(T-a)g, a single exceptional rational support of length e and
  // common length m elsewhere give N=e*g+m*(T-a)*g'. Prove the entire
  // identity before assigning any multiplicities. This also handles
  // thickenings and does not assume that all nonrational points are simple.
  if(large)for(const root of roots){
    const [a,b]=root.interval;
    if(compare(a,b))continue;
    r.spend(8*f.length);
    const linear=[negate(a),one],g=quotient(f,linear);
    const [e,den]=divide(valueAt(numerator,a),valueAt(g,a));
    if(den!==1n||e<1n||e>=BigInt(length))continue;
    const m=(length-Number(e))/(g.length-1);
    if(!Number.isInteger(m))continue;
    const d=g.slice(1).map((q,i)=>checked(times(q,[BigInt(i+1)*BigInt(m),1n])));
    const expected=add(scale(g,[e,1n]),add(scale(d,negate(a)),[zero,...d]));
    if(add(expected,numerator.map(negate)).length)continue;
    factors.push({coefficients:linear.map(encode),multiplicity:Number(e),nonReal:0},
      {coefficients:g.map(encode),multiplicity:m,nonReal:g.length-roots.length});
    return {factors,roots:roots.map(p=>({...p,multiplicity:p===root?Number(e):m}))};
  }
  for(const {layer,m} of split()){
    const test=rootTest(layer),nonReal=layer.length-1-roots.filter(p=>test(p.interval)).length;
    tests.push({multiplicity:m,test});
    factors.push({coefficients:layer.map(encode),multiplicity:m,nonReal});
  }
  return {factors,roots:roots.map(({interval})=>({interval,multiplicity:tests.find(t=>t.test(interval))!.multiplicity}))};
}

export function integerRoot(r:Ring,x:bigint,k:number):bigint|undefined{
  if(x<0n||x===0n||x===1n)return x<0n?undefined:x;
  if(k===1)return x;
  const bits=x.toString(2).length;
  if(k>=bits)return;
  let lo=1n,hi=1n<<BigInt(Math.ceil(bits/k));
  while(hi-lo>1n){
    r.spend(k);
    const mid=(lo+hi)/2n,y=mid**BigInt(k);
    if(y===x)return mid;
    if(y<x)lo=mid;else hi=mid;
  }
}

// The minimal polynomial of the separating element is a global support
// certificate. Encoding an individual real coordinate needs only the
// coprime factor containing its root. Keep the original interval and
// prove both exact divisibility and membership before shortening a field.
function largeLifts(r:Ring,data:ReturnType<typeof layers>,coords:Poly[]){
  const limit=mathLimits.extendedIsolatedDegreeLimit;
  const result=new Map<Interval,string[]>();
  for(const layer of data.factors){
    const m=layer.multiplicity;
    const targets=data.roots.filter(t=>t.multiplicity===m&&compare(...t.interval));
    if(!targets.length)continue;
    const f=layer.coefficients.map(coefficient);
    function accept(p:Poly){
      if(p.length<2||p.length>limit+1)return;
      const test=rootTest(p);
      const inside=targets.filter(t=>!result.has(t.interval)&&test(t.interval));
      if(!inside.length)return;
      if(p!==f){
        r.spend((f.length-p.length+1)*p.length);
        if(divRem(f,p).r.length)return;
      }
      for(const coordinate of coords)r.spend(Math.max(0,coordinate.length-p.length+1)*p.length);
      const lift=isolatedCoordinates([{...layer,coefficients:p.map(encode)}],coords);
      for(const {interval} of inside){
        selectedInterval(p,...interval);
        const values=lift(m,encode(interval[0]),encode(interval[1]));
        if(values)result.set(interval,values);
      }
    }
    if(f.length<=limit+1){accept(f);continue;}
    const p=f[0][0]?f:f.slice(1);
    if(p.length<=limit+1){accept(p);continue;}
    // In a power composition H(T^d), a rational level T^d=q can split
    // again over Q. Only perfect powers of numerator AND denominator
    // permit taking a rational root. Both signs matter for even exponents.
    let step=BigInt(p.length-1);
    for(let i=1;i<p.length;i++)if(p[i][0])step=gcd(step,BigInt(i));
    const d=Number(step);
    if((p.length-1)/d>18)continue;
    const compressed=p.filter((_,i)=>i%d===0);
    // Ordinary isolation can leave a rational level inside a narrow
    // interval, particularly after a sheet scaling by a large power.
    // Recover the rational roots exhaustively before testing divisors,
    // starting with the largest power (smallest certificate degree).
    r.spend(compressed.length**2);
    for(const a of rationalRoots(compressed)){
      if(!a[0])continue;
      for(let k=d;k>=Math.ceil(d/limit);k--){
        if(d%k||a[0]<0n&&k%2===0)continue;
        const n=integerRoot(r,a[0]<0n?-a[0]:a[0],k),den=integerRoot(r,a[1],k);
        if(!n||!den)continue;
        const constant:Q=[a[0]<0n?n:-n,den];
        const power=[...Array<Q>(d/k-1).fill(zero),one];
        accept([constant,...power]);
        if(k%2===0)accept([negate(constant),...power]);
        break;
      }
    }
  }
  return result;
}

// A rational value of another coordinate supplies a certified factor of
// the separating polynomial. Small fibres avoid the quadratic growth of
// ordered conjugate-pair lifting. This partition does not change lengths.
function fibres(r:Ring,{trace,apply}:ReturnType<typeof traceTable>,size:number,coords:Poly[],
    data:ReturnType<typeof layers>){
  const {roots,factors}=data;
  if(size>18)return factors;
  let rows=factors.map(f=>({p:f.coefficients.map(coefficient),m:f.multiplicity}));
  for(const [axis,x] of coords.entries()){
    if(!rows.some(row=>row.p.length>5))break;
    const reduce=echelon(r);
    let v=trace;
    for(let k=0;k<Math.min(size,10);k++){
      const map=reduce(v,true);
      if(!map){v=apply(v,axis);continue;}
      if(k<2)break;
      const polynomial=[...map.map(negate),...Array<Q>(k-map.length).fill(zero),one];
      for(const {interval:[l,h]} of decompose(polynomial).roots)if(!compare(l,h)){
        rows=rows.flatMap(row=>{
          const g=common(row.p,add(x,[negate(l)]));
          if(g.length===1||g.length===row.p.length)return [row];
          return [{p:g,m:row.m},{p:quotient(row.p,g),m:row.m}];
        });
      }
      break;
    }
  }
  if(rows.length===factors.length)return factors;
  return rows.map(({p,m})=>{
    const test=rootTest(p);
    return {coefficients:p.map(encode),multiplicity:m,nonReal:p.length-1-roots.filter(t=>test(t.interval)).length};
  });
}

type Separator={q:Q;powers:[number,number][]}[];
function verify(r:Ring,system:P[],f:Poly,coords:Poly[],separator:Separator){
  // High powers of sparse coordinate maps can have only one nonzero
  // entry. Charge products and monic reductions by their actual support.
  const nonzero=(p:Poly)=>[...p.entries()].filter(([,q])=>q[0]);
  const d=f.length-1,tail=nonzero(f.slice(0,d));
  const mul=(a:Poly,b:Poly)=>{
    if(!a.length||!b.length)return [];
    r.spend(a.length+b.length);
    if(a.length===1)return scale(b,a[0]).map(checked);
    if(b.length===1)return scale(a,b[0]).map(checked);
    const u=nonzero(a),v=nonzero(b),out:Column=new Map();
    r.spend(u.length*v.length);
    for(const [i,x] of u)for(const [j,y] of v)accumulate(out,i+j,times(x,y));
    for(let k=a.length+b.length-2;k>=d;k--){
      const q=out.get(k);
      if(!q)continue;
      out.delete(k);
      r.spend(tail.length);
      for(const [i,x] of tail)accumulate(out,i+k-d,times(negate(q),x));
    }
    return dense(out);
  };
  let identity:Poly=[];
  for(const {q,powers} of separator){
    let term=[q];
    for(const [i,k] of powers){
      let base=coords[i];
      for(let j=k;j;j>>=1){
        if(j&1)term=mul(term,base);
        if(j>1)base=mul(base,base);
      }
    }
    identity=add(identity,term);
  }
  const parameter=d===1?[negate(f[0])]:[zero,one];
  if(add(identity,parameter.map(negate)).length)throw new Error('分离元坐标回代失败');
  const cached=coords.map(p=>[[one],p]);
  for(const row of system){
    let result:Poly=[];
    for(const {powers,value} of row.values()){
      let product:Poly=[value];
      for(const [i,k] of powers.entries())if(k){
        const powers=cached[i];
        while(powers.length<=k)powers.push(mul(powers.at(-1)!,coords[i]));
        product=mul(product,powers[k]);
      }
      result=add(result,product);
    }
    if(result.length)throw new Error('有理单变量表示未通过原方程核验');
  }
}

function advance(r:Ring,{apply,power}:ReturnType<typeof traceTable>,vector:Column,terms:Separator){
  const next:Column=new Map();
  for(const {powers,q} of terms){
    if(powers.length===1&&powers[0][1]===1){apply(vector,powers[0][0],next,q);continue;}
    let image=vector;
    for(const [i,n] of powers)image=power(image,i,n);
    r.spend(image.size);addScaled(next,image,q);
  }
  return next;
}

// The trace pairing embeds the reduced algebra into the dual of the
// original quotient. The first dependence among powers is therefore the
// square-free minimal polynomial on geometric support, even at fat points.
function primitive(r:Ring,table:ReturnType<typeof traceTable>,size:number){
  const {trace,apply}=table;
  const coordinates=r.names.map((_,i)=>apply(trace,i));
  function project(form:number[],extra?:Separator){
    const reduce=echelon(r),moments:Poly=[];
    const terms:Separator=extra??form.flatMap((v,i):Separator=>v?[{powers:[[i,1]],q:[BigInt(v),1n]}]:[]);
    let vector=trace;
    for(let k=0;k<=size;k++){
      const map=reduce(vector,true);
      if(map){
        const f=[...map.map(negate),...Array<Q>(k-map.length).fill(zero),one];
        return {form,terms,f,reduce,moments,degree:k};
      }
      moments.push(vector.get(0)??zero);
      vector=advance(r,table,vector,terms);
    }
    throw new Error('分离元次数与根理想维数不符');
  }

  // Prefer a single axis. Otherwise merge one coordinate at a time.
  // For each pair separated by (old,x), at most one integer c causes
  // old+c*x to collide. Exact inclusion of all previously seen axes in
  // Q[old+c*x] certifies a successful step. The shared ring budget still
  // applies to every trial, including failures.
  let best:ReturnType<typeof project>|undefined;
  for(let i=r.names.length-1;i>=0;i--){
    const trial=project(r.names.map((_,k)=>Number(k===i)));
    if(!best||trial.degree>=best.degree)best=trial;
    if(best.degree===size)break;
  }
  let current=best!;
  // Large cyclic supports can have low-order coordinate projections.
  // A product may be primitive when neither coordinate is. The degree
  // must equal the independent trace rank; otherwise discard the trial.
  if(current.degree<size&&size>mathLimits.extendedIsolatedDegreeLimit){
    products:for(let i=0;i<coordinates.length;i++)for(let j=i+1;j<coordinates.length;j++){
      const trial=project([],[{q:one,powers:[[i,1],[j,1]]}]);
      if(trial.degree===size){current=trial;break products;}
    }
    // A two-sheeted projection may admit no separating monomial. On
    // X^m=c, Y=±a X^b, the selector (3X + Y X^(m+1-b)/(ac))/4
    // gives X on one sheet and X/2 on the other. No division at X=0
    // is required. This only suggests a trial: the trace rank, separator
    // identity and original equations must still all be verified.
    if(current.degree<size&&current.f.filter(q=>q[0]).length===2){
      const i=current.form.indexOf(1),offset=current.f[0][0]?0:1;
      const m=current.degree-offset,c=negate(current.f[offset]);
      if(c[0]&&size===2*m+offset)for(let j=0;j<coordinates.length;j++){
        if(j===i)continue;
        const y2=current.reduce(apply(coordinates[j],j));
        if(!y2||y2.filter(q=>q[0]).length!==1)continue;
        const b=(y2.length-1)/2,a=squareRoot(y2.at(-1)!);
        if(!a||!Number.isInteger(b))continue;
        const trial=project([],[{q:[3n,4n],powers:[[i,1]]},
          {q:divide([1n,4n],times(a,c)),powers:[[i,m+1-b],[j,1]]}]);
        if(trial.degree===size){current=trial;break;}
      }
    }
  }
  const seen=[current.form.indexOf(1)];
  for(const [i,x] of coordinates.entries()){
    if(current.degree===size)break;
    if(seen.includes(i))continue;
    seen.push(i);
    if(current.reduce(x))continue;
    const limit=size*(size-1)/2+1;
    let next:ReturnType<typeof project>|undefined;
    for(let k=1;k<=limit;k++){
      const form=current.form.slice();
      // Try a wider spacing early for integer grids. Swapping two
      // candidates preserves the finite exceptional-set bound.
      form[i]=k===3?size:k===size&&size>=3?3:k;
      const trial=project(form);
      if(trial.degree>current.degree&&seen.every(j=>trial.reduce(coordinates[j]))){
        next=trial;break;
      }
    }
    if(!next)throw new Error('未能认证有限商的分离元');
    current=next;
  }
  if(current.degree!==size)throw new Error('分离元未覆盖全部支撑点');
  const coords=coordinates.map(v=>{
    const p=current.reduce(v);
    if(!p)throw new Error('分离元无法表示所有坐标');
    return p;
  });
  return {...current,coords};
}

// Order the earlier (transverse) variables first in lex order. For a
// fixed transverse monomial m, multiplication by a free coordinate can
// only keep m or lower it. Its diagonal block is the quotient by the
// leading transverse coefficients of rows whose transverse head divides
// m. A whole box of exponents has the same block. Thus even mixed
// relations can be used here, without assuming a tensor product.
function transverseBlocks(r:Ring,basis:P[],axes:number[]){
  const free=r.names.map((_,i)=>i).filter(i=>!axes.includes(i)),order=axes.concat(free);
  const lex=r.fork(order.map(i=>r.names[i]),'lex');
  const input=basis.map(p=>{
    const f:P=new Map();
    for(const {powers,value} of p.values())lex.append(f,order.map(i=>powers[i]),value);
    return f;
  });
  const coefficients=lex.basis(input).map(p=>{
    const head=lex.leading(p).powers.slice(0,axes.length);
    const row:P=new Map();
    for(const {powers,value} of p.values())if(head.every((k,i)=>k===powers[i])){
      const exponents=r.names.map(()=>0);
      free.forEach((axis,i)=>exponents[axis]=powers[axes.length+i]);
      r.append(row,exponents,value);
    }
    return {head,row};
  });
  const cuts=axes.map((_,i)=>[...new Set([0,...coefficients.map(c=>c.head[i])])].sort((a,b)=>a-b));
  const blocks:{basis:P[];weight:number}[]=[];
  function visit(axis:number,rows:typeof coefficients,weight:number){
    r.spend(1+rows.length);
    if(axis===axes.length){
      blocks.push({basis:r.basis([...axes.map(i=>r.variable(i)),...rows.map(c=>c.row)]),weight});
      return;
    }
    const cut=cuts[axis];
    // Finiteness guarantees a pure-power head for each transverse
    // variable, so the last, unbounded interval contributes nothing.
    for(let j=0;j+1<cut.length;j++)
      visit(axis+1,rows.filter(c=>c.head[axis]<=cut[j]),weight*(cut[j+1]-cut[j]));
  }
  visit(0,coefficients,1);
  return blocks;
}

function relativeTraces(r:Ring,full:P[],away:P[],previous:P[],length:number){
  function count(basis:P[]){
    const {rank,degree}=standardBoxes(r,basis);
    if(rank>0||degree>BigInt(Number.MAX_SAFE_INTEGER))
      throw new Error('局部商代数的迹计算超出预算');
    return Number(degree);
  }
  const slice=r.basis([...full,...previous]),axes=previous.map(p=>r.leading(p).powers.indexOf(1));
  const total=count(full),other=count(away),degree=count(slice);
  if(!degree||total-other!==length)throw new Error('截片与开补长度不符');
  if(degree>2048||degree*r.names.length>16384)throw new Error('截片长度超出迹计算预算');
  function blocks(basis:P[],size:number,sign:number){
    if(!size)return [];
    const parts=size<=2048?[{basis,weight:1}]:transverseBlocks(r,basis,axes);
    const rows=parts.map(b=>({...b,size:count(b.basis),weight:sign*b.weight})).filter(b=>b.size);
    if(rows.reduce((s,b)=>s+b.size*Math.abs(b.weight),0)!==size)throw new Error('分块长度与全图长度不符');
    return rows;
  }
  const rows=[...blocks(full,total,1),...blocks(away,other,-1)];
  if(rows.some(({size})=>size>2048||size*r.names.length>16384))throw new Error('局部商分块超出迹计算预算');
  return {slice,axes,degree,rows,table:traceTable(r,slice,degree)};
}

// The restriction of the trace difference to the slice S is supported
// on its reduced points. Find h with Tr_S(h*g)=Tr_full(g)-Tr_away(g)
// for every standard monomial g. Over C the point idempotents imply
// h(P)=length_full(P)/length_S(P). This also works when different
// coefficient embeddings have the same geometric coordinates.
export function localLengthRatios(r:Ring,full:P[],away:P[],previous:P[],length:number):Separator{
  const {table,rows}=relativeTraces(r,full,away,previous,length);
  return pairedLengths(r,table,rows);
}

// The caller has reduced the slice and proved each layer is a quotient
// of the original slice. We therefore have a common support on which
// to represent the weighted sum of the layers' traces, allowing zero.
export function layerLengths(r:Ring,reduced:P[],size:number,rows:{basis:P[];size:number;weight:number}[]){
  if(size>2048||size*r.names.length>16384||rows.some(t=>t.size>2048||t.size*r.names.length>16384))
    throw new Error('无穷远分层超过迹计算预算');
  const table=traceTable(r,reduced,size);
  return pairedLengths(r,table,rows);
}

function pairedLengths(r:Ring,table:ReturnType<typeof traceTable>,rows:ReturnType<typeof relativeTraces>['rows']):Separator{
  const {standard,reduce}=radical(r,table),target:Column=new Map();
  for(const {basis,size,weight} of rows){
    const t=traceTable(r,basis,size),vectors=[t.trace];
    // The slice monomial tree has no transverse powers. Each block can
    // evaluate the same monomials even if its own staircase differs.
    for(const {parent,axis} of table.edges)vectors.push(t.apply(vectors[parent],axis));
    vectors.forEach((v,i)=>{
      const q=v.get(0);
      if(q)accumulate(target,i,times(q,[BigInt(weight),1n]));
    });
  }
  const h=reduce(target);
  if(!h)throw new Error('全片迹未能降至截片支撑');
  return h.flatMap((q,j):Separator=>q[0]?[{
    q,powers:standard[j].flatMap((k,i):[number,number][]=>k?[[i,k]]:[])
  }]:[]);
}

// A slice determines the geometric support and a separating form T, but
// setting earlier coordinates to zero can destroy transverse nilpotents.
// Recover Tr(T^k) on the original local algebras by subtracting the trace
// on the open complement, even if T takes the same value on both sets.
export function localLengthLayers(r:Ring,full:P[],away:P[],previous:P[],support:number,length:number){
  const {table,rows,degree,slice,axes}=relativeTraces(r,full,away,previous,length);
  if(radical(r,table).size!==support)throw new Error('截片支撑点数不符');
  const {terms:all,f,coords,moments:sliceMoments}=primitive(r,table,support);
  const terms=all.filter(t=>t.powers.every(([i])=>!axes.includes(i)));
  verify(r,slice,f,coords,terms);
  const moments=Array<Q>(support).fill(zero);
  const unit=rows.reduce((n,b)=>gcd(n,BigInt(Math.abs(b.weight))),0n);
  if(!unit||BigInt(length)%unit)throw new Error('分块长度权重不一致');
  for(const {basis,size,weight} of rows){
    const t=traceTable(r,basis,size);
    let v=t.trace;
    for(let k=0;k<support;k++){
      const q=v.get(0)??zero;
      moments[k]=checked(plus(moments[k],times(q,[BigInt(weight)/unit,1n])));
      if(k+1<support)v=advance(r,t,v,terms);
    }
  }
  // The points have already been isolated on the slice. No real-root
  // isolation of all auxiliary conjugates is needed to label them.
  const partitions=lengthPartition(r,f,moments,length/Number(unit)).split();
  return {terms,coords,sliceFactors:()=>layers(r,f,sliceMoments,degree).factors,
    factors:partitions.map(({layer,m})=>({coefficients:layer.map(encode),multiplicity:m*Number(unit)}))};
}

// A known cardinality is only a target. Verify the quotient length,
// the trace rank and the primitive coordinate maps before using it.
export function reducedSupportMap(r:Ring,system:P[],expected:number){
  const basis=r.basis(system),{rank,degree}=standardBoxes(r,basis);
  if(rank!==0||degree!==BigInt(expected)||degree>2048n||degree*BigInt(r.names.length)>16384n)
    throw new Error('有限商长度与预期不符或超出预算');
  const table=traceTable(r,basis,expected);
  if(radical(r,table).size!==expected)throw new Error('有限商未通过无重性校验');
  const {terms,f,coords}=primitive(r,table,expected);
  verify(r,system,f,coords,terms);
  return {f,coords};
}

// Keep the separating element as a polynomial of the original ring.
// A factor in the parameter can then be pulled back to split the full
// (possibly nonreduced) quotient, not merely its list of real points.
export function supportParameter(r:Ring,basis:P[],length:number){
  if(length>2048||length*r.names.length>16384)throw new Error('准素分解的有限商超过预算');
  const table=traceTable(r,basis,length),reduced=radical(r,table);
  const {f,coords,terms}=primitive(r,table,reduced.size);
  verify(r,basis,f,coords,terms);
  const parameter:P=new Map();
  for(const {q,powers} of terms){
    const h=r.names.map(()=>0);
    for(const [i,k] of powers)h[i]+=k;
    r.append(parameter,h,q);
  }
  return {f,coords,parameter,radical:reduced.basis};
}

// Keep Cartesian products and explicit graphs on cheaper paths before
// lex elimination. After a failed shape search even a graph may need
// separation of the remaining coordinates.
function coupled(r:Ring,original:P[],allowGraphs:boolean){
  let uses=original.map(p=>r.names.map((_,i)=>[...p.values()].filter(t=>t.powers[i])));
  const axes=new Set(r.names.map((_,i)=>i));
  // A graph such as z=0 in a projective intersection can mask a coupled
  // high-degree core. Ignore graph rows only for this routing decision.
  // The quotient, separator and final verification still include them.
  for(let changed=true;changed;){
    changed=false;
    for(const i of axes){
      const terms=uses.flatMap(row=>row[i]);
      if(terms.length!==1||degree(terms[0].powers)!==1)continue;
      if(!allowGraphs)return false;
      axes.delete(i);
      uses=uses.filter(row=>!row[i].length);
      changed=true;
    }
  }
  if(axes.size<2)return false;
  const seen=new Set([axes.values().next().value!]);
  for(const i of seen)for(const row of uses)if(row[i].length)row.forEach((v,j)=>{if(v.length)seen.add(j);});
  return seen.size===axes.size;
}

// The midpoint is only a display sample. Evaluate exactly as valueAt
// does, but with a common denominator and just one final rational gcd.
// Repeatedly reducing a long sparse power can dominate the entire solve.
function displayAt(p:Poly,t:Q){
  if(p.length<32||t[1]===1n)return numeric(encode(valueAt(p,t)));
  const [x,y]=t;
  if(p.length*Math.max(x.toString(2).length,y.toString(2).length)>2*mathLimits.scalar)
    throw new Error('显示样值超出位长预算');
  let denominator=1n;
  for(const [,b] of p){
    denominator*=b/gcd(denominator,b);
    if(denominator>=1n<<8192n)throw new Error('显示样值公分母超出位长预算');
  }
  let n=0n,h=1n;
  for(let i=p.length-1;i>=0;i--){
    const [a,b]=p[i];
    n*=x;
    if(a)n+=a*(denominator/b)*h;
    if(i)h*=y;
  }
  return numeric(encode(fraction(n,h*denominator)));
}

// At every isolated point the n recovered parameters in n variables
// form a regular sequence. Their associated graded ring is polynomial
// over the parameter quotient. Thus each standard monomial in them
// contributes one copy of that quotient, even if it was nonreduced.
// Additional equations must be verified monomials in the same parameters.
function powerTrace(r:Ring,source:P[],full?:{basis:P[];count:bigint}){
  const powers=powerRows(r,source);
  if(!powers)return;
  const {rows,weight,factors}=powers;
  const compact=r.basis(rows),{rank,degree}=standardBoxes(r,compact);
  if(rank!==0||degree>2048n||degree*BigInt(r.names.length)>16384n)return;
  const count=degree*weight;
  if(full&&count!==full.count)throw new Error('原商长度与幂式分层不一致');
  if(count>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('原商长度超出安全整数范围');
  const result=traceSolution(r,compact,rows,Number(degree)),factor=Number(weight);
  result.degree=Number(count);
  // Keep equivalent generators in compact form when the full graded basis
  // was not built. The compact quotient itself only models the support.
  result.basis=full?full.basis.map(p=>r.print(p)):factors.map(({root,exponent})=>
    exponent===1?r.print(root):'('+r.print(root)+')^'+exponent);
  result.nonReal*=factor;
  for(const root of result.roots)root.multiplicity*=factor;
  if(result.complex)result.complex.factors=result.complex.factors.map(f=>({...f,multiplicity:f.multiplicity*factor}));
  if(result.roots.reduce((s,p)=>s+p.multiplicity,result.nonReal)!==result.degree)
    throw new Error('幂式支撑的局部长度之和不符');
  return result;
}

// Dense substitution or overlapping leading terms can exhaust the
// request in Buchberger before any standard monomials become available.
export function densePowerTrace(r:Ring,source:P[]){
  if(source.length<r.names.length||source.length>80||source.some(p=>!p.size))return;
  const heads=source.map(p=>r.leading(p).powers);
  if(heads.reduce((s,h)=>s*degree(h),1)<=96)return;
  const overlap=heads.some((h,i)=>heads.slice(0,i).some(t=>h.some((k,j)=>k&&t[j])));
  if(!overlap&&!source.some(p=>p.size>256))return;
  if(coupled(r,source,true))return powerTrace(r,source);
}

export function traceQuotient(r:Ring,basis:P[],original=basis,afterLex=false):IdealSolution|undefined{
  const {degree:count}=standardBoxes(r,basis);
  if(!afterLex&&count>96n&&coupled(r,original,true)){
    const direct=powerTrace(r,original,{basis,count});
    if(direct)return direct;
  }
  // Bound storage for standard monomials and the transposed operators.
  // The isolation bound applies to individual field certificates, not
  // to the dimension of the reduced algebra or its separating polynomial.
  if(count>2048n||count*BigInt(r.names.length)>16384n)return;
  if(!afterLex&&(count<=18n||!coupled(r,original,count>BigInt(mathLimits.extendedIsolatedDegreeLimit))))return;
  return traceSolution(r,basis,original,Number(count));
}

function traceSolution(r:Ring,basis:P[],original:P[],length:number):IdealSolution&{nonReal:number}{
  const table=traceTable(r,basis,length);
  const reduced=radical(r,table);
  const {size}=reduced;
  const {terms,f,moments,coords}=primitive(r,table,size);
  verify(r,original,f,coords,terms);
  const uni=r.fork(['t']);
  const text=(p:Poly)=>{
    const row:P=new Map();
    p.forEach((q,i)=>{if(q[0])uni.append(row,[i],q);});
    return uni.print(row).replaceAll('t','α');
  };
  const data=layers(r,f,moments,length),{factors,roots}=data;
  const large=size>mathLimits.extendedIsolatedDegreeLimit?largeLifts(r,data,coords):undefined;
  const lift=large?undefined:isolatedCoordinates(factors,coords);
  const nonReal=factors.reduce((s,t)=>s+t.nonReal*t.multiplicity,0);
  return {status:'finite',basis:basis.map(p=>r.print(p)),degree:length,supportDegree:size,
    radicalBasis:reduced.basis.map(p=>r.print(p)),nonReal,polynomial:text(f),coordinates:coords.map(text),
    ...(nonReal&&{complex:{factors:fibres(r,table,size,coords,data),map:coords.map(p=>p.map(encode))}}),
    roots:roots.map(({interval,multiplicity})=>{
      const [lo,hi]=interval;
      const t=midpoint(lo,hi);
      const exact=compare(lo,hi)===0n?coords.map(p=>encode(valueAt(p,t))):
        large?large.get(interval):lift!(multiplicity,encode(lo),encode(hi));
      let approximation:number[]|null=null;
      try{approximation=coords.map(p=>displayAt(p,t));}catch{/* No finite display. */}
      return {interval:[encode(lo),encode(hi)],multiplicity,exact,approximation};
    })};
}
