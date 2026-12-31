import type {DisplayMap,DisplayVector3 as Vec} from '@projective3d/contracts';

export type Span=readonly [Vec,Vec];
type Terms=NonNullable<DisplayMap['polynomial']>;
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function clipLine(a:number[],b:number[],radius:number):Span|undefined{
  if(Math.abs(a[3])<Math.abs(b[3]))[a,b]=[b,a];
  if(!a[3])return;
  const origin=a.slice(0,3).map(v=>v/a[3]),dir=origin.map((v,i)=>b[i]-b[3]*v);
  let lo=-Infinity,hi=Infinity;
  for(let i=0;i<3;i++){
    if(!dir[i]){
      if(Math.abs(origin[i])>radius)return;
      continue;
    }
    const x=(-radius-origin[i])/dir[i],y=(radius-origin[i])/dir[i];
    lo=Math.max(lo,Math.min(x,y));hi=Math.min(hi,Math.max(x,y));
  }
  const p=(t:number):Vec=>[origin[0]+dir[0]*t,origin[1]+dir[1]*t,origin[2]+dir[2]*t];
  if(lo<hi&&Number.isFinite(lo)&&Number.isFinite(hi))return [p(lo),p(hi)];
}

// Orthogonal Jacobi rotations on the real world form. Only a display chart:
// diagonal entries are never exported as a rank or inertia certificate.
export function rulingNet(c:readonly number[],radius:number):Span[]{
  if(c.length!==10||!c.every(Number.isFinite)||!(radius>0&&Number.isFinite(radius)))return [];
  const [x,y,z,w,xy,xz,xw,yz,yw,zw]=c;
  const m=[[x,xy/2,xz/2,xw/2],[xy/2,y,yz/2,yw/2],[xz/2,yz/2,z,zw/2],[xw/2,yw/2,zw/2,w]];
  const weight=Math.max(...c.map(Math.abs));
  if(!weight)return [];
  const basis:number[][]=m.map((r,i)=>r.map((_,j)=>Number(i===j)));
  const tolerance=weight*64*Number.EPSILON;
  for(let step=0;step<16;step++){
    let changed=false;
    for(let i=0;i<4;i++)for(let j=i+1;j<4;j++){
      if(Math.abs(m[i][j])<=tolerance)continue;
      const angle=.5*Math.atan2(2*m[i][j],m[j][j]-m[i][i]),a=Math.cos(angle),b=Math.sin(angle);
      const rotate=(r:number[])=>{const u=r[i],v=r[j];r[i]=a*u-b*v;r[j]=b*u+a*v;};
      for(const row of basis)rotate(row);
      for(const row of m)rotate(row);
      for(let k=0;k<4;k++){
        const u=m[i][k],v=m[j][k];m[i][k]=a*u-b*v;m[j][k]=b*u+a*v;
      }
      changed=true;
    }
    if(!changed)break;
    if(step===15)return [];
  }
  const pos:number[][]=[],neg:number[][]=[],zero:number[][]=[];
  for(let i=0;i<4;i++){
    const l=m[i][i],nullAxis=Math.abs(l)<=tolerance;
    (nullAxis?zero:l>0?pos:neg).push(basis.map(r=>r[i]/(nullAxis?1:Math.sqrt(Math.abs(l)))));
  }
  const [u,v]=pos.length===2?[pos,neg]:[neg,pos];
  if(u.length!==2||!v.length)return [];
  const result:Span[]=[];
  for(let i=0;i<24;i++){
    const a=Math.cos(i*Math.PI/12),b=Math.sin(i*Math.PI/12);
    // Maximal isotropic planes are graphs of isometries between the
    // positive and negative planes. Their two orientations give both nets.
    const A=v[0].map((t,j)=>t+a*u[0][j]+b*u[1][j]);
    for(const sign of v.length===2?[1,-1]:[0]){
      const B=sign?v[1].map((t,j)=>t+sign*(a*u[1][j]-b*u[0][j])):zero[0];
      const line=clipLine(A,B,radius);
      if(line)result.push(line);
    }
  }
  return result;
}

