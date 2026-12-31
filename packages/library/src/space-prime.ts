import {standardBoxes} from './ag-invariants.ts';
import {formEquation,formPolynomial} from './common-surface.ts';
import {factorForm} from './form-factors.ts';
import {Ring} from './ideal.ts';
import {times,type Polynomial as P} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {common,zero,type Poly} from './roots.ts';

function gcd(a:number,b:number){
  while(b)[a,b]=[b,a%b];
  return Math.abs(a);
}
function difference(p:P){
  const [a,b]=p.values();
  return a.powers.map((n,i)=>n-b.powers[i]);
}

// A height-two complete intersection in four variables is unmixed.
// If the cone meets H=0 in dimension at most one, H is in no associated
// prime. Thus the homogeneous quotient injects into its localization:
// a domain there proves primality including at the projective boundary.
function properBoundary(r:Ring,basis:P[],i:number){
  const coordinate=r.variable(i);
  return standardBoxes(r,r.basis([coordinate,...basis])).rank<=1;
}

// Over the torus the two binomials are characters equal to nonzero
// constants. The gcd of the maximal minors is the index of their row
// lattice in its saturation. Index one allows the characters to extend
// to a Laurent coordinate basis over C, hence gives a prime there.
function toric(r:Ring,forms:P[],basis:P[]){
  if(forms.some(f=>f.size!==2))return false;
  const [a,b]=forms.map(difference);
  let index=0;
  for(let i=0;i<4;i++)for(let j=0;j<i;j++)
    index=gcd(index,a[i]*b[j]-a[j]*b[i]);
  return index===1&&r.names.every((_,i)=>properBoundary(r,basis,i));
}

// The graph variable (axis 0) has already been eliminated. In C[u,v]
// a primitive linear polynomial in u is irreducible. In higher degrees
// apply Eisenstein at a root of the common lower coefficients where the
// constant coefficient has a simple zero. Taking the radical before the
// derivative test is essential, e.g. u^3-v^6 has no such root.
function planePrime(r:Ring,p:P){
  if(!p.size||[...p.values()].some(t=>t.powers[0]))return false;
  if(p.size===2){
    const [a,b]=p.values();
    if(a.powers.every((d,i)=>!d||!b.powers[i])&&difference(p).reduce(gcd,0)===1)return true;
  }
  for(const axis of [1,2]){
    const rows:Poly[]=[];
    for(const {powers,value} of p.values()){
      const a=powers[axis],b=powers[3-axis];
      while(rows.length<=a)rows.push([]);
      while(rows[a].length<=b)rows[a].push(zero);
      rows[a][b]=value;
    }
    if(rows.length<2)continue;
    const top=rows.pop()!;
    r.spend((1+p.size)*rows.length);
    const coefficients=rows.filter(v=>v.length);
    if(!coefficients.length){
      if(rows.length===1&&top.length===1)return true;
      continue;
    }
    const lower=coefficients.reduce(common);
    if(common(top,lower).length>1)continue;
    if(rows.length===1)return true;
    if(lower.length<=1||rows[0].length<=1)continue;
    const roots=squareFree(lower);
    const derivative=rows[0].slice(1).map((c,j)=>times(c,[BigInt(j+1),1n]));
    if(common(roots,derivative).length<roots.length)return true;
  }
  return false;
}

// Look for an exact graph equation X*H^(d-1)-P(Y,Z,H) in the input
// or its homogeneous basis. In the patch H=1 the remaining affine
// ideal must have ONE absolutely irreducible generator. The graph row
// belongs to the original ideal, so the reductions prove both inclusions.
function* models(r:Ring,forms:P[],basis:P[]){
  const rows=[...forms,...basis];
  for(const h of [3,0,1,2]){
    const axes=[0,1,2,3].filter(i=>i!==h);
    let checked=false;
    for(const x of axes){
      const relation=rows.find(p=>{
        r.spend(1+p.size);
        const terms=[...p.values()].filter(t=>t.powers[x]);
        return terms.length===1&&terms[0].powers[x]===1&&
          terms[0].powers.every((n,i)=>!n||i===x||i===h);
      });
      if(!relation)continue;
      if(!checked&&!properBoundary(r,basis,h))break;
      checked=true;
      const order=[x,...axes.filter(i=>i!==x)];
      const a=r.fork(order.map(i=>r.names[i]),'lex');
      function patch(p:P){
        const q:P=new Map();
        for(const t of p.values())a.append(q,order.map(i=>t.powers[i]),t.value);
        return q;
      }
      const graph=patch(relation);
      const model=a.basis(forms.map(p=>a.divide(patch(p),[graph]).r));
      if(model.length===1)yield {a,h,order,relation,graph,patch,model:model[0]};
    }
  }
}

// Called after the request has already certified height two and the
// complete-intersection degree. Preserve room for smooth/pencil tests.
export function singularPrime(r:Ring,forms:P[],basis:P[]){
  try{return r.optional(155000,()=>{
    if(toric(r,forms,basis))return true;
    for(const {a,model} of models(r,forms,basis))if(planePrime(a,model))return true;
    return false;
  });}
  catch{return false;}
}

function lift(r:Ring,p:P,h:number,order:number[]){
  const terms=[...p.values()];
  const degree=Math.max(...terms.map(t=>t.powers.reduce((a,b)=>a+b,0)));
  const result:P=new Map();
  for(const t of terms){
    const powers=[0,0,0,0];
    powers[h]=degree;
    order.forEach((axis,i)=>{
      powers[axis]=t.powers[i];
      powers[h]-=t.powers[i];
    });
    r.append(result,powers,t.value);
  }
  return result;
}

// The affine plane model may factor even though neither input surface
// does. Compress each factor modulo the graph in degree order before
// homogenizing. A naive lift can introduce entire curves at infinity.
// Accept only equality of the two HOMOGENEOUS ideals, in both directions,
// and send every recovered branch through the usual primality checks.
export function graphProducts(r:Ring,forms:P[],basis:P[]){
  let tried=0;
  for(const {a,h,order,relation,graph,patch,model} of models(r,forms,basis)){
    const equation=formEquation(lift(r,model,h,order));
    if(equation.degree<2||equation.degree>32)continue;
    if(++tried>3)return;
    const {factors}=factorForm(equation);
    if(factors.length===1&&factors[0].multiplicity===1)continue;
    const graded=a.fork(a.names,'grevlex');
    let product=r.scalar();
    const parts=factors.map(({equation,multiplicity})=>{
      const reduced=graded.divide(patch(formPolynomial(equation)),[graph]).r;
      const factor=lift(r,reduced,h,order);
      for(let j=0;j<multiplicity;j++)product=r.mul(product,factor);
      return {equation:formEquation(factor),multiplicity};
    });
    if(r.divide(product,basis).r.size||r.divide(relation,basis).r.size)continue;
    const check=r.basis([relation,product]);
    if(forms.some(p=>r.divide(p,check).r.size))continue;
    return {first:[{equation:formEquation(relation),multiplicity:1}],second:parts};
  }
}
