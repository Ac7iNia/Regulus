import type {Equation} from '@projective3d/contracts';
import {boxRadius} from './affine-trace.ts';
import {substitute} from './equations.ts';
import {fiberPartition} from './fiber-curve.ts';
import {coefficient,fraction,plus,times,type Rational as Q} from './polynomial.ts';
import {signAtRoot} from './research-finite.ts';
import {squareFree} from './research-interval.ts';
import {add,common,compare,difference,divide,midpoint,negate,one,product,scale,trim,valueAt,zero,type Poly} from './roots.ts';
import {rationalSections} from './rational-section.ts';
import {squareRoot} from './section-elimination.ts';

type Point=[number,number,number];
type Event={lo:Q;hi:Q;t:Q};
type Vertex={point:Point;id?:number};
const half:Q=[1n,2n];
const abs=(q:Q)=>q[0]<0n?negate(q):q;
const derivative=(q:Poly)=>q.slice(1).map((x,i)=>times(x,[BigInt(i+1),1n]));

// Reconstruct from the leading coefficient, then verify ALL coefficients.
// A negative square gives isolated real contacts, never a pair of arcs.
function signedSquare(p:Poly){
  if(!p.length)return {root:[],negative:false};
  const d=(p.length-1)/2;
  if(!Number.isInteger(d))return;
  const negative=p.at(-1)![0]<0n;
  const target=negative?p.map(negate):p;
  const lead=squareRoot(target.at(-1)!);
  if(!lead)return;
  const q:Poly=Array(d+1).fill(zero);
  q[d]=lead;
  for(let k=d-1;k>=0;k--){
    const residue=difference(target[k+d],product(q,q)[k+d]??zero);
    q[k]=divide(residue,plus(lead,lead));
    if(q[k].some(n=>n.toString(2).length>512))return;
  }
  if(add(target,product(q,q).map(negate)).length)return;
  return {root:q,negative};
}

// Eliminate a plane coordinate and seek a constant-leading quadratic
// in s. Values at 0, 1 and -1 recover the coefficients only after the
// degree bound has been checked term by term. Keep t as a world axis.
function sections(fields:Equation[],charge:()=>void){
  const [plane,other]=fields[0].degree===1?fields:[fields[1],fields[0]];
  if(plane.degree!==1||other.degree<2||other.degree>12||other.terms.length>24)return;
  const normal=[zero,zero,zero,zero];
  for(const term of plane.terms)normal[term.powers.indexOf(1)]=coefficient(term.coefficient);
  for(const k of [0,1,2])if(normal[k][0])for(const s of [0,1,2])if(s!==k){
    const t=3-k-s,weight=divide(negate(normal[s]),normal[k]);
    const degree=Math.max(...other.terms.map(({powers:p})=>p[s]+(weight[0]?p[k]:0)));
    if(degree!==2&&!(degree===1&&weight[0]&&other.degree>=4))continue;
    charge();
    const base=trim([normal[3],normal[t]].map(x=>divide(negate(x),normal[k])));
    const point=(y:Poly)=>{
      const p:Poly[]=[[],[],[],[one]];
      p[t]=[zero,one];p[s]=y;p[k]=add(base,scale(y,weight));
      return p;
    };
    const c=substitute(other,point([])),u=substitute(other,point([one])),v=substitute(other,point([negate(one)]));
    const b=scale(add(u,v.map(negate)),half),a=add(scale(add(u,v),half),c.map(negate));
    if(!a.length&&b.length===1){
      const graph=point(scale(c,divide(negate(one),b[0]))).slice(0,3);
      if(graph[s].length>3&&graph[k].length>3)return {axis:t,graphs:[graph],contact:[],negative:false};
    }
    if(a.length!==1)continue;
    const square=signedSquare(add(product(b,b),scale(c,times([-4n,1n],a[0]))));
    if(!square)continue;
    const factor=divide(half,a[0]);
    const graph=(root:Poly)=>point(scale(add(root,b.map(negate)),factor)).slice(0,3);
    const {root,negative}=square;
    const graphs=negative||!root.length?[graph([])]:[graph(root),graph(root.map(negate))];
    return {axis:t,graphs,contact:root,negative};
  }
}

