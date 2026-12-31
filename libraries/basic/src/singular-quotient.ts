import type {Equation,GeometryValue,HomogeneousInput} from '@projective3d/contracts';
import {coefficient,CoefficientField,constructionLimits,plus,Ring,selectedField,times,univariate as u,type Polynomial as P,type Rational as Q} from '@projective3d/library';
import {axes,pair,rational,type Complex,type Form} from './singular-polynomial.ts';
import {key,lead,localBasis,order,planeTjurina,power,shifted} from './singular-standard.ts';
import {denseLengths} from './singular-jets.ts';
import {embeddedBranches} from './singular-newton-field.ts';

type Classification=NonNullable<GeometryValue['singularity']>&{multiplicity?:number};
type C=[u.Poly,u.Poly];
type Row=Map<number,C>;
const unit:C=[[u.one],[]];
const nonzero=([a,b]:C)=>a.length||b.length;
const bound=1n<<4096n;

// Coefficients in the specified real embedding, with an optional i.
// A minimal polynomial certificate may still be reducible, hence a
// nonempty residue alone cannot certify an invertible pivot.
function arithmetic(r:Ring,sources:string[],coordinates:string[]=[]){
  // Parsing a polynomial can already have joined all its radicals.
  // Reuse that representation for point coordinates only after matching
  // the defining polynomial AND the selected embedding exactly.
  let field:ReturnType<typeof selectedField>|undefined;
  const residues=new Map<string,u.Poly>();
  if(sources.some(s=>s.startsWith('alg('))&&coordinates.some(s=>s.includes('sqrt('))){
    try{
      const a=selectedField(coordinates),b=selectedField(sources);
      if(a instanceof CoefficientField&&b instanceof CoefficientField&&a.f.length===b.f.length&&
        a.f.every((q,i)=>!u.compare(q,b.f[i]))&&a.interval.every((q,i)=>!u.compare(q,b.interval[i]))){
        for(const s of coordinates)if(!rational.test(s))residues.set(s,a.read(s));
        field=b;
      }
    }catch{residues.clear();}
  }
  const all=[...coordinates,...sources];
  if(!field&&!all.every(s=>rational.test(s)))field=selectedField(all);
  const zeroTests=new Map<string,boolean>();
  const checked=(a:u.Poly)=>{
    if(a.some(([n,d])=>n>=bound||n<=-bound||d>=bound))throw new Error('局部商系数超出预算');
    if(a.length<2||!field)return a;
    const key=a.join();
    const known=zeroTests.get(key);
    if(known!==undefined)return known?[]:a;
    const vanishes=field.zero(a);
    if(zeroTests.size<1024&&key.length<=256)zeroTests.set(key,vanishes);
    return vanishes?[]:a;
  };
  const read=(s:string)=>checked(residues.get(s)??(field&&!rational.test(s)?field.read(s):u.trim([coefficient(s)])));
  const sign=([x,y]:C)=>{
    if(y.length)throw new Error('非实系数不能确定实分支符号');
    return field?field.sign(x):x[0]?.[0]??0n;
  };
  const product=(a:u.Poly,b:u.Poly)=>{
    if(!a.length||!b.length)return [];
    r.spend(a.length*b.length);
    if(a.length===1||b.length===1)return a.length===1?u.scale(b,a[0]):u.scale(a,b[0]);
    return field!.mul(a,b);
  };
  const add=([a,b]:C,[c,d]:C):C=>[checked(u.add(a,c)),checked(u.add(b,d))];
  const neg=([a,b]:C):C=>[a.map(u.negate),b.map(u.negate)];
  const mul=(x:C,y:C):C=>{
    if(x===unit)return y;
    if(y===unit)return x;
    const [a,b]=x,[c,d]=y;
    if(!b.length&&!d.length)return [checked(product(a,c)),[]];
    if(!b.length)return [checked(product(a,c)),checked(product(a,d))];
    if(!d.length)return [checked(product(a,c)),checked(product(b,c))];
    return [checked(u.add(product(a,c),product(b,d).map(u.negate))),
      checked(u.add(product(a,d),product(b,c)))];
  };
  const inverse=([a,b]:C):C=>{
    if(!b.length&&a.length===1)return [checked([u.divide(u.one,a[0])]),[]];
    const norm=checked(u.add(product(a,a),product(b,b)));
    if(!norm.length)throw new Error('局部商主元为零');
    const quotient=(v:u.Poly)=>checked(field?field.div(v,norm):u.scale(v,u.divide(u.one,norm[0])));
    return [quotient(a),quotient(b.map(u.negate))];
  };
  function accumulate(row:Row,k:number,c:C){
    if(!nonzero(c))return;
    const prev=row.get(k),next=prev?add(prev,c):c;
    if(nonzero(next))row.set(k,next);else row.delete(k);
  }
  return {read,add,mul,neg,inverse,accumulate,unit,sign};
}

