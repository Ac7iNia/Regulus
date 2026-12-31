import {Vector3,type Ray} from 'three/webgpu';
import type {DisplayFace,DisplayVector3} from '@projective3d/contracts';
import {compareParameters,type Depth} from './publicationDepth.ts';

// Integer homogeneous representatives of the *display* doubles. These never
// leave the publication job and say nothing about the construction's field.
const bits=new DataView(new ArrayBuffer(8));
export function integers(values:readonly number[]){
  let base=Infinity;
  const entries=values.map(v=>{
    if(!Number.isFinite(v))throw Error('出版平面坐标无效');
    if(!v)return {mantissa:0n,power:0};
    bits.setFloat64(0,Math.abs(v));
    const binary=bits.getBigUint64(0),e=Number(binary>>52n);
    const mantissa=binary&((1n<<52n)-1n)|(e?1n<<52n:0n);
    const power=Math.max(1,e)-1075;
    base=Math.min(base,power);
    return {mantissa:v<0?-mantissa:mantissa,power};
  });
  return entries.map(({mantissa,power})=>mantissa?mantissa<<BigInt(power-base):0n);
}
const abs=(i:bigint)=>i<0n?-i:i;
export function primitive(v:bigint[]){
  let gcd=0n;
  for(let x of v){
    x=abs(x);
    while(x)[gcd,x]=[x,gcd%x];
    if(gcd===1n)return v;
  }
  return gcd?v.map(x=>x/gcd):v;
}
function head(v:bigint){
  const shift=Math.max(0,abs(v).toString(2).length-54);
  return {m:Number(abs(v)>>BigInt(shift))*(v<0n?-1:1),shift};
}
export function quotient(n:bigint,d:bigint){
  const a=head(n),b=head(d);
  const scale=a.shift-b.shift;
  return scale>1023?a.m/b.m*2**(scale-1023)*2**1023:a.m/b.m*2**scale;
}
export function dot3(a:bigint[],b:bigint[]){
  return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
}
export function cross(a:bigint[],b:bigint[]){
  return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
}

export interface PlaneSupport {
  form:bigint[];
  normal:Vector3;
  origin:Vector3;
}
export interface PlaneInstance {
  surface:DisplayFace;
  support:PlaneSupport;
  normal:DisplayVector3;
}

// A shared host is stronger evidence than a small determinant. Still check
// every vertex for consistency before accepting the snapshot's reference.
function onHost({normal:n,origin:o}:PlaneSupport,vertex:DisplayVector3){
  const p=new Vector3(...vertex);
  const scale=Math.abs(n.x)*(Math.abs(p.x)+Math.abs(o.x))+
    Math.abs(n.y)*(Math.abs(p.y)+Math.abs(o.y))+Math.abs(n.z)*(Math.abs(p.z)+Math.abs(o.z));
  return Number.isFinite(scale)&&Math.abs(n.dot(p.sub(o)))<=64*Number.EPSILON*scale;
}
export function planeInstances(faces:readonly DisplayFace[]){
  const supports=new Map<string,PlaneSupport>();
  const instances:PlaneInstance[]=[];
  const hosts=new Map<string,PlaneSupport|null>();
  for(const surface of faces){
    const p=integers([...surface.vertices.flat(),1]);
    const delta=(k:number)=>[p[k]-p[0],p[k+1]-p[1],p[k+2]-p[2]];
    const n=cross(delta(3),delta(6));
    const major=n.reduce((m,x)=>abs(x)>abs(m)?x:m,0n);
    if(!major)continue; // collinear, including repeated points
    const sign=major<0n?-1n:1n;
    const form=primitive([...n.map(x=>x*p[9]),-dot3(n,p)].map(x=>x*sign));
    // Unique primitive integer quadruples certify equality, regardless of
    // corner choice, winding, translation or distance from the camera.
    const key=form.join(',');
    let support=supports.get(key);
    if(!support){
      const normal=new Vector3(...n.map(x=>quotient(x,major))).normalize();
      support={form,normal,origin:new Vector3(...surface.vertices[0])};
      supports.set(key,support);
    }
    const normal=support.normal.clone().multiplyScalar(Number(sign)).toArray();
    instances.push({surface,support,normal});
    hosts.set(surface.id,hosts.has(surface.id)?null:support);
  }
  for(const instance of instances){
    const {surface}=instance;
    if(!surface.supportPlaneId||surface.region!=='patch')continue;
    const host=hosts.get(surface.supportPlaneId);
    if(host&&surface.vertices.every(p=>onHost(host,p)))instance.support=host;
  }
  return instances;
}

interface Ratio {n:bigint;d:bigint;side:number}
function ratio(form:bigint[],ray:Ray):Ratio{
  const v=integers([...ray.origin.toArray(),...ray.direction.toArray(),1]);
  const n=-dot3(form,v)-form[3]*v[6],d=dot3(form,v.slice(3));
  return d<0n?{n:-n,d:-d,side:-1}:{n,d,side:1};
}
export function asRatio(value:number){
  const [n,d]=integers([value,1]);
  return {n,d};
}
export function compareDepth(ray:Ray,first:Depth,other:Depth|undefined,t:number){
  if(first===other)return 0;
  const delta=first.t-t;
  if(Math.abs(delta)>first.error+(other?.error??0))return delta;
  return compareParameters(first.value(ray),other?.value(ray)??asRatio(t));
}

// The normal is rounded just once from integer components. Bound both
// three-term dot products, subtraction, normalization and division. Use
// exact products when a denominator or a clipping decision is unresolved.
export class PlaneDepth {
  readonly support:PlaneSupport;
  t=0;
  error=0;
  side=0;
  position?:DisplayVector3;
  private exact?:Ratio;
  constructor(support:PlaneSupport){this.support=support;}
  value(ray:Ray){return this.exact??=ratio(this.support.form,ray);}
  update(ray:Ray,far:number,point:Vector3,recheck=false){
    this.exact=undefined;
    this.position=undefined;
    const {origin:a,normal:n}=this.support,{direction:d,origin:o}=ray;
    const x=n.x*(a.x-o.x),y=n.y*(a.y-o.y),z=n.z*(a.z-o.z);
    const den=n.dot(d),num=x+y+z;
    const guard=16*Number.EPSILON;
    const numError=guard*(Math.abs(x)+Math.abs(y)+Math.abs(z))+16*Number.MIN_VALUE;
    const denError=guard*(Math.abs(n.x*d.x)+Math.abs(n.y*d.y)+Math.abs(n.z*d.z))+16*Number.MIN_VALUE;
    this.side=Math.sign(den);
    this.t=num/den;
    this.error=(numError+Math.abs(this.t)*denError)/(Math.abs(den)-denError)+guard*Math.abs(this.t);
    if(recheck||!(Math.abs(den)>denError&&Number.isFinite(this.error))||
       Math.abs(this.t)<=this.error||Math.abs(this.t-far)<=this.error){
      const v=this.value(ray);
      if(!v.d||v.n<0n||Number.isFinite(far)&&compareParameters(v,asRatio(far))>=0)return;
      this.side=v.side;
      this.t=quotient(v.n,v.d);
      this.error=guard*Math.abs(this.t)+16*Number.MIN_VALUE;
    }else if(this.t<0||this.t>=far)return;
    if(Number.isFinite(this.t))this.position=ray.at(this.t,point).toArray();
  }
}
