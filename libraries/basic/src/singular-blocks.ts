import type {Equation,GeometryValue,HomogeneousInput} from '@projective3d/contracts';
import {coefficient,complexCoordinates,encode,Ring,times,univariate as u,zero} from '@projective3d/library';
import {axes,equation,pair,polynomial,rational,type Complex,type Form,type FormArithmetic} from './singular-polynomial.ts';
import {axisLeading} from './singular-chart.ts';
import {mixedBasis} from './singular-basis.ts';
import {quadraticResidual} from './singular-expansion.ts';

type Detail=Partial<NonNullable<GeometryValue['singularity']>>&{multiplicity:number};
type BlockSolution={local:HomogeneousInput[];positiveDimensional:boolean;details?:Map<HomogeneousInput,Detail>;
  linearComponents?:HomogeneousInput[][]};
type Critical={point:HomogeneousInput;m:number;sign?:bigint};
type Block={critical:Critical[];definite:()=>bigint};
function coord(i:number,j:number,a:Complex,b:Complex):HomogeneousInput{
  const v=(k:number):Complex=>k===i?a:k===j?b:['0','0'];
  return [v(0),v(1),v(2),v(3)];
}

const one:Complex=['1','0'],origin:Complex=['0','0'];

// Recognize A (t^h + B)^n + C by the exact binomial recurrence,
// including every coefficient between occupied powers. On the torus a
// repeated root requires C=0. This avoids expanding a degree-n gcd and
// lifting the same small extension n times.
function shiftedPower(f:u.Poly){
  const degree=f.length-1;
  let h=0;
  for(let k=1;k<=degree;k++)if(f[k][0])h=gcd(h,k);
  const n=degree/h,head=f[degree];
  if(n<2||!f[degree-h][0])return;
  const shift=u.divide(f[degree-h],times(head,[BigInt(n),1n]));
  let c=head;
  for(let k=n;k>0;k--){
    c=times(c,times(shift,[BigInt(k),BigInt(n-k+1)]));
    if(k>1&&u.compare(c,f[(k-1)*h]))return;
  }
  const constant=u.difference(f[0],c);
  if(constant[0]){
    // At both ends of the real axis the sign is that of A for even
    // degree. The only further extrema are at 0 and t^h=-B.
    const noReal=degree%2===0&&head[0]*f[0][0]>0n&&
      (n%2===1||h%2===0&&shift[0]>0n||head[0]*constant[0]>0n);
    return {factor:[u.one],n,noReal};
  }
  const factor=Array<u.Poly[number]>(h+1).fill(zero);
  factor[0]=shift;factor[h]=u.one;
  return {factor,n,noReal:false};
}

function binary(terms:Equation['terms'],indices:number[],d:number):Block|undefined{
  if(indices.length===1)return {critical:[],definite:()=>coefficient(terms[0].coefficient)[0]};
  // Prefer w=1, then x=1, y=1 and z=1, as in the general chart solver.
  const [i,j]=indices[1]===3?indices:[indices[1],indices[0]];
  const p=Array<u.Poly[number]>(d+1).fill(zero);
  for(const t of terms)p[t.powers[i]]=coefficient(t.coefficient);
  const a=p.findIndex(q=>!!q[0]),b=p.findLastIndex(q=>!!q[0]);
  const critical:Critical[]=[];
  if(a>1)critical.push({point:coord(i,j,origin,one),m:a,sign:p[a][0]});
  // Strip the axes before computing the affine gcd. A binomial with
  // nonzero constant and leading coefficients has no multiple torus root.
  const f=p.slice(a,b+1);
  let definite:boolean|undefined;
  if(terms.length>2){
    const power=shiftedPower(f)??shiftedPower(f.slice().reverse());
    if(!power&&f.length>129)return;
    definite=power?.noReal;
    const repeated=power?.factor??u.common(f,f.slice(1).map((q,k)=>times(q,[BigInt(k+1),1n])));
    if(repeated.length>1){
      const {factors,roots}=u.decompose(repeated);
      const map=[[zero,u.one]],lift=u.isolatedCoordinates(factors,map);
      const ring=new Ring(['t']);
      for(const {interval:[lo,hi],multiplicity} of roots){
        const t=u.compare(lo,hi)===0n?encode(lo):lift(multiplicity,encode(lo),encode(hi))?.[0];
        if(!t)return;
        const at:Complex=[t,'0'];
        if(power){
          const negative=hi[0]<=0n;
          // t is nonzero. A straddling isolation interval needs its
          // sign resolved explicitly before classifying a real branch.
          if(lo[0]<0n&&hi[0]>0n)return;
          const odd=(a+power.n*(repeated.length-2))%2;
          critical.push({point:coord(i,j,at,one),m:power.n,sign:negative&&odd?-p[b][0]:p[b][0]});
        }else{
          const leading=axisLeading(ring,p,at);
          if(leading?.k!==multiplicity+1)return;
          critical.push({point:coord(i,j,at,one),m:leading.k,sign:leading.sign});
        }
      }
      for(const layer of factors)if(layer.nonReal){
        const points=complexCoordinates(layer,map);
        if(points.length!==layer.nonReal)return;
        for(const point of points)
          critical.push({point:coord(i,j,pair(point.coordinates[0]),one),m:power?.n??layer.multiplicity+1});
      }
    }
  }
  if(d-b>1)critical.push({point:coord(i,j,one,origin),m:d-b,sign:p[b][0]});
  return {critical,definite:()=>{
    if(d%2||a||b!==d||p[0][0]*p[b][0]<0n)return 0n;
    if(terms.length>2&&!(definite??!u.decompose(f).roots.length))return 0n;
    return p[0][0];
  }};
}

