import type {Equation} from '@projective3d/contracts';
import {coefficient,numeric,plus,times,type Rational} from './polynomial.ts';
import {compare,decompose,divide,encode,midpoint,negate,valueAt,zero,type Poly} from './roots.ts';
import {surfaceGradient} from './surface-gradient.ts';
import {shiftAxis} from './surface-layer-field.ts';

type V=[number,number,number];
const number=(q:Rational)=>numeric(encode(q));

// P(u,v)=Q(z). Translate P over Q and establish a positive lower bound
// for each homogeneous part independently. Mixed terms need not be
// even or positive: |u|^i |v|^j <= (i |u|^d + j |v|^d)/d, d=i+j.
// This proves strict radial monotonicity without assuming homogeneity.
function sections(e:Equation,k:number,r:number){
  const u=(k+1)%3,v=(k+2)%3,center:V=[0,0,0];
  if(!e.terms.some(t=>t.powers[k]>=2)||e.terms.some(t=>t.powers[k]&&(t.powers[u]||t.powers[v])))return;
  for(const axis of [u,v]){
    const d=Math.max(...e.terms.map(t=>t.powers[axis]));
    if(d<4||d%2)return;
    const lead=e.terms.find(t=>t.powers[axis]===d&&t.powers[3]===e.degree-d);
    if(!lead)return;
    const next=e.terms.find(t=>t.powers[axis]===d-1&&t.powers[3]===e.degree-d+1);
    if(!next)continue;
    const q=divide(coefficient(next.coefficient),times([-BigInt(d),1n],coefficient(lead.coefficient)));
    center[axis]=number(q);
    if(!(Math.abs(center[axis])<r))return;
    e=shiftAxis(e,axis,q);
  }
  const terms=e.terms.filter(t=>t.powers[u]||t.powers[v]);
  const first=terms.find(t=>t.powers[u]&&!t.powers[v]);
  if(!first)return;
  const sign=Math.sign(numeric(first.coefficient));
  const p:Poly=[];
  const form=[],min=Math.min(...terms.map(t=>t.powers[u]+t.powers[v]));
  if(min<4||min%2)return;
  const bounds=[u,v].map(()=>Array<Rational>(e.degree+1).fill(zero));
  const budget=new Float64Array(e.degree+1);
  for(const {powers:a,coefficient:c} of e.terms){
    if(!a[u]&&!a[v]){
      while(p.length<=a[k])p.push(zero);
      p[a[k]]=sign>0?negate(coefficient(c)):coefficient(c);
      continue;
    }
    const d=a[u]+a[v],x=sign*numeric(c);
    if(d%2||!x||!Number.isFinite(x))return;
    form.push({u:a[u],v:a[v],d,x});
    budget[d]+=Math.abs(x);
    const q=coefficient(c),mag=q[0]<0n?negate(q):q;
    if(!a[v]&&x>0)bounds[0][d]=plus(bounds[0][d],mag);
    else if(!a[u]&&x>0)bounds[1][d]=plus(bounds[1][d],mag);
    else if(x<0||a[u]%2||a[v]%2){
      bounds[0][d]=plus(bounds[0][d],times(mag,[-BigInt(a[u]),BigInt(d)]));
      bounds[1][d]=plus(bounds[1][d],times(mag,[-BigInt(a[v]),BigInt(d)]));
    }
  }
  const upper=p.reduce((s,t,i)=>s+Math.abs(number(t))*r**i,0);
  for(const [j,row] of bounds.entries()){
    if(row.some(q=>q[0]<0n))return;
    const b=row.map(number);
    const span=r-Math.abs(center[j?v:u]);
    if(!(b[min]>1e-10*budget[min])||b.some((x,d)=>x<0||x>0&&x<=1e-10*budget[d])||
      !(b.reduce((s,x,i)=>s+x*span**i,0)>upper*(1+1e-9)))return;
  }
  const {roots}=decompose(p);
  if(!roots.length||roots.some(q=>q.multiplicity%2||q.multiplicity>=min))return;
  // Evaluate Q in factored form near a pinch. Direct subtraction of
  // expanded coefficients loses the entire middle component.
  const sites=roots.map(({interval,multiplicity})=>({z:number(midpoint(...interval)),m:multiplicity}));
  if(sites.some((a,i)=>!Number.isFinite(a.z)||Math.abs(Math.abs(a.z)-r)<r*1e-10||
    i&&a.z-sites[i-1].z<r*1e-10))return;
  const interior=sites.filter(a=>Math.abs(a.z)<r);
  if(!interior.length)return;
  const allReal=sites.reduce((s,a)=>s+a.m,0)===p.length-1;
  if(!allReal&&roots.some(({interval:[lo,hi]})=>compare(lo,hi)))return;
  const leading=number(p.at(-1)!);
  if(!(leading>0))return;
  const derivative=allReal?[]:p.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
  function level(z:number){
    if(!allReal){
      // A strictly positive factor can be arbitrarily close to zero.
      // Evaluate Q and Q' at the exact binary64 row before rounding.
      let scale=1n;
      while(!Number.isInteger(z)){z*=2**32;scale<<=32n;}
      const t:Rational=[BigInt(z),scale];
      return {f:number(valueAt(p,t)),d:number(valueAt(derivative,t))};
    }
    let f=leading,d=0;
    for(const site of sites)for(let i=0;i<site.m;i++){
      d=d*(z-site.z)+f;f*=z-site.z;
    }
    return {f,d};
  }
  return {u,v,center,form,field:surfaceGradient({degree:e.degree,terms}),sign,min,level,
    cuts:[{z:-r,m:0},...interior,{z:r,m:0}]};
}

