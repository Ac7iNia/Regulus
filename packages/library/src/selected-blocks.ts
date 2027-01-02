import {mathLimits,type Equation,type ExactComplexInput,type IdealSolution} from '@projective3d/contracts';
import {selectedField,type CoefficientField} from './equations.ts';
import {oversizedCoefficient,type Ring,univariate} from './ideal.ts';
import {isolatedNonRealDisks} from './isolated-disks.ts';
import {coefficient,numeric,type Polynomial as P} from './polynomial.ts';
import {evaluateRows,type Pair,type Row} from './quadratic-values.ts';
import {add,compare,decompose,encode,extensionProduct,isolatedCoordinates,midpoint,negate,one,scale,trim,zero,type Poly} from './roots.ts';
import {RadicalField,rational} from './selected-field.ts';
import {selectedPower} from './selected-power.ts';
import {blockRadicals} from './block-radicals.ts';
import {SelectedComplexField} from './selected-complex.ts';
import type {solveIdeal} from './solutions.ts';
import {quadraticOrder,selectedCoordinates,selectedQuadratic} from './selected-restriction.ts';

type Field=CoefficientField|RadicalField;
type Product=NonNullable<IdealSolution['nonRealProduct']>;

// Keep the norm's selected disks, not all roots of the rational norm.
// The first parameter must actually occur as a coordinate. A shifted
// separator involving a coefficient cannot occupy an original axis.
function selectedDisks(r:Ring,part:IdealSolution):Product|undefined{
  if(part.nonRealProduct)return part.nonRealProduct;
  const layers=part.nonRealIsolation;
  if(layers?.length!==1||!part.degree||part.degree!==part.supportDegree||
     !part.nonReal||!part.nonRealReason||part.degree>mathLimits.extendedIsolatedDegreeLimit)return;
  const [layer]=layers;
  if(!layer.selection&&!layer.embedding||layer.multiplicity!==1||
     layer.disks.length!==part.nonReal||part.nonReal+part.roots.length!==part.degree||
     part.roots.some(t=>t.multiplicity!==1))return;
  const main=layer.map.findIndex(t=>t.length===2&&t[0]==='0'&&t[1]==='1');
  if(main<0)return;
  const map=layer.map.map(row=>{
    const p:P=new Map();
    row.forEach((x,k)=>{if(x!=='0')r.append(p,r.names.map((_,j)=>j===main?k:0),coefficient(x));});
    return r.print(p);
  });
  return {axes:[main],map,factors:[[{coefficients:layer.coefficients,multiplicity:1,
    intervals:part.roots.map(p=>p.interval),disks:layer.disks}]]};
}

// Each square-free layer gives one slot per root. Check its exponent
// separately by multiplying all powered layers back to the monic input.
function independentDisks(r:Ring,part:IdealSolution,axis:number,side:Poly,
    split:ReturnType<typeof decompose>,supportDegree:number,roots:IdealSolution['roots']):IdealSolution|undefined{
  const base=selectedDisks(r,part);
  if(!base||base.map[axis]!=='0'||base.axes.includes(axis)||!part.degree||!part.supportDegree||!part.nonReal||
     roots.length!==part.roots.length*split.roots.length)return;
  const degree=part.degree*(side.length-1);
  if(!Number.isSafeInteger(degree))return;
  const groups:Product['factors'][number]=[];
  let reconstructed:Poly=[one];
  for(const {coefficients,multiplicity,nonReal} of split.factors){
    const f=coefficients.map(coefficient);
    if(f.some(oversizedCoefficient)||compare(f.at(-1)!,one))return;
    for(let k=0;k<multiplicity;k++){
      r.spend(reconstructed.length*f.length);
      reconstructed=extensionProduct(reconstructed,f);
      if(reconstructed.some(oversizedCoefficient))return;
    }
    const intervals=split.roots.filter(t=>t.multiplicity===multiplicity)
      .map(({interval:[a,b]})=>[encode(a),encode(b)] as const);
    const disks=isolatedNonRealDisks(f,nonReal,r);
    if(!disks||intervals.length+disks.length!==f.length-1)return;
    groups.push({coefficients,multiplicity,intervals,disks});
  }
  if(add(reconstructed,side.map(negate)).length)return;
  // The tensor product multiplies local lengths. Only pairs of real
  // roots are real, since each parameter is an original coordinate.
  const real=(part.degree-part.nonReal)*split.roots.reduce((n,p)=>n+p.multiplicity,0);
  if(roots.reduce((n,p)=>n+p.multiplicity,0)!==real)return;
  const map=base.map.slice();
  map[axis]=r.names[axis];
  const value:IdealSolution={status:'finite',basis:[],roots,degree,supportDegree,
    nonReal:degree-real,nonRealReason:part.nonRealReason,nonRealProduct:{
      axes:[...base.axes,axis],map,factors:[...base.factors,groups]}};
  if(JSON.stringify(value).length<=mathLimits.requestBytes)return value;
}

