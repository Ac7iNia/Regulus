import type {DisplayMap,DisplayVector3} from '@projective3d/contracts';
import {insideClips} from '@projective3d/contracts';
import type {RayFilter} from './quadric.ts';
import {integers} from './publicationPlanes.ts';
import {approximate,crossings} from './publicationQuadricRoots.ts';
import {pickRayRoots} from './pickRayIsolation.ts';
import {missingRaySource,rayIntegers,rayResidual} from './rational-ray.ts';

// Keep the low parts while expanding a sparse expression along a ray.
// Otherwise e.g. x^8 - 4 x^6 + 6 x^4 - 4 x^2 + 1 can acquire a wrong
// sign near x = 1, deleting or splitting a visible stationary contact.
function sumError(a:number,b:number,sum:number){
  const t=sum-a;
  return (a-(sum-t))+(b-t);
}
function high(a:number){
  const x=134217729*a; // 2^27 + 1, Dekker splitting for binary64.
  return Number.isFinite(x)?x-(x-a):a;
}
function productError(a:number,b:number,product:number,bh:number){
  const ah=high(a),al=a-ah,bl=b-bh;
  return ((ah*bh-product)+ah*bl+al*bh)+al*bl;
}

// Numerical display picking only. Partition the clipped ray at the
// derivative roots. Include stationary contacts as well as sign changes.
export function roots(a:number[],lo:number,hi:number):number[]{
  while(a.length&&a[a.length-1]===0)a.pop();
  if(a.length<2)return [];
  for(let i=0;i<a.length;i++)if(!Number.isFinite(a[i]))return [];
  const cubic=a.length===4;
  const evaluate=(t:number)=>{
    if(cubic)return ((a[3]*t+a[2])*t+a[1])*t+a[0];
    let y=0;
    for(let i=a.length-1;i>=0;i--)y=y*t+a[i];
    return y;
  };
  if(a.length===2){
    const t=-a[0]/a[1];
    return t>=lo&&t<=hi?[t]:[];
  }
  // A stationary contact at the shifted origin is easy to miss. Even
  // one ulp of error in a derivative cut gives t² a nonzero relative sign.
  if(a[0]===0){
    const rest=roots(a.slice(a.findIndex(c=>c!==0)),lo,hi);
    if(lo<=0&&hi>=0){
      const index=rest.findIndex(t=>t>=0);
      rest.splice(index<0?rest.length:index,0,0);
    }
    return rest;
  }
  if(a.length===3){
    // Resolve close layers before the stationary-value tolerance used
    // for longer coefficient lists. Do not subtract nearly equal roots.
    let [c,b,q]=a;
    const scale=Math.max(Math.abs(c),Math.abs(b),Math.abs(q));
    if(scale>1e150||scale<1e-150){c/=scale;b/=scale;q/=scale;}
    const disc=b*b-4*q*c;
    const error=2*Number.EPSILON*(b*b+Math.abs(4*q*c));
    if(Math.abs(disc)<=error+8*Number.MIN_VALUE){
      // Decide the sign on the unscaled line coefficients. A one-ulp
      // perturbation can separate two real layers or remove both.
      const [constant,linear,square]=integers(a);
      const {roots,v}=crossings([square,0n,0n,constant,0n,0n,linear,0n,0n,0n],[0,0,0],[1,0,0]);
      return roots.map((r,i)=>approximate(r,v,i).t).filter(t=>t>=lo&&t<=hi);
    }
    if(disc<0)return [];
    const k=-.5*(b+(b<0?-1:1)*Math.sqrt(disc));
    const s=k/q,t=c/k;
    return (s<t?[s,t]:[t,s]).filter(x=>x>=lo&&x<=hi);
  }
  const derivative=cubic?[a[1],a[2]*2,a[3]*3]:a.slice(1).map((c,i)=>c*(i+1));
  const cuts=[lo];
  for(const t of roots(derivative,lo,hi))if(t>lo&&t<hi)cuts.push(t);
  cuts.push(hi);
  const sign=(t:number)=>{
    let scale=0;
    for(let i=a.length-1;i>=0;i--)scale=scale*Math.abs(t)+Math.abs(a[i]);
    const y=evaluate(t);
    return Math.abs(y)<=(a.length+1)*Number.EPSILON*scale?0:Math.sign(y);
  };
  const hits:number[]=[];
  let left=sign(cuts[0]);
  for(let i=0;i<cuts.length;i++){
    let l=cuts[i],r=cuts[i+1];
    const y=left;
    if(!y)hits.push(l);
    if(r===undefined)break;
    left=sign(r);
    if(y*left>=0)continue;
    for(let k=0;k<56;k++){
      const m=(l+r)/2;
      if(m===l||m===r)break;
      const side=Math.sign(evaluate(m));
      if(side===0){l=r=m;break;}
      if(y===side)l=m;else r=m;
    }
    hits.push((l+r)/2);
  }
  return hits;
}

