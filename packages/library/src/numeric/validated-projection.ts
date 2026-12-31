import {FlowTape} from '../riemannian/flows-tape.ts';
import type {FlowChart} from '../riemannian/flow-types.ts';
import {jacobiProgram} from '../riemannian/jacobi-program.ts';
import {ball,ballBinary,type NumericBall as B} from './ball.ts';
import type {JetProgram} from './jet-program.ts';
import type {OdeOptions} from './ode.ts';

const exact=(x:number)=>ball(x,0,'dd');
const zero=exact(0),one=exact(1);
const add=(a:B,b:B)=>ballBinary('+',a,b);
const sub=(a:B,b:B)=>ballBinary('-',a,b);
const mul=(a:B,b:B)=>ballBinary('*',a,b);
const div=(a:B,b:B)=>ballBinary('/',a,b);
const dot=(a:B[],b:B[])=>a.reduce((s,x,i)=>add(s,mul(x,b[i])),zero);
const up=(x:number)=>x*(1+8*Number.EPSILON)+4*Number.MIN_VALUE;
const mag=(x:B)=>up(Math.abs(x.mid.hi)+Math.abs(x.mid.lo)+x.radius);
const nonzero=(x:B)=>Math.abs(x.mid.hi)>up(Math.abs(x.mid.lo)+x.radius);
const axes=[0,1,2];

function matches(a:JetProgram,b:JetProgram){
  return a.dimension===b.dimension&&a.inputs===b.inputs&&a.results.length===b.results.length&&
    b.results.every((index,i)=>index===a.results[i])&&a.registers.length===b.registers.length&&
    b.registers.every((r,i)=>{
      const s=a.registers[i];
      return s&&r.op===s.op&&r.a===s.a&&r.b===s.b&&r.high===s.high&&r.low===s.low&&
        r.sign===s.sign&&r.literal===s.literal;
    });
}

// An arbitrary positive ambient metric and smooth RHS need not preserve
// an implicit surface. Rebuild the Euclidean embedding, constrained
// acceleration, parallel transport and (when present) Jacobi equations.
// Compare actual registers, never object identity, samples or a cache tag.
export function checkImplicitProgram(c:FlowChart,program:JetProgram,tail:number){
  const t=new FlowTape(),x=t.locals(3),v=t.locals(3,3),w=t.locals(3,6);
  const mode=c.metric.mode,metric=axes.flatMap(i=>axes.map(j=>i===j?t.one:t.zero));
  if(!matches(c.world,t.program(x,3,3,mode))||!matches(c.metric,t.program(metric,3,1,mode,x)))
    throw new RangeError('隐式曲面的嵌入或度量与世界标架不符');
  const [f]=t.inline(c.implicit!,x),g=axes.map(i=>t.partial(f,i)),q=t.dot(g,g);
  const hv=g.map(a=>t.dot(v,axes.map(j=>t.partial(a,j))));
  function acceleration(z:number[]){
    const factor=t.neg(t.div(t.dot(hv,z),q));
    return g.map(a=>t.mul(a,factor));
  }
  const rhs=[...v,...acceleration(v)],full=[...rhs,...acceleration(w)];
  const geodesic=t.program(rhs,1,1,mode,metric),transport=t.program(full,1,1,mode,[...metric,...w]);
  if(!matches(c.geodesic,geodesic)||!matches(c.transport,transport))
    throw new RangeError('隐式约束与测地线或平行移动方程不符');
  const n=program.results.length,chart={...c,geodesic,transport};
  const expected=n===6&&!tail?geodesic:n===9&&!tail?transport:
    n===12&&tail===3?jacobiProgram(chart,1,true):n===15&&!tail?jacobiProgram(chart,1,false):undefined;
  if(!expected||!matches(program,expected))throw new RangeError('隐式约束未绑定到实际积分方程');
}

// Apply I-gg'/|g|² as a matrix, keeping the cancellation in a purely
// normal input uncertainty, e.g. an uncertain z on the plane z=0.
function tangent(g:B[],q:B,x:B[]){
  return g.map((a,i)=>dot(g.map((b,j)=>sub(i===j?one:zero,div(mul(a,b),q))),x));
}

function derivatives(f:JetProgram){
  const t=new FlowTape(),[value]=t.inline(f,t.locals(3));
  const g=axes.map(i=>t.partial(value,i));
  return t.program([value,...g,...g.flatMap(d=>axes.map(i=>t.partial(d,i)))],3,1,'dd');
}

/** For every X in the raw box, solve p-X+lambda*grad F(p)=0, F(p)=0.
 * Dividing F by a constant positive scale changes only lambda. The
 * projection is certified for the represented equation, not for a mesh. */
