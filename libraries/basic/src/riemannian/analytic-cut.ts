import type {ConstructionResult,DisplayVector3,GeometryValue,HomogeneousInput,KernelPort,MetricValue} from '@projective3d/contracts';
import {CoefficientField,compute,displayVertices,univariate,validateLattice,worldEquation} from '@projective3d/library';
import {exactSurface,FormArithmetic,pair} from '../singular-polynomial.ts';
import {constant,vector} from './arguments.ts';
import {developPlane} from './developed-plane.ts';
import {completePlane,wholeChart} from './hadamard-plane.ts';

const exact=(v:GeometryValue)=>!v.approximate&&(!v.precision||v.precision.tier==='exact');
const rational=/^-?\d+(?:\/\d+)?$/;
type Vector=string[];

// Keep the original real expressions. A rounded scalar interpolated by bind()
// must never re-enter the exact parser as a decimal literal.
function exactLattice(objects:readonly GeometryValue[],s:string[],refs:readonly GeometryValue[],kernel:KernelPort){
  if(!objects.every(v=>exact(v)&&!v.flowVector)||refs.some(v=>!exact(v)||!v.scalar?.exact))return;
  const f=new FormArithmetic(kernel);
  try{
    if(!objects.length)return s.map(x=>f.real(x));
    const entries=objects.flatMap(v=>v.vector?.components.map(pair)??[]);
    if(entries.length!==6||entries.some(([x,y],i)=>y!=='0'||i%3===2&&f.real(x)!=='0'))return;
    return entries.filter((_,i)=>i%3!==2).map(([x])=>f.real(x));
  }catch{return;}
}

class Arithmetic extends FormArithmetic{
  sub(a:string,b:string){return this.add(a,this.mul('-1',b));}
  div(a:string,b:string){return this.real('('+a+')/('+b+')');}
  dot(a:Vector,b:Vector){return a.reduce((v,x,i)=>this.add(v,this.mul(x,b[i])),'0');}
  offset(a:Vector,b:Vector,k='1'){return a.map((x,i)=>this.add(x,this.mul(k,b[i])));}
  norm2(a:Vector){return this.dot(a,a);}
}

// A local formula alone does not determine the covering space. Bind each
// certificate to its actual command, including the two lattice representations.
const covers=new WeakMap<MetricValue,{key:string,plane?:ReturnType<typeof developPlane>,lattice?:readonly string[]}>();
function coverKey(g:MetricValue){
  const {expressions:e,lattice:l,exactLattice:t}=g;
  if(!e||e.length!==3||l&&l.length!==4||t&&t.length!==4)return '';
  // Read fields directly. A custom toJSON on a mutable array must not
  // disguise a different formula or a changed deck transformation.
  return JSON.stringify([g.mode,g.chartId,e[0],e[1],e[2],
    l&&[0,1,2,3].map(i=>[l[i]?.hi,l[i]?.lo]),t&&[t[0],t[1],t[2],t[3]]]);
}
export function exactCover(g:MetricValue){
  const record=covers.get(g);
  return !!record&&wholeChart(g)&&record.lattice===g.exactLattice&&record.key===coverKey(g);
}
export function makePlane(g:MetricValue,refs:readonly GeometryValue[]){
  if(refs.every(v=>exact(v)&&v.scalar?.exact)){
    const verified=completePlane(g);
    if(verified)covers.set(g,{key:coverKey(g),plane:developPlane(verified)});
  }
  return g;
}
export function makeFlatTorus(base:MetricValue,objects:readonly GeometryValue[],s:string[],refs:readonly GeometryValue[],kernel:KernelPort){
  const lattice=objects.length?objects.flatMap(v=>vector(v,2,base.mode)):s.map(x=>constant(x,base.mode));
  validateLattice(lattice);
  const g:MetricValue={...base,lattice,exactLattice:exactLattice(objects,s,refs,kernel),expressions:['1','0','1']};
  if(wholeChart(g)&&g.exactLattice?.length===4){
    const [a,b,c,d]=g.exactLattice,f=new Arithmetic(kernel);
    try{
      if(sign(f.sub(f.mul(a,d),f.mul(b,c)))!==0)covers.set(g,{key:coverKey(g),lattice:g.exactLattice});
    }catch{/* An unproved embedding cannot certify a global quotient. */}
  }
  return g;
}