// On F=0, Euler's identity reduces det Hess(F_h) to a nonzero factor
// times grad(F)^T adj(Hess(F)) grad(F). Ignore nonregular triangles.
export function parabolicField(terms:Terms){
  return ([x,y,z]:Vec)=>{
    let gx=0,gy=0,gz=0,a=0,b=0,c=0,d=0,e=0,f=0,scale=0;
    for(const {powers:[i,j,k],c:t} of terms){
      const X=x**i,Y=y**j,Z=z**k,dx=i?i*x**(i-1):0,dy=j?j*y**(j-1):0,dz=k?k*z**(k-1):0;
      const u=t*dx*Y*Z,v=t*X*dy*Z,w=t*X*Y*dz;
      gx+=u;gy+=v;gz+=w;scale+=Math.abs(u)+Math.abs(v)+Math.abs(w);
      if(i>1)a+=t*i*(i-1)*x**(i-2)*Y*Z;
      if(j>1)b+=t*j*(j-1)*X*y**(j-2)*Z;
      if(k>1)c+=t*k*(k-1)*X*Y*z**(k-2);
      d+=t*dx*dy*Z;e+=t*dx*Y*dz;f+=t*X*dy*dz;
    }
    if(!(Math.hypot(gx,gy,gz)>128*Number.EPSILON*scale))return;
    const v=gx*gx*(b*c-f*f)+gy*gy*(a*c-e*e)+gz*gz*(a*b-d*d)+
      2*(gx*gy*(e*f-c*d)+gx*gz*(d*f-b*e)+gy*gz*(d*e-a*f));
    if(Number.isFinite(v))return v;
  };
}

// If F=A(u,v) w+B(u,v), a chord in (u,v) can be lifted back to the
// actual sheet. The zero set of A is outside this chart. In particular,
// a common factor of A and B must not produce a spurious parabolic line.
function graphChart(terms:Terms){
  for(const constant of [true,false])for(let k=0;k<3;k++){
    if(terms.some(t=>t.powers[k]>1))continue;
    const linear=terms.filter(t=>t.powers[k]);
    if(!linear.length)continue;
    const i=(k+1)%3,j=(k+2)%3;
    if(constant&&linear.some(t=>t.powers[i]||t.powers[j]))continue;
    const rest=terms.filter(t=>!t.powers[k]);
    function lift(p:Vec){
      let a=0,b=0,scale=0;
      for(const {powers,c} of linear){
        const v=c*p[i]**powers[i]*p[j]**powers[j];
        a+=v;scale+=Math.abs(v);
      }
      if(!(Math.abs(a)>128*Number.EPSILON*scale))return;
      for(const {powers,c} of rest)b+=c*p[i]**powers[i]*p[j]**powers[j];
      const point:[number,number,number]=[...p];
      point[k]=-b/a;
      if(Number.isFinite(point[k]))return {point,side:Math.sign(a)};
    }
    // An even pole need not change the denominator sign. Bound A over
    // the whole projected triangle before joining two candidate hits.
    function regular(p:Vec,q:Vec,r:Vec){
      if(constant)return true;
      function range(axis:number,n:number){
        const lo=Math.min(p[axis],q[axis],r[axis]),hi=Math.max(p[axis],q[axis],r[axis]);
        const l=lo**n,h=hi**n;
        return [n&&n%2===0&&lo<=0&&hi>=0?0:Math.min(l,h),Math.max(l,h)];
      }
      let min=0,max=0,scale=0;
      for(const {powers,c} of linear){
        const [a,b]=range(i,powers[i]),[u,v]=range(j,powers[j]);
        const l=Math.min(c*a*u,c*a*v,c*b*u,c*b*v),h=Math.max(c*a*u,c*a*v,c*b*u,c*b*v);
        min+=l;max+=h;scale+=Math.max(Math.abs(l),Math.abs(h));
      }
      return Math.max(min,-max)>128*Number.EPSILON*scale;
    }
    // For a constant A the determinant contains A² as a global
    // positive factor. Omit it before squaring a tiny nonzero gradient.
    return {lift,regular,field:constant?parabolicField([...rest,{...linear[0],c:1}]):parabolicField(terms)};
  }
}

