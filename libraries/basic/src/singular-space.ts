import {mathLimits,type GeometryValue} from '@projective3d/contracts';
import {certifiedBasis,changeVariables,encode,plus,saturateIdeal,standardBoxes,supportParameter,times,
  univariate as u,type Polynomial as P,type Rational as Q,type Ring} from '@projective3d/library';
import {directionRing} from './singular-directions.ts';
import {countReal,equalImages} from './singular-resolution.ts';
import {rationalColength} from './singular-quotient.ts';
import {ramifiedBranches,type Sheets,type SpaceEmbedding} from './singular-ramification.ts';
import {key,localBasis,shifted} from './singular-standard.ts';

type Poly=u.Poly;
const scalar=(n:number):Q=>[BigInt(n),1n];
const indices=[0,1,2],id=[u.zero,u.one];

// Two initial forms of height two form a regular sequence. Their only
// leading syzygies are Koszul relations and lift to the original pair,
// so they already generate the tangent ideal. Otherwise cancellation
// may add further generators and the full deformation is required.
export function regularSpaceCone(r:Ring,forms:P[]){
  if(forms.length!==2||r.names.length!==3||forms.some(p=>!p.size))return;
  const total=(v:number[])=>v[0]+v[1]+v[2];
  let multiplicity=1;
  const lowest=forms.map(p=>{
    r.spend(p.size);
    const d=Math.min(...[...p.values()].map(t=>total(t.powers)));
    multiplicity*=d;
    return new Map([...p].filter(([,t])=>total(t.powers)===d));
  });
  const {rank,degree}=standardBoxes(r,certifiedBasis(r,lowest).basis);
  if(rank===1&&degree===BigInt(multiplicity))return {forms:lowest,multiplicity};
}

function slice(r:Ring,forms:P[],length:number){
  const {basis}=certifiedBasis(r,forms);
  const boxes=standardBoxes(r,basis);
  if(boxes.rank!==0||boxes.degree!==BigInt(length))return;
  const {f,coords,parameter}=supportParameter(r,basis,length);
  return {ring:r,basis,f,coords,parameter};
}

function* axes(m:number){
  for(const i of indices)yield indices.map(j=>+(i===j));
  // At most two members of (1,t,t²) vanish on a given direction.
  for(let k=1;k<=2*m+1;k++)yield [1,k,k*k];
}

function projection(r:Ring,axis:number[],s:P,y:P,z:P){
  const pivot=axis.indexOf(1),[i,j]=indices.filter(k=>k!==pivot);
  const result:P[]=[];
  result[i]=y;
  result[j]=z;
  result[pivot]=r.sub(s,r.sum(r.scale(y,scalar(axis[i])),r.scale(z,scalar(axis[j]))));
  return result;
}

function direction(axis:number[],coords:Poly[],first:boolean){
  const pivot=axis.indexOf(1),[i,j]=indices.filter(k=>k!==pivot);
  const row:Poly[]=[];
  row[i]=coords[0];
  row[j]=coords[1];
  row[pivot]=u.add(first?[u.one]:[],u.add(u.scale(row[i],scalar(-axis[i])),u.scale(row[j],scalar(-axis[j]))));
  return row;
}

// Choose s=L(x) nonzero on every projective direction. Missing just one
// point at infinity would invalidate both the jet and the length count.
function transverse(r:Ring,cone:P[],m:number,embedding?:SpaceEmbedding){
  if(r.names.length!==(embedding?4:3)||!Number.isSafeInteger(m)||m<1||m>mathLimits.extendedIsolatedDegreeLimit)return;
  const chart=r.fork(embedding?['u','v','t']:['u','v'],'grevlex'),y=chart.variable(0),z=chart.variable(1);
  for(const axis of axes(m)){
    const sectionAt=(s:P)=>{
      const map=projection(chart,axis,s,y,z);
      if(embedding)map.push(chart.variable(2));
      return changeVariables(r,cone,chart,map);
    };
    const infinity=sectionAt(chart.scalar(u.zero));
    if(standardBoxes(chart,certifiedBasis(chart,infinity).basis).rank>0)continue;
    const rows=sectionAt(chart.scalar());
    const section=slice(chart,rows,m);
    if(section)return {axis,section};
  }
}
type Section=NonNullable<ReturnType<typeof slice>>;

function univariate(r:Ring,p:Poly){
  const row:P=new Map();
  p.forEach((q,k)=>{if(q[0])r.append(row,[0,0,0,k],q);});
  return row;
}

