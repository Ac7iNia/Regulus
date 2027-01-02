import {intersectIdeals} from './ag-closure.ts';
import {checkGenerators} from './ag-basis.ts';
import {standardBoxes} from './ag-invariants.ts';
import {factorForm} from './form-factors.ts';
import {absoluteFactors} from './form-factors-absolute.ts';
import {monicEisenstein} from './form-factors-high.ts';
import {constant,type Ring} from './ideal.ts';
import {coefficient,PolynomialBudgetError,times,type Polynomial as P} from './polynomial.ts';
import {graphOrders,graphThickening} from './primary-graph.ts';
import {fibre,genericFibre} from './primary-fibre.ts';
import {latticePrime} from './primary-lattice.ts';
import {monomialParts} from './primary-monomial.ts';
import {translatedMonomials} from './primary-translated.ts';
import {coneCentre,graphPriority} from './primary-cone.ts';
import {primitiveEdge,productPrime,segmentProjection} from './primary-product.ts';
import {ordinaryPower,ordinaryProducts,powerRows} from './power-quotient.ts';
import {outside,residualIdeal} from './residual-ideal.ts';
import {encode} from './roots.ts';
import {supportParameter} from './trace-quotient.ts';

type SupportMap={parameter:string;polynomial:string[];coordinates:string[][]};
type Primary={basis:P[];radical:P[];dimension:number;genericLength:number;supportMap?:SupportMap};
type Component={basis:string[];radicalBasis:string[];dimension:number;genericLength:number;embedded:boolean;supportMap?:SupportMap};
export type Decomposition={field:'Q';complete:boolean;components:Component[];reason?:string};

// Homogenize only the active axes. An irreducibility certificate over
// Q descends to the affine ring: the homogenization has no infinity
// factor. Check the dehomogenized product in the original ring too.
type Factors={pieces:{row:P;power:P;multiplicity:number}[];complete:boolean};
function factor(r:Ring,p:P,extended=false):Factors|undefined{
  const terms=[...p.values()],axes=r.names.map((_,i)=>i).filter(i=>terms.some(t=>t.powers[i]));
  const degree=Math.max(...terms.map(t=>t.powers.reduce((s,n)=>s+n,0)));
  if(extended&&degree>36&&primitiveEdge(r,terms,axes))
    return {pieces:[{row:p,power:p,multiplicity:1}],complete:true};
  if(extended&&degree>36){
    const line=segmentProjection(r,terms,axes);
    const split=line&&factor(line.uni,line.row,true);
    if(line&&split?.complete){
      let product=r.scalar();
      const pieces=split.pieces.map(({row,multiplicity})=>{
        const h=line.lift(row);
        let power=h;
        for(let k=1;k<multiplicity;k++)power=r.mul(power,h);
        product=r.mul(product,power);
        return {row:h,power,multiplicity};
      });
      if(r.sub(r.monic(product),r.monic(p)).size)throw new Error('支撑直线分解乘回未通过');
      return {pieces,complete:true};
    }
  }
  if(extended&&degree>64){
    for(const head of terms){
      const axis=head.powers.indexOf(degree);
      if(axis===-1||head.value[0]!==head.value[1])continue;
      if(monicEisenstein(terms.filter(t=>t!==head),axis,n=>r.spend(n)))
        return {pieces:[{row:p,power:p,multiplicity:1}],complete:true};
    }
  }
  if(extended&&axes.length>3){
    const data=absoluteFactors(r,p);
    if(!data.complete)return;
    const pieces=data.factors.map(({row,multiplicity})=>{
      let power=row;
      for(let i=1;i<multiplicity;i++)power=r.mul(power,row);
      return {row,power,multiplicity};
    });
    return {pieces,complete:true};
  }
  if(!degree||degree>(extended?256:64)||axes.length>3)return;
  r.spend(1+degree*p.size);
  const result=factorForm({degree,terms:terms.map(({powers,value})=>({
    powers:[...axes.map(i=>powers[i]),...Array<number>(3-axes.length).fill(0),degree-powers.reduce((a,b)=>a+b,0)],
    coefficient:encode(value)
  }))});
  let product=r.scalar(coefficient(result.scalar));
  const pieces=result.factors.map(({equation,multiplicity})=>{
    const row:P=new Map();
    for(const {powers,coefficient:q} of equation.terms){
      if(powers.slice(axes.length,3).some(Boolean))throw new Error('因子含多余坐标');
      const h=r.names.map(()=>0);
      axes.forEach((i,j)=>h[i]=powers[j]);
      r.append(row,h,coefficient(q));
    }
    if(constant(row))throw new Error('因子在仿射化后退化');
    let power=r.scalar();
    for(let i=0;i<multiplicity;i++)power=r.mul(power,row);
    product=r.mul(product,power);
    return {row,power,multiplicity};
  });
  if(r.sub(product,p).size)throw new Error('仿射因子乘回未通过');
  return {pieces,complete:result.complete};
}

