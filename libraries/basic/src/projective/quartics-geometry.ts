import type {GeometryValue as V} from '@projective3d/contracts';
import {precisionLimit} from '@projective3d/library';
import {indices,point,requireThat,zero,type Matrix,type Row} from './quartics-field.ts';
import type {Pencil} from './quartics-pencil.ts';

const line=(a:Row,b:Row):V=>({kind:'line',points:[point(a),point(b)],extent:'line'});
export function onCurve({a,b,k}:Pencil,p:Row){
  requireThat(!p.every(zero)&&zero(k.pair(p,a,p))&&zero(k.pair(p,b,p)),'点不在基曲线上');
}
function rulingMember(p:Pencil,q:V){
  p.smooth();
  p.contains(q);
  return p.k.form(q.coefficients!);
}

// A local quadratic-formula branch can switch along a generator. Classify
// the whole line by *(Qa ^ Qb) = +/- sqrt(det Q) (a ^ b) instead.
function family({k}:Pencil,q:Matrix,a:Row,b:Row){
  const x=k.apply(q,a),y=k.apply(q,b);
  const root=k.sqrt(k.det(q));
  for(const [i,j,l,m] of [[0,1,2,3],[0,2,3,1],[0,3,1,2],[1,2,0,3],[1,3,2,0],[2,3,0,1]]){
    const p=k.det([[a[i],a[j]],[b[i],b[j]]]);
    if(zero(p))continue;
    const s=k.mul(root,p),t=k.det([[x[l],x[m]],[y[l],y[m]]]);
    if(zero(k.sub(s,t)))return 0;
    if(zero(k.add(s,t)))return 1;
    break;
  }
  throw new RangeError('无法核实母线族');
}
export function rulingImage(p:Pencil,q:V,x:V,branch:number){
  const {k}=p;
  const form=rulingMember(p,q);
  const a=x.coordinates!;
  onCurve(p,a);
  const generator=(i:string)=>k.call('Generator',[q,x],[i]).points.find(v=>k.mat('MatrixKernel',transposePair(a,v))[0].length===0);
  const cone=q.rank===3;
  requireThat(!cone||branch===0,'锥面仅有一族母线');
  let dir=cone?point(k.call('SingularSpace',[q]).matrix!.entries.map(row=>row[0])):generator('1');
  if(dir&&!cone&&family(p,form,a,dir)!==branch)dir=generator('2');
  requireThat(dir&&zero(k.pair(a,form,dir))&&zero(k.pair(dir,form,dir)),'所选母线回代失败');
  requireThat(cone||family(p,form,a,dir)===branch,'所选母线族回代失败');
  // On a generator the residual root of Q(a+t d) follows after
  // removing t. At a tangency the second point is a itself.
  for(const m of [p.a,p.b]){
    const s=k.pair(dir,m,dir),t=k.mul('-2',k.pair(a,m,dir));
    if(zero(s)&&zero(t))continue;
    const b=k.lin(s,a,t,dir);
    onCurve(p,b);
    return k.call('HomogeneousPoint',[],b);
  }
  throw new RangeError('整条母线都在基曲线上');
}
const transposePair=(a:Row,b:Row)=>a.map((v,i)=>[v,b[i]]);

// In the common frame put D_i=product_{j!=i} (a_i b_j-a_j b_i).
// The octad x_i²=q_i/D_i consists precisely of the contact points
// with rulings of q. The tangent meets it in direction r_i*x_i/q_i,
// with r any independent pencil member. At a cone use its vertex.
export function rulingContact(p:Pencil,q:V,index:number,tangent:boolean){
  const form=rulingMember(p,q);
  const {k}=p,{weights,h,vertices,x,y}=p.frame();
  const diag=vertices.map(v=>k.pair(v,form,v));
  const cone=diag.findIndex(zero);
  const active=indices.filter(i=>i!==cone);
  requireThat(index<(cone<0?8:4),'该锥面只有四个相异切点');
  const first=active[0];
  const ratios=diag.map((v,i)=>k.div(v,weights[i]));
  const signs=[0,3,5,6,1,2,4,7];
  const a=ratios.map((r,i)=>{
    if(i===cone)return '0';
    if(i===first)return '1';
    const v=k.sqrt(k.div(r,ratios[first]));
    const mask=cone<0?signs[index]:index;
    return mask&(1<<(active.indexOf(i)-1))?k.mul('-1',v):v;
  });
  const r=zero(k.det([[diag[0],x[0]],[diag[1],x[1]]]))?y:x;
  const direction=()=>cone>=0?vertices[cone]:k.apply(h,a.map((v,i)=>k.div(k.mul(v,r[i]),diag[i])));
  let z=k.apply(h,a),b=direction();
  if(cone<0&&family(p,form,z,b)!==(index>>2)){
    a[1]=k.mul('-1',a[1]);
    z=k.apply(h,a);
    b=direction();
  }
  onCurve(p,z);
  if(!tangent)return k.call('HomogeneousPoint',[],z);
  requireThat(zero(k.pair(z,p.a,b))&&zero(k.pair(z,p.b,b))&&zero(k.pair(b,form,b)),'切母线回代失败');
  return line(z,b);
}

