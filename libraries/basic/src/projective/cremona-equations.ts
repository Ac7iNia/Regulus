import type {ConstructionDefinition,ConstructionResult,Equation,ExactComplexInput as Z,GeometryValue as Value,
  ParameterTerm} from '@projective3d/contracts';
import {coefficient,curveImage,encode,equationOf,equationsOf,implicitQuadric,locus,parameterPreview,
  Ring,saturateIdeal,surfaceResolution,withRingBudget,worldEquation} from '@projective3d/library';
import {axes,basis,equation,pair,polynomial,type Form} from '../singular-polynomial.ts';
import {Ranges,requireRange,zero,type V} from './ranges-math.ts';
import {Projectivities} from './ranges-geometry.ts';

type MapData=NonNullable<Value['cremona']>;
const sum=(p:readonly number[])=>p.reduce((a,b)=>a+b,0);
const real=(z:Z)=>{
  const [a,b]=pair(z);
  if(b!=='0')throw Error('此方程含非实系数, 不能作为实系数的齐次式处理');
  return a;
};
const rational=(z:Z)=>{
  const s=real(z);
  if(!/^-?\d+(?:\/\d+)?$/.test(s))throw Error('此参数式需要有理系数');
  return s;
};
function linear(k:Ranges,v:V){
  const f:Form=new Map();
  v.forEach((x,i)=>k.f.accumulate(f,basis[i].map(Number),real(x)));
  return f;
}

function convert(k:Ranges,form:Form,rows:Form[]){
  const f=k.f,powers=rows.map(row=>[linearConstant(k),row]);
  const result:Form=new Map();
  for(const t of form.values()){
    let a=powers[0][0];
    for(const [j,n] of t.powers.entries())if(n){
      const p=powers[j];
      while(p.length<=n)p.push(f.multiply(p.at(-1)!,p[1]));
      a=f.multiply(a,p[n]);
    }
    f.combine(result,a.values(),t.coefficient);
  }
  return result;
}
function linearConstant(k:Ranges){
  const c:Form=new Map();
  k.f.accumulate(c,[0,0,0,0],'1');
  return c;
}

function cross(k:Ranges,a:V,b:V){
  const [x,y,z]=k.wedge(a.slice(0,3),b.slice(0,3));
  return [z,k.neg(y),x];
}
// Complete an affine triangle to a linear basis with its normal at
// infinity. The last row of the inverse then cuts out the carrier plane.
function coordinates(k:Ranges,c:MapData){
  const columns:V[]=[...c.frame];
  if(columns.length===3){
    const [a,b,d]=columns;
    columns.push([...cross(k,k.plus(b,k.scale('-1',a)),k.plus(d,k.scale('-1',a))),'0']);
  }
  const inverse=basis.map(e=>k.coordinates(columns,e));
  return axes.map(i=>inverse.map(v=>v[i]));
}

// Pull back a defining equation along the inverse on the torus. For a
// monomial x^a the primitive exponent is max(a_i)-a_i in each variable,
// not d-a_i. This removes exactly the exceptional coordinate factors.
function reciprocal(k:Ranges,c:MapData,f:Form,strict=true){
  requireRange(f.size!==0,'原方程在所选标架内恒为零');
  const m=axes.map(i=>Math.max(...Array.from(f.values(),t=>t.powers[i])));
  const out:Form=new Map();
  let scale:Z|undefined;
  for(const {powers,coefficient} of f.values()){
    let z:Z=coefficient;
    for(let j=0;j<c.weights.length;j++)for(let i=0;i<powers[j];i++)z=k.mul(z,c.weights[j]);
    // A common complex phase still represents a real hypersurface.
    scale??=pair(z)[1]==='0'?'1':k.inverse(z);
    k.f.accumulate(out,m.map((n,i)=>n-powers[i]),real(k.mul(z,scale)));
  }
  const degree=sum(out.values().next().value!.powers);
  requireRange(degree>0,'原对象只含例外分量, 严格变换为空. 收缩像请用 ContractedImage');
  if(degree>12)throw Error('严格变换的次数超过当前曲面上限 12');
  if(!strict){
    // An exceptional component maps to a vertex. If it is isolated in
    // the closure, one equation cannot encode both it and the divisor.
    for(let i=0;i<c.frame.length;i++)if(Array.from(f.values()).every(t=>t.powers[i]>0)&&
        Array.from(out.values()).some(t=>t.powers[i]===degree))
      throw Error('像闭包还有孤立的收缩点. 请分别取 StrictTransform 与 ContractedImage');
  }
  return {out,degree};
}