// A dense oblique cubic has at most four columns. Keep its active rows
// in scalars, with the same descending compensated convolution as expand.
// Rays with an identically zero base or direction component use the
// original power-shift code below, including vanishing factors.
function expandCubic(terms:NonNullable<DisplayMap['polynomial']>,base:number[],d:DisplayVector3){
  const baseHigh=[high(base[0]),high(base[1]),high(base[2])],dirHigh=[high(d[0]),high(d[1]),high(d[2])];
  let p0=0,p1=0,p2=0,p3=0,r0=0,r1=0,r2=0,r3=0;
  for(const {powers,c} of terms){
    const xy=powers[0]+powers[1],degree=xy+powers[2];
    let a0=c,a1=0,a2=0,a3=0,e0=0,e1=0,e2=0,e3=0;
    for(let j=0;j<degree;j++){
      const k=j<powers[0]?0:j<xy?1:2;
      const x=base[k],v=d[k],xh=baseHigh[k],vh=dirHigh[k];
      if(j===2){
        const u=a3*x,w=a2*v,s=u+w;
        e3=e3*x+e2*v+productError(a3,x,u,xh)+productError(a2,v,w,vh)+sumError(u,w,s);
        a3=s;
      }
      if(j>=1){
        const u=a2*x,w=a1*v,s=u+w;
        e2=e2*x+e1*v+productError(a2,x,u,xh)+productError(a1,v,w,vh)+sumError(u,w,s);
        a2=s;
      }
      const u=a1*x,w=a0*v,s=u+w;
      e1=e1*x+e0*v+productError(a1,x,u,xh)+productError(a0,v,w,vh)+sumError(u,w,s);
      a1=s;
      const t=a0*x;
      e0=e0*x+productError(a0,x,t,xh);
      a0=t;
    }
    r0=r0+e0+sumError(p0,a0,p0+a0);p0+=a0;
    if(degree>=1){r1=r1+e1+sumError(p1,a1,p1+a1);p1+=a1;}
    if(degree>=2){r2=r2+e2+sumError(p2,a2,p2+a2);p2+=a2;}
    if(degree>=3){r3=r3+e3+sumError(p3,a3,p3+a3);p3+=a3;}
  }
  return [p0+r0,p1+r1,p2+r2,p3+r3];
}

// Coefficients of F(base + t d), in ascending powers of t. Reuse the
// scratch rows for each monomial and track only their active degree.
function expand(polynomial:NonNullable<DisplayMap['polynomial']>,base:number[],d:DisplayVector3){
  const baseHigh=base.map(high),dirHigh=d.map(high);
  const poly:number[]=[],correction:number[]=[],term:number[]=[],low:number[]=[];
  terms:for(const {powers,c} of polynomial){
    term[0]=c;low[0]=0;
    let power=0,degree=0;
    for(let k=0;k<3;k++){
      if(!powers[k])continue;
      const x=base[k],v=d[k];
      // Axis-aligned views often reduce a whole factor to a scalar or
      // a single power of t. Do not convolve a row of zeros.
      if(!x||!v){
        const factor=x||v;
        if(!factor)continue terms;
        if(!x)power+=powers[k];
        const count=factor===1?0:factor===-1?powers[k]%2:powers[k];
        const fh=x?baseHigh[k]:dirHigh[k];
        for(let j=0;j<count;j++)for(let i=0;i<=degree;i++){
          const a=term[i];
          term[i]*=factor;
          low[i]=low[i]*factor+productError(a,factor,term[i],fh);
        }
        continue;
      }
      const xh=baseHigh[k],vh=dirHigh[k];
      for(let j=0;j<powers[k];j++){
        term[++degree]=0;
        low[degree]=0;
        for(let i=degree;i>0;i--){
          const a=term[i],b=term[i-1],u=a*x,w=b*v;
          term[i]=u+w;
          low[i]=low[i]*x+low[i-1]*v+productError(a,x,u,xh)+productError(b,v,w,vh)+sumError(u,w,term[i]);
        }
        const a=term[0];
        term[0]=a*x;
        low[0]=low[0]*x+productError(a,x,term[0],xh);
      }
    }
    for(let i=0;i<=degree;i++){
      const j=power+i,a=poly[j]??0;
      poly[j]=a+term[i];
      correction[j]=(correction[j]??0)+low[i]+sumError(a,term[i],poly[j]);
    }
  }
  for(let i=0;i<poly.length;i++)poly[i]=(poly[i]??0)+(correction[i]??0);
  return poly;
}

