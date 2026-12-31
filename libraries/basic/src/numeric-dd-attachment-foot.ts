import type {Equation,ExactComplexInput,GeometryValue,NumericMode} from '@projective3d/contracts';
import {dd,ddAdd as add,ddSub as sub,ddMul as mul,ddDiv as div,numericPaths,solveDD,worldEquation,type DD} from '@projective3d/library';

type Vec=readonly DD[];
type Term={c:DD;p:readonly number[]};
type Polynomial=readonly Term[];
const axes=[0,1,2],zero=dd(0),one=dd(1);
const norm=(p:Vec)=>Math.hypot(...p.map(x=>x.hi));
const dot=(p:Vec,q:Vec)=>p.reduce((s,t,i)=>add(s,mul(t,q[i])),zero);
const delta=(p:Vec,q:Vec)=>p.map((x,i)=>sub(x,q[i]));
const quadric=[[2,0,0],[0,2,0],[0,0,2],[0,0,0],[1,1,0],[1,0,1],[1,0,0],[0,1,1],[0,1,0],[0,0,1]];

// Evaluate the original polynomial, gradient and Hessian without dividing by
// a coordinate. In particular, zero components are valid chart coordinates.
function derivatives(terms:Polynomial,x:Vec){
  let f=zero;
  const g=[zero,zero,zero],h=axes.map(()=>[zero,zero,zero]);
  for(const {c,p} of terms){
    const term=(i=-1,j=-1)=>{
      let t=c;
      for(const k of axes){
        let power=p[k];
        if(k===i)t=mul(t,dd(power--));
        if(k===j)t=mul(t,dd(power--));
        for(let n=0;n<power;n++)t=mul(t,x[k]);
      }
      return t;
    };
    f=add(f,term());
    for(const i of axes)if(p[i]){
      g[i]=add(g[i],term(i));
      for(const j of axes)if(p[j]>Number(i===j))h[i][j]=add(h[i][j],term(i,j));
    }
  }
  return {f,g,h};
}

// Estimate coefficient sensitivity at the foot, including zero coefficients
// of fitted rows. Bound Hessian row sums on the entire seed-centred ball
// containing all competing feet, not only at the current Newton iterate.
function bounds(terms:Polynomial,x:Vec,r:number,numeric:boolean){
  let row=0,slope=0;
  const h=[0,0,0];
  for(const {c,p} of terms){
    const d=p[0]+p[1]+p[2],a=Math.abs(c.hi);
    const magnitude=numeric?Math.max(1,a):a;
    const weight=(axis=-1)=>axes.reduce((s,k)=>s*Math.abs(x[k].hi)**(p[k]-Number(k===axis)),magnitude);
    row+=weight();
    for(const i of axes)if(p[i])slope+=p[i]*weight(i);
    if(d>1)for(const i of axes)h[i]+=a*p[i]*(d-1)*r**(d-2);
  }
  return {row,slope,hessian:Math.max(...h)};
}

// Solve p + sum(lambda_i grad F_i) = seed, F_i(p) = 0. A nonsingular
// bordered system alone also admits maxima and saddle points. Require
// independent normals and a positive lower bound on the Hessian of the
// Lagrangian throughout the search ball before accepting the nearest foot.
function project(polys:Polynomial[],seed:Vec,numeric=false,mode:NumericMode='dd'){
  const f64=mode==='f64',target=f64?1e-9:1e-28;
  let x=[...seed,...polys.map(()=>zero)];
  for(let step=0;step<=10;step++){
    // Keep guard digits for the original coefficients, seed and linear solve.
    // In standard mode every residual, including stationarity, is measured
    // on the actual Float64 iterate and multipliers.
    if(f64)x=x.map(t=>dd(t.hi));
    const p=x.slice(0,3),lambda=x.slice(3),rows=polys.map(t=>derivatives(t,p));
    const lagrange=(start:DD,f:(row:typeof rows[number])=>DD)=>rows.reduce((s,row,i)=>add(s,mul(lambda[i],f(row))),start);
    const stationarity=axes.map(i=>lagrange(sub(p[i],seed[i]),row=>row.g[i]));
    const size=Math.max(1,norm(p)),r=Math.max(1,norm(seed)+norm(delta(p,seed)));
    const normal=rows.map(row=>norm(row.g));
    if(!normal.every(n=>n>0&&Number.isFinite(n))||!Number.isFinite(r))return;
    const residual=Math.max(norm(stationarity)/size,...rows.map((row,i)=>Math.abs(row.f.hi)/(size*normal[i])));
    if(residual<=(f64?16*Number.EPSILON:1e-30)){
      const estimates=polys.map(poly=>bounds(poly,p,r,numeric));
      const margin=1-estimates.reduce((s,e,i)=>s+Math.abs(lambda[i].hi)*e.hessian,0);
      if(!(margin>0))return;
      let separation=1;
      if(rows.length===2){
        const [u,v]=rows.map(row=>row.g);
        const cross=axes.map(i=>{
          const j=(i+1)%3,k=(i+2)%3;
          return sub(mul(u[j],v[k]),mul(u[k],v[j]));
        });
        separation=norm(cross)/(Math.SQRT2*normal[0]*normal[1]);
        if(!(separation>0))return;
      }
      // At the requested output accuracy the variation of each normal
      // must be small relative to its independent component.
      if(estimates.some((e,i)=>target*(e.slope+size*e.hessian)>=normal[i]*separation))return;
      const gain=(r+estimates.reduce((s,e,i)=>s+e.row/normal[i]+Math.abs(lambda[i].hi)*e.slope,0))/(size*margin*separation);
      return {p,residual,gain};
    }
    if(step===10)return;
    const matrix=axes.flatMap(i=>[
      ...axes.map(j=>lagrange(i===j?one:zero,row=>row.h[i][j])),
      ...rows.map(row=>row.g[i])
    ]);
    for(const row of rows)matrix.push(...row.g,...polys.map(()=>zero));
    x=delta(x,solveDD(matrix,[...stationarity,...rows.map(row=>row.f)]));
  }
}

