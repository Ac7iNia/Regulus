import type {Equation,GeometryValue,KernelPort} from '@projective3d/contracts';
import {standardBoxes} from './ag-invariants.ts';
import {formEquation,formPolynomial,planeSection,splitEquations,worldEquation} from './common-surface.ts';
import {isAlgebraicEquation} from './equations.ts';
import {planeCoefficients} from './equation-type.ts';
import {factorForm} from './form-factors.ts';
import {extensionForms,realForm} from './form-factors-extension.ts';
import {compute} from './geometry.ts';
import {Ring,withRingBudget} from './ideal.ts';
import {coefficient,type Polynomial as P} from './polynomial.ts';
import {divide,encode,negate,one} from './roots.ts';
import {graphProducts,singularPrime} from './space-prime.ts';

type Profile=NonNullable<GeometryValue['spaceComponents']>;
type Item=Profile['items'][number];
type Section=(v:GeometryValue,k:KernelPort)=>NonNullable<GeometryValue['planeComponents']>;
type Pair=[Equation,Equation];
const cache=new WeakMap<GeometryValue,Profile>();

// A smooth projective complete intersection of two positive-degree
// surfaces in P^3 is geometrically connected (Koszul resolution) and
// therefore geometrically irreducible. Include every 2-by-2 minor and
// the entire homogeneous cone, including the plane at infinity.
function smooth(r:Ring,forms:P[]){
  const [a,b]=forms.map(p=>r.names.map((_,i)=>r.derivative(p,i)));
  const jacobian=forms.slice();
  for(let i=0;i<4;i++)for(let j=0;j<i;j++)
    jacobian.push(r.sub(r.mul(a[i],b[j]),r.mul(a[j],b[i])));
  return standardBoxes(r,r.basis(jacobian)).rank<=0;
}

function sectionItems(pair:Pair,kernel:KernelPort,section:Section):Item[]|undefined{
  const data=section({kind:'curve',points:[],equations:pair,
    split:{status:'coprime'},planeSection:planeSection(pair)},kernel);
  if(!data.complete||data.items.some(c=>c.unresolved))return;
  return data.items.map(({degree,multiplicity,real,equation,line,complexEquation})=>({
    degree,multiplicity,real,
    ...(equation&&{equations:[data.plane,equation] as const}),
    ...(line&&{line}),
    ...(complexEquation&&{complexSection:{plane:data.plane,...complexEquation}})
  }));
}

// Equal irreducible non-linear plane curves must have the same plane.
// For equal carriers the very same pivot is eliminated by planeSection.
// Compare the absolute factors in that basis, not their real parts.
function same(a:Item,b:Item,r:Ring,kernel:KernelPort){
  if(a.degree!==b.degree||a.real!==b.real)return false;
  if(a.line&&b.line){
    const entries=[...a.line.points,...b.line.points];
    const rank=compute(kernel,{protocolVersion:1,op:'construct',tool:'MatrixRank',matrices:[{entries,dimension:0}]}) as GeometryValue;
    return rank.measure!.value[0]==='2';
  }
  const plane=(i:Item)=>i.complexSection?.plane??i.equations?.find(e=>e.degree===1);
  const x=plane(a),y=plane(b);
  if(x||y){
    if(!x||!y)return false;
    if(!compute(kernel,{protocolVersion:1,op:'equivalent',a:planeCoefficients(x),b:planeCoefficients(y)}))return false;
    const f=a.complexSection??realForm(a.equations![1]);
    const g=b.complexSection??realForm(b.equations![1]);
    const terms=[f.real,f.imaginary,g.real,g.imaginary].flatMap(e=>e.terms);
    if(!planeCoefficients(x).some((q,i)=>q!=='0'&&terms.every(t=>!t.powers[i])))
      throw new Error('同平面分量未使用相同的消元坐标');
    return !!extensionForms(terms.map(t=>t.coefficient)).quotient(f,g);
  }
  // The two certified complete intersections are saturated prime ideals.
  const u=a.equations!.map(formPolynomial),v=b.equations!.map(formPolynomial);
  const left=r.basis(u),right=r.basis(v);
  return u.every(p=>!r.divide(p,right).r.size)&&v.every(p=>!r.divide(p,left).r.size);
}

function factors(r:Ring,e:Equation){
  const {factors,scalar}=factorForm(e);
  let check=r.scalar(coefficient(scalar));
  for(const f of factors){
    const p=formPolynomial(f.equation);
    for(let j=0;j<f.multiplicity;j++)check=r.mul(check,p);
  }
  if(r.sub(check,formPolynomial(e)).size)throw new Error('交线因子乘回失败');
  return factors;
}