function gcd(a:number,b:number):number{return b?gcd(b,a%b):a;}

// In a sum H(x,y)+G(z,w), singular directions of either binary block
// are precisely its repeated projective roots. If both have one, every
// singular point lies on a joining line. Otherwise, at a root of order m
// the germ is analytically equivalent to +/- u^m + G. This is weighted
// homogeneous with an isolated critical point, so Euler and the regular
// sequence of partials give tau = mu = (m-1)(d-1)^dim(G).
function collect(block:Block,other:Block,d:number,plane:boolean){
  const details=new Map<HomogeneousInput,Detail>();
  const sign=other.definite();
  for(const root of block.critical){
    const {m,point}=root,mu=(m-1)*(d-1)**(plane?1:2);
    const detail:Detail={multiplicity:m,milnor:mu,tjurina:mu};
    if(plane){
      const branches=detail.branches=gcd(m,d);
      // Each pair of distinct branches of u^m+v^d has intersection
      // number (m/b)(d/b), also when each branch is ramified.
      detail.contacts=branches<2?[]:[{order:(m/branches)*(d/branches),pairs:branches*(branches-1)/2}];
      if(root.sign!==undefined)detail.realBranches=branches%2?1:root.sign*sign<0n?2:0;
      if(d>m&&branches===m)detail.contactOrder=d/m;
      detail.subtype=detail.realBranches===0?'isolated-real':branches===1?'cusp':
        detail.contactOrder===2&&m===2?'tacnode':detail.contactOrder?'tangent-branches':'multiple';
    }else if(root.sign!==undefined&&m%2===0&&root.sign*sign>0n)detail.subtype='isolated-real';
    details.set(point,detail);
  }
  return {local:[...details.keys()],positiveDimensional:false,details};
}

// A binary homogeneous equation on a projective plane is itself the
// tangent cone at its vertex. Its repeated directions give singular
// lines, so the vertex is then NOT isolated. In P^3 the vertex is a
// line and each repeated direction spans a singular plane through it.
function binaryCone(terms:Equation['terms'],active:number[],used:number[],d:number):BlockSolution|undefined{
  const block=binary(terms,used,d);
  if(!block)return;
  const vertex=active.filter(i=>!used.includes(i)).map((i):HomogeneousInput=>
    [i===0?'1':'0',i===1?'1':'0',i===2?'1':'0',i===3?'1':'0']);
  if(block.critical.length)return {local:[],positiveDimensional:true,
    linearComponents:block.critical.map(root=>[...vertex,root.point])};
  if(vertex.length===2)return {local:[],positiveDimensional:true,linearComponents:[vertex]};
  const poly=Array<u.Poly[number]>(d+1).fill(zero);
  for(const t of terms)poly[t.powers[used[0]]]=coefficient(t.coefficient);
  const a=poly.findIndex(c=>!!c[0]),b=poly.findLastIndex(c=>!!c[0]);
  let real=a+d-b;
  if(terms.length===2)real+=(b-a)%2?1:poly[a][0]*poly[b][0]<0n?2:0;
  else if(b-a<=128)real+=u.decompose(poly.slice(a,b+1)).roots.length;
  else return;
  const detail:Detail={multiplicity:d,branches:d,realBranches:real,milnor:(d-1)**2,tjurina:(d-1)**2,
    subtype:real?'multiple':'isolated-real',contacts:[{order:1,pairs:d*(d-1)/2}]};
  return {local:vertex,positiveDimensional:false,details:new Map([[vertex[0],detail]])};
}