function toLocal(k:Ranges,c:MapData,e:Equation){
  if(e.frame&&JSON.stringify(e.frame)===JSON.stringify(c.frame))return polynomial(e);
  return convert(k,polynomial(worldEquation(e)),axes.map(i=>linear(k,c.frame.map(a=>a[i]))));
}
const inRing=(f:Form)=>new Map(Array.from(f,([key,t])=>[key,{powers:[...t.powers],value:coefficient(rational(t.coefficient))}]));

function planarForm(k:Ranges,c:MapData,x:Value,rows=coordinates(k,c)){
  if(x.kind==='line'){
    const [a,b]=x.points.map(p=>rows.map(v=>k.dot(v,p)));
    requireRange(zero(a[3])&&zero(b[3]),'直线须在三角形的载面内');
    return linear(k,cross(k,a,b));
  }
  const source=equationsOf(x),local=source.map(e=>toLocal(k,c,e));
  const restrictions=local.filter(e=>e.size);
  requireRange(restrictions.length===1,'曲线须由三角形载面内的单个方程定义');
  // A linear equation vanishing on the triangle cuts out its plane.
  // A product such as z*(x-w) may also vanish there while leaving an
  // off-plane component. Check emptiness on D(plane), including infinity.
  if(!source.some((e,i)=>e.degree===1&&e.terms.length&&!local[i].size)){
    const contained=withRingBudget(()=>{
      const r=new Ring([...'xyzw']);
      const outside=saturateIdeal(r,source.map(e=>inRing(polynomial(e))),[inRing(linear(k,rows[3]))]);
      return outside.some(p=>p.size===1&&p.has('0,0,0,0'));
    });
    requireRange(contained,'曲线含三角形载面外的分量, 请先取载面内的曲线');
  }
  return restrictions[0];
}
function planarEquations(k:Ranges,c:MapData,x:Value,strict:boolean){
  const rows=coordinates(k,c),carrier=equation(linear(k,rows[3]),1);
  const {out,degree}=reciprocal(k,c,planarForm(k,c,x,rows),strict);
  return [carrier,equation(convert(k,out,rows.map(v=>linear(k,v))),degree)];
}

export function invariantForm(k:Ranges,c:MapData,x:Value){
  const f=c.frame.length===3?planarForm(k,c,x):toLocal(k,c,equationOf(x,true));
  const {out}=reciprocal(k,c,f);
  const [key,t]=f.entries().next().value!;
  const b=out.get(key);
  if(f.size!==out.size||!b)return false;
  for(const [i,u] of f){
    const v=out.get(i);
    if(!v||!zero(k.sub(k.mul(t.coefficient,v.coefficient),k.mul(b.coefficient,u.coefficient))))return false;
  }
  return true;
}

// For a complete intersection, removing coordinate factors from each
// equation alone can leave spurious base lines. Saturate the joint ideal.
function spaceCurve(k:Ranges,c:MapData,x:Value,strict:boolean){
  const r=new Ring([...'xyzw']);
  const source=equationsOf(x).map(e=>toLocal(k,c,e));
  const forms=source.map(f=>inRing(reciprocal(k,c,f).out));
  const guard=axes.reduce((p,i)=>r.mul(p,r.variable(i)),r.scalar());
  const ideal=saturateIdeal(r,forms,[guard]);
  const result=ideal.map(p=>{
    const terms=Array.from(p.values(),t=>({powers:t.powers,coefficient:encode(t.value)}));
    const degree=sum(terms[0].powers);
    requireRange(degree>0,'原曲线位于例外集, 严格变换为空');
    return {frame:c.frame,terms,degree};
  });
  // A source point can also lie on one open exceptional face. Its
  // contracted vertex might not belong to the strict image. Require
  // a unit ideal on that face before dropping the extra component.
  if(!strict)for(const i of axes){
    if(!result.some(e=>e.terms.some(t=>t.powers[i]===e.degree)))continue;
    const open=axes.reduce((p,j)=>i===j?p:r.mul(p,r.variable(j)),r.scalar());
    const face=saturateIdeal(r,[...source.map(inRing),r.variable(i)],[open]);
    if(!face.some(p=>p.size===1&&p.has('0,0,0,0')))
      throw Error('像闭包还含孤立的收缩点, 请分别提取严格变换和对应顶点');
  }
  if(result.length!==2||result.some(e=>e.degree>12))
    throw Error('饱和后的曲线不能用两个受支持的方程表达');
  return result;
}

