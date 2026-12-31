import type {ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {exactConicForm} from './extension.ts';
import {coefficient} from './polynomial.ts';
import {signAtRoot} from './research-finite.ts';
import {add,negate,product,scale,trim,type Poly} from './roots.ts';

type Inertia=readonly [number,number,number];
type Profile={inertia:Inertia;infinity?:Inertia;round:boolean};
const cache=new WeakMap<GeometryValue,Profile|null>();

// Signs of the elementary symmetric functions determine inertia exactly.
// All eigenvalues are real, so Descartes' rule counts positive roots with
// equality. Trailing zero coefficients give the nullity, including at W=0.
function inertia(...signs:number[]):Inertia{
  let positive=0,last=1,rank=0;
  signs.forEach((s,i)=>{
    if(!s)return;
    rank=i+1;
    const next=i%2?s:-s;
    if(next!==last)positive++;
    last=next;
  });
  return [positive,rank-positive,signs.length-rank];
}

const parts=(x:ExactComplexInput)=>typeof x==='string'?[x,'0']:x;
function profile(value:GeometryValue):Profile|undefined{
  const {plane,coefficients}=exactConicForm(value);
  if(coefficients.length!==10)return;
  const sources=[...plane,...coefficients].flatMap(parts);
  const field=sources.some(s=>!/^[+-]?\d+(?:\/[1-9]\d*)?$/.test(s))?new CoefficientField(sources):undefined;
  const read=(s:string)=>field?field.read(s):trim([coefficient(s)]);
  const mul=(a:Poly,b:Poly)=>field?field.mul(a,b):product(a,b);
  const sub=(a:Poly,b:Poly)=>add(a,b.map(negate));
  const sign=(a:Poly)=>{
    const s=field&&a.length>1?signAtRoot(field.f,field.interval,a):a[0]?.[0]??0n;
    return s<0n?-1:s>0n?1:0;
  };
  // A complex multiple of a real form still has a real representative.
  // Remove the common phase of the plane and the quadric independently.
  function real(entries:readonly ExactComplexInput[]){
    const pairs=entries.map(x=>parts(x).map(read));
    const pivot=pairs.find(([r,i])=>sign(r)||sign(i));
    if(!pivot)return;
    const [a,b]=pivot;
    if(!sign(b)&&pairs.every(([,i])=>!sign(i))){
      const negative=sign(a)<0;
      return pairs.map(([r])=>negative?r.map(negate):r);
    }
    if(pairs.some(([r,i])=>sign(sub(mul(a,i),mul(b,r)))))return;
    return pairs.map(([r,i])=>add(mul(a,r),mul(b,i)));
  }
  const n=real(plane),q=real(coefficients);
  if(!n||!q)return;
  // Restrict the actual homogeneous equation, not the square-free preview.
  // The basis n[p] e_i - n[i] e_p preserves the affine chart for any
  // spatial pivot. This also works for old implicit pairs and tilted circles.
  const p=n.findIndex(x=>sign(x)!==0);
  const [i,j,k]=[0,1,2,3].filter(i=>i!==p);
  const row=(i:number)=>n.map((_,t)=>t===p?n[i].map(negate):t===i?n[p]:[]);
  const u=row(i),v=row(j),w=row(k);
  const [xx,yy,zz,ww,xy,xz,xw,yz,yw,zw]=q;
  const twice=(a:Poly)=>scale(a,[2n,1n]);
  const matrix=[[twice(xx),xy,xz,xw],[xy,twice(yy),yz,yw],[xz,yz,twice(zz),zw],[xw,yw,zw,twice(ww)]];
  const dot=(a:Poly[],b:Poly[])=>a.reduce<Poly>((s,x,i)=>add(s,mul(x,b[i])),[]);
  const image=(a:Poly[])=>matrix.map(r=>dot(r,a));
  const U=image(u),V=image(v),W=image(w);
  const a=dot(u,U),b=dot(u,V),c=dot(v,V),d=dot(u,W),e=dot(v,W),f=dot(w,W);
  const minor=(a:Poly,b:Poly,c:Poly)=>sub(mul(a,c),mul(b,b));
  const ac=minor(a,b,c),af=minor(a,d,f),cf=minor(c,e,f);
  const det=add(sub(mul(f,ac),mul(d,sub(mul(c,d),mul(b,e)))),mul(e,sub(mul(b,d),mul(a,e))));
  const full=inertia(sign(add(add(a,c),f)),sign(add(add(ac,af),cf)),sign(det));
  if(full[2]===3||value.conic&&3-full[2]!==value.conic.rank)return;
  if(p===3)return {inertia:full,round:false};
  const area=sign(ac),infinity=inertia(sign(add(a,c)),area);
  if(value.conic?.affineRank!==undefined&&value.conic.affineRank!==2-infinity[2])return;
  // Compare against the induced Euclidean metric, not a coordinate identity
  // matrix in an oblique plane or tetrahedral coordinate system.
  const round=!full[2]&&area>0&&!sign(sub(mul(a,dot(u,v)),mul(b,dot(u,u))))&&
    !sign(sub(mul(a,dot(v,v)),mul(c,dot(u,u))));
  return {inertia:full,infinity,round};
}

export function conicProfile(value:GeometryValue){
  if(value.approximate||value.kind!=='circle'&&!(value.kind==='curve'&&(value.conic||
    value.split?.status==='coprime'&&value.equations?.length===2&&value.equations[0].degree+value.equations[1].degree===3)))return;
  if(!cache.has(value)){
    let result:Profile|undefined;
    try{result=profile(value);}catch{/* Unsupported fields keep the verified projective type. */}
    cache.set(value,result??null);
  }
  return cache.get(value)??undefined;
}