// The fitted chart lives in an orthonormal plane. The perpendicular part
// of the squared distance is constant, so the same solver applies in 2D.
function conic(words:Vec,seed:Vec){
  if(words.length!==14)return;
  const o=words.slice(0,3),x=words.slice(3,6),y=words.slice(6,9),[scale,a,c,e,f]=words.slice(9);
  if(!(scale.hi>0))return;
  const d=delta(seed,o),u=div(dot(d,x),scale),v=div(dot(d,y),scale);
  const row=[{p:[2,0,0],c:a},{p:[0,2,0],c},{p:[0,1,0],c:add(e,e)},{p:[0,0,0],c:f}];
  const hit=project([row],[u,v,zero],true);
  if(!hit)return;
  const [s,t]=hit.p;
  const p=o.map((w,i)=>add(w,mul(scale,add(mul(s,x[i]),mul(t,y[i])))));
  const offset=delta(p,o).map(z=>div(z,scale));
  const residual=Math.max(hit.residual,Math.abs(dot(x,y).hi),Math.abs(sub(dot(x,x),one).hi),Math.abs(sub(dot(y,y),one).hi),
    Math.abs(sub(dot(offset,x),s).hi),Math.abs(sub(dot(offset,y),t).hi));
  return {p,residual,gain:hit.gain*Math.max(1,norm(o),norm(p),norm(seed),scale.hi)/Math.min(scale.hi,Math.max(1,norm(p)))};
}

function expand(e:Equation){
  // Reject unsupported number fields or exhausted world-expansion budgets.
  // Keep this catch confined to the optional exact coordinate conversion.
  try{return worldEquation(e);}catch{return;}
}

// A Cartesian polynomial graph has a global inverse chart given by
// coordinate projection. No elimination, cancellation or base-point
// removal is needed. Leave bounded endpoints and other maps to the locator.
function graph(v:GeometryValue,seed:Vec,real:(s:ExactComplexInput)=>DD){
  const m=v.parameterMap!,count=v.kind==='surface'?2:1;
  if(m.frame||m.homogeneous||m.polynomials.length!==3||m.realPlotRanges.length!==2*count)return;
  const free=axes.slice(0,count).map(i=>m.polynomials.findIndex(poly=>poly.length===1&&poly[0].coefficient==='1'&&
    poly[0].powers[0]===1-i&&poly[0].powers[1]===i));
  if(free.includes(-1))return;
  const rows:Polynomial[]=[];
  for(const i of axes)if(!free.includes(i)){
    const poly=m.polynomials[i];
    if(poly.length>128||poly.some(({powers:[u,w]})=>u+w>8||count===1&&w))return;
    const row=poly.map(({powers,coefficient})=>({c:real(coefficient),p:axes.map(k=>powers[free.indexOf(k)]??0)}));
    rows.push([...row,{c:dd(-1),p:axes.map(k=>Number(k===i))}]);
  }
  const hit=project(rows,seed);
  if(!hit)return;
  const ranges=m.realPlotRanges.map(real);
  for(const [i,axis] of free.entries()){
    const t=hit.p[axis],lo=ranges[2*i],hi=ranges[2*i+1];
    const allowance=1e-28*Math.max(1,norm(hit.p),Math.abs(lo.hi),Math.abs(hi.hi));
    if(!(sub(t,lo).hi>allowance&&sub(hi,t).hi>allowance))return;
  }
  return hit;
}

export function implicitFoot(v:GeometryValue,seed:Vec,words:Vec|undefined,real:(s:ExactComplexInput)=>DD,mode:NumericMode='dd'){
  if(v.surfaceSection||v.system||v.tracedCurve||v.geodesic||v.split&&v.split.status!=='coprime')return;
  if(v.parameterMap)return v.approximate?undefined:graph(v,seed,real);
  if(words&&v.previewConic)return conic(words,seed);
  if(v.kind==='quadric'&&(words||v.coefficients)){
    const values=words??v.coefficients!.map(real);
    if(values.length!==10)return;
    return project([quadric.map((p,i)=>({p,c:values[i]}))],seed,!!words);
  }
  if(v.approximate||!v.equations||v.kind!=='curve'&&v.kind!=='surface'||v.equations.length!==(v.kind==='curve'?2:1))return;
  // Original equations alone cannot certify membership on a restricted
  // region or a branch selected by a separate locator.
  if(v.regionDomain||v.regionEmpty||numericPaths.has(v))return;
  const polys:Polynomial[]=[];
  for(const source of v.equations){
    if(source.degree<1||source.degree>8||source.terms.length>128)return;
    const world=expand(source);
    if(!world||world.terms.length>128)return;
    polys.push(world.terms.map(t=>({p:t.powers,c:real(t.coefficient)})));
  }
  return project(polys,seed,false,mode);
}
