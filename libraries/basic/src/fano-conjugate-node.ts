import {mathLimits,type ExactComplexInput} from '@projective3d/contracts';
import {plus,Ring,standardBoxes,supportParameter,times,univariate as u,type Rational as Q} from '@projective3d/library';

type Chart={P:Q[];Q:Q[];Z:Q[];W:Q[];square:Q;B:u.Poly;C:u.Poly;D:u.Poly;f:u.Poly;real:number};
export type RayChart={f:u.Poly;t:u.Poly;alpha:u.Poly;d:Q;real:number};
type Line=(g:u.Poly,A:u.Poly[],H:u.Poly[],multiplicity:number,real:number,ray?:RayChart)=>void;
const {zero,one,negate,add,scale,divide}=u;
const half:Q=[1n,2n];
const sub=(a:u.Poly,b:u.Poly)=>add(a,b.map(negate));
const at=(p:u.Poly,i:number)=>p[i]??zero;

// Complete the square in z=1, with t=w/z:
// (x+B)^2-d(y+C)^2=delta. The two nodes have x/y=+/-sqrt(d).
// No extension is needed to describe the pairs of linear factors.
export function conjugateLines(r:Ring,{P,Q,Z,W,square:d,B,C,D,f,real}:Chart,line:Line){
  const point=(z:Q[],x:u.Poly,y:u.Poly)=>z.map((q,i)=>add([q],add(scale(x,P[i]),scale(y,Q[i]))));
  const origin=P.map(()=>zero),b=at(B,2),c=at(C,2),dc=times(d,c);
  const leading=u.difference(times(b,b),times(c,dc));
  if(!leading[0])return;
  // At z=0 the residual line has equation 2bx-2dcy+D_3*w=0.
  const k=divide(negate(times(half,at(D,3))),leading);
  line([zero,one],point(origin,[dc],[b]),point(W,[times(k,b)],[times(k,c)]),1,1);

  // Eight lines through the nodes. Each joins its node to the
  // centre of the singular residual conic in the corresponding plane.
  const s=r.variable(0),p=r.variable(1);
  const quartic=f.reduceRight((v,a)=>r.sum(r.mul(v,s),r.scalar(a)),r.scalar(zero));
  const rays=r.basis([quartic,r.sub(r.mul(p,p),r.scalar(d))]);
  const size=standardBoxes(r,rays);
  if(size.rank!==0||size.degree!==8n)return;
  const {f:g,coords:[t,alpha]}=supportParameter(r,rays,8);
  if(g.length!==9)return;
  const mul=(x:u.Poly,y:u.Poly,mod:u.Poly)=>{
    r.spend(1+x.length*y.length);
    return u.divRem(u.product(x,y),mod).r;
  };
  const lift=(a:u.Poly)=>a.reduceRight<u.Poly>((v,x)=>add(mul(v,t,g),[x]),[]);
  const centre=point(Z,lift(B).map(negate),lift(C).map(negate));
  line(g,point(origin,alpha,[one]),centre.map((x,i)=>add(x,scale(t,W[i]))),2,d[0]>0n?2*real:0,
    {f,t,alpha,d,real});

  // A line disjoint from PQ has x,y linear in t. Choose a monic
  // quadratic factor t²+(m+sqrt(d)s)t+n+sqrt(d)p of f. Its complement
  // has the opposite signs. Equating coefficients solves for m,n and
  // leaves two equations over Q for the six ordered decompositions.
  const m=times(half,f[3]),a=u.difference(f[2],times(m,m));
  const n=r.scale(r.sum(r.scalar(a),r.scale(r.mul(s,s),d)),half);
  const basis=r.basis([
    r.sub(r.sub(r.mul(n,n),r.scale(r.mul(p,p),d)),r.scalar(f[0])),
    r.sub(r.sub(r.scale(n,m),r.scale(r.mul(s,p),d)),r.scalar(times(half,f[1])))
  ]);
  const support=standardBoxes(r,basis);
  if(support.rank!==0||support.degree!==6n)return;
  const {f:h,coords:[S,T]}=supportParameter(r,basis,6);
  if(h.length!==7)return;
  const N=scale(add([a],scale(mul(S,S,h),d)),half);
  const endpoint=(z:Q[],i:number,A:u.Poly,E:u.Poly)=>point(z,
    sub(add(scale(A,b),scale(E,dc)),[at(B,i)]),
    sub(add(scale(A,c),scale(E,b)),[at(C,i)]));
  // For d<0 conjugation exchanges the two factors. A fixed line
  // requires choosing one root in each conjugate pair and no real root.
  const count=d[0]<0n?(real?0:4):real*(real-1)/2+(4-real)/2;
  line(h,endpoint(Z,0,N,T),endpoint(W,1,[m],S),1,count);
  return true;
}

