import type {Equation} from '@projective3d/contracts';
import {coefficient} from './polynomial.ts';
import {recordBox,type GridStats} from './adaptive-grid.ts';

type V=readonly number[];
type I=readonly [number,number];
type Term={c:I;p:V};
// Every arithmetic result in a bound is expanded by at least one binary64
// spacing, including subnormals. Never use exponentiation or transcendental
// functions for interval endpoints. Nonfinite bounds cannot pass inclusion.
const up=(x:number)=>x+(Math.abs(x)*Number.EPSILON+Number.MIN_VALUE);
const down=(x:number)=>-up(-x);
const abs=(x:I)=>Math.max(Math.abs(x[0]),Math.abs(x[1]));
const plus=(a:I,b:I):I=>[down(a[0]+b[0]),up(a[1]+b[1])];
const scale=(a:I,s:number):I=>s>=0?[down(s*a[0]),up(s*a[1])]:[down(s*a[1]),up(s*a[0])];
function times(a:I,b:I):I{
  const p=a[0]*b[0],q=a[1]*b[0],r=a[0]*b[1],s=a[1]*b[1];
  return [down(Math.min(p,q,r,s)),up(Math.max(p,q,r,s))];
}
function powers(box:I[],degree:number){
  return box.map(x=>{
    const row:I[]=[[1,1],x];
    for(let i=2;i<=degree;i++)row.push(times(row[i-1],x));
    // A repeated product on a straddling interval can manufacture a
    // large negative lower bound for an even power. Its true range
    // starts at zero, and the upper bound still rounds outwards.
    if(x[0]<=0&&x[1]>=0)for(let i=2;i<=degree;i+=2)row[i]=[0,row[i][1]];
    return row;
  });
}
function range(terms:Term[],table:I[][]){
  let result:I=[0,0];
  for(const {c,p} of terms){
    let term=c;
    for(let i=0;i<3;i++)if(p[i])term=times(term,table[i][p[i]]);
    result=plus(result,term);
  }
  return result;
}
function partial(terms:Term[],i:number){
  const out:Term[]=[];
  for(const t of terms)if(t.p[i]){
    const p=t.p.slice(),c=scale(t.c,p[i]--);
    out.push({p,c});
  }
  return out;
}
function compile(e:Equation){
  // Internal sparse probes can use more powers without raising the
  // previous term/exponent work limit or changing public input syntax.
  if(e.frame||e.degree>64||e.terms.length>128||e.degree*e.terms.length>12*128)return;
  const terms:Term[]=[];
  for(const {powers:p,coefficient:s} of e.terms){
    const [a,b]=coefficient(s).map(Number);
    if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||b<=0)return;
    terms.push({c:[down(a/b),up(a/b)],p});
  }
  const first=[0,1,2].map(i=>partial(terms,i));
  const second=first.map((d,i)=>first.slice(i).map((_,j)=>partial(d,i+j)));
  return {terms,first,second};
}

type Compiled=NonNullable<ReturnType<typeof compile>>;
// A coordinate slice can magnify a small normal displacement. Instead
// intersect each transverse disk with both fields. The third equation
// d.(X-L(t))=0 fixes the slice through the chord point L(t). Its value
// there is exactly zero. The numeric inverse below is just a fixed
// preconditioner. The bounds include its error against the full Jacobian.
function transverse(f:Compiled,g:Compiled,a:V,b:V,r:number,A:I[][],B:I[][],degree:number){
  const d=a.map((x,i)=>b[i]-x);
  const delta:I[]=d.map(x=>[down(x),up(x)]);
  const box=powers(a.map((x,k)=>[down(Math.min(x,b[k])-r),up(Math.max(x,b[k])+r)]),degree);
  function bounds(field:Compiled){
    let second:I=[0,0];
    for(let k=0;k<3;k++)for(let l=k;l<3;l++){
      const terms=field.second[k][l-k];
      if(terms.length){
        const h=times(times(delta[k],delta[l]),range(terms,box));
        second=plus(second,k===l?h:scale(h,2));
      }
    }
    return {start:range(field.terms,A),end:range(field.terms,B),second,
      gradient:field.first.map(terms=>range(terms,box))};
  }
  const F=bounds(f),G=bounds(g);
  const center=([lo,hi]:I)=>(lo+hi)/2;
  const u=F.gradient.map(center),v=G.gradient.map(center);
  const cross=(s:V,t:V)=>s.map((_,i)=>s[(i+1)%3]*t[(i+2)%3]-s[(i+2)%3]*t[(i+1)%3]);
  const p=cross(v,d),q=cross(d,u),s=cross(u,v);
  const det=u[0]*p[0]+u[1]*p[1]+u[2]*p[2];
  if(!det||!Number.isFinite(det))return false;
  let correction=0,contraction=0;
  for(let i=0;i<3;i++){
    const x=p[i]/det,y=q[i]/det,z=s[i]/det;
    const combine=(h:I,k:I)=>plus(scale(h,x),scale(k,y));
    const ends=Math.max(abs(combine(F.start,G.start)),abs(combine(F.end,G.end)));
    // Keep curvature signed before bounding the combined row.
    const residual=up(ends+up(abs(combine(F.second,G.second))/8));
    correction=up(correction+up(residual*residual));
    for(let j=0;j<3;j++){
      const row=combine(F.gradient[j],G.gradient[j]);
      const entry=plus(row,scale([d[j],d[j]],z)),t=i===j?-1:0;
      const e=abs(plus(entry,[t,t]));
      contraction=up(contraction+up(e*e));
    }
  }
  // Frobenius bounds the operator norm. Test sqrt(A)+sqrt(B)<1
  // with outward arithmetic, including the sign before squaring.
  const rr=down(r*r);
  if(!(rr>0))return false;
  const ratio=up(correction/rr);
  const slack=down(down(1-contraction)-ratio);
  return slack>0&&down(slack*slack)>up(4*up(contraction*ratio));
}