// The separator need not be an input axis. Every rational factor of
// its verified square-free polynomial pulls back to a union of complete
// local algebras. An irreducible factor gives one closed point over Q.
function finite(r:Ring,basis:P[],length:number,extended:boolean):{part?:Primary;guard?:P}{
  const {f,coords,parameter,radical}=supportParameter(r,basis,length);
  const local=r.fork(['t']),uni=extended?local.sparseBasisRing():local,row:P=new Map();
  f.forEach((q,i)=>{if(q[0])uni.append(row,[i],q);});
  const split=factor(uni,row,extended);
  if(!split)return {};
  if(split.pieces.length===1&&split.complete){
    if(length%(f.length-1))throw new Error('有限准素分量长度不整除');
    return {part:{basis,radical,dimension:0,genericLength:length/(f.length-1),
      supportMap:{parameter:r.print(parameter),polynomial:f.map(encode),coordinates:coords.map(p=>p.map(encode))}}};
  }
  if(split.pieces.length>1){
    const h=split.pieces[0].row;
    let g:P=new Map();
    for(let k=uni.leading(h).powers[0];k>=0;k--){
      g=r.divide(r.mul(g,parameter),basis).r;
      const q=h.get(String(k));
      if(q)g=r.sum(g,r.scalar(q.value));
    }
    return {guard:g};
  }
  return {};
}

function principal(r:Ring,p:P,graph:P[],dimension:number,extended:boolean){
  const data=factor(r,p,extended);
  if(!data?.complete)return;
  // Graph variables have been eliminated, so the remaining principal
  // ideal is in a polynomial ring. The powers of its distinct prime
  // factors intersect to the original ideal in that ring.
  return data.pieces.map(({row,power,multiplicity}):Primary=>({
    basis:r.basis([...graph,power]),radical:r.basis([...graph,row]),dimension,genericLength:multiplicity
  }));
}

// Pure dependent heads make the quotient finite FREE over Q[free].
// A field fibre has a primitive element of the full module rank. Lift
// that element: its monic characteristic polynomial specializes to an
// irreducible polynomial of the same degree. By Gauss it is irreducible
// over Q(free). The generic algebra is a field and freeness injects the
// original algebra into it. Reducible fibres never imply reducibility.
function fieldFibre(lex:Ring,rows:P[],n:number){
  const dep=lex.fork(lex.names.slice(0,n),'grevlex');
  const heads=rows.map(p=>lex.leading(p).powers);
  if(heads.some(h=>h.slice(n).some(Boolean)))return;
  const {rank,degree}=standardBoxes(dep,heads.map(h=>dep.term(h.slice(0,n))));
  if(rank!==0||degree>32n)return;
  for(const sample of [0n,1n,-1n,2n]){
    // 0 and signed units are safe even at the sparse exponent limit.
    // Avoid allocating 2^k before the coefficient guard can run.
    if(sample===2n&&rows.some(p=>[...p.values()].some(t=>t.powers.slice(n).reduce((a,b)=>a+b,0)>=4096)))continue;
    const b=dep.basis(rows.map(p=>{
      const q:P=new Map();
      for(const {powers,value} of p.values()){
        const k=powers.slice(n).reduce((a,b)=>a+b,0);
        dep.append(q,powers.slice(0,n),times(value,[sample**BigInt(k),1n]));
      }
      return q;
    }));
    const fibre=standardBoxes(dep,b);
    if(fibre.rank!==0||fibre.degree!==degree)return;
    const {f}=supportParameter(dep,b,Number(degree));
    if(f.length-1!==Number(degree))continue;
    const uni=lex.fork(['t']),h:P=new Map();
    f.forEach((q,i)=>{if(q[0])uni.append(h,[i],q);});
    const parts=factor(uni,h);
    if(parts?.complete&&parts.pieces.length===1)return true;
  }
}