// F(x) = x^T H x / 2 + l^T x + k. Exactly H = t I for a sphere.
// A circular cylinder has H/t an orthogonal projector of rank 2 and
// l in its image. The latter condition excludes circular paraboloids.
function identify(e:ReturnType<typeof exactSurface>,f:Arithmetic){
  const h=Array.from({length:4},()=>['0','0','0','0']);
  for(const {powers,coefficient} of worldEquation(e).terms){
    const i=powers.findIndex(Boolean),j=powers.findLastIndex(Boolean);
    const c=f.real(coefficient);
    h[i][j]=h[j][i]=i===j?f.mul('2',c):c;
  }
  const H=h.slice(0,3).map(r=>r.slice(0,3)),l=h[3].slice(0,3),k=h[3][3];
  const t=H[0][0];
  if(t!=='0'&&H.every((row,i)=>row.every((x,j)=>f.sub(x,i===j?t:'0')==='0')))return {H,l,k,t};
  const scale=f.mul('1/2',f.add(f.add(t,H[1][1]),H[2][2]));
  if(scale==='0')return;
  let axis:Vector|undefined;
  for(const [i,row] of H.entries()){
    const r=row.map((x,j)=>f.sub(i===j?scale:'0',x));
    if(f.dot(r,l)!=='0'||H.some(col=>f.dot(r,col)!=='0'))return;
    const pivot=r.find(x=>x!=='0');
    if(!axis&&pivot)axis=r.map(x=>f.div(x,pivot));
  }
  if(axis)return {H,l,k,t:scale,axis};
}
const carriers=new WeakMap<GeometryValue,{key:string,shape:ReturnType<typeof identify>}>();
export function exactCutCarrier(g:MetricValue,kernel:KernelPort){
  const v=g.carrier;
  if(g.source!=='induced'||!v||!exact(v)||!v.coefficients&&!v.equations||
    g.bounds||g.lattice||g.exactLattice||g.transitions||g.expressions||g.exactSphereRadius)return;
  try{
    const e=exactSurface(v);
    if(e.degree!==2)return;
    const key=JSON.stringify(e),cached=carriers.get(v);
    if(cached?.key===key)return cached.shape;
    const shape=identify(e,new Arithmetic(kernel));
    carriers.set(v,{key,shape});
    return shape;
  }catch{return;}
}

// Compare real algebraic coefficients in their selected embedding. A
// vanishing residue must be checked before refining the isolating interval.
function sign(s:string):number{
  if(rational.test(s))return s==='0'?0:s.startsWith('-')?-1:1;
  const field=new CoefficientField([s]),p=field.read(s);
  if(field.zero(p))return 0;
  const {rootTest,valueAt,midpoint}=univariate;
  const root=rootTest(field.f),crossing=rootTest(p);
  let [lo,hi]=field.interval;
  for(let i=0;i<256;i++){
    const x=valueAt(p,hi)[0];
    if(x&&!crossing([lo,hi]))return x>0n?1:-1;
    const m=midpoint(lo,hi);
    if(!valueAt(field.f,m)[0])return valueAt(p,m)[0]>0n?1:-1;
    if(root([lo,m]))hi=m;else lo=m;
  }
  throw new RangeError('格点系数判号超出预算');
}

// Only the built-in two-chart construction covers the complete sphere.
// Do not infer completeness from a chart name or a conformal factor alone.
// Values imported as plain data must be reconstructed by the command.
const atlases=new WeakMap<MetricValue,string>();
const atlasKey=(g:MetricValue)=>JSON.stringify([g.source,g.dimension,g.signature,g.chartId,
  g.exactSphereRadius,g.expressions,g.charts,g.transitions]);
export function makeSphereAtlas(base:MetricValue,source:string,refs:readonly GeometryValue[],kernel:KernelPort):MetricValue{
  const factor='4*('+source+')^2/(1+u^2+v^2)^2',inv=['u/(u^2+v^2)','v/(u^2+v^2)'];
  let exactSphereRadius:string|undefined;
  if(refs.every(v=>exact(v)&&v.scalar?.exact)){
    try{
      const radius=new Arithmetic(kernel).real(source);
      if(sign(radius)>0)exactSphereRadius=radius;
    }catch{/* A numerical radius still defines the two local flow tapes. */}
  }
  const g:MetricValue={...base,exactSphereRadius,expressions:[factor,'0',factor],charts:['north','south'],
    transitions:[['north','south'],['south','north']].map(([from,to])=>
      ({from,to,forward:inv,inverse:inv,quality:'1/(1+u^2+v^2)'}))};
  if(exactSphereRadius)atlases.set(g,atlasKey(g));
  return g;
}
export function sphereAtlasRadius(g:MetricValue){
  if(g.source==='custom'&&!g.carrier&&!g.lattice&&!g.bounds&&g.exactSphereRadius&&
    atlases.get(g)===atlasKey(g))return g.exactSphereRadius;
}

