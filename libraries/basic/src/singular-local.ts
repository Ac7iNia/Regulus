import type {Equation,GeometryValue,HomogeneousInput} from '@projective3d/contracts';
import {coefficient,encode,intersectEquations,localAt,Ring,tangentCone,univariate,
  zero,type Polynomial as P} from '@projective3d/library';
import {pair,rational} from './singular-polynomial.ts';
import {axisCoefficient,degree,order,restrictGerm,unitModel} from './singular-expansion.ts';
import {newtonBranches,resolveBranches} from './singular-branches.ts';
import {separableChart} from './singular-chart.ts';
import {algebraicLocal,rationalLocal} from './singular-quotient.ts';
import {separatedOrders} from './singular-basis.ts';
import {criticalOrder} from './singular-jets.ts';
import {regularSpaceCone,smoothSpaceBranches} from './singular-space.ts';

type Classification=NonNullable<GeometryValue['singularity']>&{multiplicity?:number};
// Bound supplementary chart work after another certificate has already
// given the branch count. A primary resolution uses the full ring budget.
const supplementaryWork=8192;

function spaceCone(r:Ring,forms:P[],out:Classification,branchBudget:number){
  const cone=regularSpaceCone(r,forms)??tangentCone(r,forms,['0','0','0'],false);
  const m=out.multiplicity=cone.multiplicity;
  if(m<=branchBudget)try{
    if(smoothSpaceBranches(r,forms,cone.forms,m,out))return;
  }catch{ /* The tangent support alone can still certify ordinary branches. */ }
  // A direction in P^2 is embedded as w=0 in P^3. Count distinct support
  // only. A repeated tangent need not be a single analytic branch.
  const equations:Equation[]=cone.forms.map(f=>({
    degree:order(f),terms:[...f.values()].map(t=>({powers:[...t.powers,0],coefficient:encode(t.value)}))
  }));
  equations.push({degree:1,terms:[{powers:[0,0,0,1],coefficient:'1'}]});
  const solved=intersectEquations(equations,{deep:true});
  if(solved.status!=='valid')return;
  const {charts,common,commonCurve,commonCurves,commonCurveGenerators}=solved.value.system!;
  if(common||commonCurve||commonCurves?.length||commonCurveGenerators||
    charts.some(c=>c.status!=='finite'&&c.status!=='empty'))return;
  const support=charts.reduce((n,c)=>n+(c.status==='empty'?0:c.supportDegree??NaN),0);
  if(support===m){
    out.branches=m;
    out.realBranches=charts.reduce((n,c)=>n+c.roots.length,0);
    out.contacts=[{order:1,pairs:m*(m-1)/2}];
    out.subtype=out.realBranches?'multiple':'isolated-real';
  }
}

// A binary tangent polynomial with m distinct projective zeros has m
// smooth transverse branches. Account for the dehomogenized axis as well.
function ordinary(f:P,m:number,out:Classification){
  const polynomial=Array<typeof zero>(m+1).fill(zero);
  for(const t of f.values())if(degree(t.powers)===m)polynomial[t.powers[0]]=t.value;
  const infinity=m+1-univariate.trim(polynomial).length;
  if(infinity>1||!polynomial[0][0]&&!polynomial[1][0])return;
  const {roots,factors}=univariate.decompose(polynomial);
  if(factors.some(a=>a.multiplicity!==1))return;
  out.branches=m;
  out.realBranches=roots.length+infinity;
  out.subtype=out.realBranches?'multiple':'isolated-real';
  out.milnor=(m-1)**2;
}

// The nondegenerate direction can turn with the base point. Evaluate the
// germ on its critical section, not just on the original tangent line.
function doubleType(k:number,split:boolean,out:Classification){
  if(k<3||!Number.isSafeInteger(k))return;
  out.milnor=out.tjurina=k-1;
  if(k%2){
    out.branches=out.realBranches=1;
    out.subtype='cusp';
  }else{
    out.branches=2;
    out.contactOrder=k/2;
    out.realBranches=split?2:0;
    out.subtype=!split?'isolated-real':k===4?'tacnode':'tangent-branches';
  }
}

function doubleBranch(r:Ring,f:P,limit:number,out:Classification){
  const i=axisCoefficient(r,f,0,2)[0]?0:1;
  const a=axisCoefficient(r,f,i,2)[0];
  if(!a)return;
  if(f.size>=32){
    const result=criticalOrder(r,f,i,axisCoefficient(r,f,i,2),limit);
    if(result)doubleType(result.order,a*result.sign<0n,out);
    return;
  }
  const derivative=r.derivative(f,i);
  for(let n=4;n<=limit;n*=2){
    const {form,exact}=restrictGerm(r,f,derivative,i,n);
    const k=order(form);
    if(k>n&&!exact)continue;
    if(k<3||k>limit)return;
    const b=form.get(String(k))!.value[0];
    doubleType(k,a*b<0n,out);
    return;
  }
}