// Rational interval Horner encloses the entire derivative on [l,h],
// including any intermediate turning points or stationary inflections.
function range(p:Poly,l:Q,h:Q){
  let a=zero,b=zero;
  for(let i=p.length-1;i>=0;i--){
    const al=times(a,a[0]<0n?h:l),bl=times(b,b[0]<0n?h:l);
    const ah=times(a,a[0]<0n?l:h),bh=times(b,b[0]<0n?l:h);
    a=plus(compare(al,bl)<0n?al:bl,p[i]);
    b=plus(compare(ah,bh)>0n?ah:bh,p[i]);
  }
  return [a,b];
}
function maximum(p:Poly,l:Q,h:Q){
  const [a,b]=range(p,l,h);
  return compare(abs(a),abs(b))>0n?abs(a):abs(b);
}
function lower(p:Poly,l:Q,h:Q){
  const [a,b]=range(p,l,h);
  return a[0]>0n?a:b[0]<0n?negate(b):zero;
}
// Differentiate an entire chart without approximating the denominator.
// After k derivatives the numerator is paired with W^(k+1).
function derivativeRow(p:Poly,w:Poly,k:number){
  return add(product(derivative(p),w),scale(product(p,derivative(w)),[-BigInt(k),1n]));
}

// Keep interior samples dyadic without propagating the two algebraic
// endpoint isolators into every subsequent rational calculation.
function between(l:Q,h:Q){
  const [x,y]=midpoint(l,h),w=difference(h,l);
  let d=1n;
  while(w[0]*d<8n*w[1]){
    if(d>=1n<<60n||w[0]<=0n)throw new Error('截线参数间距超出预算');
    d*=2n;
  }
  return fraction((x*d+(x<0n?-y:y)/2n)/y,d);
}

