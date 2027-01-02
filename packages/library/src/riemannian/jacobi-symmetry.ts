import {fraction,plus,times,type Rational} from '../polynomial.ts';
import {difference,divide,negate,zero as rationalZero} from '../roots.ts';
import {dd,type DD} from '../numeric/dd.ts';
import type {JetProgram} from '../numeric/jet-program.ts';
import type {TaylorEnclosure} from '../numeric/validated-taylor.ts';
import {fractions} from './atlas-identities.ts';
import {FlowTape} from './flows-tape.ts';
import type {FlowChart} from './flow-types.ts';
import {periodWindow,periodWitness} from './jacobi-periods.ts';

type Test=((left:DD,right:DD)=>'isotropic'|ReturnType<typeof periodWitness>)&{
  window?:(left:DD,right:DD)=>ReturnType<typeof periodWindow>;
};
const records=new WeakMap<TaylorEnclosure,()=>Test|undefined>();

// Positive crossing forms require the metric connection, including off
// the central ray. Verify the lowered Christoffel equation for symbolic
// velocity v and an independent parallel vector z before relying on it.
export function checkJacobiConnection(chart:FlowChart){
  const n=chart.n;
  const {variables,evaluate,value,zero,add,mul,same}=fractions(3*n,[]);
  const x=variables.slice(0,n),v=variables.slice(n,2*n),z=variables.slice(2*n);
  const t=new FlowTape(),g=t.inline(chart.metric,t.locals(n));
  const d=t.program(g.flatMap(a=>x.map((_,i)=>t.partial(a,i))),1,1,'dd');
  const metric=evaluate(chart.metric,x),gradient=evaluate(d,x),minus=value(dd(-1));
  const dg=(i:number,j:number,k:number)=>gradient[(n*i+j)*n+k];
  const flow=evaluate(chart.geodesic,[...x,...v]),transport=evaluate(chart.transport,variables);
  const fail=()=>{throw new RangeError('Jacobi 联络与度量不符');};
  if(flow.length!==2*n||transport.length!==3*n||flow.some((a,i)=>!same(a,transport[i]))||
      v.some((a,i)=>!same(a,flow[i])))fail();
  const acceleration=[flow.slice(n),transport.slice(2*n)];
  for(let i=0;i<n;i++){
    for(const [k,w] of [v,z].entries()){
      let sum=zero;
      for(let j=0;j<n;j++){
        sum=add(sum,mul(metric[n*i+j],acceleration[k][j]));
        for(let l=0;l<n;l++){
          const twice=add(add(dg(i,j,l),dg(i,l,j)),mul(minus,dg(j,l,i)));
          sum=add(sum,mul(value(dd(.5)),mul(twice,mul(v[j],w[l]))));
        }
      }
      if(!same(sum,zero))fail();
    }
  }
}