type Arithmetic=ReturnType<typeof arithmetic>;

// Keep the selected embedding fixed across F, its first and second
// derivatives. A longer isolating interval certificate should not be
// reparsed for every partial sum. Only a proved zero shortcuts the
// original evaluator. It still supplies every nonzero scalar.
export function embeddedEvaluator(p:HomogeneousInput,direct:(f:Form)=>Complex){
  const coordinates=p.flatMap(pair);
  if(coordinates.every(s=>rational.test(s)))return direct;
  try{
    const r=new Ring(['x','y','z','w']),a=arithmetic(r,coordinates);
    const values=p.map(z=>pair(z).map(a.read) as C);
    const cache=values.map(v=>new Map<number,C>([[0,unit],[1,v]]));
    function pow(i:number,n:number):C{
      const prev=cache[i].get(n);
      if(prev)return prev;
      const x=pow(i,Math.floor(n/2)),square=a.mul(x,x);
      const result=n%2?a.mul(square,values[i]):square;
      cache[i].set(n,result);
      return result;
    }
    let enabled=true;
    return (f:Form):Complex=>{
      if(enabled)try{
        let sum:C=[[],[]];
        r.spend(f.size);
        for(const t of f.values()){
          if(axes.some(i=>t.powers[i]&&!nonzero(values[i])))continue;
          if(!rational.test(t.coefficient))throw new Error('代数系数须在原始嵌入内回代');
          let value:C=[a.read(t.coefficient),[]];
          for(const i of axes)if(t.powers[i])value=a.mul(value,pow(i,t.powers[i]));
          sum=a.add(sum,value);
        }
        if(!nonzero(sum))return ['0','0'];
      }catch{enabled=false;}
      return direct(f);
    };
  }catch{return direct;}
}

function translated(r:Ring,f:Equation,plane:Equation|undefined,p:HomogeneousInput,a:Arithmetic){
  const center=p.map(z=>pair(z).map(a.read) as C);
  const pivot=center.findLastIndex(nonzero);
  if(pivot<0)throw new Error('齐次坐标全零');
  const scale=a.inverse(center[pivot]);
  const linear=plane?.terms.map(t=>({axis:t.powers.indexOf(1),c:[a.read(t.coefficient),[]] as C}));
  const normal=linear?.find(t=>t.axis!==pivot&&nonzero(t.c));
  if(plane&&!normal)throw new Error('无法选取局部平面坐标');
  const active=axes.filter(i=>i!==pivot&&i!==normal?.axis);
  const variables=center.map((x,i)=>{
    const row:Row=new Map();
    a.accumulate(row,0,a.mul(x,scale));
    const j=active.findIndex(axis=>axis===i);
    if(j>=0)row.set(key(j),unit);
    return row;
  });
  if(normal&&linear){
    const inv=a.neg(a.inverse(normal.c));
    for(const {axis,c} of linear){
      const j=active.findIndex(i=>i===axis);
      if(j>=0)a.accumulate(variables[normal.axis],key(j),a.mul(c,inv));
    }
  }
  const powersOf=variables.map(v=>new Map<number,Row>([[0,new Map([[0,unit]])],[1,v]]));
  function product(u:Row,v:Row){
    const result:Row=new Map();
    r.spend(u.size*v.size);
    for(const [s,x] of u)for(const [t,y] of v)a.accumulate(result,shifted(s,t),a.mul(x,y));
    return result;
  }
  function powerOf(i:number,d:number):Row{
    const cache=powersOf[i],known=cache.get(d);
    if(known)return known;
    const h=powerOf(i,Math.floor(d/2)),v=product(h,h);
    const result=d%2?product(v,variables[i]):v;
    cache.set(d,result);
    return result;
  }
  const form:Row=new Map();
  for(const {coefficient,powers} of f.terms){
    let row:Row=new Map([[0,[a.read(coefficient),[]]]]);
    for(const i of axes)if(i!==pivot&&powers[i]&&row.size)row=product(row,powerOf(i,powers[i]));
    for(const [k,c] of row)a.accumulate(form,k,c);
  }
  return {form,n:active.length};
}

