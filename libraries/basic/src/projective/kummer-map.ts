import type {HomogeneousInput as H} from '@projective3d/contracts';
import {worldEquation} from '@projective3d/library';
import {polynomial} from '../singular-polynomial.ts';
import {col,diagonal,tr,zero,type Linear,type Mat,type V} from './dynamics-linear.ts';
import {point,requireThat} from './quartics-field.ts';
import {Ranges} from './ranges-math.ts';

type Config={points:readonly H[];planes:readonly H[];rows:number[][]};

// Project the trope conic from its first node. The tangent gives the
// parameter of the center itself. The remaining five points have distinct
// directions, since the conic is smooth. Work entirely in homogeneous data.
function brackets(o:Linear,r:Ranges,{planes,points,rows}:Config){
  const pivot=planes[0].findIndex(x=>!zero(x));
  const p=rows[0].map(i=>points[i].filter((_,j)=>j!==pivot));
  const a=tr(o.solve(tr(p.slice(0,3)),tr(p)));
  const b=o.basis(a.slice(3).map(([x,y,z])=>[r.mul(x,y),r.mul(x,z),r.mul(y,z)]));
  requireThat(b[0].length===1,'不能恢复双切面上的截圆锥曲线');
  const pairs=[[b[1][0],r.neg(b[0][0])],...a.slice(1).map(x=>x.slice(1))];
  const table=pairs.map(u=>pairs.map(v=>r.wedge(u,v)[0]));
  requireThat(table.every((row,i)=>row.every((x,j)=>i===j||!zero(x))),'双切面内的六点不互异');
  return ([i,j,k,l]:number[])=>[r.mul(table[i][k],table[j][l]),r.mul(table[i][l],table[j][k])];
}

// The second trope through each pair of the initial sextet labels all
// other tropes. Membership in these fifteen planes separates all nodes.
function signatures({rows,points}:Config,order:number[]){
  const planes=order.flatMap((i,s)=>order.slice(s+1).map(j=>{
    const plane=rows.slice(1).find(h=>h.includes(i)&&h.includes(j));
    requireThat(plane,'六点未确定其余双切面');
    return plane;
  }));
  return points.map((_,j)=>planes.map(h=>Number(h.includes(j))).join(''));
}

function frame(o:Linear,points:readonly H[],order:number[]){
  const a=tr(order.slice(0,4).map(i=>points[i]));
  if(o.rank(a)!==4)return;
  const weights=o.solve(a,col(points[order[4]])).flat();
  if(weights.some(zero))return;
  return o.mul(a,diagonal(weights));
}

// Values at the 35 lattice points x+y+z<=4 determine a polynomial of
// degree <=4 in the w=1 chart by multivariate Newton interpolation.
// Comparing all cross-products certifies the quartics, not just the nodes.
function sameQuartic(r:Ranges,a:V,b:V,m:Mat){
  const f=polynomial(worldEquation(a.equations![0])),g=polynomial(worldEquation(b.equations![0]));
  let anchor:readonly [H[number],H[number]]|undefined;
  for(let x=0;x<=4;x++)for(let y=0;y<=4-x;y++)for(let z=0;z<=4-x-y;z++){
    const p=point([String(x),String(y),String(z),'1']);
    const q=point(m.map(row=>r.dot(row,p)));
    const u=r.f.at(p)(f),v=r.f.at(q)(g);
    if(zero(u)!==zero(v))return false;
    if(zero(u))continue;
    if(!anchor)anchor=[u,v];
    else if(!zero(r.sub(r.mul(u,anchor[1]),r.mul(v,anchor[0]))))return false;
  }
  return !!anchor;
}

export function kummerMap(o:Linear,a:V,b:V,src:Config,dst:Config):V{
  const r=new Ranges(o.kernel),u=brackets(o,r,src),v=brackets(o,r,dst);
  const labels=signatures(src,src.rows[0]),sextet=dst.rows[0];
  const points=src.points.map((_,i)=>i);
  // Special moduli can put every candidate fifth node into one of
  // the four coordinate planes of an otherwise independent tetrahedron.
  const basis:number[]=[];
  outer:for(const i of src.rows[0])for(const j of src.rows[0])if(j>i)
    for(const k of src.rows[0])if(k>j)for(const h of points)if(!src.rows[0].includes(h)){
      const candidate=[i,j,k,h],inv=o.inv(tr(candidate.map(t=>src.points[t])));
      const fifth=points.find(t=>!candidate.includes(t)&&inv.every(row=>!zero(r.dot(row,src.points[t]))));
      if(fifth!==undefined){basis.push(...candidate,fifth);break outer;}
    }
  requireThat(basis.length===5,'没有找到一般位置的五个结点');
  const inverse=o.inv(frame(o,src.points,basis)!);
  const ratios=[3,4,5].map(i=>u([0,1,2,i]));
  // Kummer 2-torsion acts transitively on tropes, so a target trope
  // can be fixed before testing the 120 possible ordered triples.
  const six=[0,1,2,3,4,5];
  for(const i of six)for(const j of six)if(i!==j)for(const k of six)if(i!==k&&j!==k){
    const tri=[i,j,k],rest=six.filter(h=>!tri.includes(h));
    const image=rest.map(h=>v([...tri,h]));
    const perm=ratios.map(p=>image.findIndex(q=>r.same(p,q)));
    if(perm.includes(-1))continue;
    const order=[...tri,...perm.map(h=>rest[h])].map(h=>sextet[h]);
    const target=signatures(dst,order);
    const indices=labels.map(x=>target.indexOf(x));
    if(indices.includes(-1)||new Set(indices).size!==16)continue;
    const h=frame(o,dst.points,basis.map(t=>indices[t]));
    if(!h)continue;
    const m=o.mul(h,inverse);
    if(points.some(t=>!r.same(m.map(row=>r.dot(row,src.points[t])),dst.points[indices[t]])))continue;
    if(sameQuartic(r,a,b,m))return o.map(m);
  }
  throw new RangeError('没有匹配 Kummer 双切构型和四次方程的射影变换');
}
