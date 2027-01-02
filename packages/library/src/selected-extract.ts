import {mathLimits,type Equation,type ExactComplexInput,type HomogeneousInput,type IdealSolution} from '@projective3d/contracts';
import {separating,verifyPointIsolation} from './complex-isolation.ts';
import {selectedField} from './equations.ts';
import {Ring} from './ideal.ts';
import {coefficient} from './polynomial.ts';
import type {Pair} from './quadratic-values.ts';
import {add,compare,decompose,encode,rationalRoots,scale,trim,zero} from './roots.ts';
import {coordinateRelation} from './selected-basis.ts';
import {quadraticFibre} from './selected-pencils.ts';
import {realQuartic} from './selected-quartic.ts';
import {SelectedComplexField as Field} from './selected-complex.ts';

type Layer=NonNullable<IdealSolution['nonRealIsolation']>[number];
type Root={coordinates:HomogeneousInput;parameter:Input;weight:number;multiplicity:number;block:true};
type Input=ExactComplexInput;
const extended=(s:string)=>s.replace(/\balg\((?!extended;)/g,'alg(extended;');
const minus=(s:string)=>s==='0'?s:'-('+s+')';

// Use the same polynomial inverse as replay. The last parameter C, if
// present, is a fixed real value only on the selected coefficient fibre.
function separator(r:Ring,source:readonly Equation[],p:Layer){
  const maps=p.map.map(row=>row.map(coefficient));
  if(p.embedding)maps.push(p.embedding.map.map(coefficient));
  const line=separating(r,maps);
  if(!line)return;
  let shift=encode(line[0]);
  if(p.embedding&&line[4][0]){
    const field=selectedField(source.flatMap(e=>e.terms.map(t=>t.coefficient)));
    shift=extended(field.encode(add([line[0]],scale(p.embedding.coordinate.map(coefficient),line[4]))));
  }
  return {weights:line.slice(1,4).map(encode),shift};
}

// A rational root of a polynomial over the real base can be proposed
// by a coefficient projection. Always divide in the full selected field.
function linearFactor(f:Field,a:Pair[]){
  if(a.some(t=>t[1].length))return;
  for(let j=1;j<=f.dimension;j++){
    const row=trim(a.map(t=>t[0][j%f.dimension]??zero));
    if(row.length<2)continue;
    for(const q of rationalRoots(row)){
      const root=encode(q),x=f.read(root),b=a.slice(1);
      for(let i=b.length-2;i>=0;i--)b[i]=f.add(b[i],f.mul(x,b[i+1]));
      if(f.zero(f.add(a[0],f.mul(x,b[0]))))return {root,b};
    }
    break;
  }
}

// For u+iv take the square root with nonnegative real part. Only a
// sign in the selected field chooses the imaginary component.
function squareRoot(f:Field,d:Pair){
  const [a,b]=f.encode(d);
  if(b==='0')return f.realSign(d)<0n?['0','sqrt('+minus(a)+')']:['sqrt('+a+')','0'];
  const negative=f.realSign(f.read(b))<0n;
  const h=a==='0'?(negative?minus(b):b):'sqrt(('+a+')^2+('+b+')^2)';
  const u='sqrt((('+h+')+('+a+'))/2)',v='sqrt((('+h+')-('+a+'))/2)';
  return [u,negative?minus(v):v];
}

function candidates(f:Field,a:Pair[]):Input[]{
  if(a.length===2)return [f.encode(f.div(f.sub(f.read('0'),a[0]),a[1]))];
  const factor=linearFactor(f,a);
  if(factor)return [factor.root,...candidates(f,factor.b)];
  if(a.length!==3)return [];
  const [c,b,lead]=a;
  const center=f.div(f.sub(f.read('0'),b),f.add(lead,lead));
  const d=f.sub(f.mul(center,center),f.div(c,lead));
  const [re,im]=f.encode(center);
  if(f.zero(d))return [[re,im]];
  const [u,v]=squareRoot(f,d);
  const sum=(x:string,y:string)=>y==='0'?x:x==='0'?y:'('+x+')+('+y+')';
  return [[sum(re,u),sum(im,v)],[sum(re,minus(u)),sum(im,minus(v))]];
}

// The projection of a coordinate need not separate points. Its small
// rational relation still supplies real roots of a cubic over the
// chosen field. Only divide the original cubic after testing the exact
// embedding, then solve the remaining quadratic in that same field.
function projectedCubic(r:Ring,f:Field,a:Pair[],axis:number,layers:Layer[],bindings:Input[]){
  if(a.some(q=>q[1].length))return [];
  const encoded=a.map(q=>f.encode(q));
  for(const p of layers){
    const n=p.coefficients.length-1;
    if(n>64)continue;
    r.spend(n*n*(n+1));
    const h=coordinateRelation(p.coefficients.map(coefficient),p.map[axis].map(coefficient));
    if(h.length<2||h.length>19)continue;
    for(const {interval:[l,u]} of decompose(h).roots){
      r.spend(256+h.length**2);
      const t=compare(l,u)?'alg(extended;'+h.map(encode).join()+';'+encode(l)+';'+encode(u)+';0,1)':encode(l);
      const g=new Field([...bindings,t,...encoded]),x=g.read(t),b=encoded.map(v=>g.read(v));
      for(let i=b.length-2;i>=0;i--)b[i]=g.add(b[i],g.mul(x,b[i+1]));
      if(g.zero(b[0]))return [t,...candidates(g,b.slice(1))];
    }
  }
  return [];
}

// For A(X)=B(X²) propose the two square roots of each B-root lazily.
// A root can extend the current coefficient field. Only a completed
// tuple replayed against every original row can claim an isolation slot.
function* evenCandidates(r:Ring,f:Field,a:Pair[],inputs:Input[]):Generator<Input>{
  if(a.length<=4){yield* candidates(f,a);return;}
  if(a.length%2===0)return;
  r.spend(a.length*f.dimension);
  for(let i=1;i<a.length;i+=2)if(!f.zero(a[i]))return;
  for(const d of evenCandidates(r,f,a.filter((_,i)=>i%2===0),inputs)){
    r.spend(256);
    const g=new Field([...inputs,d]),value=g.read(d);
    if(g.zero(value)){yield '0';continue;}
    const [u,v]=squareRoot(g,value);
    yield [u,v];
    yield [minus(u),minus(v)];
  }
}

// Divide by gcd(A,A') in the selected field only to propose distinct
// coordinates. The multiplicity of an eliminant need not be the local
// length of any point. Only the independently replayed layer supplies it.
function distinctPart(r:Ring,f:Field,a:Pair[]){
  function divide(u:Pair[],v:Pair[]){
    const rem=u.slice(),q:Pair[]=[];
    const inverse=f.div(f.read('1'),v.at(-1)!);
    while(rem.length>=v.length){
      r.spend(v.length*f.dimension);
      const k=rem.length-v.length,c=q[k]=f.mul(rem.at(-1)!,inverse);
      for(let j=0;j<v.length;j++)rem[k+j]=f.sub(rem[k+j],f.mul(c,v[j]));
      if(!f.zero(rem.pop()!))throw new Error('所选域主项未消去');
      while(rem.length&&f.zero(rem.at(-1)!))rem.pop();
    }
    return {rem,q};
  }
  let p=a,d=a.slice(1).map((t,i)=>f.mul(t,f.read(String(i+1))));
  while(d.length)[p,d]=[d,divide(p,d).rem];
  if(p.length===1)return a;
  const {q,rem}=divide(a,p);
  if(rem.length)throw new Error('所选域无重商回代失败');
  return Array.from(q,t=>t??f.read('0'));
}

// Substitute known coordinates, retaining at most one unknown per row.
// A proposal may come from any triangular subsystem. At a completed
// tuple every source equation, including redundant rows, must vanish.
function next(r:Ring,f:Field,source:readonly Equation[],point:(Pair|undefined)[]){
  let best:{axis:number;a:Pair[]}|undefined;
  for(const e of source){
    const unknown=point.flatMap((value,i)=>!value&&e.terms.some(t=>t.powers[i])?[i]:[]);
    if(unknown.length>1)continue;
    const [axis]=unknown;
    const a:Pair[]=[];
    for(const t of e.terms){
      let value=f.read(extended(t.coefficient));
      for(const [i,x] of point.entries())if(x)
        for(let n=0;n<t.powers[i];n++)value=f.mul(value,x);
      const k=axis===undefined?0:t.powers[axis];
      while(a.length<=k)a.push(f.read('0'));
      a[k]=f.add(a[k],value);
      r.spend(1+f.dimension*e.degree);
    }
    while(a.length&&f.zero(a.at(-1)!))a.pop();
    if(a.length===1)return false;
    if(a.length>1&&(!best||a.length<best.a.length))best={axis,a};
  }
  return best;
}

function contains(f:Field,disk:Layer['disks'][number],t:Pair){
  const [x,y,s,d]=disk;
  const diff=f.sub(f.mul(t,f.read(d)),f.read([x,y])),radius=f.read(s);
  return f.realSign(f.sub(f.mul(diff,f.conjugate(diff)),f.mul(radius,radius)))<0n;
}

// Different layers may have different separating maps. Their disks
// can even overlap in the parameter plane. Check the defining equation
// and the whole tuple before attributing a local length to a candidate.
function matchesLayer(f:Field,p:Layer,t:Pair,point:Pair[]){
  const at=(row:string[])=>row.reduceRight((s,c)=>f.add(f.mul(s,t),f.read(c)),f.read('0'));
  return f.zero(at(p.coefficients))&&p.map.every((row,j)=>f.zero(f.sub(at(row),point[j])));
}

// Never key a clone before checking the original data descriptors.
// structuredClone invokes getters and loses non-enumerable properties.
// JSON also drops named array fields, including whole forged layers.
export function plainSnapshot(equations:readonly Equation[],solution:IdealSolution){
  const path=new WeakSet<object>();
  let budget=mathLimits.requestBytes;
  function plain(x:unknown,depth:number,source:boolean):boolean{
    if(--budget<0||depth>mathLimits.nesting)return false;
    if(typeof x==='string')return (budget-=x.length)>=0;
    if(typeof x==='number')return Number.isFinite(x);
    if(x===null||typeof x==='boolean')return true;
    if(typeof x!=='object'||path.has(x))return false;
    const array=Array.isArray(x);
    if(Object.getPrototypeOf(x)!==(array?Array.prototype:Object.prototype))return false;
    const keys=Reflect.ownKeys(x);
    if(array&&keys.length!==x.length+1)return false;
    path.add(x);
    for(const [i,k] of keys.entries()){
      if(array&&k==='length')continue;
      if(typeof k!=='string'||array&&k!==String(i))return false;
      const d=Object.getOwnPropertyDescriptor(x,k);
      if(!d?.enumerable||!('value' in d))return false;
      // The public equation builder supplies this optional member
      // explicitly. It has the same meaning as an absent world frame.
      if(source&&depth===1&&!array&&k==='frame'&&d.value===undefined)continue;
      if(!plain(d.value,depth+1,source))return false;
    }
    path.delete(x);
    return true;
  }
  if(plain(equations,0,true)&&plain(solution,0,false))return structuredClone([equations,solution] as const);
}

// Cache just the last completed traversal. Keep no ambient field, ring
// or mutable caller-owned objects.
let last:{owner:WeakRef<IdealSolution>;key:string;slots:Map<number,Root>}|undefined;

export function selectedExtraction(equations:readonly Equation[],solution:IdealSolution,index:number){
  try{
    const snapshot=plainSnapshot(equations,solution);
    if(!snapshot)return;
    const [source,chart]=snapshot;
    const layers=chart.nonRealIsolation;
    if(!layers?.length||chart.complex||chart.complexRoots||chart.nonRealProduct||
       chart.nonRealLengthLayers||
       chart.projectiveLength!==undefined&&chart.projectiveLength!==chart.degree||
       chart.roots.some(t=>t.localMultiplicity!==undefined&&t.localMultiplicity!==t.multiplicity)||
       source.some(e=>e.degree>mathLimits.extendedIsolatedDegreeLimit))return;
    if(layers.some(p=>!p.embedding&&!p.selection)||
       layers.reduce((n,p)=>n+p.disks.length,chart.roots.length)!==chart.supportDegree||
       layers.reduce((n,p)=>n+p.disks.length*p.multiplicity,0)!==chart.nonReal)return;
    const key=JSON.stringify(snapshot);
    if(key.length>mathLimits.requestBytes)return;
    if(last?.owner.deref()===solution&&last.key===key)
      return structuredClone(last.slots.get(index));
    const r=new Ring(['x','y','z']);
    if(!verifyPointIsolation(r,source,chart))return;
    let offset=0;
    const parts=layers.map(p=>{
      const line=separator(r,source,p);
      if(!line)throw new Error('缺少隔离层的逆映射');
      const start=offset+1;
      offset+=p.disks.length;
      return {p,line,start};
    });
    const weighted=parts.length>1||chart.degree!==chart.supportDegree;
    const inputs=[...new Set([...source.flatMap(e=>e.terms.map(t=>extended(t.coefficient))),
      ...parts.map(({line})=>line.shift)])];
    const tuple:(Input|undefined)[]=[undefined,undefined,undefined];
    const deferred:(typeof tuple)[]=[];
    const slots=new Map<number,Root>();
    let bytes=0;
    const visit=(quartic=false):void=>{
      r.spend(256);
      const bindings=[...inputs,...tuple.filter((x):x is Input=>x!==undefined)];
      const f=new Field(bindings);
      const point=tuple.map(t=>t===undefined?undefined:f.read(t));
      const row=next(r,f,source,point);
      if(row===false)return;
      if(row){
        const a=weighted&&row.a.length>4?distinctPart(r,f,row.a):row.a;
        // Finish the existing traversal first. An optional quartic lift
        // must not consume the budget of a previously supported sibling.
        if(a.length===5&&(!f.zero(a[1])||!f.zero(a[3]))){
          if(!quartic){deferred.push(tuple.slice());return;}
          for(const x of realQuartic(r,f,a,candidates)){
            tuple[row.axis]=x;
            try{visit();}finally{tuple[row.axis]=undefined;}
          }
          return;
        }
        let proposals=a.length<=4?candidates(f,a):[];
        // A repeated cubic over the selected field may have no rational
        // linear factor. Keep existing candidates and their order when
        // available. Only the trace layer below supplies a local length.
        if(weighted&&row.a.length===4&&!proposals.length){
          const reduced=distinctPart(r,f,a);
          if(reduced.length<4)proposals=candidates(f,reduced);
        }
        if(a.length===4&&!proposals.length)
          proposals=projectedCubic(r,f,a,row.axis,layers,bindings);
        for(const x of a.length>4?evenCandidates(r,f,a,bindings):proposals){
          tuple[row.axis]=x;
          try{visit();}finally{tuple[row.axis]=undefined;}
        }
        return;
      }
      if(!point.every((x):x is Pair=>!!x)){
        for(const {axis,a} of quadraticFibre(r,f,source,point)??[]){
          for(const x of candidates(f,a)){
            tuple[axis]=x;
            try{visit();}finally{tuple[axis]=undefined;}
          }
        }
        return;
      }
      // For a single reduced layer, replay proves that the N distinct
      // mapped tuples exhaust the source of length N. Every verified
      // source tuple is then identified by its inverse and disk alone.
      for(const {p,line,start} of parts){
        const t=point.reduce((s,q,i)=>line.weights[i]==='0'?s:
          f.add(s,f.mul(f.read(line.weights[i]),q)),f.read(line.shift));
        const i=p.disks.findIndex((disk,j)=>!slots.has(start+j)&&contains(f,disk,t));
        if(i<0||weighted&&!matchesLayer(f,p,t,point))continue;
        const [x,y,z,parameter]=[...point,t].map(q=>{
          const encoded=f.encode(q);
          if(!f.zero(f.sub(q,f.read(encoded))))throw new Error('选定复根编码回代不一致');
          return encoded;
        });
        // Disk order need not be a real-part sort order.
        const root:Root={coordinates:[x,y,z,'1'],parameter,weight:0,multiplicity:p.multiplicity,block:true};
        if((bytes+=JSON.stringify(root).length)<=mathLimits.requestBytes)slots.set(start+i,root);
        return;
      }
    };
    visit();
    for(const pending of deferred){
      tuple.splice(0,tuple.length,...pending);
      // Use only the remaining meter. On interruption retain certified
      // slots for this call, without publishing a partial cache entry.
      try{r.optional(0,()=>visit(true));}
      catch{return structuredClone(slots.get(index));}
    }
    // Only normal completion enumerates all supported proposals. A
    // missing slot still means unsupported, never absence of a root.
    // Throws and partial output caused by the byte limit are not cached.
    if(slots.size&&bytes<=mathLimits.requestBytes)last={owner:new WeakRef(solution),key,slots};
    return structuredClone(slots.get(index));
  }catch{/* No unsupported tower or incomplete verification can publish a point. */}
}