// Divide out the largest power of s separately on each residue field.
// If the first s-layer vanishes on part of the fiber, a gcd detects
// that entire part. On the complementary roots f/g is a unit and on
// all other roots it is zero, so no interpolation inverses are needed.
function primitive(r:Ring,p:P,f:Poly){
  let modulus=f,row:P=new Map();
  while(p.size&&modulus.length>1){
    const order=Math.min(...[...p.values()].map(t=>t.powers[0])),shift:P=new Map();
    const coefficients=new Map<string,Poly>();
    for(const {powers:[k,i,j,a],value} of p.values()){
      r.append(shift,[k-order,i,j,a],value);
      if(k!==order||modulus.length===2)continue;
      if(a>=modulus.length-1)throw new Error('分支参数次数未约化');
      const key=i+','+j,c=coefficients.get(key)??[];
      while(c.length<=a)c.push(u.zero);
      c[a]=value;
      coefficients.set(key,c);
    }
    let rest=modulus.length===2?[u.one]:modulus;
    for(const c of coefficients.values()){
      r.spend(c.length*rest.length);
      rest=u.common(rest,c);
      if(rest.length===1)break;
    }
    if(rest.length===modulus.length)throw new Error('分支系数未约化');
    const g=u.quotient(modulus,rest),weight=u.quotient(f,g);
    row=r.sum(row,weight.length===1?shift:r.mul(shift,univariate(r,weight)));
    if(rest.length===1)break;
    modulus=rest;
    p=r.divide(p,[univariate(r,modulus)]).r;
  }
  return row;
}

// Only the transverse power can be large. Keep it in the monomial
// key, never as an array index. In later charts s maps identically
// to s, so move its exponent directly without forming any powers.
function substitute(work:Ring,forms:P[],map:P[],first:boolean){
  const cache=map.map(p=>new Map<number,P>([[1,p]]));
  function power(i:number,n:number):P{
    const old=cache[i].get(n);
    if(old)return old;
    const half=power(i,Math.floor(n/2)),square=work.mul(half,half);
    const value=n%2?work.mul(square,map[i]):square;
    cache[i].set(n,value);
    return value;
  }
  return forms.map(p=>{
    let result:P=new Map();
    for(const {powers,value} of p.values()){
      let product=work.term([first?0:powers[0],0,0,0],value);
      for(let i=first?0:1;i<powers.length&&product.size;i++)
        if(powers[i])product=work.mul(product,power(i,powers[i]));
      result=work.sum(result,product);
    }
    return result;
  });
}

// Center the two unresolved coordinates at the preceding reduced fiber.
// Write the transverse coordinate L as s^e. The first chart starts at
// e=1. Later charts need only ramify the *translated* equations.
function center(r:Ring,forms:P[],first:boolean,axis:number[],section:Section){
  const work=r.fork(['s','u','v','t'],'grevlex').sparseBasisRing(),s=work.variable(0);
  const lift=(i:number)=>{
    const q=work.sum(univariate(work,section.coords[i]),work.variable(i+1));
    return first?work.mul(s,q):q;
  };
  const map=first?projection(work,axis,s,lift(0),lift(1)):[s,lift(0),lift(1),univariate(work,section.coords[2])];
  if(first&&section.coords.length===3)map.push(univariate(work,section.coords[2]));
  const modulus=univariate(work,section.f);
  const rows:P[]=[];
  for(const p of substitute(work,forms,map,first)){
    const q=work.divide(p,[modulus]).r;
    if(q.size)rows.push(q);
  }
  // Expose cancellations before trying weights. Only invert a rational
  // scalar, so these row operations preserve every conjugate fiber.
  if(rows.length===2){
    for(const i of [0,1]){
      let pivot:string|undefined,order=Infinity,degree=Infinity;
      for(const [key,{powers:[k,x,y]}] of rows[i]){
        if(k<order||k===order&&x+y<degree){pivot=key;order=k;degree=x+y;}
      }
      if(!pivot)continue;
      const other=rows[1-i].get(pivot);
      if(other)rows[1-i]=work.sub(rows[1-i],work.scale(rows[i],u.divide(other.value,rows[i].get(pivot)!.value)));
    }
  }
  return {work,rows:rows.filter(p=>p.size),modulus,f:section.f};
}

