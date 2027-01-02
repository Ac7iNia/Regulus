import {mathLimits,type Equation,type IdealSolution} from '@projective3d/contracts';
import {checkGenerators} from './ag-basis.ts';
import {isolatePointLayers} from './complex-isolation.ts';
import {selectedField} from './equations.ts';
import {type Ring,univariate} from './ideal.ts';
import {certifiedNonRealDisks,isolatedNonRealDisks,type RootDisk} from './isolated-disks.ts';
import {coefficient,type Polynomial as P} from './polynomial.ts';
import {decompose,encode,type Poly} from './roots.ts';
import {selectedBlock} from './selected-blocks.ts';
import {traceQuotient} from './trace-quotient.ts';

type Product=NonNullable<IdealSolution['nonRealProduct']>;
type Layer=Product['factors'][number][number];
type Parameter={coefficients:string[]}&({disk:RootDisk}|{interval:readonly [string,string]});
const limit=mathLimits.extendedIsolatedDegreeLimit;
const same=(v:readonly string[],w:readonly string[])=>Array.isArray(v)&&v.length===w.length&&w.every((x,i)=>x===v[i]);

// Put explicit graph variables first. A reduced lex basis consisting of
// X_i - h_i(U) and univariate F_j(U_j) presents the whole quotient as
// a tensor product, including nilpotents. The U_j themselves occur in
// the tuple, so no distinct tuples merge and reality is componentwise.
function shape(r:Ring,system:P[]){
  checkGenerators(r,system);
  const ids=r.names.map((_,i)=>i),front=ids.filter(i=>{
    const terms=system.flatMap(p=>[...p.values()].filter(t=>t.powers[i]));
    return terms.length===1&&terms[0].powers.reduce((a,b)=>a+b,0)===1;
  });
  const order=front.concat(ids.filter(i=>!front.includes(i)));
  const q=r.fork(order.map(i=>r.names[i]),'lex').eliminationRing();
  const source=system.map(p=>{
    const a:P=new Map();
    for(const {powers,value} of p.values())q.append(a,order.map(i=>powers[i]),value);
    return a;
  });
  const basis=q.basis(source);
  if(basis.length!==ids.length)return;
  const rows=new Map<number,Poly>(),images=new Map<number,P>();
  for(const p of basis){
    const {powers}=q.leading(p),i=powers.findIndex(Boolean);
    if(i<0||powers.some((v,k)=>k!==i&&v)||images.has(i))return;
    const x=q.variable(i);
    if(powers[i]===1)images.set(i,q.sub(x,p));
    else{
      if(powers[i]>limit||[...p.values()].some(t=>t.powers.some((k,j)=>k&&j!==i)))return;
      rows.set(i,univariate(p,i));
      images.set(i,x);
    }
  }
  if(rows.size<2)return;
  for(const h of images.values())for(const {powers} of h.values())
    if(powers.some((d,i)=>d&&!rows.has(i)))return;
  if(source.some(p=>q.divide(p,basis).r.size))return;
  const axes=ids.filter(i=>rows.has(order.indexOf(i)));
  return {axes,map:ids.map(i=>q.print(images.get(order.indexOf(i))!)),
    rows:axes.map(i=>rows.get(order.indexOf(i))!)};
}

