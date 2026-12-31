import {clipSegments,type DisplayMap,type DisplayRegion,type DisplaySegment,type DisplayVector3 as Vec} from '@projective3d/contracts';
import type {Span} from './surfaceTexture.ts';

export function ballPoint([x,y,z,w]:readonly number[]):Vec[]{
  const d=Math.max(Math.abs(x),Math.abs(y),Math.abs(z),Math.abs(w));
  if(!d||!Number.isFinite(d))return [];
  const r=(w<0?-1:1)/Math.hypot(x/d,y/d,z/d,w/d);
  const p:Vec=[x/d*r||0,y/d*r||0,z/d*r||0];
  return w?[p]:[p,[-p[0]||0,-p[1]||0,-p[2]||0]];
}

// Arc length in the projective 2-plane spanned by the closest affine
// point and the ideal direction. The two ends are never joined.
export function ballLine({endpoints:[a,b],extent}:Pick<DisplaySegment,'endpoints'|'extent'>):Vec[]{
  const delta=b.map((x,i)=>x-a[i]),length=Math.hypot(...delta);
  if(!length||!Number.isFinite(length))return [];
  const u=delta.map(x=>x/length),t=u.reduce((s,x,i)=>s+x*a[i],0);
  const base=a.map((x,i)=>x-u[i]*t),d=Math.hypot(...base,1);
  const lo=extent==='line'?-Math.PI/2:Math.atan2(t,d);
  const hi=extent==='line'||extent==='ray'?Math.PI/2:Math.atan2(t+length,d);
  const n=Math.max(1,Math.ceil((hi-lo)*16));
  return Array.from({length:n+1},(_,i)=>{
    const theta=lo+(hi-lo)*i/n;
    return base.map((x,k)=>x/d*Math.cos(theta)+u[k]*Math.sin(theta)) as [number,number,number];
  });
}

export function negativeInverse(center:Vec,radius:number,p:Vec):Vec|undefined{
  const v=p.map((x,i)=>x-center[i]),length=Math.hypot(...v);
  if(!length||!Number.isFinite(length)||!(radius>0))return;
  const inverse=center.map((x,i)=>x-radius*(radius/length)*(v[i]/length)) as [number,number,number];
  if(inverse.every(Number.isFinite))return inverse;
}

// Apply display regions in the affine chart, never to compacted XYZ.
// An ideal end is approached along its connected arc, not its antipode.
export function ballClips(spans:Span[],s:{clip?:readonly DisplayRegion[];cut?:DisplayMap['cut']}){
  if(!s.clip?.length&&!s.cut)return spans;
  const clips:DisplayRegion[]=[...s.clip??[]];
  if(s.cut){
    const {axis,side,offset}=s.cut;
    clips.push({shape:'plane',normal:[axis===0?side:0,axis===1?side:0,axis===2?side:0],offset:side*offset});
  }
  function affine([x,y,z]:Vec):Vec{
    const w=Math.sqrt(Math.max(Number.EPSILON,1-x*x-y*y-z*z));
    return [x/w,y/w,z/w];
  }
  const result:Span[]=[];
  for(const [p,q] of spans){
    const a=affine(p),b=affine(q);
    for(const [u,v] of clipSegments(a,b,clips))result.push([u===a?p:ballPoint([...u,1])[0],v===b?q:ballPoint([...v,1])[0]]);
  }
  return result;
}

type Field=(x:number,y:number,z:number,w:number)=>number;
type Terms=NonNullable<DisplayMap['polynomial']>;
const quadricPowers=[[2,0,0],[0,2,0],[0,0,2],[0,0,0],[1,1,0],[1,0,1],[1,0,0],[0,1,1],[0,1,0],[0,0,1]];
export function quadricTerms(c:readonly number[]):Terms{
  return quadricPowers.map((p,i)=>({powers:[...p,2-p[0]-p[1]-p[2]],c:c[i]}));
}
export function quadraticCoefficients(terms:Terms){
  const c=Array<number>(10).fill(0);
  for(const {powers:[x,y,z,w=0],c:value} of terms){
    if(x+y+z+w>2)return;
    const i=quadricPowers.findIndex(p=>p[0]===x&&p[1]===y&&p[2]===z);
    if(i<0)return;
    c[i]+=value;
  }
  return c;
}

