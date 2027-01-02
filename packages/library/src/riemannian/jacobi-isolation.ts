import {dd,ddAdd,ddMul,ddSub,type DD} from '../numeric/dd.ts';
import {ball,ballBinary,type NumericBall as B} from '../numeric/ball.ts';
import {intervalValues} from '../numeric/validated-taylor.ts';
import type {ConjugateEvent} from './conjugate.ts';
import {jacobiSource,type JacobiResult} from './jacobi.ts';
import {doubleCrossing,spectralWindow} from './jacobi-symmetry.ts';
import {census,JacobiResolutionError} from './jacobi-census.ts';
import type {SeparateTimes} from './jacobi-periods.ts';

const zero=dd(0),half=dd(.5),origin=ball(0,0,'dd');
const sign=({mid,radius,estimate}:B)=>!estimate&&Math.abs(mid.hi)>
  (Math.abs(mid.lo)+radius)*(1+4*Number.EPSILON)+Number.MIN_VALUE?Math.sign(mid.hi):0;
const add=(a:B,b:B)=>ballBinary('+',a,b);
const sub=(a:B,b:B)=>ballBinary('-',a,b);
const mul=(a:B,b:B)=>ballBinary('*',a,b);
const div=(a:B,b:B)=>ballBinary('/',a,b);
const det=(a:B[])=>a.length===1?a[0]:sub(mul(a[0],a[3]),mul(a[1],a[2]));

// Compute on T/gamma' so that even an initial DD frame which is not
// perfectly perpendicular gives exact coordinates on the normal quotient.
// U_ij=<E_i,J_j>_perp, V_ij=<E_i,P_j>_perp. E and gamma' are parallel,
// hence U'=V. C_ij=<P_i,J_j>_perp is symmetric by the Jacobi Wronskian.
function project(frame:NonNullable<JacobiResult['validationFrame']>,chart:number,state:B[]){
  const {charts,base,m}=frame,c=charts[chart],n=c.n;
  const g=intervalValues(c.metric,state.slice(0,n));
  const v=state.slice(n,2*n);
  function inner(a:B[],b:B[]){
    let sum=origin;
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)sum=add(sum,mul(g[n*i+j],mul(a[i],b[j])));
    return sum;
  }
  const speed=inner(v,v);
  if(sign(speed)!==1)throw new RangeError('共轭区间未能分离零速度');
  const scalar=(a:B[],b:B[])=>sub(inner(a,b),div(mul(inner(a,v),inner(v,b)),speed));
  const block=(i:number)=>state.slice(i,i+n);
  const u:B[]=[],p:B[]=[],cross:B[]=[],gram:B[]=[];
  for(let i=0;i<m;i++)for(let j=0;j<m;j++){
    const e=block((2+i)*n),field=base+2*j*n;
    u.push(scalar(e,block(field)));p.push(scalar(e,block(field+n)));
    if(m===2){
      cross.push(scalar(block(base+(2*i+1)*n),block(field)));
      gram.push(scalar(block(base+2*i*n),block(field)));
    }
  }
  return [...u,...p,...cross,...gram];
}

type Bracket={left:DD;right:DD;clusterCount?:number;multiplicity?:number;
  proof?:'isotropic'|'commensurate'|'inertia'|'determinant'|'spectral'}&Partial<SeparateTimes>;
export type JacobiWindow={from:DD;to:DD};
const middle=(a:DD,b:DD)=>ddMul(half,ddAdd(a,b));
const shifted=(p:B[],u:B[],s:number)=>s?p.map((x,i)=>add(x,mul(ball(s,0,'dd'),u[i]))):p;