function hypersurface(r:Ring,f:P,exact:boolean,limit:number,out:Classification,branchBudget:number){
  const m=order(f);
  if(!Number.isFinite(m)||m<2)return;
  out.multiplicity=m;
  const n=r.names.length;
  const model=exact?unitModel(r,f):undefined;
  if(n===2){
    if(m===2){
      if(model)doubleType(model.mu+1,!model.definite,out);
      if(out.branches===undefined)doubleBranch(r,f,limit,out);
    }
    else{
      ordinary(f,m,out);
      if(out.branches===undefined)newtonBranches(r,f,exact,limit,out);
    }
    if(exact&&m<=branchBudget){
      if(out.branches===undefined)resolveBranches(r,f,out);
      else if([...f.values()].reduce((n,t)=>n+degree(t.powers),0)<=supplementaryWork){
        // A supplementary trace must not discard a Newton or Morse
        // certificate when the charts exceed the available work.
        try{resolveBranches(r,f,out);}catch{ /* Retain the proved counts. */ }
      }
    }
  }
  if(!exact||out.tjurina!==undefined&&out.milnor!==undefined)return;
  if(model){
    out.milnor=out.tjurina=model.mu;
    if(model.definite)out.subtype='isolated-real';
    return;
  }
  // For a homogeneous germ at an isolated singularity the gradient is a
  // regular sequence and Euler puts f in its ideal.
  if(out.tjurina!==undefined&&[...f.values()].every(t=>degree(t.powers)===m)){
    out.milnor=out.tjurina=(m-1)**n;
    return;
  }
  const weighted=separatedOrders(r,f);
  if(weighted){
    out.milnor=out.tjurina=weighted.mu;
    if(weighted.definite)out.subtype='isolated-real';
    return;
  }
  rationalLocal(r,f,out);
}

function refine(f:Equation,g:Equation|undefined,point:HomogeneousInput,out:Classification,branchBudget:number){
  const r=new Ring(['x','y','z','w']);
  if(f.terms.some(t=>!rational.test(t.coefficient))||g?.terms.some(t=>!rational.test(t.coefficient)))
    return algebraicLocal(r,f,g,point,out,branchBudget);
  const generators=(g?[f,g]:[f]).map(e=>{
    const p:P=new Map();
    for(const t of e.terms){
      r.append(p,t.powers.slice(),coefficient(t.coefficient));
    }
    return p;
  });
  // At a coordinate vertex and on a coordinate plane the chart is
  // merely a projection of the exponent vectors. Avoid constructing
  // powers of zero or one in the generic translation machinery.
  const active=point.flatMap((x,i)=>pair(x).some(v=>v!=='0')?[i]:[]);
  if(active.length===1&&(!g||g.degree===1&&g.terms.length===1)){
    const pivot=active[0],axis=g?g.terms[0].powers.indexOf(1):-1;
    if(!g||axis>=0&&axis!==pivot){
      const keep=(_:unknown,i:number)=>i!==axis&&i!==pivot;
      const ring=r.fork(r.names.filter(keep)),form:P=new Map();
      // On a homogeneous form the discarded pivot exponent is
      // determined by the retained exponents. The projection is
      // injective after removing terms vanishing on the plane.
      r.spend(generators[0].size);
      for(const {powers,value} of generators[0].values())if(axis<0||!powers[axis]){
        const projected=powers.filter(keep);
        form.set(projected.join(),{powers:projected,value});
      }
      return hypersurface(ring,form,true,64,out,branchBudget);
    }
  }
  if(f.degree>64||g&&g.degree>64)return algebraicLocal(r,f,g,point,out,branchBudget);
  const chart=separableChart(r,generators,point);
  if(chart){
    hypersurface(chart.ring,chart.form,true,64,out,branchBudget);
    if(!chart.real){delete out.realBranches;delete out.branchTraces;}
    return;
  }
  // At a nonreal corank-one point at infinity, the chart transfer
  // already supplies both lengths. Require the certified point matching
  // there, rather than selecting an embedding from the sliced roots.
  if(out.rank===(g?1:2)&&pair(point[3]).every(s=>s==='0')&&point.some(x=>pair(x)[1]!=='0'))return;
  if(!point.every(x=>pair(x)[1]==='0'&&rational.test(pair(x)[0])))
    return algebraicLocal(r,f,g,point,out,branchBudget);
  const {ring,forms}=localAt(r,generators,point.map(x=>pair(x)[0]),true);
  if(!g)return hypersurface(ring,forms[0],true,64,out,branchBudget);
  if(out.jacobianRank===0)return spaceCone(ring,forms,out,branchBudget);
  const index=forms.findLastIndex(a=>order(a)===1);
  if(index<0)return;
  const a=forms[index],i=ring.names.findIndex((_,j)=>axisCoefficient(ring,a,j)[0]!==0n);
  if(g.degree>1&&f.degree>1){
    algebraicLocal(r,f,g,point,out,branchBudget);
    if(out.branches!==undefined&&out.contacts)return;
  }
  for(let n=4;n<=64;n*=2){
    const section=restrictGerm(ring,forms[1-index],a,i,n);
    hypersurface(section.ring,section.form,section.exact,section.exact?64:n,out,branchBudget);
    if(section.exact||out.branches!==undefined)break;
  }
}