const term=(x:string,c:string)=>c==='0'?'0':c==='1'?x:'('+c+')*('+x+')';
const sum=(a:string,b:string)=>a==='0'?b:b==='0'?a:'('+a+')+('+b+')';
const signed=(x:string,sign:number)=>x==='0'||sign>0?x:'-('+x+')';
function encode(data:ReturnType<typeof u.decompose>,interval:u.Interval,rows:u.Poly[]){
  const [a,b]=interval;
  if(!u.compare(a,b))return rows.map(p=>u.encode(u.valueAt(p,a)));
  const values=u.isolatedCoordinates(data.factors,rows)(1,u.encode(a),u.encode(b));
  return values?.map(x=>x.replace(/^alg\(/,'alg(extended;'));
}

// Exchanging the two factors negates both unknowns s,p. When the
// separating polynomial is even, work with its cubic in U=T². This
// avoids the much larger field of arbitrary unordered sextic pairs.
export function evenGraphLines(r:Ring,g:u.Poly,maps:u.Poly[],count:number){
  if(g.length!==7||g.some(([a],i)=>i%2&&a)||u.compare(g[6],one))return;
  r.spend(4**3+maps.length*g.length);
  const q=g.filter((_,i)=>!(i%2)),[c,b,a]=q,data=u.decompose(q);
  if(!c[0]||data.factors.length!==1||data.factors[0].multiplicity!==1)return;
  const result:{plucker:ExactComplexInput[];multiplicity:number}[]=[];
  const parts=maps.map(p=>[0,1].map(k=>u.trim(p.filter((_,i)=>i%2===k))));
  for(const {interval} of data.roots){
    if(u.selectedSign(q,interval,[zero,one])>=0n)continue;
    const values=encode(data,interval,[[zero,negate(one)],...parts.flat()]);
    if(!values)return;
    for(const sign of [-1,1]){
      const y=signed('sqrt('+values[0]+')',sign);
      result.push({multiplicity:1,plucker:maps.map((_,i)=>[values[1+2*i],term(y,values[2+2*i])])});
    }
  }
  if(data.roots.length===1){
    // For the nonreal U and conjugate V, z=sqrt(UV)>0 is the unique
    // positive root of the polynomial of pair products evaluated at z².
    // Write T=x+iy. Then x²=(z+s)/2, y²=(z-s)/2, s=Re(U).
    const f=[negate(times(c,c)),zero,times(a,c),zero,negate(b),zero,one];
    r.spend(f.length**3*4);
    const support=u.decompose(f);
    const root=support.roots.find(({interval})=>u.selectedSign(f,interval,[zero,one])>0n);
    if(!root||support.roots.length!==2||support.factors.length!==1||support.factors[0].multiplicity!==1)return;
    const z=[zero,one],n=[zero,zero,one];
    const s=scale([zero,zero,negate(b),zero,one],divide(half,c));
    const xx=scale(add(z,s),half),yy=scale(sub(z,s),half);
    if([xx,yy].some(v=>u.selectedSign(f,root.interval,v)<=0n))return;
    const mul=(x:u.Poly,y:u.Poly)=>{
      r.spend(1+x.length*y.length);
      return u.divRem(u.product(x,y),f).r;
    };
    // U=s+2ixy, U²=2sU-n. Reduce E(U)+T O(U) to
    // A+xB+i y(C+xD) in the single selected real embedding.
    const twice=plus(one,one),square=sub(scale(mul(s,s),twice),n);
    const reduce=(p:u.Poly)=>[add([at(p,0)],add(scale(s,at(p,1)),scale(square,at(p,2)))),
      add([at(p,1)],scale(s,times(twice,at(p,2))))];
    const rows=parts.flatMap(([e,o])=>{
      const [A,D]=reduce(e),[B,C]=reduce(o);
      return [A,sub(B,mul(scale(yy,twice),C)),add(B,mul(scale(xx,twice),C)),scale(D,twice)];
    });
    const values=encode(support,root.interval,[xx,yy,...rows]);
    if(!values)return;
    for(const sx of [-1,1])for(const sy of [-1,1]){
      const x=signed('sqrt('+values[0]+')',sx),y=signed('sqrt('+values[1]+')',sy);
      result.push({multiplicity:1,plucker:maps.map((_,i)=>{
        const [A,B,C,D]=values.slice(2+4*i,6+4*i);
        return [sum(A,term(x,B)),term(y,sum(C,term(x,D)))];
      })});
    }
  }
  if(result.length===count&&result.every(row=>row.plucker.flat().every(s=>s.length<=mathLimits.scalar)))return result;
}
