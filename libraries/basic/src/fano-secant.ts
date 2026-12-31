import type {Equation,ExactComplexInput as Z,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {coefficient,univariate as poly} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';
import {Linear,zero} from './projective/dynamics-linear.ts';
import {phaseRoots} from './fano-diagonal.ts';
import type {SurfaceLine} from './classic-lines.ts';

type Point=readonly [Z,Z];
const neg=(p:poly.Poly)=>p.map(poly.negate);

// Five simple roots of the homogeneous discriminant, all representable
// over a common small field. A general unsplit quintic is left to the
// chart solver; independently isolated roots may need an enormous field.
function pencilRoots(kernel:KernelPort,discriminant:poly.Poly){
  const f=discriminant.slice(),points:Point[]=[];
  if(f.length<5)return;
  if(f.length===5)points.push(['0','1']);
  if(!f[0][0]){points.push(['1','0']);f.shift();}
  if(!f[0][0])return;
  if(f.slice(1,-1).every(q=>!q[0])){
    const lift=phaseRoots(kernel,f.length-1);
    for(const z of lift(poly.negate(poly.divide(f[0],f.at(-1)!))))points.push(['1',z]);
  }else{
    for(const z of poly.rationalRoots(f))points.push(['1',poly.encode(z)]);
  }
  if(points.length===5)return points;
}

// Find two skew coordinate lines L and M. In the pencil through L put
// (x_k,x_l)=h(u,v). M belongs to the surface as well, so the residual
// conic is a s²+b st+c t²+h(d s+e t), s=x_i,t=x_j. Its singular fibres
// are the zeros of bde-ae²-cd². Keep the full quintic, including infinity.
export function secantCubicLines(kernel:KernelPort,f:Equation){
  if(f.degree!==3)return;
  const o=new Linear(kernel),mul=(x:Z,y:Z)=>o.dot([x],[y]),minus=(x:Z)=>mul('-1',x);
  for(const j of [1,2,3]){
    const [k,l]=axes.filter(i=>i&&i!==j);
    if(f.terms.some(({powers:p})=>!p[0]&&!p[j]||!p[k]&&!p[l]))continue;
    const a:poly.Poly=[],b:poly.Poly=[],c:poly.Poly=[],d:poly.Poly=[],e:poly.Poly=[];
    for(const {powers:p,coefficient:value} of f.terms){
      const row=p[0]===2?a:p[j]===2?c:p[0]&&p[j]?b:p[0]?d:e;
      while(row.length<=p[l])row.push(poly.zero);
      row[p[l]]=coefficient(value);
    }
    const product=poly.product;
    const det=poly.add(product(b,product(d,e)),neg(poly.add(product(a,product(e,e)),product(c,product(d,d)))));
    if(!det.length)throw new Error('平面束内的剩余二次截线恒退化, 曲面含正维直线族');
    const roots=pencilRoots(kernel,det);
    if(!roots)continue;
    const point=(s:Z,t:Z,u:Z,v:Z):H=>{
      const row:[Z,Z,Z,Z]=[s,'0','0','0'];
      row[j]=t;row[k]=u;row[l]=v;
      return row;
    };
    const lines:SurfaceLine[]=[{u:point('1','0','0','0'),v:point('0','1','0','0')}];
    const choices=roots.map(([u,v])=>{
      const square=[mul(u,u),mul(u,v),mul(v,v)];
      const evalAt=(row:poly.Poly,basis:Z[])=>o.dot(basis,basis.map((_,i)=>poly.encode(row[i]??poly.zero)));
      const [A,B,C]=[a,b,c].map(row=>evalAt(row,[u,v]));
      const [D,E]=[d,e].map(row=>evalAt(row,square));
      if(zero(D)&&zero(E))throw new Error('二次截线在准线上退化, 不能认证单直线');
      // (D s+E t)(alpha s+beta t+h). The point on M avoids any
      // quadratic extension when splitting over the discriminant root.
      const alpha=zero(D)?o.div(B,E):o.div(A,D);
      const beta=zero(E)?o.div(B,D):o.div(C,E);
      function factor(x:Z,y:Z,z:Z){
        const s=zero(x)?'0':o.div(minus(z),x),t=zero(x)?o.div(minus(z),y):'0';
        lines.push({u:point(minus(y),x,'0','0'),v:point(s,t,u,v)});
        return {row:[mul(x,u),mul(x,v),mul(y,u),mul(y,v)],rhs:[minus(z)]};
      }
      return [factor(D,E,'0'),factor(alpha,beta,'1')];
    });
    // Every line skew to L is a graph (s,t) = X (u,v). Its intersection
    // with each of the first four singular fibres chooses one factor.
    // Four independent equations give at most one graph per choice.
    // The caller certifies all 27 distinct lines on the original cubic.
    for(let mask=0;mask<16;mask++){
      const sel=choices.slice(0,4).map((pair,i)=>pair[(mask>>i)&1]);
      const rows=sel.map(s=>s.row);
      if(o.rank(rows)!==4)throw new Error('四个二次截线条件未能唯一确定剩余直线');
      const [x,y,z,w]=o.solve(rows,sel.map(s=>s.rhs)).flat();
      lines.push({u:point(x,z,'1','0'),v:point(y,w,'0','1')});
    }
    return lines;
  }
}
