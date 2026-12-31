import type {GeometryValue} from '@projective3d/contracts';
import {acceptsValue} from '@projective3d/library';

// Approximate subtypes are display metadata only. The two spectra use the
// SAME world frame and coefficient scale. Never infer zero rank from noise.
function inertiaOf(rows:number[][],uncertainty:number):[number,number,number]|undefined{
  const n=rows.length,m=rows.map(r=>r.slice());
  for(let pass=0;pass<80;pass++){
    let p=0,q=1;
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(Math.abs(m[i][j])>Math.abs(m[p][q])){p=i;q=j;}
    const x=m[p][p],y=m[q][q],z=m[p][q];
    if(Math.abs(z)<8*Number.EPSILON)break;
    const t=.5*Math.atan2(2*z,x-y),c=Math.cos(t),s=Math.sin(t);
    for(let i=0;i<n;i++)if(i!==p&&i!==q){
      const a=m[i][p],b=m[i][q];
      m[p][i]=m[i][p]=c*a+s*b;
      m[q][i]=m[i][q]=c*b-s*a;
    }
    m[p][p]=c*c*x+2*c*s*z+s*s*y;
    m[q][q]=s*s*x-2*c*s*z+c*c*y;
    m[p][q]=m[q][p]=0;
  }
  // Include the off-diagonal remainder and a bound on input perturbations.
  if(m.some((row,i)=>!(Math.abs(row[i])>uncertainty+row.reduce((a,x,j)=>a+(i===j?0:Math.abs(x)),0))))return;
  const positive=m.filter((row,i)=>row[i]>0).length;
  return [positive,n-positive,0];
}
const profiles=new WeakMap<GeometryValue,NonNullable<GeometryValue['quadratic']>|null>();
export function numericQuadricMatrix(v:GeometryValue){
  const q=v.previewQuadric;
  if(!v.approximate||v.kind!=='quadric'||!acceptsValue({acceptsNumeric:true},v)||
    q?.length!==10||!q.every(Number.isFinite)||!q.some(x=>x!==0))return;
  const [a,b,c,d,e,f,g,h,i,j]=q;
  return [[a,e/2,f/2,g/2],[e/2,b,h/2,i/2],[f/2,h/2,c,j/2],[g/2,i/2,j/2,d]];
}
export function numericQuadricType(v:GeometryValue){
  if(profiles.has(v))return profiles.get(v);
  const q=numericQuadricMatrix(v);
  if(!q)return;
  const s=Math.max(...q.flat().map(Math.abs));
  const m=q.map(r=>r.map(x=>x/s)),err=8*Math.max(v.precision!.errorBound,v.precision!.residual)+1024*Number.EPSILON;
  const inertia=inertiaOf(m,err),infinity=inertiaOf(m.slice(0,3).map(r=>r.slice(0,3)),err);
  // With both blocks nonsingular the remaining Schur complement is the
  // sign at the unique affine center. Its sign must account for one eigenvalue.
  const result=inertia&&infinity&&[0,1].includes(inertia[0]-infinity[0])?{inertia,infinity}:null;
  profiles.set(v,result);
  return result;
}

// Affine type for the distinguished world chart. Inertia of Q restricted to
// W=0 separates the possible sections at infinity without eigenvalue rounding.
export function quadricType({inertia:[p,n],infinity:[u,v]}:NonNullable<GeometryValue['quadratic']>){
  const rank=p+n,atInfinity=u+v,definite=u===0||v===0;
  if(rank===4){
    if(!p||!n)return '无实点';
    if(atInfinity===2)return definite?'椭圆抛物面':'双曲抛物面';
    if(definite)return '椭球面';
    return p===n?'单叶双曲面':'双叶双曲面';
  }
  if(rank===3){
    if(atInfinity===3)return definite?'孤立实点':'二次锥面';
    if(atInfinity===1)return '抛物柱面';
    if(!p||!n)return '仅有无穷远实点';
    return definite?'椭圆柱面':'双曲柱面';
  }
  if(rank===2){
    if(!p||!n)return atInfinity===1?'实点集为无穷远直线':'实点集为直线';
    return ['有限平面与无穷远平面','平行平面','相交平面'][atInfinity];
  }
  return atInfinity?'二重平面':'二重无穷远平面';
}

export type QuadricGlyphType=
  |'ellipsoid'
  |'twoSheetHyperboloid'
  |'ellipticParaboloid'
  |'hyperbolicParaboloid'
  |'quadricCone'
  |'ellipticCylinder'
  |'parabolicCylinder'
  |'hyperbolicCylinder'
  |'planePair'
  |'doublePlane'
  |'realLineQuadric'
  |'isolatedPointQuadric'
  |'imaginaryQuadric';

export function quadricGlyphType(quadratic:NonNullable<GeometryValue['quadratic']>):QuadricGlyphType|undefined{
  const type=quadricType(quadratic);
  if(type==='椭球面')return 'ellipsoid';
  if(type==='双叶双曲面')return 'twoSheetHyperboloid';
  if(type==='椭圆抛物面')return 'ellipticParaboloid';
  if(type==='双曲抛物面')return 'hyperbolicParaboloid';
  if(type==='二次锥面')return 'quadricCone';
  if(type==='椭圆柱面')return 'ellipticCylinder';
  if(type==='抛物柱面')return 'parabolicCylinder';
  if(type==='双曲柱面')return 'hyperbolicCylinder';
  if(type==='相交平面'||type==='平行平面'||type==='有限平面与无穷远平面')return 'planePair';
  if(type==='二重平面'||type==='二重无穷远平面')return 'doublePlane';
  if(type==='实点集为直线'||type==='实点集为无穷远直线')return 'realLineQuadric';
  if(type==='孤立实点'||type==='仅有无穷远实点')return 'isolatedPointQuadric';
  if(type==='无实点')return 'imaginaryQuadric';
  return undefined;
}