// A rational conic chart avoids choosing two equations of a saturated
// space curve that may require three or more generators. Only use a
// nondegenerate chart checked by Projectivities.chart. If it needs an
// extension field, let the exact implicit path try the original system.
function rationalConic(k:Ranges,x:Value):Value|undefined{
  if(x.kind!=='circle'&&!x.conic&&
    (x.equations?.length!==2||x.equations[0].degree+x.equations[1].degree!==3))return;
  const h=new Projectivities(k.kernel);
  try{
    const rows=h.chart(x,h.seed(x)).p;
    const polynomials=axes.map(i=>rows.flatMap((row,n)=>zero(row[i])?[]:
      [{coefficient:rational(row[i]),powers:[n,0] as const}]));
    return {kind:'curve',points:[],parameterMap:{field:'C',homogeneous:'world',polynomials,
      variables:['t'],realPlotRanges:['-1','1']}};
  }catch(e){
    if(e instanceof Error||e&&typeof e==='object'&&'status' in e)return;
    throw e;
  }
}

export function implicitTransform(d:ConstructionDefinition,k:Ranges,c:MapData,x:Value,strict:boolean):ConstructionResult{
  const n=surfaceResolution(d,36),radius=d.appearance?.bounds;
  if(c.frame.length===3)return locus('curve',planarEquations(k,c,x,strict),n,radius,k.kernel);
  if(x.kind==='circle'||x.kind==='curve'){
    const chart=rationalConic(k,x);
    if(chart)return parametricTransform(d,k,c,chart,true);
    return locus('curve',withRingBudget(()=>spaceCurve(k,c,x,strict)),n,radius,k.kernel);
  }
  const {out,degree}=reciprocal(k,c,toLocal(k,c,equationOf(x,true)),strict);
  const e=equation(out,degree,c.frame);
  return degree===2?implicitQuadric(e,k.kernel):locus('surface',[e],n,radius,k.kernel);
}

const fullDomain=new WeakSet<NonNullable<Value['parameterMap']>>();
export function sampleTransform(d:ConstructionDefinition,value:Value,kernel:Ranges['kernel']){
  const full=fullDomain.has(value.parameterMap!)&&d.appearance?.projectiveDomain===undefined;
  return parameterPreview(full?{...d,appearance:{...d.appearance,projectiveDomain:true}}:d,value,kernel);
}

// Keep the unreduced tuple. A common zero can represent a source hole
// or a hit on a base line, both excluded from pointwise evaluation.
export function parametricTransform(d:ConstructionDefinition,k:Ranges,c:MapData,x:Value,projective=!!x.cubic):ConstructionResult{
  const raw=x.parameterMap,f=k.f;
  const mix=(rows:Form[],v:V)=>rows.reduce<Form>((a,b,i)=>f.combine(a,b.values(),rational(v[i])),new Map());
  let world:Form[]=axes.map(i=>{
    const row:Form=new Map();
    if(x.cubic){
      for(let j=0;j<4;j++)f.accumulate(row,[j,0],rational(x.cubic.entries[i*4+j]));
    }else if(i===3&&!raw!.homogeneous)f.accumulate(row,[0,0],'1');
    else for(const t of raw!.polynomials[i])f.accumulate(row,t.powers,rational(t.coefficient));
    return row;
  });
  if(raw?.frame){
    const columns=raw.frame.map(v=>k.scale(k.inverse(v[3]),v));
    world=axes.map(i=>mix(world,columns.map(v=>v[i])));
  }
  const local=coordinates(k,c).map(row=>mix(world,row));
  if(c.frame.length===3)requireRange(!local.pop()!.size,'参数曲线须在三角形载面内');
  requireRange(local.every(p=>p.size),'参数像位于基集或例外集');
  const weights=k.scale(k.inverse(c.weights[0]),c.weights);
  const tuple=local.map((_,i)=>{
    const factors=local.filter((_,j)=>i!==j);
    const product=factors.reduce((a,b)=>f.multiply(a,b));
    return f.combine(new Map(),product.values(),rational(weights[i]));
  });
  const polynomials=axes.map(j=>Array.from(mix(tuple,c.frame.map(v=>v[j])).values(),(t):ParameterTerm=>
    ({coefficient:t.coefficient,powers:[t.powers[0],t.powers[1]]})));
  const kind=x.kind==='surface'?'surface':'curve';
  const value:Value={kind,points:[],parameterMap:{field:'C',homogeneous:'world',polynomials,
    variables:raw?.variables??['t'],realPlotRanges:raw?.realPlotRanges??['-1','1']},
    ...(kind==='curve'&&curveImage(polynomials))};
  if(projective||raw&&fullDomain.has(raw))fullDomain.add(value.parameterMap!);
  return sampleTransform(d,value,k.kernel);
}