// Look for an invariant subspace of the *actual* 24-component tape.
// x=x0+t*v0, v and the two parallel fields E stay fixed. With arbitrary
// 2x2 coefficient matrices Y,Z, J=E Y and P=E Z must satisfy
// Y'=Z, Z'=-K(t)Y. No equality is inferred from samples of the flow.
function invariant(program:JetProgram,start:DD[],reverse:boolean):Test|undefined{
  // Treat analytic subexpressions as formal atoms. There is no local
  // switch box here from which to infer a branch along the whole ray.
  const {variables,value,ring,evaluate,add,mul,zero,same}=fractions(9,[]);
  type F=typeof variables[number];
  const neg=(a:F)=>mul(value(dd(-1)),a),sub=(a:F,b:F)=>add(a,neg(b));
  const y=start.map(value),v=y.slice(3,6),e=y.slice(6,9),f=y.slice(9,12);
  const equal=(a:F[],b:F[])=>a.length===b.length&&a.every((x,i)=>same(x,b[i]));
  const zeros=[zero,zero,zero];
  if(!equal(y.slice(12),[...zeros,...e,...zeros,...f]))return;
  const x=y.slice(0,3).map((a,i)=>add(a,mul(v[i],variables[0])));
  const base=[...x,...v,...e,...f];
  const det=(a:F[],b:F[],i:number,j:number)=>sub(mul(a[i],b[j]),mul(a[j],b[i]));
  const axes=[[0,1],[0,2],[1,2]].find(([i,j])=>!same(det(e,f,i,j),zero));
  if(!axes)return;
  const [i,j]=axes,d=det(e,f,i,j),minusInverse=neg({num:d.den,den:d.num});
  const force=evaluate(program,[...base,...e,...zeros,...f,...zeros]);
  function column(a:F[]){
    return [mul(minusInverse,det(a,f,i,j)),mul(minusInverse,det(e,a,i,j))];
  }
  const [a,c]=column(force.slice(15,18)),[b,h]=column(force.slice(21,24));
  const linear=(u:F,v:F)=>e.map((z,k)=>add(mul(z,u),mul(f[k],v)));
  const input=base.slice(),expected=[...v,...zeros,...zeros,...zeros];
  for(const k of [1,5]){
    const [u,v,r,s]=variables.slice(k,k+4),p=linear(r,s);
    input.push(...linear(u,v),...p);
    expected.push(...p,...linear(neg(add(mul(a,u),mul(b,v))),neg(add(mul(c,u),mul(h,v)))));
  }
  // Each original denominator is guarded by the validated IVP. The
  // identities establish local invariance wherever that solution exists.
  if(!equal(evaluate(program,input),expected))return;
  if(same(a,h)&&same(b,zero)&&same(c,zero))return ()=>'isotropic';

  // On a ray with K(t)=K0/(1+beta*t)^4, put s=t/(1+beta*t) and
  // Y=(1+beta*t)Z(s). Then Y''=Z''/(1+beta*t)^3, so Z''=-K0 Z
  // with the same initial data. This includes beta=0. Coefficients at
  // zero only propose the parameters. Require a full symbolic identity.
  const key=ring.names.map(()=>0).join(),linearKey=ring.names.map((_,i)=>i?0:1).join();
  const scalar=(q:Rational)=>({num:ring.scalar(q),den:ring.scalar()});
  function candidate(z:F){
    const den=z.den.get(key)?.value;
    if(!den)throw new RangeError('不能在原点取值');
    const q=divide(z.num.get(key)?.value??rationalZero,den);
    const n1=z.num.get(linearKey)?.value??rationalZero,d1=z.den.get(linearKey)?.value??rationalZero;
    return {q,derivative:divide(difference(n1,times(q,d1)),den)};
  }
  const entries=[a,b,c,h],data=entries.map(candidate),pivot=data.find(z=>z.q[0]);
  if(!pivot)return;
  const beta=divide(pivot.derivative,times(fraction(-4n),pivot.q));
  const affine=add(value(dd(1)),mul(scalar(beta),variables[0])),square=mul(affine,affine),fourth=mul(square,square);
  if(!entries.every((z,i)=>same(mul(z,fourth),scalar(data[i].q))))return;
  const [A,B,C,D]=data.map(z=>z.q),trace=plus(A,D),determinant=difference(times(A,D),times(B,C));
  // Isolation works with positive time tau, even on a backwards ray.
  const spectrum={trace,determinant,slope:reverse?negate(beta):beta};
  return Object.assign((left:DD,right:DD)=>periodWitness(spectrum,candidate(value(left)).q,candidate(value(right)).q),
    {window:(left:DD,right:DD)=>periodWindow(spectrum,left,right)});
}

export function bindJacobiSymmetry(box:TaylorEnclosure,program:JetProgram){
  if(program.registers.length>4096)return;
  // The caller may have modified the input vectors from a step callback.
  // Only the recorded, unperturbed initial data belong to this proof.
  const initial=box.at(box.start);
  if(initial.length!==24||initial.some(x=>x.estimate||x.radius))return;
  const tape=structuredClone(program),start=initial.map(x=>x.mid),reverse=box.end.hi<0;
  records.set(box,()=>invariant(tape,start,reverse));
}

function proof(box:TaylorEnclosure){
  const build=records.get(box);
  if(!build)return;
  try{
    const test=build();
    records.set(box,()=>test);
    return test;
  }catch{
    // Unproved or over-budget identities are not evidence of a
    // multiple zero. The interval count still applies independently.
    records.delete(box);
  }
}

export function doubleCrossing(box:TaylorEnclosure,left:DD,right:DD){
  try{return proof(box)?.(left,right);}
  catch(error){if(!(error instanceof RangeError))throw error;}
}
export function spectralWindow(box:TaylorEnclosure,left:DD,right:DD){
  try{return proof(box)?.window?.(left,right);}
  catch(error){if(!(error instanceof RangeError))throw error;}
}