function product(r:Ring,system:P[],solution:IdealSolution,saved?:Product):Product|undefined{
  const model=shape(r,system);
  if(!model||solution.status!=='finite'||!solution.nonReal||!Array.isArray(solution.roots))return;
  const {axes,map,rows}=model;
  if(saved&&(!Array.isArray(saved.axes)||saved.axes.length!==axes.length||
    axes.some((i,j)=>i!==saved.axes[j])||!same(saved.map,map)||
    !Array.isArray(saved.factors)||saved.factors.length!==axes.length))return;
  const factors:Layer[][]=[];
  let degree=1,support=1,real=[1];
  for(const [i,p] of rows.entries()){
    r.spend(p.length*p.length);
    const parts=decompose(p),layers:Layer[]=[];
    const stored=saved?.factors[i];
    if(saved&&(!Array.isArray(stored)||stored.length!==parts.factors.length))return;
    let size=0;
    for(const [j,{coefficients,multiplicity,nonReal}] of parts.factors.entries()){
      const f=coefficients.map(coefficient);
      const intervals=parts.roots.filter(t=>t.multiplicity===multiplicity)
        .map(({interval:[l,h]})=>[encode(l),encode(h)] as const);
      const layer=stored?.[j];
      if(saved&&(!layer||!same(layer.coefficients,coefficients)||layer.multiplicity!==multiplicity||
        !Array.isArray(layer.intervals)||layer.intervals.length!==intervals.length||
        intervals.some((interval,k)=>!same(layer.intervals[k],interval))))return;
      const disks=layer?layer.disks:isolatedNonRealDisks(f,nonReal,r);
      if(!Array.isArray(disks)||disks.length!==nonReal||layer&&!certifiedNonRealDisks(f,disks,r))return;
      size+=intervals.length+disks.length;
      layers.push({coefficients,multiplicity,intervals,disks});
    }
    factors.push(layers);
    support*=size;
    degree*=p.length-1;
    if(!Number.isSafeInteger(degree)||support>512)return;
    real=real.flatMap(n=>parts.roots.map(t=>n*t.multiplicity));
  }
  const expected=solution.roots;
  if(degree!==solution.degree||support!==solution.supportDegree||real.length!==expected.length||
      degree-real.reduce((s,n)=>s+n,0)!==solution.nonReal)return;
  const lengths=expected.map(t=>t.multiplicity).sort((a,b)=>a-b);
  if(real.sort((a,b)=>a-b).some((n,j)=>n!==lengths[j]))return;
  const result={axes,map,factors};
  if(JSON.stringify(result).length<=mathLimits.requestBytes)return result;
}

// Optional extraction must leave all previously proved counts intact.
export function withProductIsolation(r:Ring,system:P[],solution:IdealSolution){
  if(r.names.length>1&&solution.status==='finite'&&solution.nonRealReason&&solution.nonReal&&
     !solution.complexRoots&&!solution.nonRealIsolation&&!solution.nonRealProduct)try{
    const nonRealProduct=r.optional(mathLimits.requestBytes/64,()=>product(r,system,solution));
    if(nonRealProduct&&JSON.stringify({...solution,nonRealProduct}).length<=mathLimits.requestBytes)
      return {...solution,nonRealProduct};
    // A coupled fibre may have no Cartesian splitting. Recover a single
    // separating parameter in the radical quotient instead. Only the
    // proposed factors and maps travel from the trace computation to
    // the independent replay against the source and original lengths.
    if(solution.supportDegree&&solution.supportDegree<=limit){
      const nonRealIsolation=r.optional(mathLimits.requestBytes/64,()=>{
        const q=r.fork(r.names,'grevlex');
        const projection=traceQuotient(q,q.basis(system),system,true);
        if(!projection?.complex||projection.degree!==solution.degree||
           projection.supportDegree!==solution.supportDegree||projection.nonReal!==solution.nonReal)return;
        return isolatePointLayers(r,system,{...solution,complex:projection.complex},true);
      });
      if(nonRealIsolation&&JSON.stringify({...solution,nonRealIsolation}).length<=mathLimits.requestBytes)
        return {...solution,nonRealIsolation};
    }
  }catch{/* Preserve the original reason when no product proof fits. */}
  return solution;
}

type Source=P[]|readonly Equation[];

function selectedSource(system:Source):system is readonly Equation[]{
  return Array.isArray(system)&&system.every((e:P|Equation)=>
    !(e instanceof Map)&&Array.isArray(e.terms)&&Number.isSafeInteger(e.degree));
}

