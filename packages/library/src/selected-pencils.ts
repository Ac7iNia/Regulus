import type {Equation} from '@projective3d/contracts';
import type {Ring} from './ideal.ts';
import type {Pair} from './quadratic-values.ts';
import {encode,negate} from './roots.ts';
import type {SelectedComplexField} from './selected-complex.ts';
import {positiveRoot} from './selected-field.ts';

// Each row stores U^2, UV, V^2, U, V, 1 in that order. A line is
// U=mV+b after optionally interchanging the two coordinates.
type Line={swap:boolean;m:Pair;b:Pair};
type Proposal={axis:number;a:Pair[]};
const orient=(q:Pair[],swap:boolean)=>swap?[q[2],q[1],q[0],q[4],q[3],q[5]]:q;

// A pencil member vanishes at every common point. We need only one
// member that splits into lines over the *current* selected field.
// The caller replays all source equations and identifies the disk.
export function quadraticFibre(r:Ring,f:SelectedComplexField,source:readonly Equation[],
  point:(Pair|undefined)[]):Proposal[]|undefined{
  const axes=point.flatMap((p,i)=>p===undefined?[i]:[]);
  if(axes.length!==2)return;
  const [u,v]=axes,zero=f.read('0'),one=f.read('1'),two=f.read('2');
  const neg=(a:Pair)=>f.sub(zero,a);
  const square=(a:Pair)=>f.mul(a,a);
  const rows:Pair[][]=[];
  for(const e of source){
    if(!e.terms.some(t=>t.powers[u]||t.powers[v])||e.terms.some(t=>t.powers[u]+t.powers[v]>2))continue;
    const q=Array<Pair>(6).fill(zero);
    for(const t of e.terms){
      r.spend(1+f.dimension*e.degree);
      let a=f.read(t.coefficient.replace(/\balg\((?!extended;)/g,'alg(extended;'));
      for(const [i,x] of point.entries())if(x)
        for(let j=0;j<t.powers[i];j++)a=f.mul(a,x);
      const i=t.powers[u],j=t.powers[v],k=i+j===2?j:i+j===1?3+j:5;
      q[k]=f.add(q[k],a);
    }
    if(q.slice(0,5).some(c=>!f.zero(c)))rows.push(q);
  }
  if(rows.length<2)return;

  function root(a:Pair,hint:Pair){
    if(f.zero(a))return zero;
    if(f.zero(f.sub(square(hint),a)))return hint;
    if(a[1].length||a[0].length!==1)return;
    const q=a[0][0],negative=q[0]<0n,x=positiveRoot(negative?negate(q):q);
    if(x)return f.read(negative?['0',encode(x)]:encode(x));
  }
  function split(q:Pair[]):Line[]|undefined{
    const swap=f.zero(q[0])&&!f.zero(q[2]);
    const [a,h,c,d,e,g]=orient(q,swap);
    if(f.zero(a)){
      if(f.zero(h)){
        if(!f.zero(d))return [{swap,m:f.div(neg(e),d),b:f.div(neg(g),d)}];
        if(!f.zero(e))return [{swap:true,m:zero,b:f.div(neg(g),e)}];
        return;
      }
      if(!f.zero(f.sub(f.mul(g,h),f.mul(d,e))))return;
      return [{swap:false,m:zero,b:f.div(neg(e),h)},{swap:true,m:zero,b:f.div(neg(d),h)}];
    }
    // (U-mV-b)^2 = A V^2 + 2 B V + C. A line pair requires
    // (A,B,C)=(s^2,st,t^2), including parallel or coincident lines.
    const den=f.mul(two,a),m=f.div(neg(h),den),b=f.div(neg(d),den);
    const A=f.sub(square(m),f.div(c,a)),B=f.sub(f.mul(m,b),f.div(e,den)),C=f.sub(square(b),f.div(g,a));
    if(!f.zero(f.sub(f.mul(A,C),square(B))))return;
    let s=root(A,m),t=root(C,b);
    if(!s&&t&&!f.zero(t))s=f.div(B,t);
    if(!s)return;
    if(!f.zero(s))t=f.div(B,s);
    if(!t||!f.zero(f.sub(square(s),A))||!f.zero(f.sub(f.mul(s,t),B))||!f.zero(f.sub(square(t),C)))return;
    if(f.zero(s)&&f.zero(t))return [{swap,m,b}];
    return [{swap,m:f.add(m,s),b:f.add(b,t)},{swap,m:f.sub(m,s),b:f.sub(b,t)}];
  }
  function project({swap,m,b}:Line):Proposal|undefined{
    r.spend(32*f.dimension);
    if(f.zero(m))return {axis:swap?v:u,a:[neg(b),one]};
    for(const row of rows){
      const [a,h,c,d,e,g]=orient(row,swap);
      const p=[f.add(f.mul(f.add(f.mul(a,b),d),b),g),
        f.add(f.mul(f.add(f.mul(f.mul(two,a),m),h),b),f.add(f.mul(d,m),e)),
        f.add(f.mul(f.add(f.mul(a,m),h),m),c)];
      while(p.length&&f.zero(p.at(-1)!))p.pop();
      if(p.length>1)return {axis:swap?u:v,a:p};
    }
  }
  function* members(){
    yield* rows;
    for(const [i,a] of rows.entries())for(let j=0;j<i;j++){
      const b=rows[j];
      // Eliminate each shared coefficient. Also try cancelling the
      // leading coefficients against one another for disjoint supports.
      for(const k of [5,0,2,1,3,4,-1]){
        const x=k<0?a.find(t=>!f.zero(t))!:a[k],y=k<0?b.find(t=>!f.zero(t))!:b[k];
        if(f.zero(x)||f.zero(y))continue;
        r.spend(16*f.dimension);
        yield a.map((t,l)=>f.sub(f.mul(t,y),f.mul(b[l],x)));
      }
    }
  }
  for(const q of members()){
    r.spend(32*f.dimension);
    const lines=split(q);
    if(!lines)continue;
    const proposals=lines.map(project);
    if(proposals.every((p):p is Proposal=>!!p))return proposals;
  }
}