// s -> s^d, (u,v) -> s^h (u,v). Remove the common exceptional power
// before materializing any monomial. Saturation of the entire ideal is
// essential when cancellation between the initial forms creates relations.
function weighted({work,rows,modulus,f}:ReturnType<typeof center>,h:number,d:number){
  const transformed=[modulus];
  for(const p of rows){
    const weight=([k,i,j]:number[])=>{
      const n=k*d+(i+j)*h;
      if(!Number.isSafeInteger(n))throw new Error('分支严格变换指数溢出');
      return n;
    };
    const low=Math.min(...[...p.values()].map(t=>weight(t.powers)));
    const q:P=new Map();
    for(const {powers,value} of p.values()){
      const [_,i,j,a]=powers,k=weight(powers)-low;
      if(!Number.isSafeInteger(k+i+j+a))throw new Error('分支严格变换次数溢出');
      work.append(q,[k,i,j,a],value);
    }
    transformed.push(primitive(work,q,f));
  }
  const chart=work.fork(['u','v','t'],'grevlex');
  const specialize=(rows:P[])=>rows.map(p=>{
    const q:P=new Map();
    for(const {powers,value} of p.values())if(!powers[0])chart.append(q,powers.slice(1),value);
    return q;
  });
  // Three equations with finite special fiber in four variables give
  // a complete intersection along s=0. There s is a nonzerodivisor.
  if(transformed.length===3){
    const special=specialize(transformed);
    if(standardBoxes(chart,certifiedBasis(chart,special).basis).rank===0)
      return {ring:work,forms:transformed,chart,special};
  }
  if(h>d)return;
  const strict=saturateIdeal(work,transformed,[work.variable(0)]);
  return {ring:work,forms:strict,chart,special:specialize(strict)};
}

function gcd(a:number,b:number):number{return b?gcd(b,a%b):a;}

// If s^k survives at u=v=0 on even one fiber, another monomial must
// balance it there. This gives an upper bound for the least valuation.
// A finite slice of length m certifies
// that no sheet escaped, and a nonzero coefficient proves sharpness.
function advance(c:ReturnType<typeof center>,m:number){
  let h=Infinity,d=1;
  for(const p of c.rows){
    let k=Infinity;
    for(const {powers:[a,i,j]} of p.values())if(!i&&!j)k=Math.min(k,a);
    if(!Number.isFinite(k))continue;
    let n=0,b=1;
    for(const {powers:[a,i,j]} of p.values())if((i+j)&&a<k){
      if(BigInt(k-a)*BigInt(b)>BigInt(n)*BigInt(i+j)){
        n=k-a;
        b=i+j;
      }
    }
    if(!n)return;
    if(h===Infinity||BigInt(n)*BigInt(d)<BigInt(h)*BigInt(b)){
      const g=gcd(n,b);
      h=n/g;
      d=b/g;
    }
  }
  function tryStep(h:number,d:number){
    const child=weighted(c,h,d);
    if(!child)return;
    const next=slice(child.chart,child.special,m);
    if(!next)return;
    return {child,next,h,d};
  }
  if(h>d){
    // Leap across zero coefficients only if the proposed chart has
    // full length and is already flat without saturation.
    if(h*16<=mathLimits.scalar&&d<=m){
      const jump=tryStep(h,d);
      if(jump)return jump;
    }
    h=d=1;
  }
  const first=tryStep(h,d);
  if(first)return first;
  // Hidden cancellations may force a smaller slope. Its denominator
  // divides the degree of an individual branch over the current base.
  // Below it all new coefficients vanish, above it the length drops.
  c.work.spend(m*m);
  const candidates:[number,number][]=[];
  for(let b=2;b<=m;b++)for(let a=1;a*d<h*b;a++)if(gcd(a,b)===1)candidates.push([a,b]);
  candidates.sort(([a,b],[x,y])=>a*y-x*b);
  let lo=0,hi=candidates.length;
  while(lo<hi){
    const mid=(lo+hi)>>1,step=tryStep(...candidates[mid]);
    if(!step)hi=mid;
    else if(step.next.coords[0].length||step.next.coords[1].length)return step;
    else lo=mid+1;
  }
}

