import {mathLimits,type Equation,type IdealSolution} from '@projective3d/contracts';
import {checkGenerators} from './ag-basis.ts';
import {CoefficientField,selectedField} from './equations.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {certifiedNonRealDisks,isolatedNonRealDisks,projectedDisks} from './isolated-disks.ts';
import {coefficient,gcd,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,common,compare,decompose,difference,divide,divRem,encode,extensionProduct,negate,one,scale,valueAt,zero,type Poly} from './roots.ts';
import {coupledShapes,normModel,diskImageSign,rootImageSign,selectedRealTuples} from './selected-norm-isolation.ts';
import {residueProduct} from './selected-quotient.ts';
import {coordinateRelation} from './selected-basis.ts';
import {echelon} from './trace-quotient.ts';
import {sourceLayers,sourceLength} from './isolation-lengths.ts';
import {positiveRoot,rational} from './selected-field.ts';

type Layers=NonNullable<IdealSolution['nonRealIsolation']>;
const limit=mathLimits.extendedIsolatedDegreeLimit;
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;

// A disk locates the parameter, not any individual coordinate. An
// inverse linear expression for T proves both that distinct parameters
// give distinct tuples and that no nonreal parameter gives a real tuple.
export function separating(r:Ring,map:Poly[]){
  const sparse=(row:Poly)=>new Map(row.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));
  const reduce=echelon(r),basis:Poly[]=[],indices:number[]=[];
  for(const [i,x] of [[one],...map].entries())if(!reduce(sparse(x),true)){
    basis.push(x);indices.push(i);
  }
  let rest=[zero,one];
  const relation=reduce(sparse(rest));
  if(!relation)return;
  const line=Array<Q>(map.length+1).fill(zero);
  for(const [i,c] of relation.entries())if(c[0]){
    rest=add(rest,scale(basis[i],negate(c)));
    line[indices[i]]=c;
  }
  if(!rest.length)return line;
}

// One residue identity per original equation verifies *every* disk in
// a layer, without decoding approximate centres as algebraic numbers.
function replay(r:Ring,system:P[],f:Poly,map:Poly[],coefficientPowers?:Map<number,Poly>){
  const powers=map.map(p=>new Map<number,Poly>([[1,divRem(p,f).r]]));
  if(coefficientPowers)powers[powers.length-1]=coefficientPowers;
  function mul(a:Poly,b:Poly){
    r.spend(1+a.length*b.length);
    const p=residueProduct(f,a,b);
    if(p.some(oversizedCoefficient))throw new Error('隔离盘坐标回代超出预算');
    return p;
  }
  function power(i:number,k:number):Poly{
    const cached=powers[i].get(k);
    if(cached)return cached;
    const h=power(i,k>>1),square=mul(h,h);
    const result=k%2?mul(square,power(i,1)):square;
    powers[i].set(k,result);
    return result;
  }
  return system.every(p=>{
    let sum:Poly=[];
    for(const {powers:exponents,value} of p.values()){
      if(exponents.length!==map.length)return false;
      let term=[value];
      for(const [i,k] of exponents.entries()){
        if(!Number.isSafeInteger(k)||k<0||k>65536)return false;
        if(k)term=mul(term,power(i,k));
      }
      sum=add(sum,term);
      if(sum.some(oversizedCoefficient))return false;
    }
    return !sum.length;
  });
}

function selectedSource(r:Ring,source:Source):source is readonly Equation[]{
  if(r.names.join()!=='x,y,z')return false;
  for(const e of source){
    if(e instanceof Map||e.frame||!Number.isSafeInteger(e.degree)||e.degree<0||!Array.isArray(e.terms))return false;
    for(const t of e.terms)if(!Array.isArray(t.powers)||t.powers.length!==4||
      t.powers.some((k:number)=>!Number.isSafeInteger(k)||k<0)||t.powers.reduce((a:number,b:number)=>a+b,0)!==e.degree)return false;
  }
  return true;
}