// Every monomial must vanish to order at least two on the generator.
// This is a sufficient test on the immutable display coefficients.
type Terms=NonNullable<DisplayMap['polynomial']>;
const generators=new WeakMap<Terms,readonly number[]>();
export function cubicGenerators(terms:Terms){
  let axes=generators.get(terms);
  if(!axes){
    axes=terms.some(t=>t.c&&t.powers[0]+t.powers[1]+t.powers[2]===3)&&
      terms.every(t=>t.powers[0]+t.powers[1]+t.powers[2]<=3)?
      [0,1,2].filter(i=>terms.every(t=>!t.c||t.powers[i]+t.powers[(i+1)%3]>=2)):[];
    generators.set(terms,axes);
  }
  return axes;
}

export function polynomialRayHit(m:Pick<DisplayMap,'polynomial'|'cut'|'clip'|'rayLayers'>,o:DisplayVector3,d:DisplayVector3,
  radius:number,accept?:RayFilter,positionOnly?:(p:DisplayVector3)=>void,isolate=false){
  if(!m.polynomial||!Number.isFinite(radius))return;
  let lo=0,hi=Infinity;
  for(let k=0;k<3;k++){
    let a=-radius,b=radius;
    if(m.cut?.axis===k){
      if(m.cut.side>0)a=Math.max(a,m.cut.offset);else b=Math.min(b,m.cut.offset);
    }
    if(a>b)return;
    if(!d[k]){if(o[k]<a||o[k]>b)return;continue;}
    const l=(a-o[k])/d[k],h=(b-o[k])/d[k];
    lo=Math.max(lo,Math.min(l,h));hi=Math.min(hi,Math.max(l,h));
  }
  if(lo>=hi||!Number.isFinite(hi))return;
  // Expand about the closest point to the origin of the display chart.
  // At a repeated shell the expanded high power can lose the entire
  // radius, even with compensated products. Use the same centered form
  // as the worker and retain both crossings of each distinct level.
  const layers=m.rayLayers,terms=layers?.terms??m.polynomial;
  const supplied=!layers&&m.polynomial.some(t=>t?.rational!==undefined);
  const exact=supplied?rayIntegers(m.polynomial):undefined;
  if(supplied&&!exact)return;
  // A legacy field with a lost low word cannot certify cancellation
  // of an entire translated power from the rounded coefficients.
  if(!layers&&!exact&&missingRaySource(terms))return;
  const origin=layers?o.map((x,k)=>x-layers.center[k]):o;
  let shift=Math.min(hi,Math.max(lo,-(origin[0]*d[0]+origin[1]*d[1]+origin[2]*d[2])/(d[0]**2+d[1]**2+d[2]**2)));
  if(exact){
    // The shift is only an origin for the ray parameter. Prefer an
    // interior dyadic grid point so a closest-point division does not
    // spend two mantissas of denominator bits per degree. The ray and
    // its clipping interval are unchanged.
    const grid=2**(Math.floor(Math.log2(hi-lo))-1);
    const centre=Math.min(Math.floor(hi/grid),Math.max(Math.ceil(lo/grid),Math.round(shift/grid)))*grid;
    if(centre>=lo&&centre<=hi)shift=centre;
  }
  // At a double generator the stationary value is quadratic in the
  // distance from the ray to that axis. Expand around the closest point
  // to it, before rounding the coefficients obscures a pair of roots.
  let axis=-1;
  if(!exact&&!layers&&!isolate){
    let distance=Infinity;
    for(const i of cubicGenerators(terms)){
      const j=(i+1)%3;
      const t=-(o[i]*d[i]+o[j]*d[j])/(d[i]**2+d[j]**2);
      if(!(lo<=t&&t<=hi))continue;
      const gap=(o[i]+t*d[i])**2+(o[j]+t*d[j])**2;
      if(gap<distance){distance=gap;shift=t;axis=i;}
    }
  }
  const base=[origin[0]+shift*d[0],origin[1]+shift*d[1],origin[2]+shift*d[2]];
  // If the ray actually intersects the generator, t need not be
  // representable. Never turn its rounding residue into two roots.
  if(axis>=0){
    const i=axis,j=(i+1)%3;
    if((base[i]||base[j])&&o[i]*d[j]===o[j]*d[i]){
      const [x,y,u,v]=integers([o[i],o[j],d[i],d[j]]);
      if(x*v===y*u)base[i]=base[j]=0;
    }
  }
  const cubic=terms.every(({powers:[x,y,z]})=>Number.isInteger(x)&&x>=0&&Number.isInteger(y)&&y>=0&&
    Number.isInteger(z)&&z>=0&&x+y+z<=3);
  const poly=exact?[]:cubic&&base[0]&&base[1]&&base[2]&&d[0]&&d[1]&&d[2]?
    expandCubic(terms,base,d):expand(terms,base,d);
  // A small stationary value cannot decide whether a pointer hit a
  // tangency, two close sheets, or neither. Keep unresolved rays out
  // of the mesh matching pass, including all their other candidates.
  const strict=isolate&&terms.some(({powers:p})=>p[0]+p[1]+p[2]>2);
  let unresolved=false;
  const crossings=layers?.levels.flatMap(({value,orientation})=>{
    if(strict){
      const row=pickRayRoots(terms,origin,d,shift,lo-shift,hi-shift,value);
      if(!row)unresolved=true;
      return (row??[]).map(t=>({t,orientation}));
    }
    const local=poly.slice();
    local[0]=(local[0]??0)-value;
    return roots(local,lo-shift,hi-shift).map(t=>({t,orientation}));
  }).sort((a,b)=>a.t-b.t);
  const contacts:boolean[]=[];
  const hits=crossings?crossings.map(c=>c.t):exact||strict?
    pickRayRoots(terms,origin,d,shift,lo-shift,hi-shift,0,exact&&{coefficients:exact.coefficients,error:exact.error,contacts}):roots(poly,lo-shift,hi-shift);
  if(!hits||unresolved)return;
  for(let index=0;index<hits.length;index++){
    const t=hits[index];
    const local:[number,number,number]=[base[0]+d[0]*t,base[1]+d[1]*t,base[2]+d[2]*t];
    const p=layers?local.map((x,k)=>x+layers.center[k]) as [number,number,number]:local;
    const slack=32*Number.EPSILON*Math.max(1,Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]));
    if(!Number.isFinite(slack)||!insideClips(p,m.clip,slack))continue;
    // When the camera is very distant the clipped parameter can lose
    // the difference between two planes. Recheck the actual world point.
    if(Math.max(Math.abs(p[0]),Math.abs(p[1]),Math.abs(p[2]))>radius+slack||
      m.cut&&m.cut.side*(p[m.cut.axis]-m.cut.offset)< -slack)continue;
    if(exact){
      const check=rayResidual(terms,exact,p,d);
      if(!check)continue;
      if(positionOnly){positionOnly(p);continue;}
      const gap=Math.min(t-(hits[index-1]??-Infinity),(hits[index+1]??Infinity)-t);
      // The nearest binary64 point on a multiple branch may have a
      // nonzero numerical derivative. Do not turn it into a crossing.
      if(!accept||(contacts[index]&&check.sign?accept(p,0,[0,0,0],gap):accept(p,check.sign,check.normal,gap)))return p;
      continue;
    }
    // Visibility queries need every retained hit, including stationary
    // contacts. Only the evaluation of its differential is optional.
    if(positionOnly){positionOnly(p);continue;}
    if(!accept)return p;
    // Distances to adjacent candidates only bound a display continuation.
    // They give neither root multiplicity nor a persistent branch number.
    const separation=Math.min(t-(hits[index-1]??-Infinity),(hits[index+1]??Infinity)-t);
    let derivative=0,scale=0;
    for(let i=poly.length-1;i>0;i--){
      derivative=derivative*t+i*poly[i];
      scale=scale*Math.abs(t)+i*Math.abs(poly[i]);
    }
    const n:[number,number,number]=[0,0,0];
    let gradientScale=0;
    const orientation=crossings?.[index].orientation??1;
    // Every derivative monomial of a cubic has total degree at most two.
    // Retain the term, axis and product orders used by the general loop.
    if(cubic){
      const x=[1,local[0],local[0]**2],y=[1,local[1],local[1]**2],z=[1,local[2],local[2]**2];
      for(const {powers,c} of terms){
        const i=powers[0],j=powers[1],k=powers[2],q=orientation*c;
        if(i){
          const term=q*i*x[i-1]*y[j]*z[k];
          n[0]+=term;gradientScale+=Math.abs(term);
        }
        if(j){
          const term=q*j*x[i]*y[j-1]*z[k];
          n[1]+=term;gradientScale+=Math.abs(term);
        }
        if(k){
          const term=q*k*x[i]*y[j]*z[k-1];
          n[2]+=term;gradientScale+=Math.abs(term);
        }
      }
    }else for(const {powers,c} of terms){
      for(let i=0;i<3;i++)if(powers[i]){
        let term=orientation*c*powers[i];
        for(let j=0;j<3;j++)term*=local[j]**(powers[j]-Number(i===j));
        n[i]+=term;gradientScale+=Math.abs(term);
      }
    }
    // A repeated component can have zero gradient at every point. Never
    // normalize its rounding residue into a spurious change of branch.
    if(Math.max(Math.abs(n[0]),Math.abs(n[1]),Math.abs(n[2]))<=128*Number.EPSILON*gradientScale){
      if(accept(p,0,[0,0,0],separation))return p;
    }else if(accept(p,Math.abs(derivative)<=128*Number.EPSILON*scale?0:orientation*Math.sign(derivative),n,separation))return p;
  }
}