function intersections(r:Ring,f:Poly,parameters:Poly[]){
  const m=f.length-1,contacts:{order:number;pairs:number}[]=[];
  let pairs=m*(m-1)/2;
  for(const [k,p] of parameters.entries()){
    // Equality of the preceding primitive parameter means equality of
    // the entire prefix, even when one direction has many more lifts.
    const n=p.length<2?m*m:p.length===2?m:equalImages(r,f,p,f,p);
    const next=(n-m)/2;
    if(!Number.isSafeInteger(next)||next<0||next>pairs)throw new Error('空间分支的投影数不一致');
    if(pairs>next)contacts.push({order:k+1,pairs:pairs-next});
    pairs=next;
  }
  if(pairs)throw new Error('空间分支尚未分离');
  return contacts;
}

type Classification=NonNullable<GeometryValue['singularity']>;

function separate(r:Ring,forms:P[],start:{axis:number[];section:Section},m:number){
  const {axis}=start;
  let section=start.section,work=r,system=forms,e=1;
  let centerParameter:Poly|undefined=section.coords[2];
  let jets=[direction(axis,section.coords,true)],parameters=[id];
  while(section.f.length-1<m){
    const step=advance(center(work,system,jets.length===1,axis,section),m);
    if(!step)return;
    const {child,next,h,d}=step;
    // A constant nonreduced family cannot split at a later order.
    // A constant *reduced* fiber can be exactly the final separating jet.
    if(next.f.length-1<m&&child.forms.every(p=>[...p.values()].every(t=>!t.powers[0])))return;
    const a=directionRing(r,next.f),base=next.coords[2];
    if(a.substitute(section.f,base).length)throw new Error('空间分支未通过前级参数核验');
    const project=(p:Poly)=>a.substitute(p,base);
    const length=jets.length*d+h;
    if(length*16>mathLimits.scalar)throw new Error('分歧展开超出轨迹预算');
    r.spend(m*length);
    const rows=Array.from({length},():Poly[]=>[[],[],[]]),prefix:Poly[]=[];
    if(centerParameter)centerParameter=project(centerParameter);
    let previous:Poly=centerParameter??[];
    for(let k=1;k<length;k++){
      if(k%d===0&&k/d<=jets.length){
        rows[k-1]=jets[k/d-1].map(project);
        previous=project(parameters[k/d-1]);
      }
      prefix.push(previous);
    }
    rows[length-1]=direction(axis,next.coords,false);
    prefix.push(id);
    jets=rows;
    parameters=prefix;
    e*=d;
    section=next;
    work=child.ring;
    system=child.forms;
  }
  return {f:section.f,jets,parameters,e,base:centerParameter};
}

function smooth(r:Ring,axis:number[],{f,jets,parameters}:Sheets,out:Classification){
  // A reduced fiber of length m gives m smooth branches: s is a
  // nonzerodivisor after saturation and generates each local maximal
  // ideal. Every real embedding is counted in that same fiber.
  const real=countReal(f),m=f.length-1,contacts=intersections(r,f,parameters);
  out.branches=m;
  out.realBranches=real;
  out.subtype=real?'multiple':'isolated-real';
  out.contacts=contacts;
  if(contacts.length===1&&contacts[0].order>1)out.contactOrder=contacts[0].order;
  let remaining:number=mathLimits.scalar;
  const text=(p:Poly)=>{
    if(remaining<0)return [];
    const values=p.map(encode);
    remaining-=8;
    for(const s of values)remaining-=s.length+3;
    return values;
  };
  const trace={axis,polynomial:text(f),real,jets:jets.map(row=>row.map(text))};
  if(remaining>=0)out.spaceBranchTrace=trace;
  return true;
}

// Some module syzygies have much larger powers than the two inputs.
// Replay the generated combinations, inclusions and S-pairs entirely
// in the sparse ring. No Hilbert table or dense coefficient arrays.
function moduleBasis(r:Ring,generators:P[]){
  const rows:P[][]=[],basis=r.basis(generators,rows);
  for(const p of generators)if(r.divide(p,basis).r.size)throw new Error('局部模生成元未通过约化');
  for(const [i,p] of basis.entries()){
    const rebuilt=rows[i].reduce((s,c,j)=>c.size?r.sum(s,r.mul(c,generators[j])):s,new Map() as P);
    if(r.sub(p,rebuilt).size)throw new Error('局部模关系未通过回代');
    const a=r.leading(p).powers;
    for(let j=0;j<i;j++){
      const b=r.leading(basis[j]).powers;
      const shift=(x:number[],y:number[])=>r.term(x.map((k,l)=>Math.max(0,y[l]-k)));
      const s=r.sub(r.mul(shift(a,b),p),r.mul(shift(b,a),basis[j]));
      if(r.divide(s,basis).r.size)throw new Error('局部模关系未通过消元核验');
    }
  }
  return basis;
}