// Only after replay has injected deg(f) distinct points into the source.
// Adding a monic equation in one new variable multiplies the spanning
// size by at most its degree. Further equations can only lower it. Try
// all triangular orders of the four original variables X,Y,Z,C.
function selectedLength(r:Ring,rows:P[],degree:number){
  checkGenerators(r,rows);
  const bounds=[1],full=15;
  for(let mask=0;mask<full;mask++)if(bounds[mask])for(const p of rows){
    r.spend(1+4*p.size);
    let active=0;
    for(const {powers} of p.values())powers.forEach((n,i)=>{if(n)active|=1<<i;});
    const next=active&~mask;
    if(!next||next&(next-1))continue;
    const axis=31-Math.clz32(next);
    let leading=0,constant=false;
    for(const {powers} of p.values()){
      const n=powers[axis];
      if(n>leading){
        leading=n;
        constant=powers.every((v,i)=>i===axis||!v);
      }else if(n===leading)constant=false;
    }
    if(constant&&leading*bounds[mask]<=degree){
      const j=mask|next;
      bounds[j]=Math.min(bounds[j]??degree,leading*bounds[mask]);
    }
  }
  return bounds[full]===degree||sourceLength(r,rows,degree);
}

// Reconstruct each input coefficient as a+b*c over the given embedding
// and verify the equality in that field before substituting c=P(T).
function selectedRows(r:Ring,equations:readonly Equation[],q:Q,sign:number){
  const source='sqrt('+encode(q)+')';
  const field=selectedField([source,...equations.flatMap(e=>e.terms.map(t=>t.coefficient))]);
  const c=scale(field.read(source),[BigInt(sign),1n]),j=c.findIndex(([n],k)=>k>0&&n!==0n);
  if(j<0||positiveRoot(q))throw new Error('所选根式或仿射坐标无效');
  const aux=r.fork(['x','y','z','_c']);
  const rows=equations.map(e=>{
    const row:P=new Map();
    for(const t of e.terms){
      const v=field.read(t.coefficient);
      // A redundant root chart need not express the same radical using
      // the same formal vector. Test both selected signs first.
      const b=field.zero(add(v,c.map(negate)))?one:field.zero(add(v,c))?negate(one):divide(v[j]??zero,c[j]);
      const a=difference(v[0]??zero,times(c[0]??zero,b));
      if(!field.zero(add(v,add([a],scale(c,b)).map(negate))))throw new Error('系数与原式不符');
      aux.append(row,[...t.powers.slice(0,3),0],a);
      aux.append(row,[...t.powers.slice(0,3),1],b);
    }
    return row;
  });
  const x=aux.variable(3);
  rows.push(aux.sub(aux.mul(x,x),aux.scalar(q)));
  return {aux,rows};
}

type Source=P[]|readonly Equation[];

// The old chart can use a different primitive element. For each axis
// isolate the roots of its projection, then prove membership and root
// index in the submitted field alone. No compositum is needed.
function realProjection(r:Ring,f:Poly,p:Poly){
  r.spend(f.length**3);
  const h=coordinateRelation(f,p),{roots}=decompose(h);
  const locate=(sign:(q:Q)=>number|bigint)=>roots.findIndex(({interval:[a,b]})=>
    compare(a,b)?sign(a)>0&&sign(b)<0:!sign(a));
  return {
    expected:({interval:[a,b]}:IdealSolution['roots'][number])=>
      locate(q=>rootImageSign(f,add(p,[negate(q)]),[coefficient(a),coefficient(b)])),
    actual:(s:string)=>{
      if(typeof s!=='string'||s.length>mathLimits.scalar||
          !(rational.test(s)||/^alg\([-\d,;/]+\)$/.test(s)))return -1;
      r.spend(1+s.length);
      if(rational.test(s)){
        const x=coefficient(s);
        if(oversizedCoefficient(x)||valueAt(h,x)[0])return -1;
        return locate(q=>compare(x,q));
      }
      const field=selectedField([s]);
      if(!(field instanceof CoefficientField)||field.dimension>18)return -1;
      const x=field.read(s);
      r.spend(1+field.dimension**2*h.length);
      const residue=h.reduceRight<Poly>((acc,q)=>{
        const v=add(residueProduct(field.f,acc,x),[q]);
        if(v.some(oversizedCoefficient))throw new Error('实点投影回验超出预算');
        return v;
      },[]);
      if(!field.zero(residue))return -1;
      return locate(q=>field.sign(add(x,[negate(q)])));
    }
  };
}