function rationalArithmetic(){
  const checked=(v:Q)=>{
    if(v[0]>=bound||v[0]<=-bound||v[1]>=bound)throw new Error('局部商系数超出预算');
    return v;
  };
  const field={
    unit:u.one,neg:u.negate,
    mul:(a:Q,b:Q)=>checked(times(a,b)),
    inverse:(x:Q)=>checked(u.divide(u.one,x)),
    accumulate:(row:Map<number,Q>,k:number,c:Q)=>{
      const old=row.get(k),v=old?checked(plus(old,c)):c;
      if(v[0])row.set(k,v);else row.delete(k);
    },
  };
  return {field,checked};
}

// Local colength of an ideal, using the same staircase certificate as
// the hypersurface gradient and Tjurina calculations.
export function rationalColength(r:Ring,forms:P[]){
  const {field,checked}=rationalArithmetic();
  const basis=localBasis(r,r.names.length,field);
  basis.include(forms.map(f=>{
    const row=new Map<number,Q>();
    for(const {powers,value} of f.values()){
      const k=powers.reduce((v,d,i)=>shifted(v,d*key(i)),0);
      row.set(k,checked(value));
    }
    return row;
  }));
  return basis.length();
}

// Both coefficient paths share the same local order, S-pairs and
// staircase proof. Extend the gradient basis by the equation for tau.
export function rationalLocal(r:Ring,f:P,out:Classification){
  const n=r.names.length;
  if(f.size>=32&&out.multiplicity){
    const result=denseLengths(r,f,out.multiplicity,out.tjurina===undefined);
    if(result){
      out.milnor??=result.milnor;
      out.tjurina??=result.tjurina;
      return;
    }
  }
  const {field,checked}=rationalArithmetic();
  const form=new Map<number,Q>(),gradient=Array.from({length:n},()=>new Map<number,Q>());
  for(const {powers,value} of f.values()){
    let k=0;
    for(let i=0;i<n;i++)k=shifted(k,powers[i]*key(i));
    form.set(k,checked(value));
    for(let i=0;i<n;i++)if(powers[i])
      gradient[i].set(k-key(i),field.mul(value,[BigInt(powers[i]),1n]));
  }
  if(n===2&&out.branchTraces&&out.milnor!==undefined&&out.multiplicity){
    if(out.tjurina!==undefined)return;
    // Resolution already certified mu. Do not finish a second gradient
    // basis before adding f. A compact jet near twice the tangent order
    // often suffices. Accept it only when the staircase proves that the
    // entire final degree vanishes, by Nakayama. Otherwise keep the
    // unrestricted basis for deep contact and sparse high powers.
    const tau=planeTjurina(r,out.multiplicity,field,[...gradient,form]);
    if(tau!==undefined){out.tjurina=tau;return;}
  }
  const basis=localBasis(r,n,field);
  basis.include(gradient);
  out.milnor??=basis.length();
  if(out.tjurina===undefined){
    basis.include([form]);
    out.tjurina=basis.length();
  }
}

function singleTangent(f:Row,m:number,a:Arithmetic){
  const terms=Array.from({length:m+1},(_,i)=>f.get(i*key(0)+(m-i)*key(1)));
  if(!terms[0])return terms.slice(0,m).every(t=>!t);
  if(!terms[1])return terms.slice(1).every(t=>!t);
  const slope=a.mul(terms[1],a.inverse(terms[0]));
  for(let i=2;i<=m;i++){
    if(!terms[i])return false;
    const left=a.mul(terms[i]!,[[[BigInt(i*m),1n]],[]]);
    const right=a.mul(terms[i-1]!,a.mul(slope,[[[BigInt(m-i+1),1n]],[]]));
    if(nonzero(a.add(left,a.neg(right))))return false;
  }
  return true;
}

function derivatives(form:Row,n:number,a:Arithmetic){
  return Array.from({length:n},(_,i)=>{
    const row:Row=new Map();
    for(const [k,c] of form){
      const d=power(k,i);
      if(d)row.set(k-key(i),a.mul(c,[[[BigInt(d),1n]],[]]));
    }
    return row;
  });
}

function minor(r:Ring,x:Row,y:Row,z:Row,w:Row,a:Arithmetic){
  const row:Row=new Map();
  r.spend(x.size*y.size+z.size*w.size);
  for(const [k,c] of x)for(const [l,d] of y)a.accumulate(row,shifted(k,l),a.mul(c,d));
  for(const [k,c] of z)for(const [l,d] of w)a.accumulate(row,shifted(k,l),a.neg(a.mul(c,d)));
  return row;
}

