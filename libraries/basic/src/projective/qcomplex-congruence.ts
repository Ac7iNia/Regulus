import type {ConstructionResult,ToolSpecification} from '@projective3d/contracts';
import {compute,output} from '@projective3d/library';
import {enumeratedLineFamily} from '../classic-lines.ts';
import {DynamicsError,Linear,fail,tr,zero,type Mat,type Row,type V} from './dynamics-linear.ts';
import {Forms,InvalidPencil,pencil} from './pencils-forms.ts';
import {basePoints} from './pencils.ts';
import {discriminant,klein} from './kummer-pencil.ts';
import {Rulings,derivative} from './ruled-algebra.ts';
import {Ranges} from './ranges-math.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';

type Data=NonNullable<V['algebraicCongruence']>;
type Evaluate=ToolSpecification['evaluate'];
const empty=(m:Mat)=>m.flat().every(zero);
const restrict=(o:Linear,q:Mat,b:Mat)=>o.mul(o.mul(b,q),tr(b));

export function factor(o:Linear,q:Mat,raw:string){
  const r=new Forms(o.kernel),rank=o.rank(q);
  if(rank===0)fail('限制方程恒零');
  if(rank>2)fail('二次型没有线性因子');
  const index=ordinal(canonicalIndices(o.kernel,[raw])[0],rank,'因子序号');
  if(rank===1)return {vector:q.find(row=>row.some(x=>!zero(x)))!,multiplicity:2};
  // In a nonsingular principal binary section each null direction
  // lies on exactly one factor. Its polar recovers that factor.
  for(let i=0;i<q.length;i++)for(let j=i+1;j<q.length;j++){
    if(zero(r.minor(q[i][i],q[i][j],q[j][i],q[j][j])))continue;
    const root=r.roots([q[i][i],r.times('2',q[i][j]),q[j][j]])[index-1];
    return {vector:r.join([q[i],q[j]],root.ratio),multiplicity:1};
  }
  fail('未找到非退化二元截面','unsupported');
}

// On a hyperplane H, the Klein form still has rank >= 4. Its zero
// locus is irreducible, so a quadric contains it exactly when its
// restriction vanishes or is a multiple of K restricted to H.
function contains(o:Linear,q:Mat,h:Row){
  const b=tr(o.basis([h])),m=restrict(o,q,b);
  return empty(m)||o.proportional(m,restrict(o,klein,b));
}

function components(o:Linear,linear:Mat,[a,b]:readonly Mat[]):Data['components']{
  if(linear.length)return contains(o,a,linear[0])?'shared':'proper';
  if(o.proportional(a,b))return 'repeated';
  // On the smooth Klein quadric a shared divisor of two independent
  // quadratic sections has degree one in the hyperplane class. A = L M
  // modulo K requires rank(A - t K) <= 2. Such a t has multiplicity >= 4
  // in the sextic and is unique. Recover it without splitting the sextic.
  const r=new Rulings(o.kernel);
  let d=discriminant(o,a);
  for(let i=0;i<3;i++){
    d=r.common([d,derivative(r,d)]);
    if(d.length===1)return 'proper';
  }
  const t=o.div(r.neg(d[d.length-2]),String(d.length-1));
  const m=o.sub(a,o.scale(klein,t)),rank=o.rank(m);
  if(rank>2)return 'proper';
  for(let i=1;i<=rank;i++)if(contains(o,b,factor(o,m,String(i)).vector))return 'shared';
  return 'proper';
}

function intersection(o:Linear,values:readonly V[]):ConstructionResult{
  const linear:Row[]=[],quadratics:Mat[]=[];
  for(const v of values){
    const f=v.lineFamily;
    if(f?.type==='quadratic')quadratics.push(f.quadratic);
    else if((f?.type==='complex'||f?.type==='special')&&f.constraints.length===1)
      linear.push(f.constraints[0]);
    else fail('此交集需要两个线性或二次线丛','unsupported');
  }
  let state:Data['components'];
  try{state=components(o,linear,quadratics);}
  catch{state='unknown';} // The simultaneous equations remain exact.
  const algebraicCongruence:Data={linear,quadratics,components:state,
    dimension:state==='unknown'?'unknown':state==='proper'?2:3};
  return {status:'valid',display:[],value:{kind:'lineFamily',points:[],algebraicCongruence},
    ...state==='proper'?{}:{displayReason:state==='repeated'?'两线丛重合':state==='shared'?
      '两线丛含公共分量':'已保留联立方程, 维数和公共分量未确定'}};
}

