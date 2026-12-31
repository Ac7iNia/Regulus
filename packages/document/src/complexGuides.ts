import type {ConstructionResult,DisplayComplexGuide,DisplayVector3 as Vec,ExactComplexInput,HomogeneousInput} from '@projective3d/contracts';
import {CoefficientField,numeric} from '@projective3d/library';

type Z=readonly [number,number];
// Use the same real embedding as the equation reader for compound radicals
// and isolated algebraic roots. This cache holds only preview coordinates.
const components=new Map<string,number>();
function compound(s:string){
  if(!/(?:sqrt|alg)\(/.test(s))return NaN;
  const prior=components.get(s);
  if(prior!==undefined)return prior;
  const field=new CoefficientField([s]);
  const value=numeric(field.display(field.read(s)));
  if(components.size>=256)components.clear();
  components.set(s,value);
  return value;
}
function component(s:string){
  if(s.length>2048)return NaN;
  if(/^[+-]?\d+(?:\.\d+)?(?:\/\d+)?$/.test(s))return numeric(s);
  const terms=s.match(/[+-]?(?:(?:\d+(?:\/\d+)?\*)?sqrt\(\d+(?:\/\d+)?\)|\d+(?:\/\d+)?)/g);
  if(!terms||terms.join('')!==s)return compound(s);
  return terms.reduce((sum,t)=>{
    const i=t.indexOf('sqrt(');
    if(i<0)return sum+numeric(t);
    const a=t.slice(0,i).replace(/\*$/,'');
    return sum+(a==='-'?-1:a===''||a==='+'?1:numeric(a))*Math.sqrt(numeric(t.slice(i+5,-1)));
  },0);
}
const pair=(x:ExactComplexInput):Z=>typeof x==='string'?[component(x),0]:[component(x[0]),component(x[1])];
const mul=([a,b]:Z,[x,y]:Z):Z=>[a*x-b*y,b*x+a*y];
const sub=([a,b]:Z,[x,y]:Z):Z=>[a-x,b-y];
const norm=([a,b]:Z)=>Math.hypot(a,b);
function div([a,b]:Z,[x,y]:Z):Z{
  const d=Math.max(Math.abs(x),Math.abs(y));
  a/=d;b/=d;x/=d;y/=d;
  return [(a*x+b*y)/(x*x+y*y),(b*x-a*y)/(x*x+y*y)];
}
function parts(p:Z[]){
  const center=p.map(z=>z[0]||0) as [number,number,number];
  const imaginary=p.map(z=>z[1]||0) as [number,number,number];
  if(p.every(z=>z.every(Number.isFinite)))return {center,imaginary};
}
function affine(h:HomogeneousInput){
  const w=pair(h[3]);
  if(norm(w)>0)return parts(h.slice(0,3).map(x=>div(pair(x),w)));
}
function lineBasis(a:HomogeneousInput,b:HomogeneousInput){
  const x=a.map(pair),y=b.map(pair);
  const d=x.slice(0,3).map((z,i)=>sub(mul(y[i],x[3]),mul(z,y[3])));
  const k=d.map(norm).indexOf(Math.max(...d.map(norm)));
  if(!d[k]||!norm(d[k]))return;
  const dir=d.map(z=>div(z,d[k])),p=norm(x[3])?x:y;
  const origin=p.slice(0,3).map((z,i)=>div(sub(z,mul(p[k],dir[i])),p[3]));
  const base=parts(origin),vector=parts(dir);
  if(!base||!vector)return;
  const {center,imaginary}=base,{center:u,imaginary:v}=vector;
  // The chosen direction has kth component 1, and the base has kth
  // component 0. Real positions therefore require a real parameter t.
  const j=v.map(Math.abs).indexOf(Math.max(...v.map(Math.abs)));
  if(v[j]){
    const t=-imaginary[j]/v[j];
    const point:Vec=[center[0]+u[0]*t,center[1]+u[1]*t,center[2]+u[2]*t];
    if(point.every(Number.isFinite)&&imaginary.every((n,i)=>n+t*v[i]===0))return {center:point,u,v};
  }
  if(imaginary.some(Boolean))return {center,u,v,imaginary};
}

export function complexGuide(id:string,label:string,color:string,result:ConstructionResult):DisplayComplexGuide|undefined{
  if(result.status!=='valid'||result.display!==null)return;
  const {value:q,displayReason:reason}=result,style={id,label,color};
  try{
    if(q.kind==='point'){
      if(reason==='at-infinity'||reason==='only-at-infinity'){
        const h=q.coordinates;
        if(q.previewHomogeneous?.[3]===0){
          const [x,y,z]=q.previewHomogeneous;
          if(Number.isFinite(Math.hypot(x,y,z))&&Math.hypot(x,y,z)>0)return {...style,kind:'ideal',center:[x,y,z]};
        }
        if(!h)return;
        const a=h.slice(0,3).map(pair),pivot=a.reduce((p,t)=>norm(p)>norm(t)?p:t);
        const p=parts(a.map(z=>div(z,pivot)));
        if(p)return {...style,kind:'ideal',center:p.center};
      }
      if(reason==='non-real'&&q.coordinates){
        const p=affine(q.coordinates);
        if(p?.imaginary.some(Boolean))return {...style,kind:'point',...p};
      }
    }
    if((q.kind==='sphere'||q.kind==='quadric'||q.kind==='surface')&&reason==='empty-real-locus'&&q.center&&q.radiusSquared){
      const p=affine(q.center),[r2,i]=pair(q.radiusSquared);
      if(p&&!p.imaginary.some(Boolean)&&r2<0&&Number.isFinite(r2)&&i===0)return {...style,kind:'sphere',center:p.center,radius:Math.sqrt(-r2)};
    }
    if(q.kind==='line'&&reason==='non-real'){
      if(q.previewGenerator){
        const {p:center,u,v}=q.previewGenerator;
        if([center,u,v].every(a=>a.every(Number.isFinite)))return {...style,kind:'line',center,u,v};
      }
      const basis=q.points.length===2&&lineBasis(q.points[0],q.points[1]);
      if(basis)return {...style,kind:'line',...basis};
    }
  }catch{/* Outside the supported display range. */}
}