// Nearest integer, ties to zero. Gauss reduction terminates also on
// the hexagonal boundary, where both possible bases have equal lengths.
function nearest(s:string,f:Arithmetic){
  if(rational.test(s)){
    const [n,d=1n]=s.split('/').map(BigInt),a=n<0n?-n:n;
    return (n<0n?-1n:1n)*((2n*a+d-1n)/(2n*d));
  }
  const direction=sign(s);
  const twice=f.mul(String(2*direction),s);
  const beyond=(n:bigint)=>sign(f.sub(twice,String(2n*n+1n)))>0;
  let lo=0n,hi=1n;
  if(!beyond(lo))return lo;
  while(beyond(hi)){
    if(hi>1n<<128n)throw new RangeError('格点约化超出预算');
    lo=hi;hi*=2n;
  }
  while(hi-lo>1n){
    const mid=(lo+hi)/2n;
    if(beyond(mid))lo=mid;else hi=mid;
  }
  return BigInt(direction)*hi;
}

// During a base point drag only translate the fixed cell. The immutable
// exact lattice, including its chosen real embedding, is the cache key.
const cells=new WeakMap<readonly string[],{a:Vector,b:Vector,cell:Vector[]}>();
function voronoi(lattice:readonly string[],f:Arithmetic){
  const cached=cells.get(lattice);
  if(cached)return cached;
  let a=lattice.slice(0,2),b=lattice.slice(2);
  const negate=(v:Vector)=>v.map(x=>f.mul('-1',x));
  for(let i=0;i<128;i++){
    if(sign(f.sub(f.norm2(a),f.norm2(b)))>0)[a,b]=[b,a];
    const dot=f.dot(a,b),m=nearest(f.div(dot,f.norm2(a)),f);
    if(m){b=f.offset(b,a,String(-m));continue;}
    if(sign(dot)>0)b=negate(b);
    // For the obtuse reduced basis the only relevant vectors, in circular
    // order, are ±a, ±(a+b), ±b. A rectangle has no diagonal facets.
    const half=dot==='0'?[a,b]:[a,f.offset(a,b),b];
    const normals=[...half,...half.map(negate)];
    const cell=normals.map((u,i)=>{
      const v=normals[(i+1)%normals.length];
      const d=f.mul('2',f.sub(f.mul(u[0],v[1]),f.mul(u[1],v[0])));
      const numerator=(k:number)=>f.sub(f.mul(f.norm2(u),v[k]),f.mul(f.norm2(v),u[k]));
      return [f.div(numerator(1),d),f.div(numerator(0),f.mul('-1',d))];
    });
    const reduced={a,b,cell};
    cells.set(lattice,reduced);
    return reduced;
  }
  throw new RangeError('格点约化超出预算');
}

// Every path on a flat torus lifts to a path joining p to some translate
// of q. Euclidean distance bounds its length from below, with equality
// attained by the straight lift. Enumerate ALL minimizing translates.
export function globalMinimizers(g:MetricValue,p:GeometryValue,q:GeometryValue,kernel:KernelPort){
  if(!exactCover(g)||!exact(p)||!exact(q)||p.flowPoint||q.flowPoint)return;
  const f=new Arithmetic(kernel),plane=covers.get(g)!.plane;
  if(!plane&&!g.exactLattice)return;
  const image=(v:GeometryValue)=>{
    const point=v.coordinates??v.points[0];
    if(!point)throw new RangeError('最短路需要有限实点');
    const x=(compute(kernel,{protocolVersion:1,op:'affine-real',point}) as Vector).slice(0,2);
    if(!plane)return x;
    const {axis,shear}=plane;
    const at=(a:Vector)=>a.reduceRight((r,c)=>f.add(f.mul(x[axis],r),c),'0');
    return [at(plane.x),f.add(x[1-axis],at(shear))];
  };
  const delta=f.offset(image(q),image(p),'-1');
  if(plane){
    const distanceSquared=f.dot(plane.scales,delta.map(x=>f.mul(x,x)));
    return {kind:'unique' as const,distanceSquared,displacements:[delta]};
  }
  const {a,b}=voronoi(g.exactLattice!,f);
  const det=(v:Vector,w:Vector)=>f.sub(f.mul(v[0],w[1]),f.mul(v[1],w[0]));
  const area=det(a,b);
  const u=nearest(f.div(det(delta,b),area),f),v=nearest(f.div(det(a,delta),area),f);
  const center=f.offset(f.offset(delta,a,String(-u)),b,String(-v));
  // A shortest residual r=ia+jb satisfies 2|r.a|<=a.a and 2|r.b|<=b.b.
  // Gauss reduction implies |i|<=1/2+|j|/2 and vice versa, hence both
  // are <=1. After rounding the two coordinates only shifts -1,0,1 remain.
  let best:string|undefined;
  const displacements:Vector[]=[];
  for(const i of ['-1','0','1'])for(const j of ['-1','0','1']){
    const r=f.offset(f.offset(center,a,i),b,j),length=f.norm2(r);
    const cmp=best===undefined?-1:sign(f.sub(length,best));
    if(cmp<0){best=length;displacements.length=0;}
    if(cmp<=0)displacements.push(r);
  }
  return {kind:displacements.length===1?'unique' as const:'multiple' as const,distanceSquared:best!,displacements};
}