// The fourth variable is a coefficient in an irreducible number field,
// not a fourth local coordinate. In particular t need not vanish at the
// center. Retain all three local exponents in the Mora staircase.
function fieldColength(r:Ring,forms:P[],modulus:Poly){
  const a=directionRing(r,modulus),one=[u.one];
  const cache=new Map<number,Poly>([[0,one],[1,a.reduce(id)]]);
  function power(n:number):Poly{
    const old=cache.get(n);
    if(old)return old;
    const p=power(Math.floor(n/2)),q=a.mul(p,p),result=n%2?a.mul(q,power(1)):q;
    cache.set(n,result);
    return result;
  }
  function accumulate(row:Map<number,Poly>,k:number,p:Poly){
    const q=a.reduce(u.add(row.get(k)??[],p));
    if(q.length)row.set(k,q);else row.delete(k);
  }
  const basis=localBasis<Poly>(r,3,{unit:one,neg:p=>p.map(u.negate),mul:a.mul,inverse:a.inverse,accumulate});
  basis.include(forms.map(f=>{
    const row=new Map<number,Poly>();
    for(const {powers,value} of f.values()){
      const k=indices.reduce((v,i)=>shifted(v,powers[i]*key(i)),0);
      accumulate(row,k,u.scale(power(powers[3]),value));
    }
    return row;
  }));
  return basis.length();
}

function localNumbers(r:Ring,forms:P[],axis:number[],m:number,out:Classification,embedding?:SpaceEmbedding){
  if(forms.length!==2)return;
  r=r.sparseBasisRing();
  const lengthAt=(rows:P[])=>embedding?fieldColength(r,rows,embedding.modulus):rationalColength(r,rows);
  const [a,b]=forms.map(f=>indices.map(i=>r.derivative(f,i)));
  // Lê-Greuel for the transverse section L=0: its Milnor number is
  // length(O/(F,G,L))-1=m-1. The polar ideal must have finite colength.
  const polar=indices.reduce((det,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    if(!axis[i])return det;
    const minor=r.sub(r.mul(a[j],b[k]),r.mul(a[k],b[j]));
    return r.sum(det,r.scale(minor,scalar(axis[i])));
  },r.scalar(u.zero));
  const length=lengthAt([...forms,polar]);
  if(length===undefined||length<m)return;
  out.milnor=length-m+1;
  // T¹ is coker(d(F,G)) over O/(F,G). Project to its first component.
  // The image has ideal (F,G,F_i); the kernel has ideal generated by
  // the terms v*h in (F,G,u*F_i+v*G_i) after eliminating u. Homogeneity
  // in (u,v) excludes all higher symmetric powers from this computation.
  const left=lengthAt([...forms,...a]);
  if(left===undefined)return;
  const ext=r.fork(['u','v',...r.names],'lex').sparseBasisRing(),U=ext.variable(0),V=ext.variable(1);
  const lift=(p:P)=>{
    const row:P=new Map();
    for(const t of p.values())ext.append(row,[0,0,...t.powers],t.value);
    return row;
  };
  const generators=[...forms.map(lift),...indices.map(i=>ext.sum(ext.mul(U,lift(a[i])),ext.mul(V,lift(b[i]))))];
  if(embedding)generators.push(lift(univariate(r,embedding.modulus)));
  const kernel=forms.slice();
  for(const p of moduleBasis(ext,generators)){
    if([...p.values()].some(t=>t.powers[0]||t.powers[1]!==1))continue;
    const h:P=new Map();
    for(const t of p.values())r.append(h,t.powers.slice(2),t.value);
    kernel.push(h);
  }
  const right=lengthAt(kernel);
  if(right!==undefined&&left+right<=out.milnor)out.tjurina=left+right;
}