// In each open interval use four radial charts. Their shared rays
// |u|=|v| have a single vertex per row. At each pinch use one apex
// per punctured component: the axial normal limits have opposite signs.
export function tipSections(e:Equation,r:number,n:number){
  if(e.frame||e.degree<4||e.degree>12||e.terms.length>128||e.terms.some(t=>t.coefficient.length>192)||
    !(r>0&&Number.isFinite(r)&&Number.isInteger(n)&&n>=8&&n<=96))return;
  let model;
  for(let k=0;k<3&&!model;k++)model=sections(e,k,r);
  if(!model)return;
  const {u,v,center,form,field,sign,min,level,cuts}=model,k=3-u-v;
  const columns=Math.max(32,2*n);
  const steps=cuts.slice(1).map((q,i)=>Math.max(12,Math.ceil(2*n*(q.z-cuts[i].z)/r)));
  if(48*(columns+1)*steps.reduce((s,t)=>s+t+1,0)>3_000_000)return;
  const vertices:number[]=[],normals:number[]=[],indices:number[]=[];
  const coefs=new Float64Array(e.degree+1),g:V=[0,0,0],p:V=[0,0,0];
  for(let j=0;j<steps.length;j++){
    const lo=cuts[j],hi=cuts[j+1],count=steps[j];
    const apex:number[]=[],seam=new Map<number,number>();
    const rows=[];
    for(let i=0;i<=count;i++){
      const t=i/count,a=t**(lo.m?min/lo.m:1),b=(1-t)**(hi.m?min/hi.m:1);
      const z=!i?lo.z:i===count?hi.z:lo.z+(hi.z-lo.z)*a/(a+b);
      if(!Number.isFinite(z))return;
      rows.push({z,...level(z)});
    }
    for(const axis of [u,v])for(const side of [-1,1]){
      const other=axis===u?v:u,forward=side*sign*(axis===u?1:-1)>0;
      let last:number[]=[];
      for(let i=0;i<=count;i++){
        const {z,f,d}=rows[i],row:number[]=[];
        const tip=!i&&lo.m||i===count&&hi.m;
        if(tip&&apex[i]===undefined){
          const q:V=[...center],normal:V=[0,0,0];
          q[k]=z;normal[k]=i?sign:-sign;
          apex[i]=vertices.length/3;vertices.push(...q);normals.push(...normal);
        }
        if(!tip&&!(f>0&&Number.isFinite(f)))return;
        for(let l=0;l<=columns;l++){
          if(tip){row.push(apex[i]);continue;}
          const x=2*l/columns-1;
          p[axis]=side;p[other]=x;
          const key=4*i+Number(p[u]>0)+2*Number(p[v]>0);
          if(Math.abs(x)===1&&seam.has(key)){row.push(seam.get(key)!);continue;}
          coefs.fill(0);
          for(const term of form)coefs[term.d]+=term.x*p[u]**term.u*p[v]**term.v;
          let low=0,high=(f/coefs[min])**(1/min);
          for(let it=0;it<54;it++){
            const s=(low+high)/2;
            let value=0;
            for(let h=e.degree;h>=0;h--)value=value*s+coefs[h];
            if(value<f)low=s;else high=s;
          }
          p[axis]*=high;p[other]*=high;p[k]=z;
          const error=sign*field.evaluate(...p,g,true)-f;
          g[k]=-sign*d;
          const length=Math.hypot(...g);
          if(!(Math.abs(error)<1e-10*f&&length>0&&Number.isFinite(length)&&
            high>256*Number.EPSILON*r*columns&&p.every((x,j)=>Math.abs(x+center[j])<=r)))return;
          const id=vertices.length/3;
          if(Math.abs(x)===1)seam.set(key,id);
          row.push(id);
          for(let j=0;j<3;j++){vertices.push(center[j]+p[j]);normals.push(g[j]/length);}
        }
        if(i){
          if(!(vertices[3*row[0]+k]>vertices[3*last[0]+k]))return;
          for(let l=1;l<=columns;l++){
            const a=last[l-1],b=last[l],c=row[l],d=row[l-1];
            if(a!==b){if(forward)indices.push(a,b,c);else indices.push(a,c,b);}
            if(c!==d){if(forward)indices.push(a,c,d);else indices.push(a,d,c);}
          }
        }
        last=row;
      }
    }
  }
  return {vertices,indices,normals};
}