export function analyticCut(g:MetricValue,p:GeometryValue,kernel:KernelPort):ConstructionResult|undefined{
  if(g.dimension!==2||g.signature!=='riemannian'||!exact(p)||p.flowPoint)return;
  const carrier=exactCutCarrier(g,kernel);
  const witness=exactCover(g)?covers.get(g):undefined;
  const radius=sphereAtlasRadius(g);
  if(!carrier&&!witness&&!radius)return;
  const point=p.coordinates??p.points[0];
  if(!point)throw new RangeError('切割轨迹需要有限实点');
  const x=compute(kernel,{protocolVersion:1,op:'affine-real',point}) as Vector;
  const f=new Arithmetic(kernel);
  const precision={tier:'exact' as const,mode:g.mode,residual:0,errorBound:0,certified:true};
  const common={locusKind:'analytic-prototype' as const,carrierId:g.carrierId};
  const value={kind:'curve' as const,points:[],precision};
  if(witness&&!witness.lattice)return {status:'valid',display:[],value:{...value,cutLocus:{...common,
    prototype:witness.plane?'developed-plane':'hadamard-plane',exactVertices:[]}}};
  if(radius){
    // North-chart coordinates (u,v) are dimensionless. Negate the
    // embedding directly, including at the pole u=v=0.
    const [u,v]=x,q=f.norm2([u,v]),scale=f.div(radius,f.add('1',q));
    const exactVertices:HomogeneousInput[]=[[f.mul(scale,f.mul('-2',u)),f.mul(scale,f.mul('-2',v)),
      f.mul(scale,f.sub('1',q)),'1']];
    const display=displayVertices(exactVertices,kernel).map(([a,b,c]):DisplayVector3=>[a,b,c]);
    return {status:'valid',display,value:{...value,cutLocus:{...common,exactVertices,prototype:'sphere'}}};
  }
  if(carrier){
    const {H,l,k,t,axis}=carrier;
    const normal=f.offset(H.map(r=>f.dot(r,x)),l);
    if(f.add(f.dot(f.offset(normal,l),x),k)!=='0'||normal.every(c=>c==='0'))
      throw new RangeError('请选择曲面上的正则点');
    const y=f.offset(x,normal,f.div('-2',t));
    const vertices=axis?[y,f.offset(y,axis)]:[y];
    const exactVertices=vertices.map(([a,b,c]):HomogeneousInput=>[a,b,c,'1']);
    const display=displayVertices(exactVertices,kernel).map(([a,b,c]):DisplayVector3=>[a,b,c]);
    return {status:'valid',display,value:{...value,cutLocus:{...common,exactVertices,
      prototype:axis?'cylinder':'sphere',line:!!axis}}};
  }
  const exactVertices=voronoi(g.exactLattice!,f).cell.map(([a,b]):HomogeneousInput=>[f.add(x[0],a),f.add(x[1],b),'0','1']);
  const q=displayVertices(exactVertices,kernel),rect=q.length===4;
  // Opposite sides of a rectangular cell are identified by translations.
  const vertices=(rect?[q[0],q[1],q[1],q[2]]:[...q,q[0]]).flat();
  const parts=rect?[{start:0,count:2},{start:2,count:2}]:[{start:0,count:7}];
  return {status:'valid',display:[],value:{...value,cutLocus:{...common,prototype:'flat-torus',exactVertices}},
    sampledMap:{vertices,parts,normals:[],indices:[]}};
}