// W. L. Edge, The Principal Chords of an Elliptic Quartic, §§5–7.
// For each partition ij|kl solve q_i²/D_i + q_j²/D_j=0. Each solution
// gives two vertices on each diagonal and their four joins. No affine
// parameter is chosen, so a root at infinity needs no special chart.
function build(p:Pencil,g:number){
  const {k}=p,{weights:w,x,y,h,brackets}=p.frame();
  const j=1+(g>>1),rest=indices.filter(i=>i!==0&&i!==j);
  const [u,v]=rest;
  const r=k.sqrt(k.div(k.mul('-1',w[j]),w[0]));
  const [s,t]=k.apply(k.mat('MatrixInverse',[[x[0],y[0]],[x[j],y[j]]]),['1',g%2?k.mul('-1',r):r]);
  const q=k.lin(s,x,t,y);
  // Normalize each diagonal independently. If Y and Z are their two
  // slopes then (Z/Y)² = -[ju]/[0v]. Sharing Y avoids a second nested
  // extension. The remaining square root is needed only for endpoints.
  const Y=k.sqrt(k.div('-1',q[j]));
  let Z;
  try{
    Z=k.mul(Y,k.sqrt(k.div(k.mul('-1',brackets[j][u]),brackets[0][v])));
  }catch(e){
    // Equivalent independent chart, when the two slopes together
    // exceed the degree limit but each vertex is representable.
    if(!precisionLimit(e))throw e;
    Z=k.sqrt(k.div(k.mul('-1',q[u]),q[v]));
  }
  const rho2=k.div(k.mul(q[u],w[0]),w[u]);
  const local=[0,1,2,3].map(n=>{
    const [a,b]=n%2?rest:[0,j];
    const slope=n%2?Z:Y;
    return indices.map(i=>i===a?'1':i===b?(n>1?k.mul('-1',slope):slope):'0');
  });
  // A curve endpoint has coordinates X +/- rho Z. Check all four
  // squared coordinates, and the vanishing of q on each diagonal
  // vertex. Thus the osculating covectors D_i*x_i³ ~ q_i*x_i both
  // annihilate the entire chord, even before adjoining rho.
  for(const i of indices){
    const c=local[i===0||i===j?0:1][i],factor=i===0||i===j?'1':rho2;
    requireThat(zero(k.sub(k.mul(k.mul(w[i],factor),k.mul(c,c)),k.mul(q[i],w[0]))),'主弦交点未通过平方坐标回代');
  }
  for(const a of local)requireThat(zero(a.reduce<Row[number]>((s,c,i)=>k.add(s,k.mul(q[i],k.mul(c,c))),'0')),
    '主弦未通过两端密切面回代');
  const vertices=local.map(a=>k.apply(h,a));
  function endpoint(i:number,n:number,plane:boolean){
    const next=(i+1)%4;
    const a=k.lin('1',local[i%2?next:i],k.mul(n?'-1':'1',k.sqrt(rho2)),local[i%2?i:next]);
    const world=k.apply(h,a);
    onCurve(p,world);
    if(!plane)return k.call('HomogeneousPoint',[],world);
    const covector=k.product([a.map((z,j)=>k.mul(z,q[j]))],k.mat('MatrixInverse',h))[0];
    requireThat(k.product([covector],transposePair(vertices[i],vertices[next]))[0].every(zero),'密切面未通过主弦回代');
    return k.call('HomogeneousPlane',[],covector);
  }
  return {vertices,endpoint,member:()=>p.member([s,t])};
}
const cache=new WeakMap<Pencil,Map<number,ReturnType<typeof build>>>();
export function principal(p:Pencil,i:number){
  const g=i>>2;
  if(!cache.has(p))cache.set(p,new Map());
  const stored=cache.get(p)!;
  if(!stored.has(g))stored.set(g,build(p,g));
  const {vertices,endpoint,member}=stored.get(g)!;
  const vertex=vertices[i%4];
  return {vertex,member,vertices,chord:line(vertex,vertices[(i+1)%4]),endpoint:(n:number,plane:boolean)=>endpoint(i%4,n,plane)};
}