// In a chart with a constant quadratic coefficient the affine gradient
// vanishes precisely over the repeated roots of 4AC-B², at 2Ay=-B.
// A monomial residual needs only the origin test. The leading X^d
// term and d>=4 force a unique singular point on the line at infinity.
function quadraticCurve(terms:Equation['terms'],active:number[],d:number):BlockSolution|undefined{
  if(d<4)return;
  const r=new Ring(['x','y']);
  for(const y of active)for(const x of active){
    if(x===y)continue;
    const w=active.find(i=>i!==x&&i!==y)!;
    if(!terms.some(t=>t.powers[x]===d)||!terms.some(t=>t.powers[y]===2&&t.powers[w]===d-2)||
      terms.some(({powers:p})=>p[y]>2||p[y]===2&&p[x]||p[y]===1&&(!p[x]||!p[w])))continue;
    const f=r.scalar(zero);
    for(const t of terms)r.append(f,[t.powers[x],t.powers[y]],coefficient(t.coefficient));
    const q=quadraticResidual(r,f,1);
    if(!q||q.residual.size>1)continue;
    if(!q.residual.size)return {local:[],positiveDimensional:true};
    const n=q.residual.values().next().value!.powers[0];
    const local=[coord(y,w,one,origin)];
    if(n>1)local.unshift(coord(y,w,origin,one));
    return {local,positiveDimensional:false};
  }
}

export function binaryBlocks(source:Equation,plane?:Equation):BlockSolution|undefined{
  const d=source.degree;
  if(!Number.isSafeInteger(d)||d<3||d>4096||plane&&plane.terms.length!==1)return;
  const dropped=plane?.terms[0].powers.indexOf(1);
  const active=axes.filter(i=>i!==dropped);
  const terms=source.terms.filter(t=>dropped===undefined||!t.powers[dropped]);
  if(!terms.length||terms.some(t=>t.coefficient.length>1024||!rational.test(t.coefficient)))return;
  const used=active.filter(i=>terms.some(t=>t.powers[i]));
  if(used.length===2)return binaryCone(terms,active,used,d);
  if(plane&&d>64){
    const curve=quadraticCurve(terms,active,d);
    if(curve)return curve;
  }
  for(const k of (plane?active:active.slice(1))){
    const left=plane?[k]:[active[0],k],right=active.filter(i=>!left.includes(i));
    const a=terms.filter(t=>right.every(i=>!t.powers[i])),b=terms.filter(t=>left.every(i=>!t.powers[i]));
    if(!a.length||!b.length||a.length+b.length!==terms.length)continue;
    const first=binary(a,left,d),second=binary(b,right,d);
    if(!first||!second)continue;
    const x=first.critical.length,y=second.critical.length;
    if(!x&&!y)return {local:[],positiveDimensional:false};
    if(x&&y){
      // Every point of a joining line has zero gradient in BOTH
      // summands. Distinct pairs meet each subspace at distinct ends.
      const linearComponents=x*y<=512?first.critical.flatMap(p=>second.critical.map(q=>[p.point,q.point])):undefined;
      return {local:[],positiveDimensional:true,linearComponents};
    }
    return x?collect(first,second,d,!!plane):collect(second,first,d,!!plane);
  }
}

// Structural preflight only. Diagnostics can ask for the singular locus
// before attempting a potentially much costlier multivariate factorization.
export function independentBinaryForms(e:Equation){
  if(e.terms.length>2*(e.degree+1))return false;
  return [1,2,3].some(k=>e.terms.every(({powers})=>{
    const left=powers[0]+powers[k];
    return left===0||left===e.degree;
  }));
}

