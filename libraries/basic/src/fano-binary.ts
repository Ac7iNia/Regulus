import type {Equation,ExactComplexInput as Z,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {coefficient,complexCoordinates,Ring,univariate as poly} from '@projective3d/library';
import {axes,FormArithmetic,pair,polynomial} from './singular-polynomial.ts';
import {col,diagonal,Linear,tr,zero,type Mat,type Row} from './projective/dynamics-linear.ts';
import {frameMatrix,type SurfaceLine} from './classic-lines.ts';
import {modelImage} from './classic-cubics.ts';
import {phaseRoots} from './fano-diagonal.ts';
import {cubicGraphs} from './fano-binary-cubic.ts';
import {pairedCubics} from './fano-paired.ts';

type Point=readonly [Z,Z];

function roots(kernel:KernelPort,terms:Equation['terms'],d:number,j:number){
  const p:poly.Poly=Array(d+1).fill(poly.zero);
  for(const t of terms)p[t.powers[j]]=coefficient(t.coefficient);
  poly.trim(p);
  if(p.length<d||!p[0][0]&&!p[1][0])return;
  const points:Point[]=[];
  if(p.length===d)points.push(['0','1']);
  if(!p[0][0]){points.push(['1','0']);p.shift();}
  // Handle binomials in one real field, including all conjugate phases.
  if(p.slice(1,-1).every(q=>!q[0])){
    const values=phaseRoots(kernel,p.length-1)(poly.negate(poly.divide(p[0],p.at(-1)!)));
    for(const v of values)points.push(['1',v]);
    return points;
  }
  const {factors,roots:reals}=poly.decompose(p);
  if(factors.some(f=>f.multiplicity!==1))return;
  const lift=poly.isolatedCoordinates(factors,[[poly.zero,poly.one]]);
  for(const {interval:[a,b]} of reals){
    const value=poly.compare(a,b)?lift(1,poly.encode(a),poly.encode(b))?.[0]:poly.encode(a);
    if(!value)throw new Error('二元型根超出精确编码预算');
    points.push(['1',value]);
  }
  for(const f of factors)if(f.nonReal)
    for(const root of complexCoordinates(f,[]))points.push(['1',root.parameter]);
  if(points.length!==d)throw new Error('二元型复根计数未通过核验');
  return points;
}

// The columns represent the first two points. Their sum represents the third.
function frame(o:Linear,a:Point,b:Point,c:Point){
  const basis=tr([a,b]);
  return o.mul(basis,diagonal(o.solve(basis,col(c)).flat()));
}

// For F=A(x_i,x_j)+B(x_k,x_l) with both root sets simple, projections of
// a line either have ranks (1,1), giving a pair of roots, or (2,2), giving
// the graph of a projectivity of the root sets. A rank-one projection
// against a rank-two projection would force one form to be a pure power.
// The surface is smooth and every line is simple (normal degree 2-d < 0).
export function separatedLines(kernel:KernelPort,e:Equation,blocks?:Mat){
  const d=e.degree,i=0;
  for(const j of [1,2,3]){
    const [k,l]=axes.filter(t=>t&&t!==j);
    const a=e.terms.filter(t=>!t.powers[k]&&!t.powers[l]);
    const b=e.terms.filter(t=>!t.powers[i]&&!t.powers[j]);
    if(a.length+b.length!==e.terms.length)continue;
    const work=new Ring(['t']);
    work.spend(d*(d-1)*(d-2)*(d+1)*16);
    if(d===3&&!blocks){
      const lines=cubicGraphs(kernel,e,i,j,k,l)??cubicGraphs(kernel,e,k,l,i,j);
      if(lines)return lines;
    }
    const left=roots(kernel,a,d,j),right=roots(kernel,b,d,l);
    if(!left||!right)return;
    function point(x:Row,y:Row):H{
      const h:[Z,Z,Z,Z]=['0','0','0','0'];
      [h[i],h[j]]=x;[h[k],h[l]]=y;
      return h;
    }
    const origin=['0','0'],lines:SurfaceLine[]=[];
    for(const x of left)for(const y of right)lines.push({u:point(x,origin),v:point(origin,y)});
    if(d===3){
      const paired=pairedCubics(kernel,e,a,b,[i,j,k,l],lines,blocks);
      if(paired)return paired;
    }
    const o=new Linear(kernel),arith=new FormArithmetic(kernel),f=polynomial(e);
    // A repeated root of the graph eliminant need not mean a repeated
    // root of either form. In that case enumerate the six projectivities
    // directly, retaining the change of basis for every generator.
    if(blocks&&(d!==3||lines.length!==9||o.rank(blocks)!==4||
        e.frame&&o.rank(frameMatrix(kernel,e.frame).entries)!==4))return;
    const evaluate=(x:Row,y:Row)=>arith.at(point(x,y))(f);
    const source=o.inv(frame(o,left[0],left[1],left[2]));
    const apply=(m:Mat,p:Point)=>o.mul(m,col(p)).flat();
    let sample:Point=['1','0'];
    for(let t=1;t<=d&&zero(evaluate(sample,origin));t++)sample=['1',String(t)];
    const value=evaluate(sample,origin);
    const scales=phaseRoots(kernel,d);
    for(const u of right)for(const v of right)if(v!==u)for(const w of right)if(w!==u&&w!==v){
      const target=o.mul(frame(o,u,v,w),source);
      // Three points determine the candidate. All the remaining roots
      // must map to roots too, which certifies proportional binary forms.
      if(left.slice(3).some(p=>!zero(evaluate(origin,apply(target,p)))))continue;
      let found=false;
      for(const pivot of target.flat()){
        if(zero(pivot))continue;
        const m=o.scale(target,o.div('1',pivot));
        const ratio=pair(o.div(value,evaluate(origin,apply(m,sample))));
        if(ratio[1]!=='0'||!/^[-]?\d+(?:\/[1-9]\d*)?$/.test(ratio[0]))continue;
        for(const scale of scales(poly.negate(coefficient(ratio[0])))){
          const [p,q]=tr(o.scale(m,scale));
          lines.push({u:point(['1','0'],p),v:point(['0','1'],q)});
        }
        found=true;
        break;
      }
      if(!found){
        if(blocks)return;
        throw new Error('二元型射影对应的比例根超出当前精确数域');
      }
    }
    if(!blocks)return lines;
    if(lines.length!==27)return;
    // Restore the original equation's local coordinates. The caller
    // checks the full restriction there before applying e.frame once.
    const image=modelImage(kernel,{dimension:0,entries:blocks},'point');
    return lines.map(({u,v})=>({u:image(u),v:image(v)}));
  }
}