function member(o:Linear,c:Data,p:Row){
  return c.linear.every(h=>zero(o.dot(h,p)))&&c.quadratics.every(q=>zero(restrict(o,q,[p])[0][0]));
}

// Use the three independent Plücker generators of a star or field.
// The Klein equation is identically zero on their projective plane.
function section(o:Linear,c:Data,basis:Mat){
  if(basis.length!==3||o.rank(basis)!==3||!empty(restrict(o,klein,basis)))
    fail('需要非退化的点星或平面线场','unsupported');
  let roots:{p:Row;multiplicity:number}[];
  const f=new Forms(o.kernel);
  if(c.linear.length){
    const h=o.mul(c.linear,tr(basis));
    if(empty(h))fail('线性条件在此截面恒为零, 成员不离散');
    const pencilBasis=o.mul(tr(o.basis(h)),basis);
    const m=restrict(o,c.quadratics[0],pencilBasis);
    if(empty(m))fail('整束直线均为成员');
    const [[a,b],[,d]]=m;
    roots=f.roots([a,f.times('2',b),d]).map(({ratio,multiplicity})=>
      ({p:f.join(pencilBasis,ratio),multiplicity}));
  }else{
    const forms=c.quadratics.map(q=>restrict(o,q,basis));
    if(forms.some(empty)||o.proportional(forms[0],forms[1]))fail('截面条件退化, 成员不离散');
    // Embed the two ternary forms in w=0 for the exact conic solver.
    const conics=forms.map(m=>compute(o.kernel,{protocolVersion:1,op:'construct',tool:'FixedConic',
      scalars:['0','0','0','1',...f.coefficients(m,[0,1,2])],indices:[0,1,2]}) as V);
    roots=basePoints(pencil(conics,f),f).map(x=>({
      p:f.join(basis,x.coordinates!.slice(0,3)),multiplicity:x.multiplicity!
    }));
  }
  return enumeratedLineFamily(o.kernel,roots.map(({p,multiplicity})=>{
    const line=o.call('PluckerLine',[],[...p]);
    if(!member(o,c,line.plucker!))fail('成员直线代入原线丛方程失败','unsupported');
    return {u:line.points[0],v:line.points[1],multiplicity};
  }));
}

function exact(values:readonly V[]){
  if(values.some(v=>v.approximate||v.precision&&v.precision.tier!=='exact'))
    fail('隐式线汇需要精确约束','unsupported');
}

export function algebraicIntersection(op:string,previous:Evaluate):Evaluate{
  if(!['CongruenceComplexes','Intersect','MemberCheck'].includes(op))return previous;
  return (d,values,kernel)=>{
    const algebraic=values.find(v=>v.algebraicCongruence);
    if(!algebraic&&(op==='MemberCheck'||!values.some(v=>v.lineFamily?.quadratic)))
      return previous(d,values,kernel);
    try{
      exact(values);
      if(values.length!==2||d.parameters.scalars?.length)fail('线汇参数数量不匹配');
      const o=new Linear(kernel);
      if(!algebraic)return intersection(o,values);
      const c=algebraic.algebraicCongruence!;
      if(op==='MemberCheck'){
        const line=values[1];
        if(!member(o,c,new Ranges(kernel).vector(line)))fail('直线不满足全部线汇约束');
        return output(kernel,{...line,extent:'line'});
      }
      const f=values.find(v=>v!==algebraic)?.lineFamily;
      if(op==='Intersect'&&(f?.type==='star'||f?.type==='field'))return section(o,c,f.basis);
      fail('该交集含额外约束, 仅支持再与点星或平面线场相交','unsupported');
    }catch(e){
      if(e instanceof DynamicsError)return {status:e.status,reason:e.message};
      if(e instanceof InvalidPencil)return {status:'invalid',reason:e.message};
      if(e instanceof Error)return {status:'unsupported',reason:e.message};
      throw e;
    }
  };
}

export function congruenceMembers(o:Linear,values:readonly V[]):ConstructionResult{
  exact(values);
  const [v,x]=values;
  const f=o.call(x.kind==='point'?'Klein:LineStar':'Klein:LineField',[x]).lineFamily!;
  if(v.algebraicCongruence)return section(o,v.algebraicCongruence,f.basis);
  if(v.lineFamily?.type!=='congruence')fail('请选择由两个线丛确定的线汇');
  const value=o.call('Klein:KleinSection',[],[...v.lineFamily.constraints,...f.constraints].flat());
  return {status:'valid',value,display:[]};
}
