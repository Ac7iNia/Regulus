import {coefficient,gcd,numeric} from './polynomial.ts';
import type {SampledMap} from '@projective3d/contracts';

type Controls=bigint[][];
const sum=(a:bigint[],b:bigint[])=>a.map((x,i)=>x+b[i]);
const mul=(a:bigint[],k:bigint)=>a.map(x=>x*k);
const sub=(a:number[],b:number[])=>a.map((x,i)=>x-b[i]);
const dot=(a:number[],b:number[])=>a.reduce((s,x,i)=>s+x*b[i],0);
function affine(control:bigint[]){
  const d=Number(control[3]);
  return control.slice(0,3).map(n=>Number.isFinite(d)&&Number.isFinite(Number(n))?
    Number(n)/d:numeric(n+'/'+control[3]));
}

// A projected rational Bézier arc with weights of one strict sign lies
// in the convex hull of its four affine controls. Distance to the chord
// bounds its drawing error even when the parameter speed varies wildly.
function flat([a,b,c,d]:number[][],tolerance:number){
  const v=sub(d,a),norm=dot(v,v);
  const distance2=(p:number[])=>{
    const u=sub(p,a);
    const k=norm?Math.max(0,Math.min(1,dot(v,u)/norm)):0;
    const w=u.map((x,j)=>x-k*v[j]);
    return dot(w,w);
  };
  const limit=tolerance*tolerance*Math.max(1,distance2([0,0,0]));
  return Math.max(distance2(b),distance2(c))<=limit;
}

// Four compact half-charts cover the real projective line. Integer
// homogeneous subdivision avoids cancellation in clustered/repeated poles.
// No connection is emitted if the weight may vanish anywhere on the arc.
type Accept=(controls:Controls,positions:number[][],lo:number,hi:number,reverse:boolean)=>void;
function forEachArc(entries:readonly string[],resolution:number,accept:Accept){
  const values=entries.map(coefficient);
  const common=values.reduce((k,[,d])=>k/gcd(k,d)*d,1n);
  if(common.toString(2).length>65536)throw new Error('参数系数超过显示预算');
  const m=values.map(([n,d])=>n*(common/d));
  let budget=24000;
  function visit(p:Controls,depth:number,lo:number,hi:number,reverse:boolean){
    if(--budget<0)throw new Error('扭三次曲线的细分超出显示预算');
    if(p.every(x=>x[3]>0n)||p.every(x=>x[3]<0n)){
      const positions=p.map(affine);
      // Skip arcs wholly beyond the working display range, not the
      // finite ends of intervals approaching a pole.
      if([0,1,2].some(j=>positions.every(x=>x[j]>1e5)||positions.every(x=>x[j]<-1e5)))return;
      if(positions.every(row=>row.every(x=>Math.abs(x)<1e7))&&flat(positions,.18/resolution)){
        accept(p,positions,lo,hi,reverse);
        return;
      }
    }
    if(depth>=52)return;
    // de Casteljau at one half with one common factor 8 on each child.
    const [a,b,c,d]=p,ab=sum(a,b),bc=sum(b,c),cd=sum(c,d);
    const left=sum(ab,bc),right=sum(bc,cd),mid=sum(left,right);
    const centre=(lo+hi)/2;
    visit([mul(a,8n),mul(ab,4n),mul(left,2n),mid],depth+1,lo,centre,reverse);
    visit([mid,mul(right,2n),mul(cd,4n),mul(d,8n)],depth+1,centre,hi,reverse);
  }
  for(const reverse of [false,true])for(const sign of [1n,-1n]){
    const [a,b,c,d]=[0,1,2,3].map(j=>[0,1,2,3].map(i=>m[4*i+(reverse?3-j:j)]*(j%2?sign:1n)));
    // Power basis to Bernstein controls, all multiplied by 3.
    const start=mul(a,3n);
    visit([start,sum(start,b),sum(sum(start,mul(b,2n)),c),mul(sum(sum(a,b),sum(c,d)),3n)],0,0,Number(sign),reverse);
  }
}

export function sampleProjectiveCubic(entries:readonly string[],resolution:number):SampledMap{
  const vertices:number[]=[],indices:number[]=[];
  forEachArc(entries,resolution,(_,positions)=>{
    const i=vertices.length/3;
    vertices.push(...positions[0],...positions[3]);indices.push(i,i+1);
  });
  if(!indices.length)throw new Error('在显示范围内未取得有限弧段');
  return {vertices,indices,normals:[]};
}

// A uniform grid in t can miss an entire visible branch near clustered
// poles. Find the relevant Bézier intervals from the original coefficients
// and refine in local coordinates with strictly same-sign weights.
export function cubicLocator(entries:readonly string[]){
  type Arc={p:number[][];w:number[];lo:number;hi:number;reverse:boolean};
  const arcs:Arc[]=[];
  forEachArc(entries,384,(controls,p,lo,hi,reverse)=>{
    let max=controls[0][3];
    for(const c of controls)if(max<0n?c[3]<max:c[3]>max)max=c[3];
    const w=controls.map(c=>Number.isFinite(Number(max))?Number(c[3])/Number(max):numeric(c[3]+'/'+max));
    arcs.push({p,w,lo,hi,reverse});
  });
  return (hit:readonly number[])=>{
    let best=Infinity,choice:{point:number[];reverse:boolean;t:number;error:number}|undefined;
    for(const {p,w,lo,hi,reverse} of arcs){
      // Positive rational Bézier arcs stay in their convex hull.
      let gap=0;
      for(let i=0;i<3;i++){
        const a=p[0][i],b=p[1][i],c=p[2][i],d=p[3][i];
        gap+=Math.max(0,Math.min(a,b,c,d)-hit[i],hit[i]-Math.max(a,b,c,d))**2;
      }
      if(gap>=best)continue;
      const distance=(s:number)=>{
        const r=1-s,a=w[0]*r**3,b=3*w[1]*r*r*s,c=3*w[2]*r*s*s,d=w[3]*s**3;
        const at=(i:number)=>(a*p[0][i]+b*p[1][i]+c*p[2][i]+d*p[3][i])/(a+b+c+d);
        const x=at(0),y=at(1),z=at(2),error=(x-hit[0])**2+(y-hit[1])**2+(z-hit[2])**2;
        if(error<best){
          best=error;
          choice={point:[x,y,z],reverse,t:lo+(hi-lo)*s,error};
        }
        return error;
      };
      let a=0,b=1;
      distance(a);distance(b);
      for(let i=0;i<64&&best>0;i++){
        const l=(2*a+b)/3,r=(a+2*b)/3;
        if(distance(l)<distance(r))b=r;else a=l;
      }
    }
    return choice;
  };
}
