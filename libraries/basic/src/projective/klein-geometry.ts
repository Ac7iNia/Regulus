import type {ConstructionDefinition} from '@projective3d/contracts';
import {enumeratedLineFamily} from '../classic-lines.ts';
import {fixedQuadraticComplex} from '../line-geometry/quadratic.ts';
import {Linear,col,diagonal,fail,matrix,tr,unit,world,zero,type Mat,type Row,type V} from './dynamics-linear.ts';

const pairs=unit().flatMap((_,i)=>unit().flatMap((_,j)=>i<j?[[i,j]]:[]));
// With order 12,13,14,23,24,34 this symmetric involution identifies
// dual Plücker coordinates with primal ones. No Hermitian conjugation.
export const dual=diagonal(['1','-1','1','1','-1','1']).reverse();

export function ambient(v:V){
  const a=v.matrix;
  if(!a||a.dimension!==0||a.entries.length!==4||a.entries.some(r=>r.length!==4))
    fail('需要四阶无量纲矩阵');
  return a.entries;
}

export function compound(o:Linear,m:Mat):Mat{
  return pairs.map(([i,j])=>{
    const products=o.mul(col(m[i]),[m[j]]);
    const minors=o.sub(products,tr(products));
    return pairs.map(([k,l])=>minors[k][l]);
  });
}

export function isKlein(o:Linear,v:V){
  const m=v.matrix?.entries;
  if(!m)fail('缺少精确矩阵','unsupported');
  return !v.matrix!.dimension&&m.length===6&&m.every(r=>r.length===6)&&
    o.proportional(o.mul(tr(m),o.mul(dual,m)),dual);
}

export function kleinMatrix(o:Linear,v:V){
  if(!isKlein(o,v))fail('需要保持 Klein 二次超曲面的六阶无量纲可逆矩阵');
  return v.matrix!.entries;
}

export function inducedKlein(o:Linear,v:V,correlation:boolean){
  if(!correlation&&v.matrix?.entries.length!==4)return kleinMatrix(o,v);
  const m=ambient(v);
  if(o.rank(m)!==4)fail(correlation?'点面相关需要可逆矩阵':'空间变换需要可逆矩阵');
  const exterior=compound(o,m);
  return correlation?o.mul(dual,exterior):exterior;
}

export function frameKlein(o:Linear,t:V,k:Mat,toWorld:boolean){
  // B = exterior square of F. Both local actions wedge(A) and J wedge(C)
  // transport by B K B^-1, including the volume factor for a correlation.
  const cols=t.points.map(p=>{
    if(zero(p[3]))fail('重心标架顶点必须有限');
    return o.scale([p],o.div('1',p[3]))[0];
  });
  const b=compound(o,tr(cols)),inverse=o.inv(b);
  return toWorld?o.mul(o.mul(b,k),inverse):o.mul(o.mul(inverse,k),b);
}

// det(B) / multiplier^3 equals +1 for collineations, -1 for correlations.
// Use a ratio instead of an orientation test, so this also works over C.
export function reverses(o:Linear,b:Mat){
  const c=tr(b);
  const lambda=o.dot(c[0],o.mul(dual,col(c[5])).flat());
  const cube=o.dot([lambda],[o.dot([lambda],[lambda])]);
  const det=o.call('MatrixDet',[matrix(b)]).measure!.value;
  return zero(o.add([[det]],[[cube]])[0][0]);
}

// X belongs to a line p precisely when X wedge p = 0. Use the entire
// homogeneous kernel, including intersections on the plane at infinity.
function incidence(o:Linear,p:Row){
  const [a,b,,d,e,f]=p,[,nb,nc,,ne]=o.scale([p],'-1')[0];
  return [[d,nb,a,'0'],[e,nc,'0',a],[f,'0',nc,b],['0',f,ne,d]];
}

export function lift(o:Linear,b:Mat,correlation:boolean):Mat{
  if(reverses(o,b)!==correlation)fail(correlation?'此变换来自空间共线变换':'此变换来自点面相关');
  const m=correlation?o.mul(dual,b):b;
  // Recover the four coordinate stars and the unit star. Intersecting
  // two image lines per star avoids choosing independent scales for the six images.
  const basis=unit();
  function imagePoint(x:Row,i:number,j:number){
    function onImageLine(k:number){
      const t=o.mul(col(x),[basis[k]]),w=o.sub(t,tr(t));
      return incidence(o,o.mul(m,col(pairs.map(([u,v])=>w[u][v]))).flat());
    }
    const point=o.basis([...onImageLine(i),...onImageLine(j)]);
    if(point[0].length!==1)fail('无法唯一恢复变换标架','unsupported');
    return point.flat();
  }
  const a=tr(basis.map((x,i)=>imagePoint(x,(i+1)%4,(i+2)%4)));
  const scales=o.solve(a,col(imagePoint(['1','1','1','1'],0,1))).flat();
  if(scales.some(zero))fail('逆求的标架退化','unsupported');
  const result=world(o.map(o.mul(a,diagonal(scales))));
  if(!o.proportional(compound(o,result),m))fail('外平方回代未通过','unsupported');
  return result;
}

export function kleinImage(o:Linear,b:Mat,v:V,d:ConstructionDefinition){
  const line=(p:Row)=>({...o.call('PluckerLine',[],o.mul(b,col(p)).flat()),extent:'line' as const,
    ...(v.kind==='line'&&v.multiplicity!==undefined?{multiplicity:v.multiplicity}:{})});
  if(v.kind==='line'){
    if(v.plucker)return line(v.plucker);
    const [a,c]=v.points,t=o.mul(col(a),[c]),w=o.sub(t,tr(t));
    return line(pairs.map(([i,j])=>w[i][j]));
  }
  const f=v.lineFamily??fail('缺少直线族的精确方程','unsupported');
  if(f.enumerated)return enumeratedLineFamily(o.kernel,f.members.map(({plucker,multiplicity})=>{
    const [u,v]=line(plucker).points;
    return {u,v,multiplicity};
  }),f.schlafliHub);
  const inverse=o.inv(b);
  if(f.type==='quadratic'){
    const literal=o.mul(tr(inverse),o.mul(f.quadratic,inverse)).flat();
    return fixedQuadraticComplex({...d,parameters:{literal}},[],o.kernel);
  }
  if(!f.constraints.length){
    if(f.type!=='klein')fail('缺少可变换的直线族约束','unsupported');
    return v;
  }
  return o.call('Klein:KleinSection',[],o.mul(f.constraints,inverse).flat());
}