// Parameterized Krawczyk inclusion on a chord, with two transverse
// coordinates and the longest varying coordinate as the parameter.
// The Jacobian is enclosed on the full swept box. Along the centerline
// each field differs from endpoint interpolation by at most sup|F''|/8.
// Success covers only this tube for the supplied world preview equations.
// Failure says nothing about existence outside it or even inside it.
export function chordTube(world:readonly Equation[]){
  const [f,g]=world.map(compile);
  if(!f||!g||world.length!==2)return ()=>false;
  const degree=Math.max(world[0].degree,world[1].degree);
  return (a:V,b:V,tolerance:number,fixedAxis?:number)=>{
    const r=tolerance*.7;
    if(!(r>0&&Number.isFinite(r)))return false;
    const delta=a.map((x,i)=>up(Math.abs(x-b[i])));
    const axis=fixedAxis??delta.indexOf(Math.max(...delta));
    if(axis<0||a[axis]===b[axis])return false;
    const i=(axis+1)%3,j=(axis+2)%3;
    const A=powers(a.map(x=>[x,x]),degree),B=powers(b.map(x=>[x,x]),degree);
    const box=powers(a.map((x,k)=>{
      const h=axis===k?0:r;
      return [down(Math.min(x,b[k])-h),up(Math.max(x,b[k])+h)];
    }),degree);
    const residual=(field:typeof f)=>{
      let second=0;
      for(let k=0;k<3;k++)for(let l=k;l<3;l++){
        const terms=field.second[k][l-k];
        if(!terms.length)continue;
        const d=up(delta[k]*delta[l]);
        second=up(second+up(up(d*abs(range(terms,box)))*(l===k?1:2)));
      }
      const ends=Math.max(abs(range(field.terms,A)),abs(range(field.terms,B)));
      return up(ends+up(second/8));
    };
    const u=range(f.first[i],box),v=range(f.first[j],box);
    const w=range(g.first[i],box),z=range(g.first[j],box);
    const mid=(q:I)=>(q[0]+q[1])/2;
    // The preconditioner need only be a fixed matrix. Its floating
    // approximation is used verbatim in the interval inclusion below.
    const det=mid(u)*mid(z)-mid(v)*mid(w);
    const retry=()=>fixedAxis===undefined&&transverse(f,g,a,b,tolerance,A,B,degree);
    if(!det||!Number.isFinite(det))return retry();
    const F=residual(f),G=residual(g);
    function inside(x:number,y:number,k:number){
      const diag=(a:I,b:I,t:number)=>abs(plus([t,t],plus(scale(a,-x),scale(b,-y))));
      const contraction=up(diag(u,w,k)+diag(v,z,1-k));
      const correction=up(up(Math.abs(x)*F)+up(Math.abs(y)*G));
      return contraction<1&&up(correction+up(contraction*r))<r;
    }
    return inside(mid(z)/det,-mid(v)/det,1)&&inside(-mid(w)/det,mid(u)/det,0)||retry();
  };
}