export function localType(f:Equation,g:Equation|undefined,p:HomogeneousInput,classification:Classification,
  affineLength?:number,branchBudget=4):Classification{
  const out={...classification};
  if(out.rank)out.multiplicity=2;
  if(out.kind==='node'){
    out.milnor=out.tjurina=1;
    if(g){out.branches=2;out.contacts=[{order:1,pairs:1}];}
    if(out.inertia&&p.every(x=>pair(x)[1]==='0')){
      const [positive,negative]=out.inertia;
      if(!positive||!negative)out.subtype='isolated-real';
      else if(g)out.subtype='crossing';
      if(g)out.realBranches=positive&&negative?2:0;
    }
  }
  if(out.kind==='node'||out.branches!==undefined&&out.tjurina!==undefined){
    // A fast block or inertia certificate already supplies the local
    // numbers. Attach a trace only in a verified rational plane chart.
    if(g?.degree===1&&out.multiplicity&&out.multiplicity<=branchBudget&&
      f.degree*f.terms.length<=supplementaryWork&&p.every(x=>pair(x)[1]==='0'&&rational.test(pair(x)[0]))){
      const trace={...out};
      try{
        refine(f,g,p,trace,branchBudget);
        if(trace.branchTraces&&trace.branches===out.branches&&trace.milnor===out.milnor&&
          (out.realBranches===undefined||trace.realBranches===out.realBranches)){
          out.branchTraces=trace.branchTraces;
          out.contacts=trace.contacts;
        }
      }catch{ /* The independent block or inertia proof is unchanged. */ }
    }
    return out;
  }
  // Failure of an optional local invariant must not erase the certified
  // projective point, its Hessian rank, or a previously proved invariant.
  // Euler identifies the homogeneous gradient ideal in a full affine
  // chart with (F,dF). At Jacobian rank one the two-row minors give
  // exactly this ideal on the smooth carrier. A slice length at infinity
  // or the rank-zero Jacobian ideal cannot be used in this way.
  if(affineLength!==undefined&&out.jacobianRank!==0)out.tjurina=affineLength;
  let reason:string|undefined;
  try{refine(f,g,p,out,branchBudget);}
  catch(error){reason=error instanceof Error?error.message:'局部展开未完成';}
  return finishLocal(p,out,!!g,reason);
}

export function finishLocal(p:HomogeneousInput,out:Classification,curve:boolean,reason?:string){
  const real=p.every(x=>pair(x)[1]==='0');
  // Corank one and an isolated critical point imply type A_tau by
  // splitting off the nonsingular quadratic part. Real signs still
  // require a separate certificate for the two-branch case.
  if(out.tjurina!==undefined&&out.rank===(curve?1:2)){
    out.milnor??=out.tjurina;
    if(curve&&out.branches===undefined){
      if(out.tjurina%2){
        out.branches=2;
        out.contactOrder=(out.tjurina+1)/2;
        out.subtype=out.contactOrder===2?'tacnode':'tangent-branches';
      }else{
        out.branches=1;
        if(real)out.realBranches=1;
        out.subtype='cusp';
      }
    }
  }
  const missing=[];
  if(out.multiplicity===undefined)missing.push('重数');
  if(curve&&out.branches===undefined)missing.push('分支数');
  else if(curve&&real&&out.realBranches===undefined)missing.push('实分支数');
  if(out.milnor===undefined)missing.push('Milnor 数');
  if(out.tjurina===undefined)missing.push('Tjurina 数');
  if(missing.length)out.localReason=missing.join(', ')+'未认证'+(reason?', '+reason:'');
  else delete out.localReason;
  return out;
}
