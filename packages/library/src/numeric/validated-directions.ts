import {FlowTape} from '../riemannian/flows-tape.ts';
import {ball,ballBinary,type NumericBall as B} from './ball.ts';
import type {JetProgram} from './jet-program.ts';

type Matrix=B[][];
type Ops={
  add:(a:B,b:B)=>B;
  mul:(a:B,b:B)=>B;
  mag:(a:B)=>number;
  intervalValues:(p:JetProgram,x:B[])=>B[];
};
const exact=(x:number)=>ball(x,0,'dd'),zero=exact(0),one=exact(1);
const up=(x:number)=>x===0?0:x*(1+4*Number.EPSILON)+Number.MIN_VALUE;
const reciprocals=Array.from({length:17},(_,i)=>i?ballBinary('/',one,exact(i)):zero);
const center=(x:B[])=>x.map(a=>ball(a.mid,0,'dd'));

function jacobian(t:FlowTape,outputs:number[],n:number){
  const entries=outputs.flatMap(a=>Array.from({length:n},(_,i)=>t.partial(a,i)));
  return t.program(entries,1,1,'dd');
}

// The derivative of a lifted map includes Hessian terms coupling position
// uncertainty to every transported vector. Scalar tail entries do not move.
function lifted(program:JetProgram,size:number,tail:number){
  const t=new FlowTape(),x=t.locals(size),n=program.results.length;
  const point=t.inline(program,x.slice(0,n)),result=point.slice();
  for(let i=n;i<size-tail;i+=n)for(const a of point)
    result.push(t.dot(point.map((_,j)=>t.partial(a,j)),x.slice(i,i+n)));
  if(tail)result.push(...x.slice(-tail));
  return {value:t.program(result,1,1,'dd'),derivative:jacobian(t,result,size)};
}

/** Preserve a common signed perturbation per input component through
 * coordinate changes and smooth flow steps. The last column is an
 * independent, zero-centered interval remainder in each row. */
export function directions(first:B[],tail:number,ops:Ops){
  const n=first.length,{add,mul,mag,intervalValues}=ops;
  const gradients=new Map<JetProgram,JetProgram>(),maps=new Map<JetProgram,ReturnType<typeof lifted>>();
  const identity=first.map((_,i)=>first.map((_,j)=>i===j?one:zero));
  const diagonal=(x:B[])=>x.map((a,i)=>[...x.map((_,j)=>i===j?exact(a.radius):zero),zero]);
  let columns=diagonal(first);
  const read=(p:JetProgram,x:B[])=>{
    const all=intervalValues(p,x);
    if(all.length!==n*n)throw new RangeError('区间变分矩阵维数无效');
    return first.map((_,i)=>all.slice(i*n,i*n+n));
  };
  const sum=(row:B[])=>row.reduce((s,a)=>up(s+mag(a)),0);
  const norm=(a:Matrix)=>Math.max(...a.map(sum));
  function product(a:Matrix,b:Matrix){
    return a.map(row=>{
      const out=Array<B>(b[0].length).fill(zero);
      row.forEach((x,i)=>{
        if(!x.mid.hi&&!x.mid.lo&&!x.radius)return;
        b[i].forEach((y,j)=>{out[j]=add(out[j],mul(x,y));});
      });
      return out;
    });
  }
  // Peano-Baker expansion for the variational equation. The Picard tube
  // bounds the Jacobian at *every* intermediate time. Each time-ordered
  // product is therefore enclosed by an interval matrix power, including
  // noncommuting and time-dependent Jacobians. h is signed.
  function flow(gradient:Matrix,h:B){
    const a=gradient.map(row=>row.map(x=>mul(h,x))),scale=norm(a);
    let powers=identity,total=identity;
    for(let k=1;k<reciprocals.length;k++){
      powers=product(powers,a).map(row=>row.map(x=>mul(x,reciprocals[k])));
      const term=norm(powers);
      if(!term)return total;
      if(term<1e-16&&scale<(k+1)/2){
        // Every subsequent term is bounded in norm by at most half the
        // preceding majorant. Include the entire omitted series.
        const tail=ball(0,up(2*term),'dd');
        return total.map(row=>row.map(x=>add(x,tail)));
      }
      total=total.map((row,i)=>row.map((x,j)=>add(x,powers[i][j])));
    }
  }
  function carry(direct:B[],matrix:Matrix,origin:B[]){
    const next=product(matrix,columns);
    const result=origin.map((x,i)=>{
      const row=next[i],last=row.length-1;
      row[last]=add(row[last],ball(0,x.radius,'dd'));
      const radius=sum(row);
      // Both enclosures are proved independently. If the mean-value
      // bound is worse, discard this row's correlations, never a radius.
      if(radius>2*direct[i].radius){
        row.fill(zero);row[last]=ball(0,direct[i].radius,'dd');
        return direct[i];
      }
      return ball(x.mid,radius,'dd');
    });
    // Turn the accumulated coefficient uncertainty into fresh independent
    // directions before repeated shears can magnify it. Preserve the input
    // columns, periodically bounding older error columns by their row sums.
    // The trigger changes representation only, never discards an error.
    const largest=Math.max(...result.map(x=>x.radius));
    const expand=next.some(row=>row.some(x=>x.radius>largest*1e-7));
    if(expand){
      const retained=next[0].length>8*n?n:next[0].length-1;
      columns=next.map((row,i)=>{
        const keep=row.slice(0,retained);
        const radius=keep.reduce((s,x)=>up(s+x.radius),sum(row.slice(retained)));
        return [...center(keep),...identity[i].map((_,j)=>i===j?exact(radius):zero),zero];
      });
    }else columns=next;
    return result;
  }
  function reset(direct:B[]){
    columns=diagonal(direct);
    return direct;
  }
  return {
    advance(program:JetProgram,direct:B[],tube:B[],time:B,h:B,origin:()=>B[]){
      try{
        let derivative=gradients.get(program);
        if(!derivative){
          const t=new FlowTape();
          derivative=jacobian(t,t.inline(program,t.locals(n+1)),n);
          gradients.set(program,derivative);
        }
        const matrix=flow(read(derivative,[...tube,time]),h);
        if(matrix)return carry(direct,matrix,origin());
      }catch(e){if(!(e instanceof RangeError))throw e;}
      return reset(direct);
    },
    change(program:JetProgram,direct:B[],state:B[]){
      try{
        let map=maps.get(program);
        if(!map)maps.set(program,map=lifted(program,n,tail));
        return carry(direct,read(map.derivative,state),intervalValues(map.value,center(state)));
      }catch(e){if(!(e instanceof RangeError))throw e;}
      return reset(direct);
    },
  };
}
export type Directions=ReturnType<typeof directions>;