export function isolateJacobi(path:JacobiResult,events:ConjugateEvent[],width:number,window?:JacobiWindow){
  const box=path.enclosure;
  if(!box)return;
  const {offset,frame,mappedRange}=jacobiSource(box,path);
  if(offset===undefined&&!frame)return;
  const reverse=box.end.hi<0,flip=(t:DD)=>reverse?ddSub(zero,t):t;
  const end=flip(box.end);
  const count=frame?.m===2?4:1;
  let budget=4096;
  function read(a:DD,b=a){
    if(--budget<0)throw new RangeError('共轭区间验证超出预算');
    const data=mappedRange(flip(a),flip(b),(chart,state)=>frame?project(frame,chart,state):state.slice(offset!,offset!+2));
    // For tau=-t take -J(-tau), P(-tau). This preserves both the
    // initial derivative and the positive direction of the crossings.
    if(reverse)for(let i=0;i<count;i++){
      data[i]=sub(origin,data[i]);
      if(count===4)data[2*count+i]=sub(origin,data[2*count+i]);
    }
    const u=data.slice(0,count),v=data.slice(count,2*count),c=data.slice(2*count,3*count),g=data.slice(3*count);
    const derivative=count===1?v[0]:sub(add(mul(v[0],u[3]),mul(u[0],v[3])),
      add(mul(v[1],u[2]),mul(u[1],v[2])));
    function negative(s:number){
      const a=shifted(c,g,s),d=sign(det(a));
      if(d<0)return 1;
      if(d>0){
        const t=sign(add(a[0],a[3]));
        if(t)return t>0?0:2;
      }
    }
    return {value:sign(det(u)),derivative:sign(derivative),velocity:sign(det(v)),negative,
      regular:(s:number)=>sign(det(shifted(v,u,s)))};
  }
  type Sample=ReturnType<typeof read>;
  // On the normal quotient A=P+sJ need not be orthogonal. If A is
  // invertible throughout the interval, ker(A' g J)=ker J (prime here
  // denotes transpose). The Wronskian makes this matrix symmetric. Its
  // derivative restricted to the kernel is P' g P > 0, so the drop in
  // negative inertia counts all crossings, with multiplicity.
  function crossings(range:Sample,left:Sample,right:Sample){
    for(const shift of [0,1,-1,2,-2]){
      if(!range.regular(shift))continue;
      const a=left.negative(shift),b=right.negative(shift);
      if(a!==undefined&&b!==undefined){
        if(a<b)throw new RangeError('共轭区间惯性方向错误');
        return {shift,total:a-b};
      }
    }
  }
  function split(left:DD,right:DD,shift:number){
    // Negative inertia 1 at an interior point proves two *different*
    // simple roots. A small determinant at a sample cannot do this.
    function interior(a:DD,b:DD){
      const m=middle(a,b);
      for(const t of [m,middle(a,m),middle(m,b)]){
        if(ddSub(t,a).hi<=0||ddSub(b,t).hi<=0)continue;
        const inertia=read(t).negative(shift);
        if(inertia!==undefined)return {t,inertia};
      }
    }
    function refine(a:DD,b:DD,initial:number):Bracket{
      for(let k=0;k<16;k++){
        const z=interior(a,b);
        if(!z)break;
        if(z.inertia===initial)a=z.t;
        else if(z.inertia===initial-1)b=z.t;
        else throw new RangeError('共轭区间惯性与根数不符');
      }
      return {left:a,right:b,multiplicity:1,proof:'inertia'};
    }
    for(let k=0;k<96;k++){
      const z=interior(left,right);
      if(!z)return;
      if(z.inertia===2)left=z.t;
      else if(z.inertia===0)right=z.t;
      else{
        const a=refine(left,z.t,2),b=refine(z.t,right,1);
        if(ddSub(b.left,a.right).hi>0)return [a,b];
        return;
      }
    }
  }
  if(read(zero).velocity!==1)throw new RangeError('共轭区间的初始法标架未能验证线性无关');
  function gap(a:DD,b:DD,depth:number){
    if(depth>40||budget<=0)throw new RangeError('共轭区间验证超出预算');
    let range:ReturnType<typeof read>|undefined;
    try{range=read(a,b);}catch(e){
      if(!(e instanceof RangeError))throw e;
    }
    if(range){
      // At the base root U(t)/t is the average of V on [0,t]. Every
      // entry lies in the same interval as V, so det(V) suffices here.
      if(range.value||(!a.hi&&!a.lo&&range.velocity))return;
      if(count===4&&a.hi){
        const result=crossings(range,read(a),read(b));
        if(result?.total===0)return;
        if(result)throw new RangeError('共轭区间之外存在未分离的零点');
      }
      if(range.derivative){
        const left=read(a).value;
        if(left&&left===read(b).value)return;
        throw new RangeError('共轭区间之外存在未分离的零点');
      }
    }
    const m=ddMul(half,ddAdd(a,b));
    if(!(ddSub(m,a).hi>0&&ddSub(b,m).hi>0))throw new RangeError('共轭区间无法继续细分');
    gap(a,m,depth+1);gap(m,b,depth+1);
  }
  const brackets:Bracket[]=[],verified:ConjugateEvent[]=[];
  function record(left:DD,right:DD,event:ConjugateEvent){
    const lo=read(left),hi=read(right),span=read(left,right);
    const tally=count===4?crossings(span,lo,hi):undefined;
    if(event.multiplicity===1){
      if(tally?tally.total!==1:lo.value*hi.value!==-1||!span.derivative)
        throw new RangeError('共轭时刻无法通过区间唯一性验证');
      brackets.push({left,right,multiplicity:1,proof:tally?'inertia':'determinant'});
      verified.push(event);
    }else{
      if(event.multiplicity!==2||tally?.total!==2)
        throw new RangeError('共轭簇计数无法通过区间验证');
      const witness=doubleCrossing(box!,left,right);
      const proof=typeof witness==='string'?witness:undefined;
      const modes=typeof witness==='object'?witness:undefined;
      const pair=proof||modes?.ddCollapsed?undefined:split(left,right,tally.shift);
      if(pair)for(const b of pair){
        brackets.push(b);
        verified.push({time:middle(b.left,b.right),multiplicity:1,width:ddSub(b.right,b.left).hi});
      }else{
        const separate=modes?.times;
        brackets.push({left,right,clusterCount:2,...proof&&{multiplicity:2,proof},...separate});
        verified.push(proof?event:{...event,time:middle(left,right),width:ddSub(right,left).hi,
          clusterCount:2,...separate&&{distinctCount:2}});
      }
    }
  }
  if(window){
    let a=flip(window.from),b=flip(window.to);
    if(ddSub(a,b).hi>0)[a,b]=[b,a];
    if(a.hi<0||ddSub(b,end).hi>0)throw new RangeError('共轭查询区间越界');
    try{
      census(a,b,width,read,count===4?crossings:undefined,(left,right,multiplicity)=>
        record(left,right,{time:middle(left,right),width:ddSub(right,left).hi,multiplicity}));
    }catch(error){
      if(!(error instanceof JacobiResolutionError)||count!==4)throw error;
      const direct=spectralWindow(box,a,b);
      if(!direct)throw error;
      // Replace the entire census, never append to a partial traversal.
      brackets.splice(0,brackets.length,...direct);
      verified.length=0;
      for(const {left,right,multiplicity} of direct)
        verified.push({time:middle(left,right),width:ddSub(right,left).hi,multiplicity});
    }
    if(reverse){
      verified.reverse().forEach(e=>{e.time=flip(e.time);});
      brackets.reverse().forEach(b=>{
        [b.left,b.right]=[flip(b.right),flip(b.left)];
        if(b.rationalIntervals)b.rationalIntervals=b.rationalIntervals.reverse()
          .map(({left,right})=>({left:'-'+right,right:'-'+left}));
      });
    }
  }else{
    let previous=zero;
    for(const event of events){
      const left=ddSub(event.time,dd(width)),candidate=ddAdd(event.time,dd(width));
      const right=ddSub(candidate,end).hi>0?end:candidate;
      if(ddSub(left,previous).hi<=0)throw new RangeError('共轭区间不分离');
      record(left,right,event);
      gap(previous,left,0);previous=right;
    }
    if(ddSub(end,previous).hi>0)gap(previous,end,0);
  }
  events.splice(0,events.length,...verified);
  return brackets;
}