// An axis occurring in just one original rational univariate equation
// gives A[Z]/(q). Replacing q by Z recovers A, including nilpotents.
function independentFactor(r:Ring,equations:readonly Equation[],original:Row[],field:Field,solve:typeof solveIdeal|undefined){
  for(const axis of r.names.keys()){
    const used=original.flatMap((p,i)=>[...p.values()].some(t=>t.powers[axis])?[i]:[]);
    if(used.length!==1)continue;
    const [index]=used,terms=[...original[index].values()];
    if(!terms.some(t=>t.powers[axis]>=2)||terms.some(t=>t.value.length!==1||
      t.powers.some((k,j)=>j===axis?k>mathLimits.extendedIsolatedDegreeLimit:k)))continue;
    // The full side polynomial can exceed the ordinary ring's degree 64
    // even when its support is linear. Keep the explicit degree check
    // above and the shared work meter during monic normalization.
    const line=r.fork([r.names[axis]]).eliminationRing(),q:P=new Map();
    for(const t of terms)line.append(q,[t.powers[axis]],t.value[0]);
    const originalSide=univariate(q,0),side=univariate(line.monic(q),0);
    r.spend(side.length**2);
    const isolated=decompose(side);
    const base=equations.slice();
    base[index]={degree:1,terms:[{powers:[0,1,2,3].map(j=>Number(j===axis)),coefficient:'1'}]};
    const part=selectedBlock(r,base,3,field,solve,'extended');
    if(!part||!part.degree||!part.supportDegree||!part.nonReal||part.roots.some(t=>!t.exact))return;
    const disks=part.nonRealIsolation||part.nonRealProduct;
    const supportDegree=part.supportDegree*isolated.factors.reduce((n,t)=>n+t.coefficients.length-1,0);
    if(disks&&supportDegree>512)return;
    // Preserve the existing constructible path and its two real signs.
    if(!disks&&(!part.complexRoots||side.length!==3||isolated.roots.length!==2))return;
    const compact=blockRadicals(),lift=isolatedCoordinates(isolated.factors,[[zero,one]]);
    const choices:{value:ExactComplexInput;multiplicity:number}[]=[];
    for(const {interval:[a,b],multiplicity} of isolated.roots){
      const value=compare(a,b)?lift(multiplicity,encode(a),encode(b))?.[0]:encode(a);
      if(!value)return;
      choices.push({value:compact(value),multiplicity});
    }
    const roots:IdealSolution['roots']=[],complexRoots:NonNullable<IdealSolution['complexRoots']>=[];
    let bytes=0;
    for(const p of [...part.roots,...part.complexRoots??[]])for(const {value:t,multiplicity} of choices){
      const real='exact' in p;
      const coordinates:ExactComplexInput[]='coordinates' in p?p.coordinates.slice():p.exact!.slice();
      coordinates[axis]=t;
      if((bytes+=JSON.stringify(coordinates).length)>mathLimits.requestBytes)return;
      const f=new SelectedComplexField(coordinates),x=f.read(t);
      r.spend((1+originalSide.length)*f.dimension);
      const value=originalSide.reduceRight((v,a)=>f.add(f.mul(v,x),f.read(encode(a))),f.read('0'));
      if(!f.zero(value))return;
      if(real){
        let approximation:number[]|null=null;
        try{approximation=coordinates.map(z=>f.realDisplay(f.read(z)));}catch{/* exact only */}
        roots.push({...p,multiplicity:p.multiplicity*multiplicity,exact:coordinates as string[],approximation});
      }else complexRoots.push({coordinates,multiplicity:p.multiplicity});
    }
    if(disks)return independentDisks(r,part,axis,side,isolated,supportDegree,roots);
    if(JSON.stringify([roots,complexRoots]).length>mathLimits.requestBytes)return;
    return {status:'finite' as const,basis:[],degree:part.degree*2,supportDegree:part.supportDegree*2,
      nonReal:part.nonReal*2,roots,complexRoots};
  }
}

