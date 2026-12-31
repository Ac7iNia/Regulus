import {mathLimits,type GeometryValue} from '@projective3d/contracts';
import {certifiedBasis,changeVariables,encode,plus,saturateIdeal,standardBoxes,supportParameter,times,
  univariate as u,type Polynomial as P,type Rational as Q,type Ring} from '@projective3d/library';
import {directionRing} from './singular-directions.ts';
import {countReal,equalImages} from './singular-resolution.ts';
import {rationalColength} from './singular-quotient.ts';
import {ramifiedBranches,type Sheets} from './singular-ramification.ts';

type Poly=u.Poly;
const scalar=(n:number):Q=>[BigInt(n),1n];
const indices=[0,1,2],id=[u.zero,u.one];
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
function transverse(r:Ring,cone:P[],m:number){
  if(r.names.length!==3||!Number.isSafeInteger(m)||m<1||m>mathLimits.extendedIsolatedDegreeLimit)return;
  const chart=r.fork(['u','v'],'grevlex'),y=chart.variable(0),z=chart.variable(1);
  for(const axis of axes(m)){
    const infinity=changeVariables(r,cone,chart,projection(chart,axis,chart.scalar(u.zero),y,z));
    if(standardBoxes(chart,certifiedBasis(chart,infinity).basis).rank>0)continue;
    const rows=changeVariables(r,cone,chart,projection(chart,axis,chart.scalar(),y,z));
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

// At order k, u and v are the two unresolved coefficients. Adjoin a
// parameter t for the preceding reduced fiber and substitute
// (u,v)=(u0(t)+s*u',v0(t)+s*v'). Saturate the entire ideal by s before
// specializing s=0. Dividing only each generator can add false directions.
function nextChart(r:Ring,forms:P[],first:boolean,axis:number[],section:Section,e:number,sign:number){
  const work=r.fork(['s','u','v','t'],'grevlex'),s=work.variable(0);
  // Only at the first step substitute the original parameter by
  // sign*s^e. Subsequent charts each extract one more integral power.
  const base=first?work.term([e,0,0,0],scalar(sign)):s;
  const lift=(i:number)=>{
    const q=work.sum(univariate(work,section.coords[i]),work.mul(s,work.variable(i+1)));
    return first?work.mul(base,q):q;
  };
  const map=first?projection(work,axis,base,lift(0),lift(1)):[s,lift(0),lift(1),univariate(work,section.coords[2])];
  const modulus=univariate(work,section.f);
  const transformed=[modulus];
  for(const p of changeVariables(r,forms,work,map)){
    const q=work.divide(p,[modulus]).r;
    if(!q.size)continue;
    transformed.push(primitive(work,q,section.f));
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
  const strict=saturateIdeal(work,transformed,[s]);
  return {ring:work,forms:strict,chart,special:specialize(strict)};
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

function separate(r:Ring,forms:P[],start:{axis:number[];section:Section},m:number,e=1,sign=1):Sheets|undefined{
  const {axis}=start;
  let section=start.section,work=r,system=forms;
  const signed=(p:Poly)=>sign===1?p:p.map(u.negate);
  let jets=Array.from({length:e-1},():Poly[]=>[[],[],[]]),parameters=Array.from({length:e-1},():Poly=>[]);
  jets.push(direction(axis,section.coords,true).map(signed));
  parameters.push(id);
  while(section.f.length-1<m){
    const child=nextChart(work,system,jets.length===e,axis,section,e,sign);
    const next=slice(child.chart,child.special,m);
    // A ramified arc need not have integral exponents in s. A missing
    // fiber cannot be counted by simply retaining the remaining roots.
    if(!next)return;
    // A constant nonreduced family cannot split at a later order.
    // A constant *reduced* fiber can be exactly the final separating jet.
    if(next.f.length-1<m&&child.forms.every(p=>[...p.values()].every(t=>!t.powers[0])))return;
    const a=directionRing(r,next.f),base=next.coords[2];
    if(a.substitute(section.f,base).length)throw new Error('空间分支未通过前级参数核验');
    const project=(p:Poly)=>a.substitute(p,base);
    r.spend(m*(jets.length+1));
    jets=jets.map(row=>row.map(project));
    jets.push(direction(axis,next.coords,false).map(signed));
    parameters=parameters.map(project);
    parameters.push(id);
    section=next;
    work=child.ring;
    system=child.forms;
  }
  return {f:section.f,jets,parameters};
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

function localNumbers(r:Ring,forms:P[],axis:number[],m:number,out:Classification){
  if(forms.length!==2)return;
  const [a,b]=forms.map(f=>indices.map(i=>r.derivative(f,i)));
  // Lê-Greuel for the transverse section L=0: its Milnor number is
  // length(O/(F,G,L))-1=m-1. The polar ideal must have finite colength.
  const polar=indices.reduce((det,i)=>{
    const j=(i+1)%3,k=(i+2)%3;
    if(!axis[i])return det;
    const minor=r.sub(r.mul(a[j],b[k]),r.mul(a[k],b[j]));
    return r.sum(det,r.scale(minor,scalar(axis[i])));
  },r.scalar(u.zero));
  const length=rationalColength(r,[...forms,polar]);
  if(length===undefined||length<m)return;
  out.milnor=length-m+1;
  // T¹ is coker(d(F,G)) over O/(F,G). Project to its first component.
  // The image has ideal (F,G,F_i); the kernel has ideal generated by
  // the terms v*h in (F,G,u*F_i+v*G_i) after eliminating u. Homogeneity
  // in (u,v) excludes all higher symmetric powers from this computation.
  const left=rationalColength(r,[...forms,...a]);
  if(left===undefined)return;
  const ext=r.fork(['u','v','x','y','z'],'lex'),U=ext.variable(0),V=ext.variable(1);
  const lift=(p:P)=>{
    const row:P=new Map();
    for(const t of p.values())ext.append(row,[0,0,...t.powers],t.value);
    return row;
  };
  const generators=[...forms.map(lift),...indices.map(i=>ext.sum(ext.mul(U,lift(a[i])),ext.mul(V,lift(b[i]))))];
  const kernel=forms.slice();
  for(const p of certifiedBasis(ext,generators).basis){
    if([...p.values()].some(t=>t.powers[0]||t.powers[1]!==1))continue;
    const h:P=new Map();
    for(const t of p.values())r.append(h,t.powers.slice(2),t.value);
    kernel.push(h);
  }
  const right=rationalColength(r,kernel);
  if(right!==undefined&&left+right<=out.milnor)out.tjurina=left+right;
}

export function smoothSpaceBranches(r:Ring,forms:P[],cone:P[],m:number,out:Classification){
  const start=transverse(r,cone,m);
  if(!start)return;
  const sheets=separate(r,forms,start,m);
  if(sheets)smooth(r,start.axis,sheets,out);
  try{localNumbers(r,forms,start.axis,m,out);}
  catch{ /* The branch and contact certificates are independent of the local lengths. */ }
  if(sheets)return true;
  const max=forms.reduce((d,f)=>Math.max(d,...[...f.values()].map(t=>t.powers.reduce((a,b)=>a+b,0))),1);
  return ramifiedBranches(r,start.axis,m,Math.floor(64/max),
    (e,sign)=>separate(r,forms,start,m,e,sign),out);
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
