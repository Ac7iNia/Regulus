import {mathLimits,type ExactComplexInput,type IdealSolution} from '@projective3d/contracts';
import {saturateIdeal} from './ag-closure.ts';
import {standardBoxes} from './ag-invariants.ts';
import {coneCentre} from './primary-cone.ts';
import {complexSlots,ComplexLiftUnavailable} from './complex-roots.ts';
import {isolatePointLayers,verifyPointIsolation} from './complex-isolation.ts';
import {DeferredPairProjection,type PairLift} from './complex-quadratic.ts';
import {complexGraph} from './complex-graph.ts';
import {complexFibres} from './complex-fibres.ts';
import {blockRadicals,quadraticBlock} from './block-radicals.ts';
import {selectedField} from './equations.ts';
import {constant,oversizedCoefficient,type Ring} from './ideal.ts';
import {coefficient,numeric,plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {evaluateRows,type Pair,type Row} from './quadratic-values.ts';
import {common,compare,decompose,divide,encode,negate,one,quotient,trim,zero,type Poly} from './roots.ts';
import {squareFree} from './research-interval.ts';
import {RadicalField,rational} from './selected-field.ts';
import {SelectedComplexField} from './selected-complex.ts';

type Solver=(r:Ring,basis:P[])=>IdealSolution;
type RealPoint=IdealSolution['roots'][number];
type ComplexPoint=NonNullable<IdealSolution['complexRoots']>[number];
const MAX_POINTS=512;

// The caller has already proved finiteness. Counting boxes in the leading
// ideal avoids an n-by-n multiplication matrix for a length-n fat point.
function lengthOf(r:Ring,basis:P[]){
  const {rank,degree}=standardBoxes(r,basis);
  if(rank!==0||degree>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('局部商代数维数超出预算');
  return Number(degree);
}

function single(r:Ring,basis:P[],length:number,values:Q[]):IdealSolution{
  const exact=values.map(encode);
  let approximation:number[]|null;
  try{approximation=exact.map(numeric);}catch{approximation=null;}
  const radicalBasis=values.map((q,i)=>r.print(r.sub(r.variable(i),r.scalar(q))));
  return {status:'finite',basis:basis.map(p=>r.print(p)),degree:length,supportDegree:1,radicalBasis,
    polynomial:length===1?'α':'α^'+length,coordinates:exact,nonReal:0,
    roots:[{interval:['0','0'],multiplicity:length,exact,approximation}]};
}

export function finiteCone(r:Ring,basis:P[],source?:P[]){
  const centre=coneCentre(r,basis,source);
  if(centre)return single(r,basis,lengthOf(r,basis),centre);
}

// Connected components of the variable-equation incidence graph are
// independent tensor factors. Their local lengths multiply over C.
function components(r:Ring,basis:P[]){
  const groups=r.names.map((_,i)=>[i]);
  const axes=basis.map(p=>{
    const used=new Set<number>();
    for(const {powers} of p.values())powers.forEach((k,i)=>{if(k)used.add(i);});
    const first=[...used][0];
    for(const i of used)if(groups[i]!==groups[first]){
      const joined=groups[first].concat(groups[i]);
      for(const j of joined)groups[j]=joined;
    }
    return first;
  });
  const ids=[...new Set(groups)];
  if(ids.length===1)return;
  return ids.map(group=>{
    const indices=group.sort((a,b)=>a-b),ring=r.fork(indices.map(i=>r.names[i]));
    const rows=basis.filter((_,i)=>group===groups[axes[i]]).map(p=>{
      const row:P=new Map();
      for(const t of p.values())ring.append(row,indices.map(i=>t.powers[i]),t.value);
      return row;
    });
    return {indices,ring,rows};
  });
}

function support(result:IdealSolution){
  if(result.status!=='finite'||result.supportDegree===undefined)
    throw new Error(result.reason??'分块方程的几何支撑未能认证');
  return result.supportDegree;
}

function complexPoints(result:IdealSolution,pairLift?:PairLift):ComplexPoint[]{
  if(result.nonRealReason)throw new ComplexLiftUnavailable(result.nonRealReason);
  if(result.complexRoots)return result.complexRoots;
  if(!result.complex)return [];
  const map=result.complex.map.map(p=>p.map(coefficient));
  const points:ComplexPoint[]=[];
  let bytes=2;
  for(const f of result.complex.factors)if(f.nonReal){
    for(const {coordinates,multiplicity} of complexSlots(f,map,pairLift)){
      // A chart can contain several layers. Charge the full output,
      // excluding the transient parameter and including repeated axes.
      bytes+=64+9*coordinates.length;
      for(const x of coordinates)bytes+=typeof x==='string'?x.length:x[0].length+x[1].length;
      if(bytes>mathLimits.requestBytes)throw new ComplexLiftUnavailable('共轭对坐标编码超出预算');
      points.push({coordinates,multiplicity});
    }
  }
  return points;
}

// Real isolation, total degree and support size are proved independently
// of the optional complex-coordinate lifting. Never expose a partial list.
function liftAll(parts:IdealSolution[],pairLift?:PairLift){
  try{return {blocks:parts.map(p=>complexPoints(p,pairLift))};}
  catch(error){
    const deferred=error instanceof DeferredPairProjection;
    if(!deferred&&!(error instanceof ComplexLiftUnavailable))throw error;
    return {blocks:parts.map(()=>[]),reason:error.message,deferred};
  }
}

// A block may have lost the small base after a saturation or a change
// of order. Try the original equations just once, only after the direct
// projections and orbit decompositions have all declined. The real slot
// order and all independently computed lengths remain authoritative.
export function sourceFibres(r:Ring,source:P[],solve:Solver){
  let tried=false,trial:IdealSolution|undefined;
  function liftSource(){
    if(!tried){
      tried=true;
      trial=complexFibres(r,source,(q,b)=>{
        const v=solve(q,b);
        if(!v.complex||v.complexRoots||v.nonRealReason)return v;
        const {blocks:[complexRoots],reason}=liftAll([v],{ring:q,mode:'extended'});
        return reason?{...v,nonRealReason:reason}:{...v,complexRoots};
      },true);
    }
    return !!trial?.complexRoots;
  }
  function restore(v:IdealSolution){
    if(!v.nonRealReason||v.status!=='finite'||!liftSource()||!trial?.complexRoots||trial.degree!==v.degree||
       trial.supportDegree!==v.supportDegree||trial.nonReal!==v.nonReal||trial.roots.length!==v.roots.length)return v;
    const {nonRealReason,nonRealIsolation,nonRealProduct,...base}=v;
    return {...base,complexRoots:trial.complexRoots};
  }
  return {liftSource,restore};
}

// A triangular chart can already be in shape position, e.g. the
// one-variable stratum at infinity. It needs the same lifting policy as
// a component of a Cartesian product.
export function deepComplex(result:IdealSolution,pairLift?:PairLift,original?:P[]):IdealSolution{
  if(!result.complex?.factors.some(f=>f.nonReal&&f.coefficients.length>7))return result;
  const {complex,...base}=result;
  const {blocks:[complexRoots],reason,deferred}=liftAll([result],pairLift);
  if(reason){
    if(!deferred&&pairLift?.mode==='extended'&&original)try{
      const {ring}=pairLift;
      const layers=ring.optional(mathLimits.requestBytes/64,()=>isolatePointLayers(ring,original,result));
      if(layers)return {...base,nonRealReason:reason,nonRealIsolation:layers};
    }catch(error){
      if(!(error instanceof Error)||error.constructor!==Error)throw error;
    }
    return {...base,nonRealReason:reason};
  }
  if(complexRoots.length!==complex.factors.reduce((s,f)=>s+f.nonReal,0)||
    complexRoots.reduce((s,p)=>s+p.multiplicity,0)!==result.nonReal)
    throw new Error('非实点提升与支撑计数不符');
  return {...base,complexRoots};
}

function assemble(r:Ring,basis:P[],degree:number,roots:RealPoint[],complexRoots:ComplexPoint[],
    count:number,radicalBasis?:string[],nonRealReason?:string):IdealSolution{
  const nonReal=degree-roots.reduce((s,p)=>s+p.multiplicity,0);
  if(nonReal<count-roots.length||!nonRealReason&&(roots.length+complexRoots.length!==count||
      complexRoots.reduce((s,p)=>s+p.multiplicity,0)!==nonReal))
    throw new Error('分块支撑点数或局部长度校验失败');
  return {status:'finite',basis:basis.map(p=>r.print(p)),degree,supportDegree:count,nonReal,
    roots,...(nonRealReason&&{nonRealReason}),...(complexRoots.length&&{complexRoots}),...(radicalBasis&&{radicalBasis})};
}

function cartesian(r:Ring,basis:P[],degree:number,groups:NonNullable<ReturnType<typeof components>>,solve:Solver){
  const blocks=groups.map(({ring,rows,indices})=>({indices,result:solve(ring,rows)}));
  const count=blocks.reduce((n,b)=>n*support(b.result),1);
  if(count>MAX_POINTS)throw new Error('分块求解的几何点数超过 '+MAX_POINTS+' 个');
  const roots:RealPoint[]=[],complexRoots:ComplexPoint[]=[];
  const exact:ExactComplexInput[]=[],approximation:number[]=[];
  const lifted=liftAll(blocks.map(b=>b.result));
  const compact=lifted.blocks.some(group=>group.some(p=>p.coordinates.some(z=>
    (typeof z==='string'?[z]:z).some(s=>s.includes('alg(extended;')))))?blockRadicals():undefined;
  let bytes=0;
  function visit(k:number,multiplicity:number,real:boolean,display:boolean,interval:RealPoint['interval']){
    r.spend(1+r.names.length);
    if(k===blocks.length){
      const coordinates=!real&&compact?exact.map(compact):exact.slice();
      for(const q of coordinates)bytes+=typeof q==='string'?q.length:q[0].length+q[1].length;
      if(bytes>mathLimits.requestBytes)throw new Error('分块坐标总长度超出预算');
      if(real)roots.push({exact:exact.slice() as string[],interval,multiplicity,approximation:display?approximation.slice():null});
      else complexRoots.push({coordinates,multiplicity});
      return;
    }
    const {indices,result}=blocks[k];
    for(const point of result.roots){
      const x=point.exact;
      if(!x)throw new Error('分块实根缺少精确坐标');
      indices.forEach((j,i)=>{exact[j]=x[i];approximation[j]=point.approximation?.[i]??0;});
      visit(k+1,multiplicity*point.multiplicity,real,display&&!!point.approximation,point.interval);
    }
    for(const point of lifted.blocks[k]){
      indices.forEach((j,i)=>{exact[j]=point.coordinates[i];});
      visit(k+1,multiplicity*point.multiplicity,false,false,interval);
    }
  }
  visit(0,1,true,true,['0','0']);
  const radical=blocks.every(b=>b.result.radicalBasis)?blocks.flatMap(b=>b.result.radicalBasis!):undefined;
  // Separate coordinate certificates can each fit while their common
  // embedding exceeds the tower limit. Retain the independently proved
  // local lengths and real points, but never publish a prefix of slots.
  if(compact&&!lifted.reason)try{
    r.optional(mathLimits.requestBytes/64,()=>{
      for(const {coordinates} of complexRoots){
        const active=blocks.filter(({indices})=>indices.some(i=>{
          const z=coordinates[i];
          return typeof z==='string'?!rational.test(z):z.some(s=>!rational.test(s));
        }));
        if(active.length<2)continue;
        const field=new SelectedComplexField(coordinates);
        r.spend(field.dimension);
      }
    });
  }catch(error){
    if(!(error instanceof Error)||error.constructor!==Error)throw error;
    return assemble(r,basis,degree,roots,[],count,radical,'非实点联合嵌入未完成, '+error.message);
  }
  const result=assemble(r,basis,degree,roots,complexRoots,count,radical,lifted.reason);
  // A rational singleton contributes fixed coordinates and its local
  // length to every disk of the moving block. There is still one common
  // parameter. Two independently moving blocks need a different proof.
  const moving=blocks.find(b=>b.result.nonRealIsolation);
  if(!moving||!lifted.reason)return result;
  const fixed:string[][]=r.names.map(()=>[]);
  let length=1;
  for(const block of blocks)if(block!==moving){
    const [point]=block.result.roots;
    if(block.result.supportDegree!==1||!point?.exact||!point.exact.every(s=>rational.test(s)))return result;
    length*=point.multiplicity;
    block.indices.forEach((i,j)=>fixed[i]=point.exact![j]==='0'?[]:[point.exact![j]]);
  }
  const nonRealIsolation=moving.result.nonRealIsolation!.map(layer=>{
    const map=fixed.slice();
    moving.indices.forEach((i,j)=>map[i]=layer.map[j]);
    return {...layer,map,multiplicity:layer.multiplicity*length};
  });
  const liftedResult={...result,nonRealIsolation};
  try{
    return r.optional(mathLimits.requestBytes/64,()=>
      verifyPointIsolation(r,basis,liftedResult)?liftedResult:result);
  }catch{return result;}
}

// A reduced lex basis with a leading variable x contains no other term
// divisible by x. Dropping x-f gives an isomorphism of quotient algebras,
// even before reduction. The graph may have connected otherwise disjoint
// factors, whose lengths therefore multiply without a separating form.
function graphBlocks(r:Ring,basis:P[],degree:number,solve:Solver){
  const graphs=new Map<number,P>();
  for(const p of basis){
    const head=r.leading(p);
    if(head.powers.reduce((s,k)=>s+k,0)===1)graphs.set(head.powers.indexOf(1),p);
  }
  const free=r.names.map((_,i)=>i).filter(i=>!graphs.has(i));
  if(!graphs.size||free.length<2)return;
  const base=r.fork(free.map(i=>r.names[i]));
  const reduce=(p:P)=>{
    const out:P=new Map();
    for(const {powers,value} of p.values()){
      if(powers.some((k,i)=>k&&graphs.has(i)))throw new Error('三角基尚未约化');
      base.append(out,free.map(i=>powers[i]),value);
    }
    return out;
  };
  const defining=[...graphs.values()];
  const rows=basis.filter(p=>!defining.includes(p)).map(reduce);
  const groups=components(base,rows);
  if(!groups)return;
  const maps:Row[]=r.names.map((_,i)=>{
    const p=graphs.get(i);
    const map=p?reduce(r.sub(r.variable(i),r.monic(p))):base.variable(free.indexOf(i));
    return new Map([...map].map(([key,t])=>[key,{powers:t.powers,value:[t.value]}]));
  });
  const block=cartesian(base,rows,degree,groups,solve);
  const affine=maps.every(p=>[...p.values()].every(t=>t.powers.reduce((s,k)=>s+k,0)<=1));
  let bytes=0;
  function coordinate(a:string,b:string,real:boolean):ExactComplexInput{
    bytes+=a.length+b.length;
    if(bytes>mathLimits.requestBytes||a.length>mathLimits.scalar||b.length>mathLimits.scalar)
      throw new Error('分块坐标总长度超出预算');
    if(b==='0')return a;
    if(real)throw new Error('实点的三角回代产生虚部');
    return [a,b];
  }
  function lift(values:ExactComplexInput[],real:boolean){
    const parts=values.map(v=>typeof v==='string'?[v,'0']:v);
    const sources=parts.flat();
    // A rational affine map acts separately on both parts. In particular
    // a reciprocal block can contain sqrt(alg(...)), which is a valid
    // exact coordinate but not a generator of the coefficient parser.
    function affineLift(){
      const coordinates=maps.map((p,i)=>{
        if(!graphs.has(i))return coordinate(parts[free.indexOf(i)][0],parts[free.indexOf(i)][1],real);
        function component(j:number){
          const terms:string[]=[];
          for(const {powers,value:[q]} of p.values()){
            r.spend(1);
            const k=powers.indexOf(1);
            if(k===-1){if(!j)terms.push(encode(q));continue;}
            const x=parts[k][j];
            if(x!=='0')terms.push((q[0]===q[1]?'':'('+encode(q)+')*')+'('+x+')');
          }
          return terms.join('+')||'0';
        }
        return coordinate(component(0),component(1),real);
      });
      return {coordinates,approximation:null};
    }
    if(!real&&affine)return affineLift();
    if(!real&&sources.some(s=>s.includes('sqrt(')&&s.includes('alg(')||/alg\(extended;([^;()]*;){4}/.test(s))){
      const coordinates=complexGraph(r,maps,parts).map(([u,v])=>coordinate(u,v,false));
      return {coordinates,approximation:null};
    }
    let field:ReturnType<typeof selectedField>;
    try{field=sources.every(s=>rational.test(s))?new RadicalField(new Set()):selectedField(sources);}
    catch(error){if(affine)return affineLift();throw error;}
    const point:Pair[]=parts.map(([u,v])=>[field.read(u),field.read(v)]);
    const evaluate=evaluateRows(r,field,[negate(one)],point);
    const result=maps.map(evaluate);
    const coordinates=result.map(([u,v])=>coordinate(field.encode(u),field.encode(v),real));
    let approximation:number[]|null=null;
    if(real)try{approximation=result.map(([u])=>numeric(field.display(u)));}catch{/* Exact data still available. */}
    return {coordinates,approximation};
  }
  const roots=block.roots.map(p=>{
    if(!p.exact)throw new Error('三角分块缺少实点坐标');
    const {coordinates,approximation}=lift(p.exact,true);
    return {...p,exact:coordinates as string[],approximation};
  });
  let complex:ComplexPoint[]=[],reason=block.nonRealReason;
  try{
    complex=(block.complexRoots??[]).map(p=>({...p,coordinates:lift(p.coordinates,false).coordinates}));
  }catch(e){
    reason='非实根的三角回代未完成'+(e instanceof Error?', '+e.message:'');
  }
  const radical=block.radicalBasis&&[...defining.map(p=>r.print(p)),...block.radicalBasis];
  return assemble(r,basis,degree,roots,complex,support(block),radical,reason);
}

// An explicit graph coordinate can be last in the input order. Putting
// it first prevents lex elimination from combining independent high
// degree fibres into one much larger univariate polynomial.
export function orderedGraph(r:Ring,source:P[],solve:Solver){
  if(r.names.length<3)return;
  const groups=components(r,source);
  if(groups?.some(g=>g.indices.length===2)){
    const towers=new Map<string,IdealSolution>();
    for(const g of groups){
      const result=quadraticBlock(g.ring,g.rows);
      if(result)towers.set(g.ring.names.join(),result);
    }
    if(towers.size){
      const lex=r.fork(r.names,'lex'),basis=lex.basis(source),split=components(lex,basis);
      if(split)return cartesian(lex,basis,lengthOf(lex,basis),split,(q,b)=>towers.get(q.names.join())??solve(q,b));
    }
  }
  const axes=r.names.map((_,i)=>i),front=axes.filter(i=>{
    const rows=source.filter(p=>[...p.values()].some(t=>t.powers[i]));
    if(rows.length!==1||rows[0].size<2)return false;
    const terms=[...rows[0].values()].filter(t=>t.powers[i]);
    return terms.length===1&&terms[0].powers.reduce((a,b)=>a+b,0)===1;
  });
  const order=front.concat(axes.filter(i=>!front.includes(i)));
  if(order.every((v,i)=>i===v))return;
  const lex=r.fork(order.map(i=>r.names[i]),'lex');
  const basis=lex.basis(source.map(p=>{
    const out:P=new Map();
    for(const {powers,value} of p.values())lex.append(out,order.map(i=>powers[i]),value);
    return out;
  }));
  const result=graphBlocks(lex,basis,lengthOf(lex,basis),solve);
  if(!result)return;
  const restore=<T>(v:T[])=>axes.map(i=>v[order.indexOf(i)]);
  for(const p of result.roots){
    if(p.exact)p.exact=restore(p.exact);
    if(p.approximation)p.approximation=restore(p.approximation);
  }
  for(const p of result.complexRoots??[])p.coordinates=restore(p.coordinates);
  return result;
}

// Substitute only rational coordinates forced on the entire support. Use
// these equations to select open sets, never to compute scheme lengths.
function projections(r:Ring,basis:P[],values:(Q|undefined)[],sparse=false){
  const rows=new Map<number,Poly>();
  equations:for(const p of basis){
    let axis=-1;
    const row:Poly=[];
    for(const t of p.values()){
      let q=t.value,k=0;
      if(sparse){
        r.spend(t.powers.length);
        if(t.powers.some((n,i)=>n&&values[i]?.[0]===0n))continue;
      }
      for(const [i,n] of t.powers.entries())if(n){
        const x=values[i];
        if(x){
          if(sparse&&n>512){
            if(x[1]!==1n||x[0]!==1n&&x[0]!==-1n)continue equations;
            if(n%2)q=times(q,x);
            continue;
          }
          r.spend(n);
          for(let j=0;j<n;j++){
            q=times(q,x);
            if(oversizedCoefficient(q))throw new Error('三角回代系数超出预算');
          }
        }else{
          if(axis>=0&&axis!==i){axis=-2;break;}
          axis=i;k=n;
        }
      }
      if(axis===-2)break;
      // For support detection a lone x^N forces x=0. Never apply this
      // to just one term of a sum or to the quotient-length computation.
      if(sparse&&p.size===1&&k)k=1;
      if(k>512)continue equations;
      while(row.length<=k)row.push(zero);
      row[k]=plus(row[k],q);
      if(oversizedCoefficient(row[k]))throw new Error('三角回代系数超出预算');
    }
    if(axis===-2||!trim(row).length)continue;
    if(row.length===1)throw new Error('三角回代与有限商的维数不一致');
    const old=rows.get(axis);
    rows.set(axis,old?common(old,row):row);
  }
  return rows;
}

// A univariate consequence with linear square-free part fixes that
// coordinate on the entire support. Repeat until no new value is forced.
function projectedSupport(r:Ring,basis:P[],sparse:boolean){
  const values:(Q|undefined)[]=r.names.map(()=>undefined);
  for(;;){
    const rows=projections(r,basis,values,sparse);
    let changed=false;
    for(const [i,p] of rows){
      if(sparse)r.spend(p.length**2);
      const f=squareFree(p);
      if(f.length!==2)continue;
      values[i]=divide(negate(f[0]),f[1]);
      changed=true;
    }
    if(!changed||values.every(Boolean))return {values,rows};
  }
}

// Nilpotent thickness is measured on the original leading ideal.
// Independent subsets are multiplied as finite algebras.
export function sparseBlocks(r:Ring,basis:P[],solve:Solver){
  const degree=lengthOf(r,basis);
  const {values}=projectedSupport(r,basis,true);
  if(values.every((v):v is Q=>!!v))return single(r,basis,degree,values);
  const groups=components(r,basis);
  if(groups)return cartesian(r,basis,degree,groups,solve);
}

// In one variable x^m G(x), G(0) != 0, is a product of coprime
// ideals. Isolate x G once for the common real order. The original
// multiplicity at zero is independent of every root of G. Only compress
// if m > deg G, so no other multiplicity can equal the restored one.
export function sparseAxis(r:Ring,basis:P[],solve:Solver){
  if(r.names.length!==1||basis.length!==1)return;
  const [p]=basis,d=r.leading(p).powers[0];
  const m=Math.min(...[...p.values()].map(t=>t.powers[0]));
  const span=d-m;
  if(span>mathLimits.extendedIsolatedDegreeLimit)return;
  if(m<=Math.max(1,span))return solve(r,basis);
  const small:P=new Map();
  for(const {powers,value} of p.values())r.append(small,[powers[0]-m+1],value);
  const result=solve(r,[small]);
  if(result.status!=='finite'||result.degree!==span+1)return;
  const origin=result.roots.find(root=>root.exact?.[0]==='0');
  if(!origin||origin.multiplicity!==1)return;
  origin.multiplicity=m;
  if(result.complex){
    const {factors}=result.complex;
    const i=factors.findIndex(f=>f.coefficients[0]==='0');
    if(i<0||factors[i].multiplicity!==1)return;
    const layer=factors[i];
    if(layer.coefficients.length===2)factors.splice(i,1);
    else layer.coefficients=layer.coefficients.slice(1);
    factors.push({coefficients:['0','1'],multiplicity:m,nonReal:0});
  }
  const text=r.print(p);
  return {...result,basis:[text],degree:d,polynomial:text.replace(/[A-Za-z_]\w*/g,'α')};
}

function axisPolynomial(r:Ring,axis:number,factor:Poly){
  const p:P=new Map();
  factor.forEach((q,j)=>r.append(p,r.names.map((_,i)=>i===axis?j:0),q));
  return p;
}

// Adjoining one square-free constraint per axis is exact: the ambient
// product of reduced finite schemes over Q is reduced, as is any quotient
// of its coordinate algebra. If the full grid occurs, no reduction is needed.
function gridRadical(r:Ring,basis:P[],values:(Q|undefined)[],rows:Map<number,Poly>,count:number){
  if(values.some((q,i)=>!q&&!rows.has(i)))return;
  let size=1;
  const grid=values.map((q,i)=>{
    const p=q?[negate(q),one]:squareFree(rows.get(i)!);
    size*=p.length-1;
    return r.monic(axisPolynomial(r,i,p));
  });
  const radical=size===count?grid:r.basis([...grid,...basis]);
  if(lengthOf(r,radical)!==count)throw new Error('根理想维数与几何支撑不一致');
  return radical.map(p=>r.print(p));
}

export function finiteBlocks(r:Ring,basis:P[],deep:boolean,solve:Solver):IdealSolution|undefined{
  const degree=lengthOf(r,basis);
  if(!deep&&degree<=18)return;
  const {values,rows}=projectedSupport(r,basis,false);
  if(values.every((q):q is Q=>!!q))return single(r,basis,degree,values);
  if(!deep){
    // The legacy interface requests one primitive element. Even a
    // separating linear form would have to distinguish this many points.
    if(values.every(q=>!q)&&rows.size===r.names.length&&basis.length===rows.size&&
      [...rows.values()].reduce((n,p)=>n*(squareFree(p).length-1),1)>18)
      throw new Error('单变量表示超过 18 次');
    return;
  }
  if(r.names.length===1)return;
  const groups=components(r,basis);
  if(groups)return cartesian(r,basis,degree,groups,solve);
  const graph=graphBlocks(r,basis,degree,solve);
  if(graph)return graph;
  // A rational fibre and its complement are disjoint, also when the
  // projected equation has repeated factors. Saturate the ORIGINAL ideal
  // by the opposite factor to retain all nilpotents on each open set.
  for(const [axis,p] of rows){
    const sf=squareFree(p);
    const rational=decompose(sf).roots.find(({interval:[a,b]})=>compare(a,b)===0n);
    if(!rational)continue;
    const linear=[negate(rational.interval[0]),one];
    const fibres=[quotient(sf,linear),linear].map(factor=>saturateIdeal(r,basis,[axisPolynomial(r,axis,factor)]));
    if(fibres.some(b=>b.some(constant)))continue;
    if(fibres.reduce((s,b)=>s+lengthOf(r,b),0)!==degree)throw new Error('饱和后局部长度之和不守恒');
    const parts=fibres.map(b=>solve(r,b));
    const count=parts.reduce((s,p)=>s+support(p),0);
    if(count>MAX_POINTS)throw new Error('三角分解的几何点数超过 '+MAX_POINTS+' 个');
    const lifted=liftAll(parts);
    const radical=gridRadical(r,basis,values,rows,count);
    return assemble(r,basis,degree,parts.flatMap(p=>p.roots),lifted.blocks.flat(),count,radical,lifted.reason);
  }
}