export function projectImplicit(f:JetProgram,input:B[],tail:number,
  evaluate:(program:JetProgram,box:B[])=>B[],budget:OdeOptions['budget']){
  const program=derivatives(f),raw=input.slice(0,3),center=raw.map(x=>ball(x.mid,0,'dd'));
  function read(x:B[]){
    if(budget){
      if(!(budget.remaining>=1)||budget.deadlineMs!==undefined&&performance.now()>budget.deadlineMs)
        throw new RangeError('隐式曲面投影验证超出预算');
      --budget.remaining;
    }
    // The original tape may have independent domain guards outside the
    // derivative graph, e.g. an uncancelled restriction on a denominator.
    evaluate(f,x);
    return evaluate(program,x);
  }
  const middle=read(center),scale=exact(Math.max(...middle.slice(1,4).map(x=>Math.abs(x.mid.hi))));
  if(!nonzero(scale))throw new RangeError('隐式曲面投影法向退化');
  const normalized=(x:B)=>div(x,scale);
  const g=middle.slice(1,4).map(x=>ball(normalized(x).mid,0,'dd')),q=dot(g,g);
  const h0=normalized(middle[0]),initial=read(raw);
  if(nonzero(initial[0]))throw new RangeError('初值区间偏离隐式曲面');
  if(!initial.slice(1,4).some(nonzero))throw new RangeError('隐式曲面初值区间无法排除零梯度');
  const radius=Math.max(...raw.map(x=>x.radius));
  function foot(){
    if(!radius)return {p:center,correction:[zero,zero,zero]};
    const y=raw.map(x=>ball(0,x.radius,'dd'));
    let r=3*radius,l=r;
    for(let pass=0;pass<8;pass++){
      const box=center.map(x=>ball(x.mid,r,'dd')),data=read(box);
      const grad=data.slice(1,4).map(normalized),diff=grad.map((x,i)=>sub(x,g[i]));
      const d=ball(0,r,'dd'),lambda=ball(0,l,'dd');
      // d=p-center. For fixed X the projection equations are equivalent
      // to d+lambda*g=b, g.d=c, using the actual nonlinear remainders.
      // The mean-value bound encloses F(center+d)-F(center)-g.d.
      const b=y.map((x,i)=>sub(x,mul(lambda,diff[i])));
      const c=sub(sub(zero,h0),dot(diff,[d,d,d]));
      const next=tangent(g,q,b).map((x,i)=>add(x,div(mul(g[i],c),q)));
      const multiplier=div(sub(dot(g,b),c),q);
      const correction=grad.map(a=>sub(zero,mul(multiplier,a)));
      // Any competitor at most as far from X as p lies inside this box:
      // |p-X|_2 <= |p-X|_1, and |X-center|_infty <= radius.
      const reach=correction.reduce((s,x)=>up(s+mag(x)),radius);
      const needed=Math.max(reach,...next.map(mag)),limit=mag(multiplier);
      if(needed<r&&limit<l){
        // The continuous fixed-point map sends the closed box into
        // itself, so a foot exists for each X. If F(z)=F(p)=0 then
        // |z-X|²-|p-X|² = (z-p)'(I+lambda Hess F(xi))(z-p).
        // A symmetric row-sum bound proves uniqueness, even across
        // disconnected pieces of the surface in the box.
        const h=data.slice(4).map(normalized);
        for(const i of axes){
          const row=axes.reduce((s,j)=>up(s+mag(mul(multiplier,h[i*3+j]))),0);
          if(!(row<1))throw new RangeError('无法验证隐式曲面投影的唯一性');
        }
        return {p:center.map((x,i)=>add(x,next[i])),correction};
      }
      r=Math.max(r,needed*1.25);l=Math.max(l,limit*1.25);
    }
    throw new RangeError('隐式曲面投影区间未闭合');
  }
  const {p,correction}=foot();
  const normal=read(p).slice(1,4).map(normalized),norm=dot(normal,normal);
  if(!nonzero(norm))throw new RangeError('隐式曲面投影法向不确定');
  // Iterate the same equations at the unperturbed center for the ordinary
  // solver. Midpoints are approximations only. Neither convergence nor the
  // resulting trajectory is used to prove the interval inclusion above.
  const point=(x:B)=>ball(x.mid,0,'dd');
  let base=center,lambda=zero;
  if(radius)for(let k=0;k<16;k++){
    const values=k?read(base):middle;
    const h=normalized(values[0]);
    if(!k&&!h.mid.hi&&!h.mid.lo)break;
    const b=values.slice(1,4).map((a,i)=>mul(lambda,sub(g[i],normalized(a))));
    const c=sub(dot(g,base.map((a,i)=>sub(a,center[i]))),h);
    const next=tangent(g,q,b).map((a,i)=>point(add(center[i],add(a,div(mul(g[i],c),q)))));
    lambda=point(div(sub(dot(g,b),c),q));
    if(next.every((a,i)=>a.mid.hi===base[i].mid.hi&&a.mid.lo===base[i].mid.lo))break;
    base=next;
  }
  const direction=(base===center?middle:read(base)).slice(1,4).map(normalized);
  const square=dot(direction,direction),nominal=base.map(x=>x.mid);
  const state=p.slice();
  for(let i=3;i<input.length-tail;i+=3){
    const v=input.slice(i,i+3);
    if(nonzero(dot(initial.slice(1,4),v)))throw new RangeError('初值区间向量偏离曲面切平面');
    const factor=div(dot(normal,v),norm);
    correction.push(...normal.map(a=>sub(zero,mul(a,factor))));
    state.push(...tangent(normal,norm,v));
    nominal.push(...tangent(direction,square,v.map(point)).map(a=>a.mid));
  }
  if(tail){
    state.push(...input.slice(-tail));
    correction.push(...Array<B>(tail).fill(zero));
    nominal.push(...input.slice(-tail).map(x=>x.mid));
  }
  return {state,correction,nominal};
}