// Recover a triangular coordinate Y_i = X_i + L from the X_i^(d-1)
// coefficients. The number of terms involving X_i and every descending
// coefficient ratio must agree with A (X_i + L)^d. This verifies the
// identity in linear work without expanding candidate shears.
function removeShear(f:Form,d:number,i:number,ops:FormArithmetic){
  const powers=axes.map(j=>j===i?d:0),top=f.get(powers.join());
  if(!top)return;
  const divisor=times(coefficient(top.coefficient),[BigInt(d),1n]);
  const slopes=axes.map(j=>{
    if(j===i)return zero;
    const row=powers.slice();row[i]--;row[j]++;
    const c=f.get(row.join());
    return c?u.divide(coefficient(c.coefficient),divisor):zero;
  });
  const used=axes.filter(j=>slopes[j][0]);
  if(!used.length)return;
  let required=1;
  for(let k=1;k<=used.length;k++)required=required*(d+k-1)/k;
  if(required>f.size)return;
  for(const t of f.values()){
    const n=t.powers[i];
    if(!n)continue;
    required--;
    if(n===d)continue;
    const j=t.powers.findIndex((k,h)=>h!==i&&k);
    if(j<0||!slopes[j][0])return;
    const prev=t.powers.slice();
    prev[i]++;prev[j]--;
    const parent=f.get(prev.join());
    if(!parent)return;
    const ratio=times(slopes[j],[BigInt(n+1),BigInt(t.powers[j])]);
    if(u.compare(coefficient(t.coefficient),times(coefficient(parent.coefficient),ratio)))return;
  }
  if(required)return;
  const reduced:Form=new Map([...f].filter(([,t])=>!t.powers[i]||t===top));
  // The coefficient of X_i is d A L^(d-1). Subtract its product with
  // L/d from the free terms to remove the last slice of the power.
  for(const t of f.values())if(t.powers[i]===1)for(const j of used){
    const row=t.powers.slice();row[i]=0;row[j]++;
    const factor=times(slopes[j],[-1n,BigInt(d)]);
    ops.accumulate(reduced,row,encode(times(coefficient(t.coefficient),factor)));
  }
  return {reduced,restore:(p:HomogeneousInput):HomogeneousInput=>{
    let [re,im]=pair(p[i]);
    for(const j of used){
      const c=encode(u.negate(slopes[j])),[x,y]=pair(p[j]);
      re=ops.add(re,ops.mul(c,x));im=ops.add(im,ops.mul(c,y));
    }
    const result:[...HomogeneousInput]=[...p];
    result[i]=[re,im];
    return result;
  }};
}

function restoreSolution(solved:BlockSolution,restore:(p:HomogeneousInput)=>HomogeneousInput):BlockSolution{
  if(solved.linearComponents){
    const cached=new Map<HomogeneousInput,HomogeneousInput>();
    const point=(p:HomogeneousInput)=>{
      if(!cached.has(p))cached.set(p,restore(p));
      return cached.get(p)!;
    };
    return {...solved,linearComponents:solved.linearComponents.map(span=>span.map(point))};
  }
  if(!solved.details)return solved;
  const details=new Map<HomogeneousInput,Detail>();
  for(const [p,local] of solved.details)details.set(restore(p),local);
  return {local:[...details.keys()],positiveDimensional:false,details};
}

export function shearedBlocks(source:Equation,plane:Equation|undefined,ops:FormArithmetic){
  const d=source.degree;
  if(d<4||d>4096||plane&&plane.terms.length!==1||
    source.terms.some(t=>t.coefficient.length>1024||!rational.test(t.coefficient)))return;
  let f=polynomial(source);
  if(plane){
    const dropped=plane.terms[0].powers.indexOf(1);
    f=new Map([...f].filter(([,t])=>!t.powers[dropped]));
  }
  const inverse:((p:HomogeneousInput)=>HomogeneousInput)[]=[];
  for(const i of axes){
    const change=removeShear(f,d,i,ops);
    if(!change)continue;
    inverse.unshift(change.restore);
    f=change.reduced;
    const solved=binaryBlocks(equation(f,d),plane);
    if(!solved)continue;
    return restoreSolution(solved,p=>inverse.reduce((q,back)=>back(q),p));
  }
  const mixed=mixedBasis(source,plane,ops);
  if(!mixed)return;
  const solved=binaryBlocks(mixed.equation,plane);
  return solved&&restoreSolution(solved,mixed.restore);
}