// Every real cubic has a real root. Select one together with the chosen
// coefficient embedding, then divide out its linear factor in that joint
// field. This needs no ordered-pair eliminant over all conjugate cubics.
function cubicEmbedding(r:Ring,field:CoefficientField,f:Poly[],solve:typeof solveIdeal){
  if(field.dimension*3>18)return;
  const aux=r.fork(['_a','_t'],'lex'),modulus:P=new Map(),equation:P=new Map();
  field.f.forEach((q,i)=>aux.append(modulus,[i,0],q));
  f.forEach((p,j)=>p.forEach((q,i)=>aux.append(equation,[i,j],q)));
  const result=solve(aux,[modulus,equation]);
  if(result.status!=='finite')return;
  for(const {exact} of result.roots)if(exact){
    const joint=exact.every(x=>rational.test(x))?new RadicalField(new Set()):selectedField(exact);
    const [a,t]=exact.map(s=>joint.read(s)),[l,h]=field.interval;
    if(joint.sign(add(a,[negate(l)]))<0n||joint.sign(add(a,[negate(h)]))>0n)continue;
    const embed=(p:Poly)=>p.reduceRight<Poly>((s,q)=>add(joint.mul(s,a),[q]),[]);
    if(!joint.zero(embed(field.f))||!joint.zero(f.reduceRight<Poly>((s,q)=>add(joint.mul(s,t),embed(q)),[])))
      throw new Error('三次根与代数系数不在同一嵌入');
    return {joint,t,embed};
  }
}