function decompose(equations:Pair,kernel:KernelPort,section:Section):Profile|undefined{
  const r=new Ring([...'xyzw'],'grevlex');
  const source=equations.map(formPolynomial);
  const degree=equations[0].degree*equations[1].degree;
  const original=r.basis(source),boxes=standardBoxes(r,original);
  if(boxes.rank!==2||boxes.degree!==BigInt(degree))return;
  let pairs=0;
  function attempt(first:ReturnType<typeof factors>,second:ReturnType<typeof factors>):Profile|undefined{
    const items:Item[]=[];
    // Intersection cycles are additive in each effective divisor when
    // there is no common surface. A branch can occur for several pairs.
    for(const a of first)for(const b of second){
      if(++pairs>32)throw new Error('交线分量配对超出预算');
      const pair:Pair=[a.equation,b.equation];
      const forms=pair.map(formPolynomial),basis=r.basis(forms);
      const expected=a.equation.degree*b.equation.degree,part=standardBoxes(r,basis);
      if(part.rank!==2||part.degree!==BigInt(expected)||source.some(p=>r.divide(p,basis).r.size))return;
      const group:Item[]|undefined=pair.some(e=>e.degree===1)?sectionItems(pair,kernel,section):
        singularPrime(r,forms,basis)||smooth(r,forms)?[{equations:pair,degree:expected,multiplicity:1,real:true}]:undefined;
      if(!group||group.reduce((n,i)=>n+i.degree*i.multiplicity,0)!==expected)return;
      for(const c of group){
        const j=items.findIndex(i=>same(i,c,r,kernel));
        const multiplicity=c.multiplicity*a.multiplicity*b.multiplicity+(items[j]?.multiplicity??0);
        const branch=j<0?c:items[j];
        const item={...branch,multiplicity,...(branch.line&&{line:{...branch.line,multiplicity}})};
        if(j<0)items.push(item);else items[j]=item;
        if(items.length>64)throw new Error('交线分量数超出预算');
      }
    }
    if(items.reduce((n,i)=>n+i.degree*i.multiplicity,0)===degree)
      return {equations,items:items.sort((a,b)=>a.degree-b.degree),complete:true};
  }
  const [first,second]=equations.map(e=>factors(r,e));
  const direct=attempt(first,second);
  if(direct)return direct;
  try{
    const graph=r.optional(145000,()=>graphProducts(r,source,original));
    if(graph){
      const profile=attempt(graph.first,graph.second);
      if(profile)return profile;
    }
  }catch{/* The pencil can have simpler coefficients or smaller degree. */}
  const [f,g]=source;
  if(equations[0].degree!==equations[1].degree){
    // A homogeneous row operation G -> G-QF preserves the full ideal.
    const lower=equations[0].degree<equations[1].degree;
    const remainder=lower?r.divide(g,[f]).r:r.divide(f,[g]).r;
    if(remainder.size)return attempt(lower?first:second,factors(r,formEquation(remainder)));
    return;
  }
  // Distinct pencil members F+tG and F+uG are an invertible row
  // transformation over Q. Include ratios cancelling an input term.
  const ratios=new Map([[encode(one),one],[encode(negate(one)),negate(one)]]);
  for(const [key,t] of f){
    const other=g.get(key);
    if(!other)continue;
    const q=negate(divide(t.value,other.value));
    ratios.set(encode(q),q);
    if(ratios.size>=6)break;
  }
  const split:ReturnType<typeof factors>[]=[];
  for(const q of ratios.values()){
    const member=r.sum(f,r.scale(g,q));
    if(!member.size)continue;
    const parts=factors(r,formEquation(member));
    if(parts.length===1&&parts[0].multiplicity===1)continue;
    for(const other of [...split,first]){
      const profile=attempt(parts,other);
      if(profile)return profile;
    }
    split.push(parts);
  }
}

export function spaceComponents(value:GeometryValue,kernel:KernelPort,section:Section):Profile{
  const saved=value.spaceComponents??cache.get(value);
  if(saved)return saved;
  if(value.approximate||value.kind!=='curve'||value.equations?.length!==2)
    throw new Error('需要两条精确的曲面方程');
  const [a,b]=value.equations.map(worldEquation);
  const split=value.split??splitEquations(a,b);
  if(split.status==='shared')throw new Error('两曲面有公共曲面, 无法按纯交线拆分');
  if(split.status==='unknown')throw new Error(split.reason);
  if([a,b].some(e=>isAlgebraicEquation(e)||e.degree>32||e.terms.length>512))
    throw new Error('空间交线的次数, 系数域或项数超出分解预算');
  const result=withRingBudget(()=>decompose([a,b],kernel,section));
  if(!result)throw new Error('空间交线尚未完成绝对分解');
  cache.set(value,result);
  return result;
}