// The norm includes roots of unselected coefficient embeddings. Rebuild
// the selected factor from the source, including the coefficient test,
// before comparing any slots. A product of the two raw degrees would
// incorrectly count every conjugate of the input coefficients.
function selectedProduct(r:Ring,system:readonly Equation[],solution:IdealSolution,saved:Product){
  if(r.names.join()!=='x,y,z'||solution.status!=='finite'||!Array.isArray(solution.roots)||
     solution.complexRoots||solution.complex||solution.nonRealIsolation||
     solution.projectiveLength!==undefined&&solution.projectiveLength!==solution.degree||
     !Array.isArray(saved.axes)||!Array.isArray(saved.factors)||saved.axes.length<2||
     saved.axes.length>r.names.length||saved.factors.length!==saved.axes.length)return;
  let bytes=0;
  for(const e of system){
    if(e.frame!==undefined||e.degree<0)return;
    for(const t of e.terms){
      if(typeof t.coefficient!=='string'||(bytes+=t.coefficient.length+4)>mathLimits.requestBytes||
         !Array.isArray(t.powers)||t.powers.length!==4)return;
      let degree=0;
      for(const k of t.powers){
        if(!Number.isSafeInteger(k)||k<0||k>65536)return;
        degree+=k;
      }
      if(degree!==e.degree)return;
    }
  }
  const field=selectedField(system.flatMap(e=>e.terms.map(t=>t.coefficient)));
  const rebuilt=selectedBlock(r,system,3,field,undefined,'extended'),proof=rebuilt?.nonRealProduct;
  if(!rebuilt||!proof||solution.degree!==rebuilt.degree||solution.supportDegree!==rebuilt.supportDegree||
     solution.nonReal!==rebuilt.nonReal||solution.roots.length!==rebuilt.roots.length||
     saved.axes.length!==proof.axes.length||!same(saved.map,proof.map))return;
  for(const [i,p] of rebuilt.roots.entries()){
    const q=solution.roots[i];
    if(!p.exact||!q.exact||p.multiplicity!==q.multiplicity||
       q.localMultiplicity!==undefined&&q.localMultiplicity!==p.multiplicity||
       !same(q.exact,p.exact)||!same(q.interval,p.interval))return;
  }
  for(const [i,axis] of proof.axes.entries()){
    const group=saved.factors[i];
    if(saved.axes[i]!==axis||!Array.isArray(group)||group.length!==proof.factors[i].length)return;
    for(const [k,expected] of proof.factors[i].entries()){
      const layer=group[k];
      if(layer.multiplicity!==expected.multiplicity||!same(layer.coefficients,expected.coefficients)||
         !Array.isArray(layer.intervals)||layer.intervals.length!==expected.intervals.length||
         expected.intervals.some((row,j)=>!same(layer.intervals[j],row))||
         !Array.isArray(layer.disks)||layer.disks.length!==expected.disks.length||
         expected.disks.some((row,j)=>!same(layer.disks[j],row)))return;
    }
  }
  return proof;
}

function verified(r:Ring,system:Source,solution:IdealSolution){
  try{
    const [original,value]=structuredClone([system,solution] as const);
    if(!value.nonRealProduct||!original.length)return;
    if(selectedSource(original))return selectedProduct(r,original,value,value.nonRealProduct);
    return product(r,original,value,value.nonRealProduct);
  }catch{/* A malformed or unverified object has no extraction slots. */}
}
export function verifyProductIsolation(r:Ring,system:Source,solution:IdealSolution){
  return !!verified(r,system,solution);
}

/** A one-based geometric slot. Multiplicity is the product of the
 * parameter lengths. A disk centre is never a coordinate of the point. */
export function isolatedProductPoint(r:Ring,system:Source,solution:IdealSolution,index:number){
  if(!Number.isSafeInteger(index)||index<1)return;
  const proof=verified(r,system,solution);
  if(!proof)return;
  const {axes,map,factors}=proof,parameters:Parameter[]=[];
  function visit(i:number,m:number,complex:boolean):number{
    if(i===factors.length)return complex&&!--index?m:0;
    for(const {coefficients,multiplicity,intervals,disks} of factors[i]){
      for(const interval of intervals){
        parameters[i]={coefficients,interval};
        const n=visit(i+1,m*multiplicity,complex);
        if(n)return n;
      }
      for(const disk of disks){
        parameters[i]={coefficients,disk};
        const n=visit(i+1,m*multiplicity,true);
        if(n)return n;
      }
    }
    return 0;
  }
  const multiplicity=visit(0,1,false);
  if(multiplicity)return {axes,map,parameters,multiplicity};
}