export function embeddedSpaceBranches(r:Ring,forms:P[],embedding:SpaceEmbedding,budget:number,out:Classification&{multiplicity?:number},
  known?:{cone:P[];multiplicity:number}){
  const degree=embedding.modulus.length-1;
  let m=1;
  const cone=known?.cone.slice()??forms.map(f=>{
    const order=([x,y,z]:number[])=>x+y+z;
    const d=Math.min(...[...f.values()].map(t=>order(t.powers)));
    m*=d;
    return new Map([...f].filter(([,t])=>order(t.powers)===d));
  });
  if(known)m=known.multiplicity;
  if(m>budget||m<2)return;
  // Verify the full standard-basis cone when available. Otherwise
  // require a transverse section of length d1*d2 per embedding.
  cone.push(univariate(r,embedding.modulus));
  const start=transverse(r,cone,m*degree,embedding);
  if(!start)return;
  out.multiplicity=m;
  const sheets=separate(r,forms,start,m*degree);
  try{if(!known)localNumbers(r,forms,start.axis,m,out,embedding);}
  catch{ /* Branch counts do not depend on the deformation length. */ }
  if(sheets)return ramifiedBranches(r,start.axis,sheets,sheets.e,out,embedding);
}

export function smoothSpaceBranches(r:Ring,forms:P[],cone:P[],m:number,out:Classification){
  const start=transverse(r,cone,m);
  if(!start)return;
  let sheets;
  try{sheets=separate(r,forms,start,m);}
  catch{ /* The polar and deformation lengths can still exist. */ }
  if(sheets?.e===1)smooth(r,start.axis,sheets,out);
  try{localNumbers(r,forms,start.axis,m,out);}
  catch{ /* The branch and contact certificates are independent of the local lengths. */ }
  if(!sheets)return;
  if(sheets.e===1)return true;
  return ramifiedBranches(r,start.axis,sheets,sheets.e,out);
}

// If T separates the support of a finite algebra, the polynomial part
// of f(z) sum_k Tr(T^k) z^(-k-1) equals sum_a length(a) f(z)/(z-a).
// Dividing its value by f'(a) gives the local length at every root a.
function lengths(section:Section,m:number){
  const {ring:r,basis,f,parameter}=section,n=f.length-1;
  if(m===n||n===1)return [{g:f,multiplicity:m/n}];
  const heads=basis.map(p=>r.leading(p).powers);
  const monomials:P[]=[];
  for(let i=0;i<m;i++)for(let j=0;j<m;j++){
    r.spend(heads.length);
    if(!heads.some(([x,y])=>x<=i&&y<=j))monomials.push(r.term([i,j]));
  }
  if(monomials.length!==m)throw new Error('方向商的标准单项式数量不符');
  const numerator=Array<Q>(n).fill(u.zero);
  let power=r.scalar();
  for(let k=0;k<n;k++){
    let trace=scalar(m);
    if(k){
      power=r.divide(r.mul(power,parameter),basis).r;
      trace=u.zero;
      for(const p of monomials){
        const c=r.divide(r.mul(power,p),basis).r.get(r.leading(p).powers.join())?.value;
        if(c)trace=plus(trace,c);
      }
    }
    for(let j=k+1;j<=n;j++)numerator[j-k-1]=plus(numerator[j-k-1],times(trace,f[j]));
  }
  const derivative=f.slice(1).map((q,i)=>times(q,scalar(i+1)));
  let count=0,total=0;
  const layers:{g:Poly;multiplicity:number}[]=[];
  for(let k=1;k<=m-n+1&&count<n;k++){
    r.spend(n*n);
    const g=u.common(f,u.add(numerator,u.scale(derivative,scalar(-k))));
    if(g.length<2)continue;
    count+=g.length-1;
    total+=(g.length-1)*k;
    layers.push({g,multiplicity:k});
  }
  if(count!==n||total!==m)throw new Error('切线重数未通过次数核验');
  return layers;
}

export function spaceConeEvidence(r:Ring,cone:P[],m:number){
  const start=transverse(r,cone,m);
  if(!start)return;
  const {axis,section}=start;
  const n=section.f.length-1,real=countReal(section.f);
  const rows=[{label:'切锥分解',value:'复数域 '+n+' 条互异直线, 实 '+real+', 非实 '+(n-real)+', 计重 '+m}];
  const uni=r.fork(['T']);
  function text(p:Poly){
    const row:P=new Map();
    p.forEach((q,i)=>{if(q[0])uni.append(row,[i],q);});
    return row.size?uni.print(row):'0';
  }
  const v=direction(axis,section.coords,true);
  for(const [i,{g,multiplicity}] of lengths(section,m).entries()){
    const coordinates=v.map(p=>text(u.divRem(p,g).r));
    rows.push({label:'切线族 '+(i+1),value:'('+r.names.join(':')+') = ('+coordinates.join(':')+'), '+
      text(g)+' = 0, 重数 '+multiplicity});
  }
  return rows;
}
