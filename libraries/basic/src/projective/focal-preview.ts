import type {KernelPort,ToolSpecification} from '@projective3d/contracts';
import {compute,numeric,surfaceCell,surfaceResolution} from '@projective3d/library';
import type {Chart,Congruence} from './focal-charts.ts';

// Only the drawing path uses f64. Keep separate, local quadratic sheets and
// drop a cell at a pole or an unresolved branch point rather than joining
// unrelated ends by a long triangle.
export type N=readonly number[];
export const sum=(s:number,a:N,t:number,b:N)=>a.map((x,i)=>s*x+t*b[i]);
function wedge(a:N,b:N){
  return [a[0]*b[1]-a[1]*b[0],a[0]*b[2]-a[2]*b[0],a[0]*b[3]-a[3]*b[0],
    a[1]*b[2]-a[2]*b[1],a[1]*b[3]-a[3]*b[1],a[2]*b[3]-a[3]*b[2]];
}
export function project(x:N){
  if(!(Math.abs(x[3])>0))return;
  const p=x.slice(0,3).map(a=>a/x[3]);
  if(p.every(t=>Number.isFinite(t)&&Math.abs(t)<1e7))return p;
}
export function numericChart(c:Congruence,kernel?:KernelPort){
  const read=(source:string)=>{
    const x=/^-?\d+(?:\/\d+)?$/.test(source)?numeric(source):kernel?
      (compute(kernel,{protocolVersion:1,op:'real',source}) as {approximation:number|null}).approximation:null;
    if(x===null||!Number.isFinite(x))throw Error('参数超出显示范围');
    return x;
  };
  function compile(p:Chart){
    const rows=p.map(r=>r.map(({powers:[i,j],coefficient:q})=>({i,j,q:read(q)})));
    return (u:number,v:number)=>{
      const x:number[]=[],du:number[]=[],dv:number[]=[];
      for(const row of rows){
        let s=0,a=0,b=0;
        for(const {i,j,q} of row){
          const l=u**i,r=v**j;
          s+=q*l*r;
          if(i)a+=q*i*u**(i-1)*r;
          if(j)b+=q*j*l*v**(j-1);
        }
        x.push(s);du.push(a);dv.push(b);
      }
      return {x,du,dv};
    };
  }
  const left=compile(c.a),right=compile(c.b);
  const at=(u:number,v:number,branch:number)=>{
    const [h,k]=c.secant?[u+v,u*v]:[u,v];
    const a=left(h,k),b=right(h,k);
    if(c.normal&&!a.x[3])return;
    const l=wedge(a.x,b.x);
    const det=(x:N,y:N)=>{
      const p=wedge(x,y);
      return l[0]*p[5]-l[1]*p[4]+l[2]*p[3]+l[3]*p[2]-l[4]*p[1]+l[5]*p[0];
    };
    const q0=det(a.du,a.dv),q1=det(a.du,b.dv)+det(b.du,a.dv),q2=det(b.du,b.dv);
    const raw=q1*q1-4*q0*q2;
    // Repeated roots are especially sensitive to cancellation in displays
    // (e.g. the entire focal set of the sphere is a single double point).
    const D=Math.abs(raw)<128*Number.EPSILON*(q1*q1+Math.abs(4*q0*q2))?0:raw;
    if(!(D>=0&&Number.isFinite(D)))return;
    const r=(branch===1?1:-1)*Math.sqrt(D);
    let s=2*q2,t=r-q1;
    if(Math.max(Math.abs(s),Math.abs(t))<Math.max(Math.abs(r+q1),2*Math.abs(q0))){
      s=-q1-r;t=2*q0;
    }
    const scale=Math.max(Math.abs(s),Math.abs(t));
    if(!(scale>0)||!Number.isFinite(scale))return;
    s/=scale;t/=scale;
    const x=sum(s,a.x,t,b.x);
    const p=project(x);
    if(!p)return;
    return {a,b,s,t,x,p,det,D};
  };
  return {at,bounds:c.bounds.map(read)};
}

export const focalPreview:NonNullable<ToolSpecification['resample']>=(d,value,kernel)=>{
  try{
    const c=value.congruence!;
    const {at,bounds:[u0,u1,v0,v1]}=numericChart(c,kernel);
    const vertices:number[]=[],indices:number[]=[];
    const n=surfaceResolution(d,40);
    if(c.a.concat(c.b).reduce((s,r)=>s+r.length,0)*n*n>3e6)throw Error('焦面采样超出显示预算');
    for(const branch of c.sheet?[c.sheet]:[1,2]){
      const index=new Int32Array((n+1)*(n+1)).fill(-1);
      const point=(i:number,j:number)=>at(u0+(u1-u0)*i/n,v0+(v1-v0)*j/n,branch)?.p;
      for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
        const p=point(i,j),k=i*(n+1)+j;
        if(!p)continue;
        index[k]=vertices.length/3;
        vertices.push(...p);
        if(!i||!j)continue;
        const a=index[k-n-2],b=index[k-1],r=index[k-n-1],t=index[k];
        if(a<0||b<0||r<0)continue;
        const mid=point(i-.5,j-.5);
        if(!mid)continue;
        // A rapid jump over the ideal plane can have four finite corners.
        // Compare with the actual centre, not just the sign of a local lift.
        const err=(j:number)=>Math.abs((vertices[3*a+j]+vertices[3*b+j]+vertices[3*r+j]+vertices[3*t+j])*.25-mid[j]);
        if([0,1,2].some(j=>err(j)>.12*(1+Math.abs(mid[j]))))continue;
        const area=(i:number,j:number)=>{
          const x=vertices[3*b+i]-vertices[3*a+i],y=vertices[3*r+j]-vertices[3*a+j];
          const z=vertices[3*b+j]-vertices[3*a+j],w=vertices[3*r+i]-vertices[3*a+i];
          return x*y-z*w;
        };
        if(Math.hypot(area(0,1),area(1,2),area(2,0))<=1e-20*(1+Math.hypot(...mid)))continue;
        surfaceCell(indices,vertices,a,b,mid[0],mid[1],mid[2],r,t);
      }
    }
    if(!indices.length)return {status:'valid',value,display:null,displayReason:'当前范围没有可显示的二维实焦面, 可逐条提取焦点'};
    return {status:'valid',value,display:[],sampledMap:{vertices,indices,normals:[]}};
  }catch(e){
    return {status:'valid',value,display:null,displayReason:e instanceof Error?e.message:'无法预览焦面'};
  }
};