function realSlots(r:Ring,expected:IdealSolution['roots'],actual:IdealSolution['roots'],f:Poly,map:Poly[],legacy=false){
  if(actual.length!==expected.length)return false;
  const remaining=expected.slice();
  let projections:ReturnType<typeof realProjection>[]|undefined;
  for(const {exact} of actual){
    if(!Array.isArray(exact)||exact.length!==3)return false;
    let i=remaining.findIndex(row=>row.exact!.every((x,j)=>x===exact[j]));
    if(i<0&&legacy){
      projections??=map.map(p=>realProjection(r,f,p));
      const indices=projections.map((axis,j)=>axis.actual(exact[j]));
      if(indices.includes(-1))return false;
      i=remaining.findIndex(row=>projections!.every((axis,j)=>axis.expected(row)===indices[j]));
    }
    if(i<0)return false;
    remaining.splice(i,1);
  }
  return true;
}

// A length total alone cannot distinguish a missing component from a
// duplicated disk. Rebuild the trace partition from the submitted rows
// and check each layer against its own canonical coordinate residues.
// Sorted local lengths include layers with no nonreal support at all.
function weightedSelection(r:Ring,source:readonly Equation[],value:IdealSolution,layers:Layers){
  if(JSON.stringify(value).length>mathLimits.requestBytes)return false;
  const field=selectedField(source.flatMap(e=>e.terms.map(t=>t.coefficient)));
  const shape=coupledShapes(r,field,source);
  if(!shape||shape.total!==value.degree||shape.support!==value.supportDegree||
    value.projectiveLength!==undefined&&value.projectiveLength!==shape.total)return false;
  const equal=(a:readonly string[],b:Poly)=>Array.isArray(a)&&a.length===b.length&&b.every((q,i)=>a[i]===encode(q));
  let used=0,weight=0,reals=0;
  for(const {n,m,c,p,map,model} of shape.parts){
    const {f,interval,h}=model;
    const {rows,powers}=model.source(source);
    if(!separating(r,[...map,p])||!replay(r,rows,f,[...map,p],powers))return false;
    r.spend(f.length*f.length);
    const norm=decompose(f);
    if(norm.factors.length!==1||norm.factors[0].multiplicity!==1)return false;
    const roots=selectedRealTuples(norm,map,model.real);
    if(!roots||roots.length>n||!realSlots(r,roots,value.roots.filter(t=>t.multiplicity===m),f,map,shape.auxiliaryLength<=18))return false;
    const count=roots.length;
    reals+=count;
    if(count===n)continue;
    const layer=layers[used++],embedding=layer?.embedding;
    if(!embedding||layer.selection!==undefined||layer.multiplicity!==m||
       !equal(layer.coefficients,f)||!equal(embedding.map,p)||!equal(embedding.relation,h)||
       !equal(embedding.coordinate,c)||!Array.isArray(embedding.interval)||embedding.interval.length!==2||
       interval.some((v,i)=>v!==embedding.interval[i])||!Array.isArray(layer.map)||layer.map.length!==map.length||
       map.some((v,i)=>!equal(layer.map[i],v))||!Array.isArray(layer.disks)||layer.disks.length!==n-count||
       !certifiedNonRealDisks(f,layer.disks,r)||layer.disks.some((disk,i)=>i%2===0&&!model.contains(disk)))return false;
    weight+=m*(n-count);
  }
  return used===layers.length&&weight===value.nonReal&&reals===value.roots.length&&
    value.roots.every(t=>t.localMultiplicity===undefined||t.localMultiplicity===t.multiplicity);
}

