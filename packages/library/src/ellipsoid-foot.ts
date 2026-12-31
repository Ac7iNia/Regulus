import {diff,dot,length,offset,type Constraint} from './numeric-projection.ts';

type V=number[];
const unit=(v:V)=>{const n=length(v);return v.map(x=>x/n);};
const cross=(a:V,b:V)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const axis=(i:number)=>[0,1,2].map(j=>Number(i===j));
function basis(normal?:V){
  if(!normal)return [axis(0),axis(1),axis(2)];
  const n=unit(normal);
  const i=n.map(Math.abs).indexOf(Math.min(...n.map(Math.abs)));
  const a=unit(cross(n,axis(i)));
  return [a,cross(n,a)];
}

// Only solve the positive definite branch of (I + t A)y=p. The cutoff
// bounds numerical conditioning, never the rank of the defining quadric.
function shifted(a:V[],t:number,p:V){
  const l=a.map(r=>r.slice()),y=p.slice();
  for(let i=0;i<p.length;i++){
    for(let j=0;j<=i;j++){
      let v=t*a[i][j]+Number(i===j);
      for(let k=0;k<j;k++)v-=l[i][k]*l[j][k];
      if(i===j){
        if(!(v>256*Number.EPSILON*Math.max(1,Math.abs(t))))return;
        l[i][i]=Math.sqrt(v);
      }else l[i][j]=v/l[j][j];
    }
    for(let j=0;j<i;j++)y[i]-=l[i][j]*y[j];
    y[i]/=l[i][i];
  }
  for(let i=p.length-1;i>=0;i--){
    for(let j=i+1;j<p.length;j++)y[i]-=l[j][i]*y[j];
    y[i]/=l[i][i];
  }
  return y;
}

// In an orthonormal carrier basis the centered equation is y^T A y=1,
// A positive semidefinite. For a stationary point y and any other point z
// on the quadric the squared distance difference equals
// (z-y)^T (I+tA) (z-y). A positive definite shift singles out the minimum.
// On that interval y^T A y decreases with t. If the limiting shift is
// singular there may be tied feet. Do not fall through to another branch.
export function ellipsoidFoot(form:Constraint,sign:number,normal?:V){
  const axes=basis(normal);
  const a=axes.map(u=>{
    const row=form(u).row;
    return axes.map(v=>sign*dot(row,v)/2);
  });
  const scale=Math.max(...a.map((r,i)=>r[i])),root=Math.sqrt(scale);
  if(!(root>0&&Number.isFinite(root)))return ()=>undefined;
  const matrix=a.map((r,i)=>r.map((v,j)=>(v+a[j][i])/(2*scale)));
  const multiply=(x:V)=>matrix.map(r=>dot(r,x));
  return (start:V)=>{
    const p=axes.map(e=>root*dot(e,start));
    const initial=dot(p,multiply(p));
    if(!(initial>0&&Number.isFinite(initial)))return;
    let low=initial<1?-1:0,high=initial<1?0:Math.max(1,length(p));
    const evaluate=(t:number)=>{
      const y=shifted(matrix,t,p);
      if(!y)return;
      const v=multiply(y),level=dot(y,v);
      return {y,v,level,t};
    };
    let best=evaluate(0)!,bracketed=initial===1;
    for(let i=0;initial>1&&i<36;i++){
      const q=evaluate(high);
      if(!q)return;
      if(q.level<=1){best=q;bracketed=true;break;}
      low=high;high*=2;
    }
    for(let i=0;i<72&&(!bracketed||Math.abs(best.level-1)>4e-14);i++){
      const mid=(low+high)/2;
      if(mid===low||mid===high)break;
      const q=evaluate(mid);
      if(initial<1&&q&&q.level>=1)bracketed=true;
      if(!q||q.level>1)low=mid;
      else high=mid;
      if(q&&Math.abs(q.level-1)<Math.abs(best.level-1))best=q;
    }
    if(!bracketed)return;
    const {y,v,t,level}=best;
    if(Math.abs(level-1)>1e-9||length(diff(offset(y,v,t),p))>1e-10*(1+length(p)))return;
    const x=axes.reduce((s,e,i)=>offset(s,e,y[i]/root),[0,0,0]);
    if(Math.abs(form(x).value)<=1e-9)return x;
  };
}
