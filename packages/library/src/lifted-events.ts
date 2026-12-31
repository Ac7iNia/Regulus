import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {planeProjection,previewSupport,pullback} from './common-surface.ts';
import {traceFibers,type FiberChart} from './fiber-curve.ts';
import {cylinderChart,type CylinderChart} from './lifted-curve.ts';
import {squareRoot,type Meter} from './section-elimination.ts';
import {regularSection} from './regular-section.ts';
import {coefficient,numeric,times,type Rational as Q} from './polynomial.ts';
import {add,common,difference,divide,negate,one,product,divRem,quotient,scale,trim,zero,type Poly} from './roots.ts';

function rows(e:Equation,i:number,j:number,s:number,U:Poly,V:Poly,W:Poly){
  const degree=Math.max(...e.terms.map(({powers:p})=>p[s]));
  if(degree>24||degree>12&&W.length!==1)return;
  const powers=[U,V,W].map(row=>{
    const list:Poly[]=[[one]];
    for(let i=1;i<=e.degree;i++)list.push(product(list[i-1],row));
    return list;
  });
  const result=Array.from({length:degree+1},():Poly=>[]);
  for(const {powers:p,coefficient:c} of e.terms){
    const term=product(product(powers[0][p[i]],powers[1][p[j]]),powers[2][e.degree-p[i]-p[j]]);
    result[p[s]]=add(result[p[s]],scale(term,coefficient(c)));
  }
  while(result.length&&!result.at(-1)!.length)result.pop();
  const d=result.length-1;
  let shift:Poly=[];
  if(d>3&&result[d-1].length){
    // The degree d-1 coefficient determines the only possible center
    // h=shift/W. Synthetic Taylor shift in Q[t], using W^k | row[k].
    const {q,r}=divRem(scale(product(W,result[d-1]),[-1n,BigInt(d)]),result[d]);
    if(r.length)return;
    shift=q;
    for(let i=d-1;i>=0;i--)for(let k=i;k<d;k++)
      result[k]=add(result[k],product(shift,quotient(result[k+1],W)));
  }
  // Above the discriminant matrix budget only a fixed univariate
  // profile times one common parameter coefficient can be inverted.
  if(d>9&&result.some((p,k)=>p.length&&k!==0&&k!==d&&k!==d/2)){
    for(let i=1;i<d;i++)if(result[i].length){
      const {q,r}=divRem(result[i],result[d]);
      if(r.length||q.length!==1)return;
    }
  }
  if(result.length)return (O:Poly[],D:Q[],bound:Q,closed:boolean):FiberChart=>({
    O:O.map((p,k)=>add(p,scale(shift,D[k]))),D,W,bound,closed,rows:result,
  });
}

// A rational transverse intercept is enough. Two reciprocal parameters
// cover the ellipse, sharing only t=+1 and t=-1. Neither denominator
// vanishes. The third coordinate is still the original generator s.
function cylinder({squared,matrix,e}:CylinderChart){
  for(const i of [0,1]){
    const a=squareRoot(squared[i]);
    if(!a)continue;
    const j=1-i,q=divide(squared[i],squared[j]);
    const charts:FiberChart[]=[];
    for(const reverse of [false,true]){
      const U=scale([one,zero,negate(q)],a),V=[zero,times(a,[2n,1n])],W=[one,zero,q];
      if(reverse){U.reverse();W.reverse();}
      const chart=rows(e,i,j,2,U,V,W);
      if(!chart)return;
      const O=matrix.slice(0,3).map(r=>add(add(scale(U,r[i]),scale(V,r[j])),scale(W,r[3])));
      charts.push(chart(O,matrix.slice(0,3).map(r=>r[2]),one,true));
    }
    return charts;
  }
}

function* planes(carrier:Equation,other:Equation,radius:number){
  const first=planeProjection(carrier);
  // Strongest normal first. Another elimination can expose a much lower
  // fiber degree even if the first restriction mixes all monomials.
  const normal=[zero,zero,zero,zero];
  for(const t of carrier.terms)normal[t.powers.indexOf(1)]=coefficient(t.coefficient);
  const options=[first];
  for(const k of [0,1,2])if(first[k][k][0]&&normal[k][0]){
    options.push(normal.map((_,i)=>normal.map((x,j)=>i===k?
      j===k?zero:divide(negate(x),normal[k]):i===j?one:zero)));
  }
  // Prefer an unexpanded restriction to a change of variables. In
  // particular a sparse even-power pencil can become an expensive
  // mixed discriminant after eliminating the wrong plane coordinate.
  const cost=(M:typeof first)=>{
    const pivot=M.findIndex((r,k)=>!r[k][0]);
    return Number(other.terms.some(t=>t.powers[pivot]));
  };
  options.sort((a,b)=>cost(a)-cost(b));
  for(const M of options){
    const pivot=M.findIndex((r,k)=>!r[k][0]);
    if(pivot<0||pivot===3)return;
    // An already independent plane variable needs no expansion.
    // Internal high powers may use this identity but cannot raise
    // the public pullback or construction degree limits.
    const independent=other.terms.every(t=>!t.powers[pivot]);
    if(!independent&&other.degree>12)continue;
    const e=independent?other:pullback(other,M,{left:24000});
    const order=[0,1,2].map(s=>Math.max(...e.terms.map(t=>t.powers[s])));
    for(const s of [0,1,2].sort((i,j)=>order[i]-order[j]))if(s!==pivot){
      const i=3-pivot-s;
      const chart=rows(e,i,pivot,s,[zero,one],[],[one]);
      if(!chart)continue;
      const O=M.slice(0,3).map(r=>trim([r[3],r[i]]));
      yield [chart(O,M.slice(0,3).map(r=>r[s]),boxRadius(radius),false)];
    }
  }
}