// If F=G(u,v)+h(t) and ord(h)=d, h' generates (t^(d-1))
// locally, and h is already in that ideal. Both local algebras are
// tensor products with K[t]/(t^(d-1)). Keep the smaller staircase
// independent of the order and coefficient field of the extra axis.
function independentAxis(form:Row){
  for(let i=0;i<3;i++){
    let d=Infinity,mixed=false;
    for(const k of form.keys()){
      const e=power(k,i);
      if(!e)continue;
      if(e!==order(k)){mixed=true;break;}
      d=Math.min(d,e);
    }
    if(mixed||!Number.isFinite(d)||d<2)continue;
    const plane:Row=new Map(),[j,l]=[0,1,2].filter(x=>x!==i);
    for(const [k,c] of form)if(!power(k,i))
      plane.set(power(k,j)*key(0)+power(k,l)*key(1),c);
    if(plane.size)return {plane,factor:d-1};
  }
}

export function algebraicLocal(r:Ring,f:Equation,g:Equation|undefined,p:HomogeneousInput,out:Classification,branchBudget=4){
  if(Math.max(f.degree,g?.degree??0)>constructionLimits.maxDegree)return;
  const a=arithmetic(r,[...f.terms.map(t=>t.coefficient),...(g?.terms.map(t=>t.coefficient)??[])],p.flatMap(pair));
  const plane=g?.degree===1?g:undefined;
  const local=translated(r,f,plane,p,a);
  const split=g?undefined:independentAxis(local.form),factor=split?.factor??1;
  const n=split?2:local.n;
  let form=split?.plane??local.form;
  const basis=localBasis(r,n,a);
  let m=order(lead(form)),gradient:Row[];
  if(g&&!plane){
    let carrier=translated(r,g,undefined,p,a).form;
    if(form.has(0)||carrier.has(0))throw new Error('局部换元未通过原方程校验');
    if(order(lead(carrier))!==1)[form,carrier]=[carrier,form];
    const d=derivatives(carrier,n,a),i=d.findIndex(row=>row.has(0));
    if(i<0)return;
    basis.include([carrier]);
    // The remainder's initial form is not divisible by the tangent
    // linear form. Its order survives restriction to the smooth carrier.
    m=order(lead(basis.reduce(form)));
    // In O/(A), A_i is a unit. The minors A_i F_j - A_j F_i
    // therefore generate the full intrinsic gradient ideal, without
    // truncating the implicit solution of A=0 to any fixed jet.
    const h=derivatives(form,n,a);
    gradient=h.flatMap((v,j)=>i===j?[]:[minor(r,d[i],v,d[j],h[i],a)]);
  }else gradient=derivatives(form,n,a);
  if(!Number.isSafeInteger(m)||m<2)throw new Error('局部换元未通过原方程校验');
  out.multiplicity=split?Math.min(m,factor+1):m;
  if(plane){
    try{embeddedBranches(r,form,a,p.every(x=>pair(x)[1]==='0'),out,m,branchBudget);}
    catch{ /* Independent local lengths and the tangent test remain available. */ }
    if(out.milnor!==undefined){
      out.tjurina??=planeTjurina(r,m,a,[...gradient,form]);
      if(out.tjurina!==undefined)return;
    }
  }
  function lengths(work:typeof basis){
    work.include(gradient);
    const mu=work.length();
    if(mu!==undefined)out.milnor??=factor*mu;
    if(out.tjurina===undefined){
      work.include([form]);
      const tau=work.length();
      if(tau!==undefined)out.tjurina=factor*tau;
    }
  }
  // A small certified jet can avoid needless growth of coefficients
  // in dense algebraic tails. Longer sparse germs take the full basis.
  if((!g||plane)&&form.size>=12&&m<=16)
    lengths(localBasis(r,n,a,Math.max(8,n*(m-1)+2)));
  if(out.milnor===undefined||out.tjurina===undefined)lengths(basis);
  // A unique tangent with mu=m(m-1) has smooth strict transform.
  if(local.n===2&&out.milnor===m*(m-1)&&singleTangent(form,m,a)){
    out.branches=1;
    if(p.every(x=>pair(x)[1]==='0'))out.realBranches=1;
    out.subtype='cusp';
  }
}