// Eliminate graphs over the chosen real embedding. Substituting x=p is
// an isomorphism of the original quotient, unlike adjoining the radical
// of an equation in x. Preserve the original rows for a final check.
export function selectedBlock(r:Ring,equations:readonly Equation[],pivot:number,field:Field,solve:typeof solveIdeal|undefined,complexMode?:'tower'|'extended'):IdealSolution|undefined{
  const n=r.names.length,axes=r.names.map((_,i)=>i),empty:IdealSolution={status:'empty',roots:[],basis:['1']};
  const component:IdealSolution={status:'component',roots:[],basis:[]};
  function checked(p:Poly){
    if(p.some(oversizedCoefficient))throw new Error('选定域消元系数位长超出预算');
    return p;
  }
  function mul(a:Poly,b:Poly){
    r.spend(1+a.length*b.length);
    return checked(field.mul(a,b));
  }
  function append(row:Row,powers:number[],term:Poly){
    r.spend(1+term.length);
    const key=powers.join(),value=checked(add(row.get(key)?.value??[],term));
    if(field.zero(value))row.delete(key);
    else row.set(key,{powers,value});
    if(row.size>1200)throw new Error('选定域消元项数超出预算');
  }
  const original=equations.map(e=>{
    const row:Row=new Map();
    for(const t of e.terms){
      const powers=t.powers.slice(0,3);
      if(pivot!==3){
        if(t.powers[3]||powers.slice(0,pivot).some(Boolean))continue;
        powers.splice(0,pivot+1);
      }
      while(powers.length<n)powers.push(0);
      append(row,powers,field.read(t.coefficient));
    }
    return row;
  });
  if(pivot===2)original.push(new Map([['1',{powers:[1],value:[one]}]]));
  const graphs:{axis:number;row:Row}[]=[];
  let rows=original.filter(p=>p.size);
  const origin=r.names.map(()=>0).join();
  const inconsistent=()=>rows.some(p=>p.size===1&&p.has(origin));
  // Pivot nonlinear monomials first to recover graphs hidden by row
  // combinations. These are invertible row operations over K, not a
  // linearization that treats monomials as independent coordinates.
  function echelon(){
    const pivots=new Map<string,Row>();
    for(const p of rows){
      const row=new Map(p);
      while(row.size){
        r.spend(row.size);
        let key='',degree=-1;
        for(const [k,{powers}] of row){
          const d=powers.reduce((s,x)=>s+x,0);
          if(d>degree||d===degree&&k>key){degree=d;key=k;}
        }
        const above=pivots.get(key);
        if(!above){pivots.set(key,row);break;}
        const factor=checked(field.div(row.get(key)!.value.map(negate),above.get(key)!.value));
        for(const t of above.values())append(row,t.powers,mul(t.value,factor));
        if(row.has(key))throw new Error('所选数域消元主项未消去');
      }
    }
    return [...pivots.values()];
  }
  let reduced=false;
  if(inconsistent())return empty;
  while(axes.length>1){
    if(!rows.length)return component;
    let graph:{axis:number;index:number;coefficient:Poly;score:number}|undefined;
    for(const axis of axes){
      const counts=rows.map(row=>[...row.values()].filter(t=>t.powers[axis]));
      const total=counts.reduce((s,terms)=>s+terms.length,0);
      for(const [index,terms] of counts.entries()){
        if(terms.length!==1||terms[0].powers.reduce((s,k)=>s+k,0)!==1)continue;
        const score=(total-1)*rows[index].size;
        if(!graph||score<graph.score)graph={axis,index,coefficient:terms[0].value,score};
      }
    }
    if(!graph){
      if(reduced||rows.length<2){
        // Substitution can expose a high degree even in a cubic input.
        // Only the original rows can certify independence of an axis.
        if(pivot===3&&complexMode==='extended'&&
           [...original,...rows].some(p=>[...p.values()].some(t=>t.powers.some(k=>k>4))))
          return independentFactor(r,equations,original,field,solve);
        return;
      }
      rows=echelon();reduced=true;
      if(inconsistent())return empty;
      continue;
    }
    reduced=false;
    const {axis,index,coefficient}=graph;
    const row:Row=new Map(),factor=checked(field.div([negate(one)],coefficient));
    for(const t of rows[index].values())if(!t.powers[axis])append(row,t.powers,mul(t.value,factor));
    graphs.push({axis,row});
    axes.splice(axes.indexOf(axis),1);
    const next:Row[]=[];
    for(const [j,p] of rows.entries())if(j!==index){
      const out:Row=new Map();
      for(const t of p.values()){
        if(!t.powers[axis]){append(out,t.powers,t.value);continue;}
        if(t.powers[axis]>64)return;
        let part:Row=new Map();
        const powers=t.powers.slice();powers[axis]=0;
        append(part,powers,t.value);
        for(let k=0;k<t.powers[axis]&&part.size;k++){
          const product:Row=new Map();
          for(const a of part.values())for(const b of row.values()){
            const exponents=a.powers.map((x,i)=>x+b.powers[i]);
            if(exponents.some(x=>x>64))return;
            append(product,exponents,mul(a.value,b.value));
          }
          part=product;
        }
        for(const q of part.values())append(out,q.powers,q.value);
      }
      if(out.size)next.push(out);
    }
    rows=next;
    if(inconsistent())return empty;
  }
  if(!rows.length)return component;
  const axis=axes[0];
  // Monic Euclidean division keeps the work and coefficient-size checks
  // inside the loops. One inverse per divisor suffices in the chosen field.
  function monic(p:Poly[]){
    if(!p.length)return p;
    const inverse=checked(field.div([one],p.at(-1)!));
    return p.map(a=>mul(a,inverse));
  }
  function divide(a:Poly[],b:Poly[]){
    const rem=a.slice(),q:Poly[]=Array.from({length:Math.max(0,a.length-b.length+1)},()=>[]);
    while(rem.length>=b.length){
      const k=rem.length-b.length,c=q[k]=rem.pop()!;
      for(let i=0;i<b.length-1;i++)rem[i+k]=checked(add(rem[i+k],mul(c,b[i]).map(negate)));
      while(rem.length&&field.zero(rem.at(-1)!))rem.pop();
    }
    return {q,rem};
  }
  function gcd(a:Poly[],b:Poly[]){
    while(b.length)[a,b]=[b,monic(divide(a,b).rem)];
    return a;
  }
  const derivative=(p:Poly[])=>p.slice(1).map((c,i)=>checked(scale(c,[BigInt(i+1),1n])));
  let f:Poly[]=[];
  for(const row of rows){
    const degree=Math.max(...[...row.values()].map(t=>t.powers[axis]));
    if(degree>64)return;
    const p:Poly[]=Array.from({length:degree+1},()=>[]);
    for(const t of row.values())p[t.powers[axis]]=t.value;
    f=gcd(f,monic(p));
    if(f.length===1)return empty;
  }
  if(complexMode&&f.length>4){
    const power=selectedPower(r,field,f,axis,graphs,original,complexMode,pivot===3?equations:undefined);
    if(power)return power;
  }
  function quotient(a:Poly[],b:Poly[]){
    const {q,rem}=divide(a,b);
    if(rem.length)throw new Error('所选嵌入的无重分解校验失败');
    return q;
  }
  let repeated=gcd(f,monic(derivative(f))),distinct=quotient(f,repeated);
  const supportDegree=distinct.length-1;
  let layers:Poly[][]=[];
  if(supportDegree<=2)layers.push(distinct);
  else while(distinct.length>1){
    const next=gcd(distinct,repeated),part=quotient(distinct,next);
    if(part.length>4)return;
    if(part.length>1)layers.push(part);
    distinct=next;repeated=quotient(repeated,next);
  }
  const cubic=layers.findIndex(p=>p.length===4);
  if(cubic>=0){
    if(!solve||!('f' in field)||layers.filter(p=>p.length===4).length!==1)return;
    const combined=cubicEmbedding(r,field,layers[cubic],solve);
    if(!combined)return;
    const {joint,t,embed}=combined;
    field=joint;
    f=f.map(embed);
    layers=layers.map(p=>p.map(embed));
    for(const row of [...original,...graphs.map(g=>g.row)])for(const v of row.values())v.value=embed(v.value);
    const linear=[t.map(negate),[one]];
    layers.splice(cubic,1,linear,quotient(layers[cubic],linear));
  }
  const roots:IdealSolution['roots']=[],complex:NonNullable<IdealSolution['complexRoots']>=[];
  let length=0,nonReal=0,count=0,nonRealReason:string|undefined;
  for(const layer of layers){
    const {center,d,discriminant}=selectedQuadratic(field,layer);
    const order=quadraticOrder(field,d,discriminant);
    const isZero=(p:Pair)=>discriminant<0n?field.zero(p[0])&&field.zero(p[1]):!order.sign(p);
    for(const side of discriminant?[-1n,1n]:[0n]){
      count++;
      const point:Pair[]=r.names.map(()=>[[],[]]);
      point[axis]=[center,trim([[side,1n]])];
      for(let j=graphs.length-1;j>=0;j--){
        const g=graphs[j];
        point[g.axis]=evaluateRows(r,field,d,point)(g.row);
      }
      const evaluate=evaluateRows(r,field,d,point);
      if(!original.every(row=>isZero(evaluate(row))))throw new Error('所选嵌入的原方程回代失败');
      // The one remaining coordinate is a parameter of the quotient
      // algebra. Its vanishing order is exactly the local length.
      let multiplicity=0;
      for(let p=f;p.length>1;p=derivative(p)){
        const row:Row=new Map();
        p.forEach((value,k)=>row.set(String(k),{powers:r.names.map((_,i)=>i===axis?k:0),value}));
        if(!isZero(evaluate(row)))break;
        multiplicity++;
      }
      if(!multiplicity)throw new Error('所选嵌入重数核验失败');
      length+=multiplicity;
      if(discriminant<0n){
        nonReal+=multiplicity;
        const parts=point.flatMap<Pair>(([u,v])=>[[u,[]],[[],v]]);
        const values=selectedCoordinates(field,d.map(negate),parts);
        if(!values){nonRealReason='非实根坐标超出所选数域的精确表示预算';continue;}
        const coordinates=point.map<ExactComplexInput>((_,i)=>
          values[2*i+1]==='0'?values[2*i]:[values[2*i],values[2*i+1]]);
        complex.push({coordinates,multiplicity});
      }else{
        const [lo,hi]=order.interval(point[axis]);
        let approximation:number[]|null=null;
        try{approximation=point.map(([u,v])=>numeric(field.zero(v)?field.display(u):encode(midpoint(...order.interval([u,v])))));}
        catch{/* A display bound is optional for exact points. */}
        const exact=selectedCoordinates(field,d,point);
        roots.push({interval:[encode(lo),encode(hi)],multiplicity,exact,approximation});
      }
    }
  }
  roots.sort((a,b)=>Number(compare(coefficient(a.interval[0]),coefficient(b.interval[0]))));
  for(let i=1;i<roots.length;i++)if(compare(coefficient(roots[i-1].interval[1]),coefficient(roots[i].interval[0]))>=0n)return;
  if(length!==f.length-1||count!==supportDegree)throw new Error('所选嵌入的支撑与重数之和不符');
  if(JSON.stringify([roots,complex]).length>mathLimits.requestBytes)throw new Error('所选嵌入坐标总长度超出预算');
  return {status:'finite',basis:[],degree:length,supportDegree,roots,nonReal,
    ...(nonRealReason?{nonRealReason}:complex.length?{complexRoots:complex}:{})};
}
