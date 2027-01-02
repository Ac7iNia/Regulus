import type {GeometryValue as V,KernelPort,LibraryImport} from '@projective3d/contracts';
import {guarded,output,type ExtensionTool} from '@projective3d/library';
import {metadataOnly} from '../descriptor-mode.ts';
import {canonicalIndices,ordinal} from './deep-indices.ts';
import {Linear,unit} from './dynamics-linear.ts';
import {field,matrix,point,real,requireThat,transpose,zero,type Matrix,type Row} from './quartics-field.ts';
import {pencilRoots} from './quartics-roots.ts';

const xyz=unit(3);
const ideal=(v:Row)=>point([...v,'0']);
const embed=(m:Matrix,last:string)=>[...m.map(ideal),['0','0','0',last]];

function spectrum(kernel:KernelPort,q:V){
  const o=new Linear(kernel),k=field(kernel);
  // QuadricMatrix takes the canonical representative in world coordinates,
  // even when the input equation used a tetrahedral frame or complex scale.
  const form=o.coordinates(q);
  requireThat(form.flat().every(z=>real(z)!==undefined),'需要实二次曲面');
  const a=form.slice(0,3).map(row=>row.slice(0,3));
  const b=unit(3,'-1');
  // det(diag(A - tI, 1)) is cubic. Keep separate algebraic embeddings:
  // comparing two different roots directly can require a larger field.
  const polynomial=k.discriminant(embed(a,'1'),embed(b,'0')).slice(0,4);
  const roots=pencilRoots(k,polynomial,a.flat(),b.flat());
  if(roots.reduce((n,r)=>n+r.m,0)!==3)throw new Error('未能分离全部特征根');
  requireThat(roots.length>1,'各方向的二次型相同, 方向不唯一');
  const ordered=roots.map(({t,m})=>{
    const shifted=o.sub(a,unit(3,t));
    // Pin the sign with a leading 1. The negative index counts the
    // eigenvalues strictly below t, also for nonrational coefficients.
    const signed=[['1','0','0','0'],...shifted.map(row=>['0',...row])];
    const inertia=k.call('QuadricFromMatrix',[matrix(signed)]).quadratic?.inertia;
    if(!inertia||inertia[2]!==m)throw new Error('特征根重数未通过精确回代');
    return {t,m,shifted,order:inertia[1]};
  }).sort((x,y)=>x.order-y.order);
  const expanded=ordered.flatMap(root=>Array<typeof root>(root.m).fill(root));
  if(ordered.some(root=>expanded.indexOf(root)!==root.order))throw new Error('无法认证特征根次序');
  return {principal:ordered.filter(root=>root.m===1),middle:expanded[1]};
}
const cache=new WeakMap<V,ReturnType<typeof spectrum>>();

function direction(kernel:KernelPort,q:V,index:number,circular:boolean){
  const roots=cache.get(q)??spectrum(kernel,q);
  cache.set(q,roots);
  const o=new Linear(kernel),k=field(kernel);
  if(!circular){
    const root=roots.principal[index-1];
    requireThat(root,'所选序号没有唯一主方向');
    const basis=o.basis(root.shifted);
    if(basis[0].length!==1||!o.mul(root.shifted,basis).flat().every(zero))
      throw new Error('主方向未通过精确回代');
    return o.point(ideal(basis.flat()));
  }
  // A circular section has A|U = t I|U on a real two-plane U. Only the
  // middle eigenvalue allows such U. A zero restriction gives no circle.
  const {t,m,shifted}=roots.middle;
  requireThat(!zero(t),'二次部在所选方向上恒为零, 截面不是圆');
  requireThat(m===1||index===1,'只有一个圆截面方向');
  const rows=transpose(o.basis(shifted));
  if(m===1){
    // Split the rank-two cone by cutting across the radical. Each real
    // intersection spans a component with the common kernel point.
    const pivot=rows[0].findIndex(z=>!zero(z));
    const line:V={kind:'line',points:xyz.filter((_,i)=>i!==pivot).map(ideal)};
    const cone=k.call('QuadricFromMatrix',[matrix(embed(shifted,'0'))]);
    const p=k.call('IntersectLineQuadric',[line,cone],[String(index)]).coordinates!;
    rows.push(p.slice(0,3));
  }
  if(rows.length!==2||!rows.flat().every(z=>real(z)!==undefined)||
      !o.mul(o.mul(rows,shifted),transpose(rows)).flat().every(zero))
    throw new Error('圆截面方向未通过精确回代');
  return o.line(transpose(rows.map(ideal)));
}

export function infinityAxesTools(library:LibraryImport):ExtensionTool[]{
  return (['PrincipalDirections','CircularSections'] as const).map(command=>{
    const circular=command==='CircularSections';
    return {id:command,command,library,group:'command',inputs:['quadric'],kind:circular?'line':'point',
      label:circular?'圆截面方向':'二次曲面主方向',fields:['序号'],defaults:['1'],scalars:1,
      description:circular?'取圆截面所在平面的无穷远直线, 序号从 1 起.':'按特征值升序取单根对应的无穷远点, 序号从 1 起.',
      evaluate:metadataOnly?undefined:guarded((d,[q],kernel)=>{
        try{
          const args=canonicalIndices(kernel,d.parameters.scalars??[]);
          requireThat(args.length===1,'需要一个序号');
          const index=ordinal(args[0],circular?2:3);
          return output(kernel,direction(kernel,q,index,circular));
        }catch(e){
          if(!(e instanceof Error))throw e;
          return {status:e instanceof RangeError?'invalid':'unsupported',reason:e.message};
        }
      })};
  });
}
