import {intersectIdeals} from './ag-closure.ts';
import {standardBoxes} from './ag-invariants.ts';
import {factorForm} from './form-factors.ts';
import {absoluteFactors} from './form-factors-absolute.ts';
import {constant,type Ring} from './ideal.ts';
import {coefficient,PolynomialBudgetError,times,type Polynomial as P} from './polynomial.ts';
import {graphOrders,graphThickening} from './primary-graph.ts';
import {residualIdeal} from './residual-ideal.ts';
import {encode} from './roots.ts';
import {supportParameter} from './trace-quotient.ts';

type SupportMap={parameter:string;polynomial:string[];coordinates:string[][]};
type Primary={basis:P[];radical:P[];dimension:number;genericLength:number;supportMap?:SupportMap};
type Component={basis:string[];radicalBasis:string[];dimension:number;genericLength:number;embedded:boolean;supportMap?:SupportMap};
export type Decomposition={field:'Q';complete:boolean;components:Component[];reason?:string};

// Homogenize only the active axes. An irreducibility certificate over
// Q descends to the affine ring: the homogenization has no infinity
// factor. Check the dehomogenized product in the original ring too.
function factor(r:Ring,p:P,extended=false){
  const terms=[...p.values()],axes=r.names.map((_,i)=>i).filter(i=>terms.some(t=>t.powers[i]));
  const degree=Math.max(...terms.map(t=>t.powers.reduce((s,n)=>s+n,0)));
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
  if(!degree||degree>64||axes.length>3)return;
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
function finite(r:Ring,basis:P[],length:number):{part?:Primary;guard?:P}{
  const {f,coords,parameter,radical}=supportParameter(r,basis,length);
  const uni=r.fork(['t']),row:P=new Map();
  f.forEach((q,i)=>{if(q[0])uni.append(row,[i],q);});
  const split=factor(uni,row);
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

function decompose(r:Ring,basis:P[],source:P[],depth:number,extended:boolean):Primary[]{
  if(depth>64)throw new Error('准素分解超出递归预算');
  if(basis.some(constant))return [];
  const {rank,degree}=standardBoxes(r,basis);
  let projection:(()=>boolean|undefined)|undefined;
  if(!basis.length)return [{basis:[],radical:[],dimension:rank,genericLength:1}];
  function split(g:P){
    if(!r.divide(g,basis).r.size)return;
    // residualIdeal proves I=R intersect K and keeps all nilpotents.
    const {residual,removed,exponent}=residualIdeal(r,basis,[[g]]);
    if(!exponent||residual.some(constant)||removed.some(constant))return;
    return [...decompose(r,residual,residual,depth+1,extended),...decompose(r,removed,removed,depth+1,extended)];
  }
  if(!rank){
    const {part,guard}=finite(r,basis,Number(degree));
    if(part)return [part];
    if(guard){
      const pieces=split(guard);
      if(pieces)return pieces;
    }
  }else{
    if(basis.length===1){
      const parts=principal(r,basis[0],[],rank,extended);
      if(parts)return parts;
    }
    for(const {lex,rows,back,n} of graphOrders(r,basis,rank)){
      const graph=rows.filter(p=>lex.leading(p).powers.reduce((a,b)=>a+b,0)===1);
      if(graph.length===rows.length)return [{basis,radical:basis,dimension:rank,genericLength:1}];
      if(graph.length&&graph.length+1===rows.length){
        const p=rows.find(p=>!graph.includes(p))!;
        const parts=principal(r,back(p),graph.map(back),rank,extended);
        if(parts)return parts;
      }
      const proof=graphThickening(lex,rows,n);
      if(proof)return [{basis,radical:r.basis(proof.radical.map(back)),dimension:rank,genericLength:proof.length}];
      if(!projection&&rows.every(p=>!lex.leading(p).powers.slice(n).some(Boolean)))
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
  throw new Error('尚未认证所有分量的准素性');
}

export function primaryDecomposition(ring:Ring,source:P[],options:{extended?:boolean}={}):Decomposition{
  const r=ring.fork(ring.names,'grevlex');
  const contains=(a:P[],b:P[])=>b.every(p=>!r.divide(p,a).r.size);
  const intersect=(a:P[],b:P[])=>r.basis(intersectIdeals(r,a,b,undefined,'large'));
  try{
    const parts=decompose(r,r.basis(source),source,0,!!options.extended);
    const other=(i:number)=>parts.filter((_,j)=>j!==i);
    // An embedded component may be redundant even if no single other
    // component can remove it. Test containment of their intersection.
    for(let i=parts.length-1;i>=0&&parts.length>1;i--){
      const p=parts[i],rest=other(i);
      if(!rest.some(q=>contains(p.radical,q.radical)))continue;
      if(contains(p.basis,rest.map(q=>q.basis).reduce(intersect)))parts.splice(i,1);
    }
    const print=(p:P)=>r.print(p);
    const components=parts.map(({basis,radical,dimension,genericLength,supportMap},i)=>{
      const contained=other(i).filter(q=>contains(radical,q.radical));
      if(contained.some(q=>contains(q.radical,radical)))throw new Error('同素根分量尚未合并');
      return {basis:basis.map(print),radicalBasis:radical.map(print),dimension,genericLength,
        embedded:!!contained.length,...(supportMap&&{supportMap})};
    });
    return {field:'Q',complete:true,components};
  }catch(error){
    if(!(error instanceof PolynomialBudgetError)&&
      (!(error instanceof Error)||error.constructor!==Error||error.name!=='Error'))throw error;
    return {field:'Q',complete:false,components:[],reason:error.message};
  }
}
