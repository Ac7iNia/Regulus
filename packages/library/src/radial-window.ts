import type {Equation} from '@projective3d/contracts';
import {evaluateWorld,positiveControls,suggest,windowModel,type WindowPatch} from './bernstein-window.ts';
import {pullback} from './common-surface.ts';
import {fraction,gcd,type Rational as Q} from './polynomial.ts';
import {compare,difference,negate,one,zero} from './roots.ts';

type Model=ReturnType<typeof windowModel>;
type Work={left:number};
const axes=[0,1,2],limit=1n<<3900n;
function checked(n:bigint){
  if(n>=limit||n<=-limit)throw new Error('径向证明超出位长预算');
  return n;
}
function spend(w:Work,n:number){
  if((w.left-=n)<0)throw new Error('径向证明超出细分预算');
}
const lcm=(a:bigint,b:bigint)=>checked(a/gcd(a,b)*b);
const abs=(a:bigint)=>a<0n?-a:a;

// A singular critical point need not be a simple zero of any iterated
// Laplacian. Propose the translation cancelling the next-to-leading
// coefficient in each coordinate, taking independent slices first.
// A proposal alone proves neither a critical point nor its multiplicity.
function sliceCenter(m:Model,box:WindowPatch['box'],w:Work){
  const center=axes.map(()=>zero),pending=new Set(axes);
  let rows=m.rows;
  while(pending.size){
    spend(w,16*rows.length);
    const i=axes.find(i=>pending.has(i)&&m.degrees[i]>=2&&rows.every(({powers:p})=>
      p[i]+1<m.degrees[i]||p[i]+p[3]===m.degree));
    if(i===undefined)return;
    const d=m.degrees[i];
    const coefficient=(k:number)=>rows.reduce((a,t)=>t.powers[i]===k?a+t.n:a,0n);
    const a=coefficient(d);
    if(!a)return;
    const q=fraction(-coefficient(d-1),BigInt(d)*a);
    if(compare(q,box[i][0])<0n||compare(q,box[i][1])>0n)return;
    center[i]=q;
    pending.delete(i);
    if(!pending.size)break;
    // Substituting a known slice can annihilate an entire cross term,
    // e.g. xy(z-c) at z=c. Combine like powers before testing dependence.
    const next=new Map<string,Model['rows'][number]>();
    for(const {powers:p,n} of rows){
      const k=p[i],powers=p.with(i,0).with(3,p[3]+k),key=powers.join();
      const value=checked(n*q[0]**BigInt(k)*q[1]**BigInt(d-k));
      next.set(key,{powers,n:checked((next.get(key)?.n??0n)+value)});
    }
    rows=[...next.values()].filter(t=>t.n);
  }
  return center;
}

// With an order 2k minimum the ordinary Hessian can vanish. The
// (k-1)-fold Laplacian may have a simple critical point there. It only
// proposes a center: the entire original equation is checked below.
function laplace(model:Model){
  const rows=new Map<string,Model['rows'][number]>();
  for(const {powers,n} of model.rows)for(const i of axes)if(powers[i]>=2){
    const p=powers.slice(),d=p[i];
    p[i]-=2;
    const key=p.join();
    rows.set(key,{powers:p,n:checked((rows.get(key)?.n??0n)+n*BigInt(d*(d-1)))});
  }
  return {...model,degree:model.degree-2,rows:[...rows.values()].filter(row=>row.n)};
}

// Controls of (a(1-u)+bu)^k elevated to degree d. Before dividing by
// C(d,j), entry j is [X^j](a+bX)^k (1+X)^(d-k). Keep a common integer
// multiplier over the entire axis, so signs survive exact subdivision.
function basis(d:number,a:bigint,b:bigint,w:Work){
  const choose=[1n];
  for(let i=1;i<=d;i++)choose.push(choose[i-1]*BigInt(d-i+1)/BigInt(i));
  const den=choose.reduce(lcm,1n),cache=new Map<number,bigint[]>();
  function row(k:number){
    const hit=cache.get(k);
    if(hit)return hit;
    spend(w,(d+1)**2);
    const values=Array<bigint>(d+1).fill(0n);
    values[0]=1n;
    for(let i=0;i<d;i++){
      const x=i<k?a:1n,y=i<k?b:1n;
      for(let j=i+1;j>=0;j--)values[j]=checked(values[j]*x+(j?values[j-1]*y:0n));
    }
    const out=values.map((v,i)=>checked(v*(den/choose[i])));
    cache.set(k,out);
    return out;
  }
  return {row,den};
}

// Suppose the lowest pure powers have different orders k_i. A common
// leading form then vanishes in at least one axial direction. Set
// u_i = |x_i-c_i|/R_i <= 1. If S = sum p_i/k_i >= 1, weighted AM-GM
// gives u^p <= sum (p_i/k_i)/S * u_i^k_i. Charge only adverse terms
// of the radial derivative and round each integer charge upwards.
function weighted(terms:Model['rows'],leading:Model['rows'],patch:WindowPatch,
  box:bigint[][],powers:bigint[],level:bigint,w:Work){
  spend(w,32*terms.length);
  const d=powers.length-1,k=leading.map((t,i)=>BigInt(t.powers[i]));
  const radius=box.map(([a,b])=>abs(a)>abs(b)?abs(a):abs(b));
  const product=k.reduce((a,b)=>a*b),weight=k.map(h=>product/h);
  const scale=(p:readonly number[],n:bigint)=>axes.reduce((a,i)=>
    checked(a*radius[i]**BigInt(p[i])),checked(abs(n)*powers[p[3]]));
  function orientation({powers:p,n}:Model['rows'][number]){
    let s=n>0n?1:-1;
    for(const i of axes)if(p[i]%2)s*=patch.inward[i];
    return s;
  }
  const sign=patch.sign=orientation(leading[0]);
  if(!sign||leading.some(t=>orientation(t)!==sign))return;
  const margin=leading.map(({powers:p,n},i)=>checked(k[i]*scale(p,n)));
  for(const t of terms){
    if(orientation(t)===sign)continue;
    const p=t.powers,a=weight.map((v,i)=>v*BigInt(p[i])),s=a.reduce((x,y)=>x+y);
    if(s<product)return;
    const cost=checked(scale(p,t.n)*BigInt(d-p[3]));
    for(const i of axes){
      margin[i]-=(cost*a[i]+s-1n)/s;
      if(margin[i]<=0n)return;
    }
  }
  // Integrate the positive radial bound from the center to each
  // non-anchored face. Every allowed ray ends on at least one such face.
  if(level*BigInt(sign)>0n)return [];
  const target=checked(abs(level)*powers[d]);
  for(const i of axes)for(const x of box[i])if(x&&
    checked(margin[i]*abs(x)**k[i])<=checked(target*k[i]*radius[i]**k[i]))return;
  return [patch];
}