/** Recheck all tuples and counts against the original rational equations
 * or a selected radical in the world affine chart.
 * Recompute lengths from the original ideal, including nilpotents. */
function verifySnapshot(r:Ring,system:Source,solution:IdealSolution):boolean{
  try{
    const layers=solution.nonRealIsolation;
    if(solution.status!=='finite'||!system.length||!Array.isArray(layers)||!layers.length||
        layers.length>limit/2||!positive(solution.supportDegree)||!positive(solution.degree)||
        !positive(solution.nonReal)||!Array.isArray(solution.roots)||solution.supportDegree>limit)return false;
    for(const p of system)if(!p)return false;
    for(const root of solution.roots)if(!positive(root.multiplicity))return false;
    if(solution.degree!==solution.supportDegree&&layers.some(p=>p.embedding!==undefined))
      return selectedSource(r,system)&&weightedSelection(r,system,solution,layers);
    let bytes=0,count=0,length=0;
    const row=(values:string[])=>{
      if(!Array.isArray(values)||values.length>limit+1)throw new Error('隔离盘坐标长度无效');
      r.spend(values.length);
      const p:Poly=[];
      for(const x of values){
        if(typeof x!=='string'||x.length>2500||!/^-?\d+(?:\/[1-9]\d*)?$/.test(x))
          throw new Error('隔离盘需要有理数');
        const q=coefficient(x);
        if(oversizedCoefficient(q)||gcd(...q)!==1n||encode(q)!==x||(bytes+=x.length+3)>mathLimits.requestBytes)
          throw new Error('隔离盘坐标超出预算');
        p.push(q);
      }
      if(p.length&&!p.at(-1)![0])throw new Error('隔离盘坐标含尾零');
      return p;
    };
    const previous:Poly[]=[];
    let map:Poly[]|undefined,line:Poly|undefined;
    for(const layer of layers){
      if(!Array.isArray(layer.map)||layer.map.length!==r.names.length||
          !Number.isSafeInteger(layer.multiplicity)||layer.multiplicity<1||
          !Array.isArray(layer.disks)||!layer.disks.length)return false;
      const coords=Array.from(layer.map,row),f=row(layer.coefficients);
      // The selected coefficient is real and fixed on this fibre.
      // A separator T=X+kC is therefore as strong as T=X there.
      const projected=layer.embedding&&row(layer.embedding.map);
      if(!map){
        line=separating(r,projected?[...coords,projected]:coords);
        if(!line)return false;
        map=coords;
      }else if(coords.some((a,i)=>a.length!==map![i].length||a.some((q,j)=>compare(q,map![i][j]))))return false;
      if(f.length<3||compare(f.at(-1)!,one)||!certifiedNonRealDisks(f,layer.disks,r))return false;
      bytes+=JSON.stringify(layer.disks).length;
      if(bytes>mathLimits.requestBytes)return false;
      r.spend(f.length*f.length);
      const norm=decompose(f),{factors}=norm;
      if(factors.length!==1||factors[0].multiplicity!==1)return false;
      if(layer.embedding!==undefined){
        if(layer.selection!==undefined||layers.length!==1||layer.multiplicity!==1||
           solution.degree!==solution.supportDegree||!selectedSource(r,system))return false;
        const {relation,coordinate,interval}=layer.embedding,p=projected;
        if(!p||!Array.isArray(interval)||interval.length!==2)return false;
        const field=selectedField(system.flatMap(e=>e.terms.map(t=>t.coefficient)));
        const model=normModel(r,field,row(coordinate),p,solution.degree,f);
        if(!model||model.interval.some((v,i)=>v!==interval[i])||
          add(model.h,row(relation).map(negate)).length||
          // certifiedNonRealDisks already checked both members of
          // every pair. Conjugation preserves the real embedding test.
          layer.disks.some((d,i)=>i%2===0&&!model.contains(d)))return false;
        const real=selectedRealTuples(norm,map,model.real);
        if(!real||!realSlots(r,real,solution.roots,f,map,f.length<=19))return false;
        const {aux,rows,powers}=model.source(system);
        if(!replay(r,rows,f,[...map,p],powers)||!selectedLength(aux,rows,f.length-1))return false;
      }else if(layer.selection!==undefined){
        if(layers.length!==1||layer.multiplicity!==1||solution.degree!==solution.supportDegree||
            !selectedSource(r,system))return false;
        const {square,sign}=layer.selection,p=row(layer.selection.map),[q]=row([square]);
        if(sign!==1&&sign!==-1||q[0]<=0n||p.length!==solution.degree+1||p[0][0]||compare(p.at(-1)!,one))return false;
        if(add(add(extensionProduct(p,p),[negate(q)]),f.map(negate)).length)return false;
        const real=selectedRealTuples(norm,map,i=>rootImageSign(f,p,i)===sign);
        if(!real||!realSlots(r,real,solution.roots,f,map)||
           layer.disks.some((d,i)=>i%2===0&&diskImageSign(r,p,d)!==sign))return false;
        const {aux,rows}=selectedRows(r,system,q,sign);
        if(!replay(r,rows,f,[...map,p])||!sourceLength(aux,rows,2*solution.degree))return false;
      }else if(factors[0].nonReal!==layer.disks.length||system.some(x=>!(x instanceof Map))||
        !replay(r,system as P[],f,map))return false;
      for(const p of previous){
        r.spend(p.length*f.length);
        if(common(f,p).length!==1)return false;
      }
      previous.push(f);
      count+=layer.disks.length;
      length+=layer.disks.length*layer.multiplicity;
    }
    return count+solution.roots.length===solution.supportDegree&&length===solution.nonReal&&
      length+solution.roots.reduce((s,p)=>s+p.multiplicity,0)===solution.degree&&
      (!!layers[0].selection||!!layers[0].embedding||sourceLayers(r,system as P[],solution,map!,line!,previous));
  }catch{return false;}
}

