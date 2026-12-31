import type {DisplayVector3,Equation} from '@projective3d/contracts';
import {coefficient,literal,numeric,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,divide,encode,negate,one,zero} from './roots.ts';

export function boxRadius(radius:number){
  if(!(radius>0)||!/^[\d.]+$/.test(String(radius)))throw new Error('显示范围超出预览精度');
  return literal(String(radius));
}

export function displayPosition(p:Q[]):DisplayVector3{
  return p.map(x=>numeric(encode(x))) as [number,number,number];
}

// Clip an exact affine line before rounding either endpoint. Nearly
// parallel planes can have an inconvenient origin far outside the box.
export function clipLine(center:Q[],direction:Q[],r:Q):[DisplayVector3,DisplayVector3]|undefined{
  let low:Q|undefined,high:Q|undefined;
  for(let i=0;i<3;i++){
    const x=center[i],d=direction[i];
    if(!d[0]){
      if(compare(x,r)>0n||compare(x,negate(r))<0n)return;
      continue;
    }
    let a=divide(difference(negate(r),x),d),b=divide(difference(r,x),d);
    if(d[0]<0n)[a,b]=[b,a];
    if(!low||compare(a,low)>0n)low=a;
    if(!high||compare(b,high)<0n)high=b;
  }
  if(!low||!high||compare(low,high)>=0n)return;
  const point=(t:Q)=>displayPosition(center.map((x,i)=>plus(x,times(t,direction[i]))));
  const a=point(low),b=point(high);
  if(a.every((x,i)=>x===b[i]))throw new Error('截线超出显示精度');
  return [a,b];
}

// A square-free planar support needs no volumetric sampling. Intersect the
// twelve box edges exactly, then tessellate the convex polygon for wireframe.
// The points, normals and ordering here are display-only.
export function planeMesh(e:Equation,radius:number,resolution:number){
  if(e.degree!==1||e.frame)return;
  const row=[zero,zero,zero,zero];
  for(const t of e.terms)row[t.powers.indexOf(1)]=coefficient(t.coefficient);
  const r=boxRadius(radius),bounds=[negate(r),r];
  const vertices=new Map<string,DisplayVector3>();
  for(let k=0;k<3;k++){
    if(!row[k][0])continue;
    const i=(k+1)%3,j=(k+2)%3;
    for(const a of bounds)for(const b of bounds){
      const c=divide(negate(plus(plus(times(a,row[i]),times(b,row[j])),row[3])),row[k]);
      if(compare(c,r)>0n||compare(c,bounds[0])<0n)continue;
      const p=[zero,zero,zero];
      p[i]=a;p[j]=b;p[k]=c;
      vertices.set(p.map(encode).join(','),displayPosition(p));
    }
  }
  const corners=[...vertices.values()],count=corners.length;
  if(count<3)return;
  const gradient=displayPosition(row.slice(0,3)),length=Math.hypot(...gradient);
  if(!Number.isFinite(length)||!length)return;
  const normal=gradient.map(x=>x/length);
  const k=normal.reduce((best,x,i)=>Math.abs(x)>Math.abs(normal[best])?i:best,0);
  const u=(k+1)%3,v=(k+2)%3;
  const center=normal.map((_,i)=>corners.reduce((sum,p)=>sum+p[i],0)/count);
  const angle=(p:DisplayVector3)=>Math.atan2(p[v]-center[v],p[u]-center[u]);
  corners.sort((p,q)=>Math.sign(normal[k])*(angle(p)-angle(q)));

  // Each ring has one more edge per side. Neighbouring triangles use the
  // same vertex indices at corners, including the closing seam.
  const n=Math.min(64,Math.max(1,Math.ceil(resolution/2)));
  const positions=center.slice(),normals=normal.slice(),indices:number[]=[];
  let previous=0;
  for(let ring=1;ring<=n;ring++){
    const start=positions.length/3;
    for(let side=0;side<count;side++){
      const a=corners[side],b=corners[(side+1)%count];
      for(let j=0;j<ring;j++){
        for(let i=0;i<3;i++)
          positions.push(((n-ring)*center[i]+(ring-j)*a[i]+j*b[i])/n);
        normals.push(...normal);
        const out=side*ring+j,inner=side*(ring-1)+j;
        const mid=ring===1?0:previous+inner%((ring-1)*count);
        const next=start+(out+1)%(ring*count);
        indices.push(mid,start+out,next);
        if(j<ring-1)indices.push(mid,next,previous+(inner+1)%((ring-1)*count));
      }
    }
    previous=start;
  }
  return {vertices:positions,normals,indices};
}

export function planeTrace(pair:Equation[],radius:number){
  const [a,b]=pair.map(e=>{
    const row=[zero,zero,zero,zero];
    for(const t of e.terms)row[t.powers.indexOf(1)]=coefficient(t.coefficient);
    return row;
  });
  const minor=(i:number,j:number)=>difference(times(a[i],b[j]),times(a[j],b[i]));
  for(let k=0;k<3;k++){
    const i=(k+1)%3,j=(k+2)%3,det=minor(i,j);
    if(!det[0])continue;
    const column=(l:number)=>{
      const v=[zero,zero,zero];
      v[i]=divide(minor(j,l),det);
      v[j]=divide(minor(l,i),det);
      if(l===k)v[k]=one;
      return v;
    };
    const endpoints=clipLine(column(3),column(k),boxRadius(radius));
    if(endpoints)return {vertices:endpoints.flat(),indices:[0,1],normals:[],parts:[{start:0,count:2}]};
    return;
  }
}