export function hessianContours({polynomial,vertices,indices}:Pick<DisplayMap,'vertices'|'indices'|'polynomial'>):Span[]{
  if(!polynomial?.some(t=>t.powers[0]+t.powers[1]+t.powers[2]>=3))return [];
  const scale=Math.max(...polynomial.map(t=>Math.abs(t.c)));
  if(!scale||!Number.isFinite(scale))return [];
  const weight=2**Math.min(1023,Math.floor(Math.log2(scale)));
  const terms=polynomial.filter(t=>t.c).map(t=>({...t,c:t.c/weight}));
  const chart=graphChart(terms),field=chart?.field??parabolicField(terms),spans:Span[]=[];
  const at=(i:number):Vec=>[vertices[3*i],vertices[3*i+1],vertices[3*i+2]];
  const values=new Float64Array(vertices.length/3);
  const sides=new Int8Array(values.length);
  for(let i=0;i<values.length;i++){
    const p=at(i),sample=chart?.lift(p);
    sides[i]=sample?.side??0;
    values[i]=chart&&!sample?NaN:field(sample?.point??p)??NaN;
  }
  // A parabolic branch may touch zero without changing sign. Interpolate
  // on the mesh edge, then check the stationary point against the actual
  // field. A quadratic fit alone would invent lines near a shallow minimum.
  const contacts=new Map<number,Vec|undefined>();
  function contact(a:number,b:number):Vec|undefined{
    const i=Math.min(a,b),j=Math.max(a,b),key=i*values.length+j;
    if(contacts.has(key))return contacts.get(key);
    const l=values[i],r=values[j],p=at(i),q=at(j);
    const lerp=(t:number)=>{
      const x:Vec=[p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1]),p[2]+t*(q[2]-p[2])];
      if(!chart)return x;
      const sample=chart.lift(x);
      if(sample?.side===sides[i])return sample.point;
    };
    const value=(t:number)=>{const x=lerp(t);return x&&field(x);};
    const scale=Math.max(Math.abs(l),Math.abs(r));
    if((l<0)!==(r<0)){
      let a=0,b=1;
      for(let step=0;step<48;step++){
        const t=(a+b)/2,x=lerp(t),f=x&&field(x);
        if(f===undefined)return;
        if(!f||step>=40&&Math.abs(f)<=256*Number.EPSILON*scale){
          contacts.set(key,x);
          return x;
        }
        if((f<0)===(l<0))a=t;else b=t;
      }
      return;
    }
    const m=value(.5);
    if(m===undefined||m!==0&&(m<0)!==(l<0))return;
    const c=2*(l+r-2*m);
    if(!c||(l<0)!==(c<0))return;
    let t=.5+(l-r)/(2*c);
    if(!(t>0&&t<1))return;
    let hit:Vec|undefined;
    for(let step=0;step<6;step++){
      const x=lerp(t),f=x&&field(x);
      if(f===undefined)break;
      if(Math.abs(f)<=scale*256*Number.EPSILON){hit=x;break;}
      if((f<0)!==(l<0)||Math.abs(f)>.02*scale)break;
      // Recenter a shrinking stencil around a likely contact. This also
      // handles varying nonzero factors multiplying a double root.
      const h=Math.min(t,1-t,.0625*8**-step),u=value(t-h),v=value(t+h);
      if(u===undefined||v===undefined)break;
      const curvature=u+v-2*f;
      if(!curvature||(curvature<0)!==(l<0))break;
      const delta=h*(u-v)/(2*curvature);
      if(!(Math.abs(delta)<h))break;
      t+=delta;
    }
    contacts.set(key,hit);
    return hit;
  }
  for(let i=0;i+2<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    if(!Number.isFinite(values[a]+values[b]+values[c]))continue;
    if(sides[a]!==sides[b]||sides[a]!==sides[c])continue;
    if(!values[a]&&!values[b]&&!values[c])continue;
    const hits:Vec[]=[];
    for(let j=0;j<3;j++){
      const s=indices[i+j],t=indices[i+(j+1)%3],l=values[s],r=values[t];
      if(!l){hits.push(chart?.lift(at(s))?.point??at(s));continue;}
      if(!r)continue;
      const x=contact(s,t);
      if(x)hits.push(x);
    }
    if(hits.length!==2)continue;
    if(chart&&!chart.regular(at(a),at(b),at(c)))continue;
    const [p,q]=hits,delta:Vec=[p[0]-q[0],p[1]-q[1],p[2]-q[2]];
    const mid:Vec=[(p[0]+q[0])/2,(p[1]+q[1])/2,(p[2]+q[2])/2],sample=chart?.lift(mid);
    if(chart&&sample?.side!==sides[a])continue;
    if(dot(delta,delta)>0&&field(p)!==undefined&&field(q)!==undefined&&field(sample?.point??mid)!==undefined)spans.push([p,q]);
  }
  return spans;
}