// Write s*F(c+tv) = L + sum_{j>=k} H_j(v)t^j, with k even. For
// each non-anchored box face v prove sum j H_j(v)t^(j-k) > max(0,-kL)
// on its complete product with [0,1]. Thus every admissible ray grows
// strictly and reaches a strictly positive endpoint at t=1. This proves
// a unique crossing, a single contact, or emptiness according to L.
function prove(m:Model,patch:WindowPatch,w:Work,unequalOnly:boolean){
  const {degree:d,degrees}=m;
  const terms=m.rows.filter(t=>t.n&&t.powers[3]<d);
  const k=Math.min(...terms.map(t=>d-t.powers[3]));
  if(!Number.isFinite(k)||k<2)return;
  const leading=axes.flatMap(i=>terms.filter(t=>t.powers[i]+t.powers[3]===d)
    .sort((a,b)=>a.powers[i]-b.powers[i]).slice(0,1));
  if(leading.length!==3)return;
  if(unequalOnly&&leading.every((t,i)=>t.powers[i]===leading[0].powers[0]))return;
  const constant=m.rows.reduce((s,t)=>s+(t.powers[3]===d?t.n:0n),0n);
  if(compare(fraction(constant,m.den),patch.level))return;
  const spans=patch.box.map((row,i)=>row.map(x=>difference(x,patch.center[i])));
  const den=spans.flat().reduce((s,x)=>lcm(s,x[1]),1n);
  const box=spans.map(row=>row.map(([n,h])=>checked(n*(den/h))));
  const powers=[1n];
  for(let j=1;j<=d;j++)powers.push(checked(powers[j-1]*den));
  if(leading.some((t,i)=>t.powers[i]!==k)||k%2)return weighted(terms,leading,patch,box,powers,constant,w);
  const sign=patch.sign=leading[0].n>0n?1:-1;
  const level=constant*BigInt(sign);
  const space=axes.map(i=>basis(degrees[i],box[i][0],box[i][1],w));
  const time=basis(d-k,0n,1n,w);
  for(const i of axes){
    const a=(i+1)%3,b=(i+2)%3,dims=[degrees[a],degrees[b],d-k];
    const size=dims.reduce((s,u)=>s*(u+1),1);
    const shift=level<0n?checked(level*BigInt(k)*powers[d]*space[a].den*space[b].den*time.den):0n;
    for(const face of box[i])if(face){
      spend(w,size*(1+terms.length));
      const data=Array<bigint>(size).fill(shift);
      for(const {powers:p,n} of terms){
        const j=d-p[3];
        const c=checked(n*BigInt(j*sign)*powers[p[3]]*face**BigInt(p[i]));
        const x=space[a].row(p[a]),y=space[b].row(p[b]),t=time.row(j-k);
        let l=0;
        for(const u of t)for(const v of y){
          const h=checked(c*u*v);
          for(const z of x){data[l]=checked(data[l]+h*z);l++;}
        }
      }
      if(!positiveControls(data,dims,w))return;
    }
  }
  return level>0n?[]:[patch];
}

export function radialWindow(e:Equation,model:Model,r:Q,unequalOnly=false):WindowPatch[]|undefined{
  if(e.degree>12||model.rows.length>96)return;
  const w={left:160000},box=axes.map(():[Q,Q]=>[negate(r),r]);
  const origin=axes.map(()=>zero);
  function attempt(center:Q[]){
    const {gradient,value,den}=evaluateWorld(model,center);
    if(gradient.some(Boolean))return;
    const inward=box.map(([a,b],i)=>!compare(center[i],a)?1:!compare(center[i],b)?-1:0);
    const rows=axes.map(i=>[...axes.map(j=>i===j?one:zero),center[i]]);
    const shifted=center.some(x=>x[0])?windowModel(pullback(e,[...rows,[zero,zero,zero,one]],w)):model;
    return prove(shifted,{center,level:fraction(value,den),box,inward,sign:1},w,unequalOnly);
  }
  if(model.degrees.some(d=>d>2)&&model.rows.some(t=>t.powers[3]===model.degree-1)){
    const proposal=sliceCenter(model,box,w);
    const part=proposal&&attempt(proposal);
    if(part)return part;
  }
  for(let m=model;m.degree>=2&&m.rows.length;m=laplace(m)){
    spend(w,80*m.rows.length);
    // A very small level can make every other integer coefficient
    // overflow binary64. A missing linear layer needs no Newton step.
    const center=m.rows.some(t=>t.powers[3]===m.degree-1)?suggest(m,box,origin,axes,true):origin;
    const part=center&&attempt(center);
    if(part)return part;
  }
}
