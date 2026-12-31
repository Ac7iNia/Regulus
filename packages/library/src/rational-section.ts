import type {Equation} from '@projective3d/contracts';
import {coefficient,times,type Rational as Q} from './polynomial.ts';
import {add,common,compare,decompose,difference,divide,divRem,negate,product,quotient,scale,trim,valueAt,zero,type Poly} from './roots.ts';

// Split a bivariate restriction F(t,s) into primitive factors B(t)s-A(t).
// The local series only suggests candidates. Exact division of every
// coefficient, including the final content, proves the whole support.
function shift(p:Poly,a:Q){
  const q=p.slice();
  for(let i=q.length-2;i>=0;i--)for(let j=i;j<q.length-1;j++)
    q[j]=difference(q[j],times(negate(a),q[j+1]));
  return q;
}
function remove(rows:Poly[],a:Poly,b:Poly){
  const next:Poly[]=[];
  let rest:Poly=[];
  for(let k=rows.length-1;k>0;k--){
    const {q,r}=divRem(add(rows[k],rest),b);
    if(r.length)return;
    next[k-1]=q;
    rest=product(q,a);
  }
  if(!add(rows[0],rest).length)return next;
}
function split(row:Poly[],charge:()=>void){
  const lead=row.at(-1)!,d=row.length-1;
  if(d===1&&common(row[0],lead).length===1)return [{a:row[0].map(negate),b:lead}];
  if(d<2)return;
  const order=Math.max(...row.map(p=>p.length))-1;
  for(const center of [0n,1n,-1n,2n]){
    charge();
    const t:Q=[center,1n],fiber=row.map(p=>valueAt(p,t));
    if(!fiber[d][0])continue;
    const {roots}=decompose(fiber);
    if(roots.some(({interval:[l,h]})=>compare(l,h))||roots.reduce((k,r)=>k+r.multiplicity,0)!==d)continue;
    const shifted=row.map(p=>shift(p,t));
    let rest=row;
    const factors:{a:Poly;b:Poly}[]=[];
    for(const {interval:[root],multiplicity:m} of roots){
      // A root of generic multiplicity m is simple in d_s^(m-1) F.
      // Recover s(t) recursively. For a reduced A/B, B divides lead,
      // and deg(lead*s) <= max_i deg(row[i]) by the root bound at infinity.
      let f=shifted;
      for(let j=1;j<m;j++)f=f.slice(1).map((p,i)=>scale(p,[BigInt(i+1),1n]));
      const derivative=valueAt(f.slice(1).map((p,i)=>times(p[0]??zero,[BigInt(i+1),1n])),root);
      if(!derivative[0])break;
      const s=[root];
      for(let j=1;j<=order;j++){
        charge();
        let p:Poly=[];
        for(let k=f.length-1;k>=0;k--)p=add(product(p,s),f[k]).slice(0,j+1);
        const q=divide(negate(p[j]??zero),derivative);
        if(q.some(x=>x.toString(2).length>512))return;
        s.push(q);
      }
      const numerator=trim(shift(product(shifted[d],s).slice(0,order+1),negate(t)));
      const factor=common(lead,numerator),a=quotient(numerator,factor),b=quotient(lead,factor);
      for(let j=0;j<m;j++){
        charge();
        const next=remove(rest,a,b);
        if(!next)break;
        rest=next;
      }
      factors.push({a,b});
    }
    // Nonconstant content could hide an entire vertical generator.
    if(rest.length===1&&rest[0].length===1)return factors;
  }
}

// With two independent transverse variables the complete intersection
// is the Cartesian product of their rational graphs over the same axis.
// This avoids selecting an order in either spatial projection.
export function rationalSections(fields:Equation[],charge:()=>void){
  if(fields.length!==2||fields.some(e=>e.frame||e.degree>12||e.terms.length>64||
    e.terms.some(t=>t.coefficient.length>96)))return;
  for(const u of [0,1,2])for(const v of [0,1,2]){
    if(u===v||fields[0].terms.some(t=>t.powers[v])||fields[1].terms.some(t=>t.powers[u]))continue;
    const axis=3-u-v;
    const rows=fields.map(({terms},i)=>{
      const j=i?v:u;
      const rows=Array.from({length:1+Math.max(...terms.map(t=>t.powers[j]))},():Poly=>[]);
      for(const {powers:p,coefficient:c} of terms){
        const row=rows[p[j]];
        while(row.length<=p[axis])row.push(zero);
        row[p[axis]]=coefficient(c);
      }
      return rows;
    });
    if(rows.some(r=>r.length<2)||rows.every(r=>r.length===2&&r[1].length===1))continue;
    const left=split(rows[0],charge);
    if(!left)continue;
    const right=split(rows[1],charge);
    if(!right||left.length*right.length>12)continue;
    const graphs=left.flatMap(p=>right.map(q=>{
      const w=product(p.b,q.b);
      const xyz=[[],[],[]] as Poly[];
      xyz[axis]=[zero,...w];xyz[u]=product(p.a,q.b);xyz[v]=product(q.a,p.b);
      return {xyz,w};
    }));
    return {axis,graphs,negative:false,contact:[] as Poly};
  }
}