// Look for a pencil member A(t)*u=B(t) independent of the third
// coordinate s. A coprime pair A,B is reversible on each pole-free
// interval. If A and B both vanish, keep the original pair for tracing.
function rationalSection(world:Equation[],radius:number){
  if(world.some(e=>e.degree<2||e.degree>6||e.terms.length>32))return;
  const bound=boxRadius(radius);
  for(const s of [0,1,2]){
    const [f,g]=world[0].terms.some(t=>t.powers[s])?world:[world[1],world[0]];
    const pivot=f.terms.find(t=>t.powers[s]);
    if(!pivot)continue;
    const key=(t:typeof pivot)=>t.powers.slice(0,3).join();
    const partner=g.terms.find(t=>key(t)===key(pivot));
    if(!partner&&g.terms.some(t=>t.powers[s]))continue;
    const ratio=partner?divide(coefficient(partner.coefficient),coefficient(pivot.coefficient)):zero;
    const terms=new Map(g.terms.map(t=>[key(t),{p:t.powers,q:coefficient(t.coefficient)}]));
    for(const t of f.terms){
      const id=key(t),q=difference(terms.get(id)?.q??zero,times(ratio,coefficient(t.coefficient)));
      if(q[0])terms.set(id,{p:t.powers,q});else terms.delete(id);
    }
    const form=[...terms.values()];
    if(form.some(({p})=>p[s]))continue;
    for(const u of [0,1,2])if(u!==s){
      if(form.some(({p})=>p[u]>1))continue;
      const t=3-s-u,A:Poly=[],B:Poly=[];
      for(const {p,q} of form){
        const a=p[u]?A:B;
        while(a.length<=p[t])a.push(zero);
        a[p[t]]=p[u]?q:negate(q);
      }
      if(A.length<2||common(A,B).length>1)continue;
      const sign=A.at(-1)![0]>0n?one:negate(one);
      const W=scale(A,sign),T=[zero,...W],U=scale(B,sign);
      const chart=rows(f,t,u,s,T,U,W);
      if(!chart)continue;
      const O=[0,1,2].map(k=>k===t?T:k===u?U:[]);
      return [chart(O,[0,1,2].map(k=>k===s?one:zero),bound,false)];
    }
  }
}

// Display coordinates can lose a small difference after reversing a
// skew or translated chart. Recheck both original world equations,
// including isolated real contacts and snapped clipping endpoints.
function checkedTrace(world:Equation[],charts:FiberChart[],radius:number,n:number,meter?:Meter){
  return checkedMesh(world,traceFibers(charts,radius,n,world,meter));
}
function checkedMesh(world:Equation[],mesh:ReturnType<typeof traceFibers>){
  const fields=world.map(e=>{
    const terms=e.terms.map(({powers,coefficient})=>({powers,c:numeric(coefficient)}));
    const scale=Math.max(...terms.map(t=>Math.abs(t.c)));
    if(!(scale>0)||terms.some(t=>!t.c))throw new Error('原式系数超出显示范围');
    return {terms,scale};
  });
  function check(x:number,y:number,z:number){
    for(const {terms,scale} of fields){
      let sum=0,size=scale;
      for(const {c,powers:[i,j,k]} of terms){
        const v=c*x**i*y**j*z**k;
        sum+=v;
        size+=Math.abs(v);
      }
      if(!Number.isFinite(size)||!(Math.abs(sum)<=1e-10*size))throw new Error('提升点原式回代超限');
    }
  }
  const v=mesh.vertices;
  for(let i=0;i<v.length;i+=3)check(v[i],v[i+1],v[i+2]);
  for(const p of mesh.isolated??[])check(p[0],p[1],p[2]);
  return mesh;
}

export function liftedEvents(world:Equation[],radius:number,n:number,elimination?:Meter){
  if(world.length!==2||!(radius>0&&Number.isFinite(radius)&&n>0&&n<=256))return;
  if(world.some(e=>e.frame||e.degree>24||e.terms.length>80||e.terms.some(t=>t.coefficient.length>128)))return;
  if(world.some(e=>e.degree>12)&&!world.some(e=>e.degree===1))return;
  let interrupted=false;
  const meter=elimination&&((ops:number,degree:number)=>{
    interrupted=true;
    elimination(ops,degree);
    interrupted=false;
  });
  if(world.some(e=>e.degree>=3))try{
    let remaining=8192;
    const degree=Math.max(...world.map(e=>e.degree));
    const section=regularSection(world,radius,n,()=>{
      if(--remaining<0)throw new Error('截线覆盖超出预算');
      meter?.(1,degree);
    });
    if(section){
      const {vertices,indices,isolated}=section;
      return checkedMesh(world,{vertices,indices,normals:[],...isolated.length&&{isolated}});
    }
  }catch(error){if(interrupted)throw error;/* Try a lower-degree chart. */}
  for(const i of [0,1])try{
    const f=world[i],g=world[1-i];
    if(g.degree<2||f.degree>2||f.degree===1&&g.degree===2)continue;
    const q=cylinderChart(f,g);
    const charts=q?cylinder(q):undefined;
    if(charts)return checkedTrace(world,charts,radius,n,meter);
    if(f.degree===1)for(const alternative of planes(f,g.degree>=8&&g.degree<=12?previewSupport(g):g,radius)){
      try{return checkedTrace(world,alternative,radius,n,meter);}
      catch(error){if(interrupted)throw error;/* The other axis can have a simpler critical set. */}
    }
  }catch(error){if(interrupted)throw error;/* Keep the original pair. */}
  try{
    const charts=rationalSection(world,radius);
    if(charts)return checkedTrace(world,charts,radius,n,meter);
  }catch(error){if(interrupted)throw error;/* A failed pencil reduction leaves the original pair intact. */}
}