function checked(r:Ring,system:Source,solution:IdealSolution){
  try{
    const [source,value]=structuredClone([system,solution] as const);
    if(verifySnapshot(r,source,value))return value.nonRealIsolation;
  }catch{/* An uncloneable source has no replayable certificate. */}
}

export function verifyPointIsolation(r:Ring,system:Source,solution:IdealSolution):boolean{
  return !!checked(r,system,solution);
}

/** Resolve a one-based isolation slot only after independently replaying
 * the whole certificate. These indices never enter ComplexSectionPoint. */
export function isolatedComplexPoint(r:Ring,system:Source,solution:IdealSolution,index:number){
  if(!Number.isSafeInteger(index)||index<1)return;
  const layers=checked(r,system,solution);
  if(!layers)return;
  for(const {coefficients,disks,map,multiplicity,selection,embedding} of layers){
    if(index>disks.length){index-=disks.length;continue;}
    return {coefficients:coefficients.slice(),disk:[...disks[index-1]] as const,
      map:map.map(row=>row.slice()),multiplicity,...embedding&&{embedding},
      ...selection&&{selection:{...selection,map:selection.map.slice()}}};
  }
}

export function isolatePointLayers(r:Ring,system:P[],solution:IdealSolution,projected=false){
  if(!solution.complex)return;
  const {factors,map}=solution.complex,layers:Layers=[];
  for(const {coefficients,multiplicity,nonReal} of factors)if(nonReal){
    // Above the 128-point triangular lift ceiling, the quotient
    // solver already supplies its own separating polynomial.
    const isolate=projected||nonReal>128?projectedDisks:isolatedNonRealDisks;
    const disks=isolate(coefficients.map(coefficient),nonReal,r);
    if(!disks)return;
    layers.push({coefficients,multiplicity,map,disks});
  }
  if(JSON.stringify(layers).length<=mathLimits.requestBytes&&
      verifyPointIsolation(r,system,{...solution,nonRealIsolation:layers}))return layers;
}