export function regularSection(fields:Equation[],radius:number,n:number,charge:(axis?:number,lo?:Q,hi?:Q)=>void){
  const polynomial=sections(fields,charge);
  const profile=polynomial?{...polynomial,graphs:polynomial.graphs.map(xyz=>({xyz,w:[one]}))}:
    rationalSections(fields,charge);
  if(!profile)return;
  const {axis,graphs,contact,negative}=profile;
  const r=boxRadius(radius);
  if(r[1]&(r[1]-1n)||!Number.isSafeInteger(Number(r[0])))return;
  const faces=graphs.map(({xyz,w})=>xyz.flatMap(p=>[add(p,scale(w,negate(r))),add(p.map(negate),scale(w,negate(r)))]));
  const meetings=graphs.map(({xyz,w},i)=>graphs.slice(0,i).map(g=>{
    charge();
    let meet:Poly=[];
    for(const k of [0,1,2])if(k!==axis){
      const diff=add(product(xyz[k],g.w),product(g.xyz[k],w).map(negate));
      meet=common(meet,diff);
    }
    if(!meet.length)throw new Error('截线支撑重复');
    return meet;
  }));
  for(const constraints of faces)for(const _ of constraints)charge();
  const cuts=fiberPartition([contact,...faces.flat(),...meetings.flat(),...graphs.map(g=>g.w)],r,64);
  const records=new Set<Vertex>(),vertices:number[]=[],indices:number[]=[],roots:number[]=[];
  const tolerance:Q=[1n,48n*BigInt(Math.ceil(n))**2n];
  const lattice=1n<<BigInt(Math.min(49,50-Math.ceil(Math.log2(radius))));
  if(!lattice||lattice%r[1])return;
  function evaluate({xyz,w}:typeof graphs[number],event:Event){
    // Endpoints are dyadic display values. Include both quantization
    // and isolating interval widths in the interpolation error budget.
    const p:Point=[0,0,0];
    const den=valueAt(w,event.t),min=lower(w,event.lo,event.hi);
    if(!min[0])throw new Error('截线端点分母未分离');
    for(const [i,q] of xyz.entries()){
      const [x,y]=divide(valueAt(q,event.t),den);
      const m=(x*lattice+(x<0n?-y:y)/2n)/y;
      if(!Number.isSafeInteger(Number(m)))throw new Error('截线坐标超限');
      const spread=event.lo===event.hi?zero:times(difference(event.hi,event.lo),
        divide(maximum(derivativeRow(q,w,1),event.lo,event.hi),times(min,min)));
      if(compare(plus(spread,[1n,lattice]),times(tolerance,[1n,12n]))>0n)throw new Error('端点隔离精度不足');
      p[i]=Number(m)/Number(lattice);
      if(Math.abs(p[i])>radius)throw new Error('截线超过裁剪范围');
    }
    return p;
  }
  const ends=cuts.map(cut=>{
    charge();
    const entries:(Vertex|undefined)[]=[];
    const f=squareFree(cut.source);
    for(const [i,g] of graphs.entries()){
      const den=signAtRoot(f,[cut.lo,cut.hi],g.w);
      const signs=faces[i].map(p=>signAtRoot(f,[cut.lo,cut.hi],p)*den);
      if(!den||negative&&!cut.zeros.has(contact)||signs.some(x=>x>0n)){
        entries.push(undefined);continue;
      }
      const shared=meetings[i].findIndex((p,j)=>entries[j]&&cut.zeros.has(p));
      const item=entries[shared]??{point:evaluate(g,cut)};
      for(const [j,x] of signs.entries())if(!x)item.point[j>>1]=j%2?-radius:radius;
      entries.push(item);records.add(item);
    }
    return entries;
  });
  const seen=new Set<string>();
  const unique=(v:Vertex)=>{
    const key=v.point.join();
    if(seen.has(key))throw new Error('不同截线点超出显示分辨率');
    seen.add(key);
  };
  const vertex=(v:Vertex)=>{
    if(v.id===undefined){unique(v);v.id=vertices.length/3;vertices.push(...v.point);}
    return v.id;
  };
  let depth=0;
  // The same parameter knots on all active graphs preserve transverse
  // order. Independently approximating two almost touching branches can
  // otherwise create a spurious crossing despite small chord errors.
  const curvature=graphs.map(g=>g.xyz.map(p=>derivativeRow(derivativeRow(p,g.w,1),g.w,2)));
  type Arc={i:number;a:Vertex;b:Vertex};
  function link(l:Event,h:Event,arcs:Arc[],d:number){
    depth=Math.max(depth,d);
    const width=difference(h.hi,l.lo);
    let ready=true;
    for(const {i,a,b} of arcs){
      charge(axis,l.lo,h.hi);
      if(d>32||!(a.point[axis]<b.point[axis]))throw new Error('截线端点未分离');
      const min=lower(graphs[i].w,l.lo,h.hi);
      const bound=curvature[i].reduce((s,p)=>plus(s,maximum(p,l.lo,h.hi)),zero);
      // Linear interpolation remainder <= ||p''||_1 * width²/8.
      // Reserve half the target for the two rounded endpoint values.
      if(!min[0]||!d&&arcs.length>1&&bound[0]||
        compare(times(times(width,width),bound),times(times([4n,1n],tolerance),times(min,times(min,min))))>0n)ready=false;
    }
    if(ready){
      for(const {a,b} of arcs)indices.push(vertex(a),vertex(b));
      return;
    }
    const t=between(l.hi,h.lo),m={lo:t,hi:t,t};
    const left:Arc[]=[],right:Arc[]=[];
    for(const {i,a,b} of arcs){
      const v={point:evaluate(graphs[i],m)};
      left.push({i,a,b:v});right.push({i,a:v,b});
    }
    link(l,m,left,d+1);link(m,h,right,d+1);
  }
  if(!negative)for(let k=1;k<cuts.length;k++){
    const l=cuts[k-1],h=cuts[k];
    if(compare(l.hi,h.lo)>=0n)throw new Error('截线裁剪根未分离');
    const t=midpoint(l.hi,h.lo),arcs:Arc[]=[];
    for(const [i,g] of graphs.entries()){
      const sign=valueAt(g.w,t)[0];
      if(faces[i].some(p=>valueAt(p,t)[0]*sign>0n))continue;
      const a=ends[k-1][i],b=ends[k][i];
      if(!a||!b)throw new Error('截线端点缺失');
      roots.push(vertex(a),vertex(b));
      arcs.push({i,a,b});
    }
    if(arcs.length)link(l,h,arcs,0);
  }
  const isolated:Point[]=[];
  for(const v of records)if(v.id===undefined){unique(v);isolated.push(v.point);}
  return {axis,vertices,indices,isolated,roots,depth,events:cuts.length,branches:negative?0:graphs.length};
}