// Test every point in a Cartesian product, including zero-thickness
// faces. A transverse contraction on a volume implies at most one root
// per parameter value. Existence is tested separately on each face.
export function pairIntervals(world:readonly Equation[]){
  const [f,g]=world.map(compile);
  if(!f||!g||world.length!==2)return;
  const degree=Math.max(...world.map(e=>e.degree));
  const mid=([x,y]:I)=>(x+y)*.5;
  const excludes=([x,y]:I)=>x>0||y<0;
  const axes=[0,1,2];
  return (low:V,high:V,face?:number)=>{
    const box=low.map((l,i):I=>[l,high[i]]);
    const table=powers(box,degree);
    if(excludes(range(f.terms,table))||excludes(range(g.terms,table)))return;
    const center=box.map(mid),points=powers(center.map(x=>[x,x]),degree);
    const deltas=box.map((b,i)=>plus(b,[-center[i],-center[i]]));
    function evaluate(field:Compiled){
      const value=range(field.terms,points),grad=field.first.map(p=>range(p,table));
      // A centred enclosure avoids the dependency blow-up of a translated
      // quadratic. Intersect it with the natural interval computed above.
      const bound=grad.reduce((s,p,k)=>plus(s,times(p,deltas[k])),value);
      return {grad,value,bound};
    }
    const F=evaluate(f),G=evaluate(g);
    if(excludes(F.bound)||excludes(G.bound))return;
    let best=Infinity,axis=-1;
    const L=low.slice(),H=high.slice();
    let included=false;
    for(const t of face===undefined?axes:[face]){
      const i=(t+1)%3,j=(t+2)%3;
      const a=mid(F.grad[i]),b=mid(F.grad[j]),c=mid(G.grad[i]),d=mid(G.grad[j]);
      const det=a*d-b*c;
      if(!det||!Number.isFinite(det))continue;
      // C is a fixed numeric preconditioner. K=X0-CF(X0)+(I-CJ(X))(X-X0)
      // encloses all common roots even when the norm test fails.
      function row(x:number,y:number,index:number){
        const pre=(u:I,v:I)=>plus(scale(u,-x),scale(v,-y));
        let correction=pre(F.value,G.value);
        const entries=axes.map(k=>{
          const identity=k===index?1:0;
          const v=plus(pre(F.grad[k],G.grad[k]),[identity,identity]);
          correction=plus(correction,times(v,deltas[k]));
          return abs(v);
        });
        const z=center[index];
        const [l,h]=plus(correction,[z,z]);
        if(Number.isFinite(l)&&Number.isFinite(h)){
          L[index]=Math.max(L[index],l);
          H[index]=Math.min(H[index],h);
        }
        return {entries,inside:l>low[index]&&h<high[index]};
      }
      const u=row(d/det,-b/det,i),v=row(-c/det,a/det,j);
      if(L[i]>H[i]||L[j]>H[j])return;
      // The nonnegative matrix of absolute derivative bounds contracts
      // in some weighted max norm iff rho < 1. Avoid a square root.
      const p=down(1-u.entries[i]),q=down(1-v.entries[j]);
      if(!(p>0&&q>0&&down(p*q)>up(u.entries[j]*v.entries[i])))continue;
      const score=Math.max(u.entries[i]+u.entries[j],v.entries[i]+v.entries[j]);
      if(score<best){best=score;axis=t;}
      if(face!==undefined&&u.inside&&v.inside)included=true;
    }
    // A possible vanishing gradient can force a thin slab to resolve
    // long before the other two axes. Prioritize only its varying
    // coordinates instead of tiling an entire nearby pair of sheets.
    let pivot=-1,count=3;
    if(face!==undefined&&!included){
      // Restrict to this face before choosing a split. If one row
      // varies only in u, isolate u first instead of tiling the free
      // v direction while a steep second row resists contraction.
      const active=[f,g].map(field=>axes.filter(k=>k!==face&&field.first[k].length));
      if(active[0].length!==active[1].length){
        const single=active.find(row=>row.length===1)?.[0];
        if(single!==undefined&&H[single]-L[single]>128*Number.EPSILON*Math.max(1,Math.abs(L[single])))pivot=single;
      }
    }
    if(axis<0&&face===undefined)for(const {grad} of [F,G]){
      if(grad.some(excludes))continue;
      const active=axes.filter(k=>grad[k][0]!==grad[k][1]);
      if(active.length&&active.length<count){
        count=active.length;
        pivot=active.reduce((i,j)=>high[i]-low[i]>high[j]-low[j]?i:j);
      }
    }
    return {low:L,high:H,axis,included,pivot};
  };
}

// Optional diagnostics: inspect the delivered segments without changing
// the tessellation. A work limit never turns unchecked chords into passes.
export function auditTubes(world:Equation[],v:number[],indices:number[],n:number,stats:GridStats){
  const test=chordTube(world);
  const counts=stats.tubes??={enclosed:0,inconclusive:0,unchecked:0};
  const budget=Math.min(8192,Math.max(0,Math.floor(stats.tubeBudget??0)));
  for(let k=0;k<indices.length;k+=2){
    const a=3*indices[k],b=3*indices[k+1];
    const p=v.slice(a,a+3),q=v.slice(b,b+3);
    const skip=!(counts.enclosed+counts.inconclusive<budget);
    if(skip)counts.unchecked++;
    else if(test(p,q,.045/(n*n))){counts.enclosed++;continue;}
    else counts.inconclusive++;
    recordBox(stats,p,q,skip?'tube-budget':'tube-inconclusive');
  }
}
