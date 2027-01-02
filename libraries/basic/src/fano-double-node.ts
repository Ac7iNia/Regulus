import type {Equation} from '@projective3d/contracts';
import {coefficient,plus,Ring,standardBoxes,supportParameter,times,univariate as u,
  type Polynomial,type Rational as Q} from '@projective3d/library';
import type {NodePair} from './fano-node.ts';
import {axes} from './singular-polynomial.ts';
import {conjugateLines,type RayChart} from './fano-conjugate-node.ts';

const {one,zero,negate,divide,difference}=u;
const minors=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
const bound=1n<<4096n;
function checked(q:Q){
  if(q[0]<=-bound||q[0]>=bound||q[1]>=bound)throw new Error('双结点直线系数超过预算');
  return q;
}
const add=(a:u.Poly,b:u.Poly)=>u.add(a,b).map(checked);
const sub=(a:u.Poly,b:u.Poly)=>add(a,b.map(negate));
const scale=(a:u.Poly,c:Q)=>u.scale(a,c).map(checked);
const mix=(a:Q[],b:Q[],x:Q,y:Q)=>a.map((v,i)=>checked(plus(times(v,x),times(b[i],y))));

// Expand in a rational basis of the join of the two proposed nodes.
// Its quadratic coefficient must be L times xy or x²-dy². In both
// cases this verifies both gradients. Move L=0 to z=0.
function pencil(r:Ring,e:Equation,P:Q[],Q:Q[],square?:Q){
  const pivot=minors.find(([i,j])=>difference(times(P[i],Q[j]),times(P[j],Q[i]))[0]);
  if(!pivot)return;
  const [U,V]=axes.filter(i=>!pivot.includes(i)).map(i=>axes.map(j=>i===j?one:zero));
  const ring=r.fork(['x','y','z','w']);
  const forms=axes.map(i=>[P,Q,U,V].reduce<Polynomial>((s,v,j)=>
    ring.sum(s,ring.scale(ring.variable(j),v[i])),new Map()));
  let F:Polynomial=new Map();
  for(const {powers,coefficient:c} of e.terms){
    let term=ring.scalar(coefficient(c));
    for(const j of axes)for(let k=0;k<powers[j];k++)term=ring.mul(term,forms[j]);
    F=ring.sum(F,term);
  }
  const power=square?'2,0':'1,1';
  const a=F.get(power+',1,0')?.value??zero,b=F.get(power+',0,1')?.value??zero;
  if(!a[0]&&!b[0])return;
  if(square&&(!square[0]||plus(F.get('0,2,1,0')?.value??zero,times(a,square))[0]||
    plus(F.get('0,2,0,1')?.value??zero,times(b,square))[0]))return;
  const z=a[0]?[divide(one,a),negate(divide(b,a))]:[zero,one];
  const w=a[0]?[zero,one]:[divide(one,b),zero];
  const Z=mix(U,V,z[0],w[0]),W=mix(U,V,z[1],w[1]);
  const rows:u.Poly[]=[[],[],[]];
  for(const {powers:[i,j,k,l],value} of F.values()){
    if(i+j>=2){
      if(i+j!==2||(square?i===1:i!==1))return;
      continue;
    }
    let p=[value];
    for(let h=0;h<k+l;h++)p=u.product(p,h<k?z:w);
    rows[i?0:j?1:2]=add(rows[i?0:j?1:2],p);
  }
  const [B,C,D]=square?[scale(rows[0],[1n,2n]),scale(rows[1],divide([-1n,2n],square)),rows[2]]:rows;
  // Split: F=xyz+xB+yC+D. Nonsplit: F=z(x²-dy²)+2xB-2dyC+D.
  // In either case the leading coefficient of the quartic is nonzero
  // iff both tangent cones are nonsingular.
  const delta=sub(square?sub(u.product(B,B),scale(u.product(C,C),square)):u.product(B,C),D);
  if(delta.length!==5)return;
  const f=scale(delta,divide(one,delta[4]));
  const data=u.decompose(f);
  if(data.factors.length!==1||data.factors[0].multiplicity!==1)return;
  // Outside PQ, z=0 has a nonzero x or y derivative. In z=1 the
  // translated binary quadratic equals delta, so no singularity
  // occurs at its simple roots. On PQ the z derivative gives exactly
  // the two nodes.
  return {Z,W,B,C,D,f,real:data.roots.length};
}

