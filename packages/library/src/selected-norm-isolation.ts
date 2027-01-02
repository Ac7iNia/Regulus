import {mathLimits,type Equation,type IdealSolution} from '@projective3d/contracts';
import {checkGenerators} from './ag-basis.ts';
import {standardBoxes} from './ag-invariants.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import {isolatedNonRealDisks,projectedDisks,type RootDisk} from './isolated-disks.ts';
import {balancedProjection,mixedProjection} from './mixed-norm.ts';
import {gcd,numeric,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import type {Row} from './quadratic-values.ts';
import {add,compare,decompose,encode,extensionProduct,isolatedCoordinates,midpoint,negate,one,
  scale,selectedSign,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';
import {RadicalField,type SelectedField} from './selected-field.ts';
import {residueProduct} from './selected-quotient.ts';
import {echelon,layeredParameter} from './trace-quotient.ts';

const limit=mathLimits.extendedIsolatedDegreeLimit;
const abs=(x:bigint)=>x<0n?-x:x;
function checked(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('选定范数系数过大');
  return p;
}

// Evaluate on the entire disk. Propagate the L1 error bound through
// complex Horner on integers with a common positive denominator.
function image(r:Ring,p:Poly,disk:RootDisk){
  let [x,y,radius,d]=disk.map(BigInt);
  let denominator=1n,stride=0n;
  for(const [i,[a,b]] of p.entries()){
    denominator=denominator/gcd(denominator,b)*b;
    if(denominator>=1n<<8192n)return;
    if(i&&a&&stride!==1n)stride=gcd(stride,BigInt(i));
  }
  let size=abs(x)+abs(y)+radius;
  if(p.length*Math.max(size.toString(2).length,d.toString(2).length)>65536)return;
  // A chain of power fibres often gives P(T)=B(T^k). Enclose T^k
  // once with the same integer error recurrence. Charge for scanning
  // the original row, forming the power and evaluating all of B.
  const k=p.at(-1)?.[0]?Number(stride||1n):1;
  if(k>1){
    r.spend(p.length+16*(k+(p.length-1)/k));
    const [a,b,e]=[x,y,radius];
    for(let i=1;i<k;i++){
      radius=radius*size+e*(abs(x)+abs(y));
      [x,y]=[a*x-b*y,a*y+b*x];
    }
    d**=BigInt(k);
    size=abs(x)+abs(y)+radius;
  }else r.spend(p.length*16);
  let re=0n,im=0n,error=0n,h=1n;
  for(let i=p.length-1;i>=0;i-=k){
    const [a,b]=p[i];
    error=error*size+radius*(abs(re)+abs(im));
    [re,im]=[re*x-im*y+h*a*(denominator/b),re*y+im*x];
    if(i)h*=d;
  }
  return {re,im,error,den:h*denominator};
}
export function diskImageSign(r:Ring,p:Poly,disk:RootDisk){
  const v=image(r,p,disk);
  return !v?0:v.re>v.error?1:v.re< -v.error?-1:0;
}
export function rootImageSign(f:Poly,p:Poly,i:Interval){
  const value=compare(...i)?selectedSign(f,i,p):valueAt(p,i[0])[0];
  return value>0n?1:value<0n?-1:0;
}

// Express each source coefficient in the powers of c. A formal
// dependency is accepted only after exact replay at the chosen root.
function coefficientChart(r:Ring,field:SelectedField,c:Poly,n:number){
  if(c.length<2||c.length>field.dimension||n<1||n>64)return;
  const powers:Poly[]=[],reduce=echelon(r);
  const sparse=(row:Poly)=>new Map(row.flatMap((q,i)=>q[0]?[[i,q] as const]:[]));
  function replay(v:Poly,row:Poly){
    checked(row);
    let rest=v;
    for(const [j,q] of row.entries())if(q[0])rest=checked(add(rest,scale(powers[j],negate(q))));
    return field.zero(rest);
  }
  function convert(v:Poly){
    if(v.length<=1)return v;
    const row=reduce(sparse(v));
    if(!row||!replay(v,row))throw new Error('系数无法还原到选定范数的原域');
    return trim(row);
  }
  let h:Poly=[],power=[one];
  for(let j=0;j<=field.dimension&&j*n<=limit;j++){
    const v=reduce(sparse(power),true);
    if(v){
      if(j<2||!replay(power,v))return;
      h=Array<Q>(j+1).fill(zero);
      v.forEach((q,i)=>h[i]=negate(q));h[j]=one;
      break;
    }
    powers.push(power);
    r.spend(1+power.length*c.length);
    power=checked(field.mul(power,c));
  }
  if(!h.length)return;
  return {h,convert};
}

function coefficientAxis(field:SelectedField){
  // For a radical tower the sum of independent generators separates
  // the sign choices. A simple field already has a distinguished C.
  const c=[zero,one];
  if(field instanceof RadicalField)for(let i=2;i<field.dimension;i++)c.push(i&(i-1)?zero:one);
  return trim(c);
}

function coefficientRows(r:Ring,field:SelectedField,equations:readonly Equation[],
    {h,convert}:NonNullable<ReturnType<typeof coefficientChart>>){
  const aux=r.fork(['x','y','z','_c']);
  const rows=equations.map(e=>{
    const row:P=new Map();
    for(const t of e.terms)convert(field.read(t.coefficient)).forEach((q,i)=>{
      if(q[0])aux.append(row,[...t.powers.slice(0,3),i],q);
    });
    return row;
  });
  const defining:P=new Map();
  h.forEach((q,i)=>{if(q[0])aux.append(defining,[0,0,0,i],q);});
  rows.push(defining);
  return {aux,rows};
}

// The auxiliary quotient ranges over all conjugates of C. Its trace
// determines local lengths before selecting the requested real fibre.
// For each length, the parameter polynomial and *all* maps are reduced
// modulo that same factor. The verifier checks the balance separately.
export function coupledShapes(r:Ring,field:SelectedField,equations:readonly Equation[]){
  const c=coefficientAxis(field),chart=coefficientChart(r,field,c,2);
  if(!chart)return;
  const order=chart.h.length-1;
  const {aux,rows}=coefficientRows(r.fork(r.names,'grevlex'),field,equations,chart);
  checkGenerators(aux,rows);
  const basis=aux.basis(rows),{rank,degree}=standardBoxes(aux,basis);
  if(rank!==0||!degree||degree>BigInt(limit))return;
  const total=Number(degree)/order;
  if(total<2||!Number.isInteger(total))return;
  const parts=[];
  let support=0;
  for(const {f,m,coords} of layeredParameter(aux,basis,Number(degree))){
    const n=(f.length-1)/order,p=coords[3];
    if(!Number.isInteger(n)||n<1||n>64)return;
    const model=normModel(r,field,c,p,n,f);
    if(!model)return;
    parts.push({n,m,c,p,map:coords.slice(0,3),model});
    support+=n;
  }
  if(support<=64)return {total,support,parts,auxiliaryLength:Number(degree)};
}

export function normModel(r:Ring,field:SelectedField,c:Poly,p:Poly,n=p.length-1,expected?:Poly){
  const chart=coefficientChart(r,field,c,n);
  if(!chart||p.length<2)return;
  const {h,convert}=chart;
  r.spend(h.length*h.length);
  const support=decompose(h);
  if(support.factors.length!==1||support.factors[0].multiplicity!==1)return;
  const side=(q:Q)=>field.sign(add(c,[negate(q)]));
  const index=support.roots.findIndex(({interval:[a,b]})=>
    compare(a,b)?side(a)>0n&&side(b)<0n:!side(a));
  if(index<0)return;
  const below=support.roots[index-1]?.interval[1],above=support.roots[index+1]?.interval[0];
  const interval=support.roots[index].interval.map(encode) as [string,string];
  // H may have nonreal conjugates with the same real projection.
  // Keep a horizontal strip strictly disjoint from all their disks.
  const other=isolatedNonRealDisks(h,support.factors[0].nonReal,r);
  if(!other)return;
  let strip:Q|undefined;
  for(const disk of other){
    const [,y,radius,d]=disk.map(BigInt),gap:Q=[abs(y)-radius,d];
    if(!strip||compare(gap,strip)<0n)strip=gap;
  }
  function compose(u:Poly,mod?:Poly){
    return u.reduceRight<Poly>((a,q)=>{
      r.spend(1+a.length*p.length);
      return checked(add(mod?residueProduct(mod,a,p):extensionProduct(a,p),[q]));
    },[]);
  }
  const direct=p.length===n+1&&!compare(p[n],one)&&!p[0][0];
  const f=expected??(direct?compose(h):undefined);
  if(!f||f.length!==1+n*(h.length-1)||p.length>=f.length)return;
  function contains(disk:RootDisk){
    const v=image(r,p,disk);
    return !!v&&(!strip||(abs(v.im)+v.error)*strip[1]<strip[0]*v.den)&&
      (!below||(v.re-v.error)*below[1]>below[0]*v.den)&&
      (!above||(v.re+v.error)*above[1]<above[0]*v.den);
  }
  const real=(i:Interval)=>{
    // First use the entire rational bracket as a disk on the real
    // axis. Only an overlapping image needs a Sturm-Tarski sign test.
    const [[a,b],[u,v]]=i,den=b/gcd(b,v)*v,left=a*(den/b),right=u*(den/v);
    const x=image(r,p,[String(left+right),'0',String(right-left),String(2n*den)]);
    if(x){
      if(below&&(x.re+x.error)*below[1]<=below[0]*x.den||
          above&&(x.re-x.error)*above[1]>=above[0]*x.den)return false;
      if((!below||(x.re-x.error)*below[1]>below[0]*x.den)&&
          (!above||(x.re+x.error)*above[1]<above[0]*x.den))return true;
    }
    return (!below||rootImageSign(f,add(p,[negate(below)]),i)>0)&&
      (!above||rootImageSign(f,add(p,[negate(above)]),i)<0);
  };
  const source=(equations:readonly Equation[])=>{
    // A direct composition with a monic degree-n map has constant
    // fibre length. Otherwise certify all lengths by traces and reuse
    // the powers of P on the original coefficient rows during replay.
    const powers=direct?new Map<number,Poly>([[1,p]]):balancedProjection(r,f,h,p,n);
    if(!powers||direct&&add(compose(h),f.map(negate)).length)
      throw new Error('所选嵌入的原像数未通过核验');
    return {...coefficientRows(r,field,equations,{h,convert}),powers};
  };
  return {f,h,contains,real,interval,source,substitute:(x:Poly)=>compose(convert(x),f)};
}

type Graphs={axis:number;row:Row}[];
export function selectedMixedNorm(r:Ring,field:SelectedField,coeffs:Poly[],axis:number,graphs:Graphs){
  const d=coeffs.length-1;
  if(d*field.dimension>limit)return;
  const c=coefficientAxis(field);
  const chart=coefficientChart(r,field,c,d);
  if(!chart)return;
  const projection=mixedProjection(r,chart.h,coeffs.map(chart.convert));
  if(projection)return selectedNorm(r,field,c,projection.map,axis,graphs,projection);
}

export function selectedNorm(r:Ring,field:SelectedField,c:Poly,p:Poly,axis:number,graphs:Graphs,
  projection?:ReturnType<typeof mixedProjection>){
  const degree=projection?.degree??p.length-1;
  const model=normModel(r,field,c,p,degree,projection?.f);
  if(!model)return;
  const {f}=model;
  const map:Poly[]=r.names.map(()=>[]);
  map[axis]=projection?.x??[zero,one];
  for(const g of graphs.slice().reverse()){
    let row:Poly=[];
    for(const {powers,value} of g.row.values()){
      let t=model.substitute(value);
      for(const [i,k] of powers.entries())for(let j=0;j<k&&t.length;j++){
        r.spend(1+t.length*map[i].length);
        t=checked(residueProduct(f,t,map[i]));
      }
      row=checked(add(row,t));
    }
    map[g.axis]=row;
  }
  return selectedTuples(r,c,p,degree,map,model);
}

export function selectedRealTuples(norm:ReturnType<typeof decompose>,map:Poly[],real:(i:Interval)=>boolean){
  const extract=isolatedCoordinates(norm.factors,map);
  const roots:IdealSolution['roots']=[];
  for(const {interval:i} of norm.roots)if(real(i)){
    const [a,b]=i;
    const v=compare(a,b)?extract(1,encode(a),encode(b)):map.map(x=>encode(valueAt(x,a)));
    if(!v)return;
    const exact=v.map(s=>s.replace(/^alg\((?!extended;)/,'alg(extended;'));
    if(exact.some(s=>s.length>mathLimits.scalar))return;
    let approximation:number[]|null=null;
    try{approximation=map.map(q=>numeric(encode(valueAt(q,midpoint(a,b)))));}catch{/* Exact only. */}
    roots.push({interval:[encode(a),encode(b)],multiplicity:1,exact,approximation});
  }
  return roots;
}

export function selectedTuples(r:Ring,c:Poly,p:Poly,degree:number,map:Poly[],model:NonNullable<ReturnType<typeof normModel>>,
    includeReal=false):IdealSolution|undefined{
  const {h,f,contains,real,interval}=model;
  r.spend(f.length*f.length);
  const norm=decompose(f);
  if(norm.factors.length!==1||norm.factors[0].multiplicity!==1)return;
  const roots=selectedRealTuples(norm,map,real);
  if(!roots)return;
  const nonReal=degree-roots.length;
  if(!nonReal&&includeReal)return {status:'finite',basis:[],degree,supportDegree:degree,roots,nonReal};
  if(nonReal<2||nonReal%2)return;
  // The isolation routine certifies conjugate pairs. P has rational
  // coefficients, so each pair has the same real-fibre membership.
  const disks=projectedDisks(f,norm.factors[0].nonReal,r)?.flatMap((disk,i,all)=>
    i%2===0&&contains(disk)?[disk,all[i+1]]:[]);
  if(!disks||disks.length!==nonReal)return;
  const value:IdealSolution={status:'finite',basis:[],supportDegree:degree,degree,roots,nonReal,
    nonRealReason:'选定域非实点仅有隔离证书, 超出当前构造预算',
    nonRealIsolation:[{coefficients:f.map(encode),multiplicity:1,map:map.map(t=>t.map(encode)),disks,
      embedding:{relation:h.map(encode),map:p.map(encode),coordinate:c.map(encode),interval}}]};
  if(JSON.stringify(value).length<=mathLimits.requestBytes)return value;
}