// A double sheet cannot be bracketed by opposite signs. For degree 2
// and 4, try a sparse square root in descending lexicographic order.
// The leading coefficient is factored out, so negating F changes nothing.
// Use this only for drawing, never to report multiplicity or factorization.
export function repeatedSheet(terms:Terms):Terms|undefined{
  const degree=Math.max(...terms.map(({powers:p})=>p[0]+p[1]+p[2]+(p[3]??0)));
  if(degree!==2&&degree!==4)return;
  const half=degree/2;
  // Base 5 encodes the three affine exponents without carry through degree 4.
  const encode=(p:readonly number[])=>25*p[0]+5*p[1]+p[2];
  const decode=(k:number)=>[Math.floor(k/25),Math.floor(k/5)%5,k%5];
  const codes=quadricPowers.filter(p=>p[0]+p[1]+p[2]<=half).map(encode).sort((x,y)=>y-x);
  const v=new Float64Array(101),weight=new Float64Array(101);
  for(const {powers,c} of terms){
    if(!Number.isFinite(c))return;
    const k=encode(powers);
    v[k]+=c;weight[k]+=Math.abs(c);
  }
  const head=v.findLastIndex(x=>x!==0);
  if(head<0||!codes.includes(head/2))return;
  const lead=v[head],root=new Map<number,number>();
  function residual(k:number){
    let value=v[k],scale=weight[k];
    for(const [i,x] of root){
      const y=root.get(k-i);
      if(y===undefined)continue;
      const term=lead*x*y;
      value-=term;scale+=Math.abs(term);
    }
    return Number.isFinite(scale)&&Math.abs(value)<=32*Number.EPSILON*scale?0:value;
  }
  root.set(head/2,1);
  for(const k of codes)if(k<head/2){
    const x=residual(head/2+k)/lead/2;
    if(!Number.isFinite(x))return;
    if(x)root.set(k,x);
  }
  for(let k=0;k<=head;k++)if(residual(k)!==0)return;
  return Array.from(root,([k,c])=>{
    const [x,y,z]=decode(k);
    return {c,powers:[x,y,z,half-x-y-z]};
  });
}

export function ballPolynomial(terms:NonNullable<DisplayMap['polynomial']>):Field{
  const degree=terms.reduce((m,{powers:p})=>Math.max(m,p[0]+p[1]+p[2]+(p[3]??0)),0);
  // Reuse powers for the many edge refinements of one homogeneous field.
  // Each chart is normalized to the unit cube before evaluation.
  if(degree<=16){
    const size=degree+1,powers=new Float64Array(size*4);
    const coefficients=new Float64Array(terms.length),offsets=new Uint16Array(4*terms.length);
    for(let k=0;k<4;k++)powers[k*size]=1;
    for(let i=0;i<terms.length;i++){
      const {c,powers:[a,b,d]}=terms[i];
      coefficients[i]=c;
      offsets.set([a,size+b,2*size+d,3*size+degree-a-b-d],4*i);
    }
    return (x,y,z,w)=>{
      for(let k=1;k<size;k++){
        powers[k]=powers[k-1]*x;
        powers[size+k]=powers[size+k-1]*y;
        powers[2*size+k]=powers[2*size+k-1]*z;
        powers[3*size+k]=powers[3*size+k-1]*w;
      }
      let value=0;
      for(let i=0,j=0;i<coefficients.length;i++,j+=4)
        value+=coefficients[i]*powers[offsets[j]]*powers[offsets[j+1]]*powers[offsets[j+2]]*powers[offsets[j+3]];
      return value;
    };
  }
  return (x,y,z,w)=>{
    let value=0;
    for(const {powers:[i,j,k],c} of terms)value+=c*x**i*y**j*z**k*w**(degree-i-j-k);
    return value;
  };
}
export function ballQuadric([a,b,c,d,e,f,g,h,i,j]:readonly number[]):Field{
  return (x,y,z,w)=>a*x*x+b*y*y+c*z*z+d*w*w+e*x*y+f*x*z+g*x*w+h*y*z+i*y*w+j*z*w;
}

// Sample meridian sections directly on the closed hemisphere. The last
// radial row evaluates the leading form at w=0, beyond any affine patch.
export function ballContours(field:Field):Span[]{
  const spans:Span[]=[];
  const angles=48,rings=18;
  type Sample={p:Vec;v:number;w:number};
  function trace(a:Sample,b:Sample,c:Sample){
    if(!Number.isFinite(a.v+b.v+c.v)||a.v>0&&b.v>0&&c.v>0||a.v<0&&b.v<0&&c.v<0)return;
    const points:Vec[]=[];
    function hit(l:Sample,r:Sample){
      if(!l.v)points.push(l.p);
      else if(l.v*r.v<0){
        const s=l.v/(l.v-r.v),t=1-s;
        const x=t*l.p[0]+s*r.p[0],y=t*l.p[1]+s*r.p[1],z=t*l.p[2]+s*r.p[2];
        const d=Math.hypot(x,y,z,t*l.w+s*r.w);
        if(d)points.push([x/d,y/d,z/d]);
      }
    }
    hit(a,b);hit(b,c);hit(c,a);
    if(points.length===2)spans.push([points[0],points[1]]);
  }
  for(let k=0;k<12;k++){
    const theta=(k+.5)*Math.PI/12,ct=Math.cos(theta),st=Math.sin(theta);
    let row:Sample[]=[];
    for(let r=0;r<=rings;r++){
      const phi=r*Math.PI/(2*rings),radius=Math.sin(phi),w=r===rings?0:Math.cos(phi);
      const next:Sample[]=[];
      for(let j=0;j<angles;j++){
        const t=(j+.5)*2*Math.PI/angles,s=radius*Math.cos(t);
        const p:Vec=[ct*s,st*s,radius*Math.sin(t)];
        next.push({p,w,v:field(...p,w)});
      }
      if(r)for(let j=0;j<angles;j++){
        const n=(j+1)%angles;
        trace(row[j],next[j],next[n]);
        if(r>1)trace(row[j],next[n],row[n]);
      }
      row=next;
    }
  }
  return spans;
}
