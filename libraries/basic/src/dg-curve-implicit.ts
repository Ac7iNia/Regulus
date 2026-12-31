import type {DisplayVector3 as Vec,GeometryValue,KernelPort,ExactComplexInput} from '@projective3d/contracts';
import {equationsOf,numeric} from '@projective3d/library';
import {add,cross,dot,norm,sub,unit} from './numeric-vector.ts';
import {polynomialJet,type Jet} from './dg-curve-jet.ts';

type Term={powers:readonly number[];coefficient:number};
const zero:Vec=[0,0,0];
function conicTerms(source:GeometryValue,kernel:KernelPort):Term[][]{
  const real=(c:ExactComplexInput)=>{
    const [re,im]=typeof c==='string'?[c,'0']:c;
    if(im!=='0')throw new Error('需要实系数的圆锥曲线');
    const r=kernel.evaluate({protocolVersion:1,op:'real',source:re});
    if(r.status!=='exact')throw new Error('此圆锥曲线的系数超出可求导范围');
    return (r.value as {approximation:number|null}).approximation??NaN;
  };
  const lin=[[1,0,0],[0,1,0],[0,0,1],[0,0,0]];
  const quad=[[2,0,0],[0,2,0],[0,0,2],[0,0,0],[1,1,0],[1,0,1],[1,0,0],[0,1,1],[0,1,0],[0,0,1]];
  return [source.plane!.map((x,i)=>({coefficient:real(x),powers:lin[i]})),
    source.coefficients!.map((x,i)=>({coefficient:real(x),powers:quad[i]}))];
}

function localForms(source:GeometryValue,kernel:KernelPort){
  const frame=source.previewConic;
  if(frame){
    const {a,c,e,f,x,y,origin,scale}=frame,z=unit(cross(x,y));
    const axes=[x,y,z];
    return {
      forms:[[{coefficient:1,powers:[0,0,1]}],
        [{coefficient:a,powers:[2,0,0]},{coefficient:c,powers:[0,2,0]},
          {coefficient:2*e,powers:[0,1,0]},{coefficient:f,powers:[0,0,0]}]],
      transform:(v:Vec,point=false)=>axes.map(axis=>dot(axis,point?sub(v,origin):v)/scale),
    };
  }
  const forms=source.conic&&!source.equations&&source.plane&&source.coefficients?conicTerms(source,kernel):
    equationsOf(source).map(eq=>eq.terms.map(t=>({powers:t.powers,coefficient:numeric(t.coefficient)})));
  return {forms,transform:(v:Vec)=>v};
}

// Use arclength s as a local parameter. For each of F=0, G=0 the second
// and third differentiated identities are linear equations for the unknown
// normal components of r'' and r'''. Their tangential components follow
// from |r'|² = 1, hence r'·r'' = 0 and r'·r''' = -|r''|².
export function implicitCurveJet(source:GeometryValue,point:Vec,kernel:KernelPort,approximate=false):{
  point:Vec;d1:Vec;d2:Vec;d3:Vec;
}{
  const {forms,transform}=localForms(source,kernel);
  if(forms.length!==2)throw new Error('请选择由两个实方程确定的光滑交线');
  const p=transform(point,true);
  const fields=forms.map(terms=>{
    function run(first:Vec,second:Vec=zero){
      const a=transform(first),b=transform(second);
      return polynomialJet(terms,p.map((x,i):Jet=>[x,a[i],b[i],0]));
    }
    const grad:Vec=[run([1,0,0])[1],run([0,1,0])[1],run([0,0,1])[1]];
    const size=norm(grad),value=run(zero)[0];
    const bound=terms.reduce((s,t)=>s+p.reduce((v,x,i)=>v*Math.abs(x)**t.powers[i],Math.abs(t.coefficient)),0);
    if(!Number.isFinite(value+bound)||!Number.isFinite(size)||!size)
      throw new Error('此处的梯度消失或无法可靠求值');
    // Only a numerical consistency check. This does not certify incidence.
    const residual=Math.abs(value)>512*Number.EPSILON*(bound+size*norm(point));
    return {normal:unit(grad),size,run,value,residual};
  });
  const [u,v]=fields.map(f=>f.normal);
  const axis=cross(u,v),angle=norm(axis);
  if(!(angle>Math.sqrt(Number.EPSILON)))throw new Error('曲面在此处不横截, 无法可靠确定交线的切向量');
  const d1=unit(axis);
  function solve(order:0|2|3,d2:Vec=zero){
    const [a,b]=fields.map(f=>-(order?f.run(d1,d2)[order]:f.value)/f.size/angle);
    return add(add(zero,cross(v,d1),a),cross(d1,u),b);
  }
  if(fields.some(f=>f.residual)){
    // A numerically attached point can be one final projection step
    // short of roundoff. Match numeric-projection.ts's world tolerance,
    // polish once and still retest both original equations.
    const move=solve(0);
    if(approximate&&norm(move)<=2e-12+128*Number.EPSILON*norm(point))
      return implicitCurveJet(source,add(point,move),kernel);
    throw new Error('所选点未能通过两个曲线方程的数值检查');
  }
  const d2=solve(2),d3=add(solve(3,d2),d1,-dot(d2,d2));
  return {point,d1,d2,d3};
}