// Look for a regular sequence generating the entire ideal. A minimal
// Groebner basis may contain more rows than an ideal generating set.
function regularGenerators(r:Ring,basis:P[],height:number){
  if(basis.length===height)return basis;
  const ordered=basis.slice().sort((a,b)=>a.size-b.size);
  function search(start:number,rows:P[]):P[]|undefined{
    if(rows.length===height){
      const b=r.basis(rows);
      if(basis.every(p=>!r.divide(p,b).r.size))return rows;
      return;
    }
    for(let i=start;i<=ordered.length-height+rows.length;i++){
      r.spend(1);
      const result=search(i+1,[...rows,ordered[i]]);
      if(result)return result;
    }
  }
  return search(0,[]);
}

// After localization at a prime of J=(u_1,...,u_c), height c makes
// these parameters a regular sequence. For an Artinian monomial
// staircase in u, the quotient has one copy of R/J per standard
// monomial in its filtration (gr_J R is a polynomial ring over R/J).
// This counts generic lengths even if J is itself nonreduced. There
// are no embedded primes, so separating its supports by principal
// opens recovers exactly the primary components of the ORIGINAL ideal.
function thickening(r:Ring,basis:P[],source:P[],rank:number,depth:number){
  const height=r.names.length-rank;
  const model=powerRows(r,source,height);
  if(!model)return;
  const support=r.basis(model.rows);
  if(standardBoxes(r,support).rank!==rank)return;
  const parts=decompose(r,support,model.rows,depth+1,true);
  if(!parts.length||parts.some(part=>part.dimension!==rank))return;
  const result:Primary[]=[];
  for(const part of parts){
    const length=BigInt(part.genericLength)*model.weight;
    if(length>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('准素分量长度超出整数范围');
    let rows=basis;
    if(!rank&&parts.length>1){
      // In a finite local ring the maximal ideal to the power of the
      // length vanishes. At any other closed point at least one of
      // these generators is a unit. No geometric splitting is needed.
      const constraints=part.radical.map(p=>{
        let f=p,value=r.scalar();
        for(let k=length;k>0n;){
          if(k&1n)value=r.divide(r.mul(value,f),basis).r;
          k>>=1n;
          if(k)f=r.divide(r.mul(f,f),basis).r;
        }
        return value;
      });
      rows=r.basis([...rows,...constraints]);
    }else{
      for(const other of parts)if(other!==part){
        const h=other.radical.find(p=>r.divide(p,part.radical).r.size);
        if(!h)return;
        rows=r.basis(outside(r,rows,h));
      }
    }
    if(rows.some(constant)||rows.some(p=>r.divide(p,part.radical).r.size))return;
    result.push({...part,basis:rows,genericLength:Number(length)});
  }
  return result;
}

// One extra equation can be h*M in regular parameters, where h cuts
// a special fibre and M is a transverse monomial. For I=(A,h*M) put
// K=(A,M). Require h to cut the dimension of the support of A. In
// that case h is regular modulo K by the same transverse filtration,
// and K intersect (A,h) = I. Keeping the WHOLE closed fibre retains
// embedded primes where several branches of K meet.
function exceptionalFibre(r:Ring,source:P[],rank:number,depth:number){
  const height=r.names.length-rank;
  if(source.length!==height+1||!source.every(p=>p.size))return;
  for(let i=source.length-1;i>=0;i--){
    const rest=source.filter((_,j)=>i!==j);
    const model=powerRows(r,rest,height);
    if(!model||model.factors.length!==height)continue;
    let h=source[i],product=r.scalar();
    for(const {root,exponent} of model.factors){
      for(let k=0;k<exponent;k++){
        const {r:rem,q:[q]}=r.divide(h,[root]);
        if(rem.size)break;
        h=q;product=r.mul(product,root);
      }
    }
    if(constant(h)||constant(product))continue;
    const transverse=[...rest,product];
    // A repeated coefficient can be a lower-order parameter itself.
    // Test the dimension, never the value at a convenient sample.
    const closed=r.basis([...model.rows,h]);
    if(standardBoxes(r,closed).rank>=rank)continue;
    const parts=thickening(r,r.basis(transverse),transverse,rank,depth);
    if(!parts)continue;
    const extra=[...rest,h];
    return [...parts,...decompose(r,r.basis(extra),extra,depth+1,true)];
  }
}

function decompose(r:Ring,basis:P[],source:P[],depth:number,extended:boolean):Primary[]{
  if(depth>64)throw new Error('准素分解超出递归预算');
  if(basis.some(constant))return [];
  const {rank,degree}=standardBoxes(r,basis);
  let projection:(()=>boolean|undefined)|undefined;
  let generic:(()=>Primary[]|undefined)|undefined;
  let best:bigint|undefined;
  if(!basis.length)return [{basis:[],radical:[],dimension:rank,genericLength:1}];
  function split(g:P){
    if(!r.divide(g,basis).r.size)return;
    // residualIdeal proves I=R intersect K and keeps all nilpotents.
    const {residual,removed,exponent}=residualIdeal(r,basis,[[g]]);
    if(!exponent||residual.some(constant)||removed.some(constant))return;
    return [...decompose(r,residual,residual,depth+1,extended),...decompose(r,removed,removed,depth+1,extended)];
  }
  if(!rank){
    if(extended&&degree>2048n){
      const centre=coneCentre(r,basis,source);
      if(centre){
        if(degree>BigInt(Number.MAX_SAFE_INTEGER))throw new Error('准素分量长度超出整数范围');
        const radical=centre.map((q,i)=>r.sub(r.variable(i),r.scalar(q)));
        return [{basis,radical,dimension:0,genericLength:Number(degree),
          supportMap:{parameter:'0',polynomial:['0','1'],coordinates:centre.map(q=>[encode(q)])}}];
      }
    }
    if(extended&&source.length>=r.names.length){
      const layers=thickening(r,basis,source,rank,depth);
      if(layers)return layers;
    }
    const {part,guard}=finite(r,basis,Number(degree),extended);
    if(part)return [part];
    if(guard){
      const pieces=split(guard);
      if(pieces)return pieces;
    }
  }else{
    if(extended){
      const coordinate=monomialParts(r,basis);
      if(coordinate)return coordinate;
    }
    if(extended&&(latticePrime(r,basis,r.names.length-rank)||productPrime(r,basis,r.names.length-rank)))
      return [{basis,radical:basis,dimension:rank,genericLength:1}];
    if(basis.length===1){
      // In a UFD, (m f) = (m) intersect (f) after removing all
      // coordinate factors from f. Keep high exponents out of the
      // dense factorizer, even when the remaining factor is nonlinear.
      if(extended&&basis[0].size>1){
        const h=r.names.map((_,i)=>Math.min(...[...basis[0].values()].map(t=>t.powers[i])));
        if(h.some(Boolean)){
          const m=r.term(h),{q:[p],r:tail}=r.divide(basis[0],[m]);
          if(tail.size||!p.size)throw new Error('坐标因子整除失败');
          return [...decompose(r,[m],[m],depth+1,true),...decompose(r,[p],[p],depth+1,true)];
        }
      }
      const parts=principal(r,basis[0],[],rank,extended);
      if(parts)return parts;
    }
    if(extended&&source.length>=2){
      const layers=thickening(r,basis,source,rank,depth);
      if(layers)return layers;
      const border=exceptionalFibre(r,source,rank,depth);
      if(border)return border;
    }
    // For a height c ideal generated by c elements, J^k/J^(k+1)
    // is free over R/J on the degree k products of these parameters.
    // Thus J^e has no embedded components. If the primary factors are
    // complete intersections too, their e-th powers are primary and
    // agree with J^e at each minimal prime, hence intersect to J^e.
    const height=r.names.length-rank;
    const power=extended&&ordinaryPower(r,source,height);
    if(power){
      const parts=decompose(r,r.basis(power.roots),power.roots,depth+1,extended);
      if(parts.every(p=>p.dimension===rank)){
        const lifted:Primary[]=[];
        for(const part of parts){
          const genericLength=part.genericLength*power.weight;
          if(!Number.isSafeInteger(genericLength))throw new Error('泛长超出整数范围');
          if(parts.length===1){lifted.push({...part,basis,genericLength});break;}
          const rows=regularGenerators(r,part.basis,height);
          if(!rows)break;
          const thick=r.basis(ordinaryProducts(r,rows,power.e));
          if(source.some(p=>r.divide(p,thick).r.size))throw new Error('幂理想未通过分量回代');
          lifted.push({...part,basis:thick,genericLength});
        }
        if(lifted.length===parts.length)return lifted;
      }
    }
    for(const {lex,rows,back,n} of graphOrders(r,basis,rank,extended)){
      const graph=rows.filter(p=>lex.leading(p).powers.reduce((a,b)=>a+b,0)===1);
      if(graph.length===rows.length)return [{basis,radical:basis,dimension:rank,genericLength:1}];
      if(graph.length&&graph.length+1===rows.length){
        const p=rows.find(p=>!graph.includes(p))!;
        const parts=principal(r,back(p),graph.map(back),rank,extended);
        if(parts)return parts;
      }
      const proof=graphThickening(lex,rows,n);
      if(proof)return [{basis,radical:r.basis(proof.radical.map(back)),dimension:rank,genericLength:proof.length}];
      // Different free axes can multiply the fibre length. Use the
      // smallest staircase already seen instead of factoring the first
      // primitive-element polynomial, whose degree may be much higher.
      const profile=extended&&fibre(lex,rows,n);
      if(profile&&(best===undefined||profile.degree<best)){
        best=profile.degree;
        generic=()=>{
          const data=genericFibre(lex,rows,n,profile,factor,fieldFibre);
          if(!data)return;
          if('guard' in data){
            if(!data.other)return split(back(data.guard));
            // The two factors are coprime over the parameter field.
            // Saturating *both* opens avoids artificial embedded points
            // over zeros of their resultant. Their intersection equals
            // I after localization, and I has no parameter torsion.
            const parts=[data.guard,data.other].map(p=>{
              const h=lex.divide(p,rows).r;
              const part=r.basis(outside(lex,rows,h).map(back));
              if(part.some(constant)||part.every(g=>!r.divide(g,basis).r.size))
                throw new Error('泛纤维投影未严格分离支撑');
              return part;
            });
            return parts.flatMap(part=>decompose(r,part,part,depth+1,extended));
          }
          const radical=data.radical===rows?basis:r.basis(data.radical.map(back));
          if(basis.some(p=>r.divide(p,radical).r.size))throw new Error('泛纤维支撑未包含原理想');
          return [{basis,radical,dimension:rank,genericLength:data.length}];
        };
      }
      if((!projection||profile&&profile.degree===best)&&rows.every(p=>!lex.leading(p).powers.slice(n).some(Boolean)))
        projection=()=>fieldFibre(lex,rows,n);
    }
    // Powers of a regular sequence defining a prime ideal have a
    // filtration by copies of the domain obtained after removing the
    // powers. All zero-divisors therefore belong to that same prime.
    if(source.length===r.names.length-rank&&source.every(p=>p.size)){
      const roots=source.map(p=>factor(r,p,extended)).flatMap(d=>d?.pieces.length===1?d.pieces:[]);
      if(roots.length===source.length&&roots.some(h=>h.multiplicity>1)){
        const small=r.basis(roots.map(h=>h.row));
        const parts=decompose(r,small,small,depth+1,extended);
        if(parts.length===1&&parts[0].dimension===rank&&parts[0].radical.every(p=>!r.divide(p,small).r.size)){
          const genericLength=roots.reduce((a,b)=>a*b.multiplicity,1);
          if(!Number.isSafeInteger(genericLength))throw new Error('准素分量长度超出整数范围');
          return [{basis,radical:small,dimension:rank,genericLength}];
        }
      }
    }
  }
  const tried=new Set<string>();
  for(const row of [...source,...basis]){
    if(!row.size)continue;
    const key=r.print(row);
    if(tried.has(key))continue;
    tried.add(key);
    const factors=factor(r,row,extended);
    if(!factors||factors.pieces.length<2)continue;
    for(const {row:g} of factors.pieces){
      const parts=split(g);
      if(parts)return parts;
    }
  }
  if(projection?.())return [{basis,radical:basis,dimension:rank,genericLength:1}];
  const parts=generic?.();
  if(parts)return parts;
  throw new Error('尚未认证所有分量的准素性');
}

export function primaryDecomposition(ring:Ring,source:P[],options:{extended?:boolean}={}):Decomposition{
  return primarySystem(ring,source,options).decomposition;
}

// Keep the normalized initial ideal even if a subsequent decomposition
// cannot be certified. The public solver need not build that basis again
// in a smaller ring just to decide dimension or recover a cone.
export function primarySystem(ring:Ring,source:P[],options:{extended?:boolean}={}):
    {r:Ring;initial?:P[];decomposition:Decomposition;graph?:ReturnType<typeof translatedMonomials>}{
  const work=ring.fork(ring.names,'grevlex');
  let r=work;
  const contains=(a:P[],b:P[])=>b.every(p=>!r.divide(p,a).r.size);
  const intersect=(a:P[],b:P[])=>r.basis(intersectIdeals(r,a,b,undefined,'large'));
  let initial:P[]|undefined;
  try{
    checkGenerators(r,source);
    if(options.extended)r=work.sparseBasisRing(graphPriority(work,source));
    const graph=options.extended?translatedMonomials(r,source):undefined;
    if(graph)r=graph.r;
    initial=graph?.initial??r.basis(source);
    const parts:Primary[]=graph?.parts??decompose(r,initial,source,0,!!options.extended);
    const other=(i:number)=>parts.filter((_,j)=>j!==i);
    // An embedded component may be redundant even if no single other
    // component can remove it. Test containment of their intersection.
    // Containment in a P-primary ideal can be tested after localizing
    // at P. Incomparable components become units there. The remaining
    // components, and their intersection, contract back unchanged.
    const cache=new Map<string,P[]>();
    const ids=new Map(parts.map((p,i)=>[p,i]));
    for(let i=parts.length-1;i>=0&&parts.length>1;i--){
      const p=parts[i],rest=other(i).filter(q=>contains(p.radical,q.radical));
      if(!rest.length)continue;
      const key=rest.map(q=>ids.get(q)).join();
      let joint=cache.get(key);
      if(!joint){
        joint=rest.map(q=>q.basis).reduce(intersect);
        cache.set(key,joint);
      }
      if(contains(p.basis,joint))parts.splice(i,1);
    }
    const print=(p:P)=>r.print(p);
    const components=parts.map(({basis,radical,dimension,genericLength,supportMap},i)=>{
      const contained=other(i).filter(q=>contains(radical,q.radical));
      if(contained.some(q=>contains(q.radical,radical)))throw new Error('同素根分量尚未合并');
      return {basis:basis.map(print),radicalBasis:radical.map(print),dimension,genericLength,
        embedded:!!contained.length,...(supportMap&&{supportMap})};
    });
    return {r,initial,decomposition:{field:'Q',complete:true,components},
      ...graph&&graph.model.parts.length===components.length&&{graph}};
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&
      (!(error instanceof Error)||error.constructor!==Error||error.name!=='Error'))throw error;
    return {r,initial,decomposition:{field:'Q',complete:false,components:[],reason:error.message}};
  }
}