// With f=t⁴+a3*t³+... choose the first monic quadratic t²-s*t+p.
// A square-free quartic has exactly six such choices, including the
// complementary ones. The constant and linear coefficients of the
// product determine the quotient; verify the full degree-six support.
function quadratics(r:Ring,[a0,a1,a2,a3]:u.Poly){
  const p=r.variable(0),s=r.variable(1),b=r.sum(s,r.scalar(a3));
  const h=r.sum(r.sub(r.scalar(a2),p),r.mul(s,b));
  const basis=r.basis([r.sub(r.mul(p,h),r.scalar(a0)),r.sub(r.sub(r.mul(p,b),r.mul(s,h)),r.scalar(a1))]);
  const {rank,degree}=standardBoxes(r,basis);
  if(rank!==0||degree!==6n)return;
  const {f,coords:[v,t]}=supportParameter(r,basis,6);
  if(f.length!==7)return;
  const c=add(t,[a3]),d=add(sub([a2],v),u.divRem(u.product(t,c),f).r);
  return {f,v,t,c,d};
}

// Every line meeting PQ belongs to a pencil plane. At z=0 the
// residual conic is PQ and one line. In z=1 only the four roots of
// delta give lines, one through each node. Every line missing PQ is
// a graph over (z,w), hence gives exactly one of the six factorizations.
// The caller creates a fresh NodePair for each equation. Its frame
// comes from independentFrame in projectedCubicConfiguration, before
// the nodes are populated. This internal chart is never deserialized.
export function doubleNodeLines(r:Ring,e:Equation,{nodes,frame,square}:NodePair){
  if(nodes.length!==2||!frame)return;
  const [P,Q]=nodes,chart=pencil(r,e,P,Q,square);
  if(!chart)return;
  const {Z,W,B,C,D,f,real}=chart;
  const groups:{f:u.Poly;maps:u.Poly[];multiplicity:number;real:number;ray?:RayChart}[]=[];
  const vec=(v:Q[])=>v.map(q=>u.trim([q]));
  const point=(v:Q[],x:u.Poly,y:u.Poly)=>v.map((q,i)=>add([q],add(scale(x,P[i]),scale(y,Q[i]))));
  function line(g:u.Poly,A:u.Poly[],H:u.Poly[],multiplicity:number,count:number,ray?:RayChart){
    function mul(a:u.Poly,b:u.Poly){
      r.spend(1+a.length*b.length);
      return u.divRem(u.product(a,b),g).r.map(checked);
    }
    // Verify the four coefficients by exact evaluations at 0, infinity,
    // 1 and -1 simultaneously for every root of g in the original frame.
    for(const X of [A,H,A.map((x,i)=>add(x,H[i])),A.map((x,i)=>sub(x,H[i]))]){
      let value:u.Poly=[];
      for(const term of e.terms){
        let p=[coefficient(term.coefficient)];
        for(const j of axes)for(let i=0;i<term.powers[j];i++)p=mul(p,X[j]);
        value=add(value,p);
      }
      if(value.length)throw new Error('双结点直线回代原方程失败');
    }
    const world=(X:u.Poly[])=>frame!.map(row=>row.reduce<u.Poly>((s,q,i)=>add(s,scale(X[i],q)),[]));
    const a=world(A),b=world(H);
    const maps=minors.map(([i,j])=>sub(mul(a[i],b[j]),mul(a[j],b[i])));
    if(maps.reduce((d,x)=>u.common(d,x),g).length!==1)throw new Error('双结点直线端点未通过独立性核验');
    groups.push({f:g,maps,multiplicity,real:count,...ray&&{ray}});
  }
  // At a line through a node the differential of the four restriction
  // equations vanishes when evaluated at the node. Two distinct nodes
  // impose independent conditions on binary cubics. After eliminating
  // linear parts, e>=2 variables and e relations of order >=2 remain
  // at PQ, giving length >=4 (for e=2 at least one quadratic survives).
  // The eight other node lines have length >=2. These lower bounds
  // plus seven simple supports exhaust c4(Sym³ S*)=27.
  line([zero,one],vec(P),vec(Q),4,1);
  if(square){
    if(conjugateLines(r,{...chart,P,Q,square},line))return groups;
    return;
  }
  const away=quadratics(r,f);
  if(!away)return;
  line([zero,one],vec(mix(P,Q,C[2],negate(B[2]))),vec(mix(W,P,B[2],negate(D[3]??zero))),1,1);
  const ray=(v:Q[],p:u.Poly)=>Z.map((q,i)=>sub([q,W[i]],scale(p,v[i])));
  line(f,vec(P),ray(Q,B),2,real);
  line(f,vec(Q),ray(P,C),2,real);
  const {f:g,v,t,c,d}=away;
  const X=point(Z,sub(scale(v,C[2]),[C[0]]),sub(scale(d,B[2]),[B[0]]));
  const Y=point(W,sub(scale(t,negate(C[2])),[C[1]]),sub(scale(c,B[2]),[B[1]]));
  // A real quadratic selects two real roots or a conjugate pair.
  line(g,X,Y,1,real*(real-1)/2+(4-real)/2);
  return groups;
}
