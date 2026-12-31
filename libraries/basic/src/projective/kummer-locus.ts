import type {Equation,HomogeneousInput} from '@projective3d/contracts';
import {compute} from '@projective3d/library';
import {axes,equation,FormArithmetic,type Form} from '../singular-polynomial.ts';
import {zero,scalar,type Linear,type Mat,type V} from './dynamics-linear.ts';
import {complexConeMatrix} from './qcomplex.ts';
import {carrier,discriminant,klein} from './kummer-pencil.ts';
import {real,requireThat} from './quartics-field.ts';

// The star over X has columns X wedge e_i. The corresponding symmetric
// 4 by 4 cone matrix annihilates X identically. Its adjugate is F(X) XX^T.
// Compute the last diagonal cofactor, then divide by w² *as polynomials*.
// This recovers the whole quartic, including points in the plane w=0.
export function singularEquation(o:Linear,q:Mat):Equation{
  const f=new FormArithmetic(o.kernel);
  const pairs=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));
  const star=axes.map(k=>pairs.map(([i,j])=>k===j?[i,1]:k===i?[j,-1]:undefined));
  const a=star.slice(0,3).map(row=>star.slice(0,3).map(col=>{
    const p:Form=new Map();
    row.forEach((s,i)=>col.forEach((t,j)=>{
      if(!s||!t)return;
      const c=real(q[i][j]);
      if(c===undefined)throw Error('非实二次线丛的隐式曲面需要复系数支持');
      f.accumulate(p,axes.map(k=>Number(s[0]===k)+Number(t[0]===k)),f.mul(c,String(s[1]*t[1])));
    }));
    return p;
  }));
  const det:Form=new Map();
  for(let i=0;i<3;i++){
    const j=(i+1)%3,k=(i+2)%3;
    const minor=f.combine(f.multiply(a[1][j],a[2][k]),f.multiply(a[1][k],a[2][j]).values(),'-1');
    f.combine(det,f.multiply(a[0][i],minor).values());
  }
  requireThat(det.size,'每个点的线丛锥都退化, 无法确定唯一奇异曲面');
  const result:Form=new Map();
  for(const {powers,coefficient} of det.values()){
    if(powers[3]<2)throw Error('锥面余子式未通过齐次因子核验');
    f.accumulate(result,powers.map((v,i)=>i===3?v-2:v),coefficient);
  }
  return equation(result,4);
}

export function branchCurve(o:Linear,q:Mat):V{
  const terms=discriminant(o,q).flatMap((z,i)=>{
    if(zero(z))return [];
    const c=real(z);
    if(c===undefined)throw Error('平面分支模型需要实判别式');
    return [{powers:[i,0,0,6-i],coefficient:c}];
  });
  // Projective closure of y²=det(Q-xK) in the chart w=1. This plane
  // model is singular at infinity, not its smooth normalization.
  terms.push({powers:[0,2,0,4],coefficient:'-1'});
  return {kind:'curve',points:[],equations:[
    {degree:1,terms:[{powers:[0,0,1,0],coefficient:'1'}]},
    {degree:6,terms}
  ]};
}

function radical(o:Linear,q:Mat,p:HomogeneousInput){
  const b=o.basis(complexConeMatrix(o.kernel,q,p));
  requireThat(b[0].length===2,b[0].length<2?'该处锥面未退化':'该处奇异直线不唯一');
  return o.line(b);
}

// p is singular iff p lies on K,Q and KQp also lies on K. In that
// case the tangent linear complex is special, and its axis KQp meets p.
// The common point and plane are dual data of the same pencil.
export function singularObject(o:Linear,q:Mat,v:V,action:string):V{
  if(v.kind==='point')return radical(o,q,v.coordinates!);
  if(v.kind==='plane'){
    const {points:[a,b]}=radical(o,o.mul(klein,o.mul(q,klein)),v.coordinates!);
    return o.line(o.basis([a,b]));
  }
  const {plucker}=compute(o.kernel,{protocolVersion:1,op:'line',line:[v.points[0],v.points[1]]}) as V;
  const p=plucker!,h=o.mul([p],q)[0],s=o.mul([h],klein)[0];
  const singular=zero(o.dot(p,h))&&zero(o.dot(s,h));
  if(action==='IsSingularLine')return scalar(singular);
  requireThat(singular,'所选直线不是该二次线丛的奇异直线');
  const plane=action==='SingularPlane';
  const x=carrier(o,p,s,plane);
  requireThat(x,'线丛在此成员处退化, 关联点或平面不唯一');
  return plane?o.plane(x):o.point(x);
}

export function singularConstraints(o:Linear,q:Mat):V{
  const items=[klein,q,o.mul(q,o.mul(klein,q))].map(entries=>({kind:'matrix' as const,points:[],matrix:{entries,dimension:0}}));
  return {kind:'list',points:[],list:{element:'matrix',items}};
}
