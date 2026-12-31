import {mathLimits,type ExactComplexInput,type IdealSolution} from '@projective3d/contracts';
import {coefficient,numeric,plus,times,type Polynomial} from './polynomial.ts';
import {add,certificateParts,compare,difference,divide,divRem,encode,negate,scale,trim,valueAt,zero,type Poly} from './roots.ts';
import {univariate,type Ring} from './ideal.ts';
import {RadicalField} from './selected-field.ts';

// The isolating interval, not the numerical value or the order of the
// points, chooses the sign. After scaling to (X-c)^2-d the polynomial
// crosses downwards at the smaller root and upwards at the larger one.
function radical(source:string){
  const [f,lo,hi,map,...more]=certificateParts(source);
  if(more.length||f.split(',').length!==3)return source;
  const p=f.split(',').map(coefficient),a=coefficient(lo),b=coefficient(hi);
  const [c,v,u]=p;
  if(!u[0]||compare(a,b)>=0n)return source;
  const left=valueAt(p,a)[0]*u[0];
  if(left*valueAt(p,b)[0]*u[0]>=0n)return source;
  const center=divide(negate(v),plus(u,u)),d=difference(times(center,center),divide(c,u));
  const [k=zero,m=zero]=divRem(trim(map.split(',').map(coefficient)),p).r;
  const bias=plus(k,times(center,m)),gain=left>0n?negate(m):m;
  if(!gain[0])return encode(bias);
  const factor=gain[0]===gain[1]?'':gain[0]===-gain[1]?'-':'('+encode(gain)+')*';
  const root=factor+'sqrt('+encode(d)+')';
  const result=bias[0]?'('+encode(bias)+'+'+root+')':root;
  return result.length>mathLimits.scalar?source:result;
}

// Once one component has opted into an extended embedding, independent
// quadratics should be quadratic layers of it, not fresh primitive roots.
export function blockRadicals(){
  const cache=new Map<string,string>();
  const compact=(s:string)=>s.replace(/\balg\([^()]*\)/g,t=>{
    let v=cache.get(t);
    if(!v){
      v=radical(t).replace(/^alg\((?!extended;)/,'alg(extended;');
      cache.set(t,v);
    }
    return v;
  });
  return (q:ExactComplexInput):ExactComplexInput=>typeof q==='string'?compact(q):[compact(q[0]),compact(q[1])];
}

// A second quadratic over a real quadratic field need not be separated
// into an absolute quartic and its conjugates. A monic leading term makes
// the projection finite free of rank two. Nonzero discriminants on both
// fibres certify four distinct points and a reduced quotient.
export function quadraticBlock(r:Ring,rows:Polynomial[]):IdealSolution|undefined{
  if(rows.length!==2||r.names.length!==2)return;
  const outer=rows.find(p=>[...p.values()].some(t=>t.powers[0])&&[...p.values()].some(t=>t.powers[1]));
  const base=rows.find(p=>p!==outer);
  if(!outer||!base)return;
  const j=[0,1].find(k=>[...base.values()].every(t=>!t.powers[k]));
  if(j===undefined)return;
  const i=1-j,p=univariate(base,i);
  if(p.length!==3)return;
  const center=divide(negate(p[1]),plus(p[2],p[2])),d=difference(times(center,center),divide(p[0],p[2]));
  if(d[0]<=0n)return;
  const coeffs:Poly[]=[[],[],[]];
  for(const {powers,value} of outer.values()){
    const k=powers[j],n=powers[i];
    if(k>2||n>2||k===2&&n)return;
    while(coeffs[k].length<=n)coeffs[k].push(zero);
    coeffs[k][n]=value;
  }
  const lead=coeffs[2][0];
  if(!lead?.[0])return;
  const src='sqrt('+encode(d)+')',f=new RadicalField(new Set([src])),root=f.read(src);
  const roots:IdealSolution['roots']=[],complexRoots:NonNullable<IdealSolution['complexRoots']>=[];
  for(const branch of [-1,1]){
    r.spend(32);
    const u=add([center],branch<0?root.map(negate):root);
    const at=(p:Poly)=>p.reduceRight<Poly>((v,c)=>add(f.mul(v,u),[c]),[]);
    const m=scale(at(coeffs[1]),divide([-1n,2n],lead)),q=add(f.mul(m,m),scale(at(coeffs[0]),divide([-1n,1n],lead)));
    const sign=f.sign(q);
    if(!sign)return;
    const order=<T>(a:T,b:T)=>i===0?[a,b]:[b,a];
    const x=f.encode(u),y=f.encode(m),s='sqrt('+f.encode(sign>0n?q:q.map(negate))+')';
    for(const direction of [-1,1]){
      const part=direction<0?'-'+s:s;
      if(y.length+part.length+3>mathLimits.scalar)return;
      if(sign<0n){
        complexRoots.push({coordinates:order<ExactComplexInput>(x,[y,part]),multiplicity:1});
        continue;
      }
      const exact=order(x,y==='0'?part:'('+y+'+'+part+')');
      let approximation:number[]|null=null;
      try{
        const v=numeric(f.display(m))+direction*Math.sqrt(numeric(f.display(q)));
        if(Number.isFinite(v))approximation=order(numeric(f.display(u)),v);
      }catch{/* A display overflow does not invalidate the exact coordinates. */}
      roots.push({exact,approximation,interval:['0','0'],multiplicity:1});
    }
  }
  const basis=r.basis(rows).map(p=>r.print(p));
  return {status:'finite',basis,degree:4,supportDegree:4,radicalBasis:basis,roots,complexRoots,nonReal:complexRoots.length};
}
