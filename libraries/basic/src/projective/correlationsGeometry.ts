import type {ExactComplexInput as Z,GeometryValue as Value,HomogeneousInput,KernelPort,MatrixValue} from '@projective3d/contracts';
import {checkedFrame,compute,exactConicForm,geometryRequest} from '@projective3d/library';
import {conjugateMap,conjugateObject} from './semilinear.ts';
import {Linear} from './dynamics-linear.ts';
import {inducedKlein} from './klein-geometry.ts';
import {planeDual} from './planar-dual.ts';

type Rows=MatrixValue['entries'];
const zero=(z:Z)=>typeof z==='string'?z==='0':z[0]==='0'&&z[1]==='0';
const column=(c:readonly Z[])=>c.map(z=>[z]);
const transpose=(a:Rows)=>a[0].map((_,j)=>a.map(row=>row[j]));
const diagonal=(d:readonly Z[])=>d.map((z,i)=>d.map((_,j)=>i===j?z:'0'));
const identity=diagonal(['1','1','1','1']);
export class CorrelationInputError extends Error {}
const invalid=(reason:string):never=>{throw new CorrelationInputError(reason);};
const matrix=(entries:Rows):Value=>({kind:'matrix',points:[],matrix:{dimension:0,entries}});
const truth=(yes:boolean):Value=>({kind:'scalar',points:[],measure:{dimension:0,approximation:yes?1:0,value:[yes?'1':'0','0']}});

export function checkedPlanarPolarity(kernel:KernelPort,plane:HomogeneousInput,data:MatrixValue){
  return correlations(kernel).checkedPlane(plane,data);
}

export function correlations(kernel:KernelPort){
  const call=(name:string,...args:Value[])=>compute(kernel,geometryRequest(name,args)) as Value;
  const op=(name:string,...args:Rows[])=>call('Matrix'+name,...args.map(matrix)).matrix!.entries;
  const mul=(a:Rows,b:Rows)=>op('Multiply',a,b);
  const inv=(a:Rows)=>op('Inverse',a);
  const sigma=(a:Rows,conjugate?:boolean)=>conjugate?op('Conjugate',a):a;
  const dual=(a:Rows)=>transpose(inv(a));
  const map=(a:Rows)=>call('TransformMap',matrix(a));
  const world=(a:Rows)=>map(a).projectiveMap!.world.entries;
  const equal=(a:Rows,b:Rows)=>op('Subtract',world(a),world(b)).every(row=>row.every(zero));
  const normalize=(a:Rows,z:Z)=>mul(a,inv([[z]]));
  const point=(x:Value)=>column(x.coordinates!);
  const form=(x:Value):Rows=>{
    if(x.kind==='matrix'){
      if(x.plane)return invalid('平面相关不能作为空间相关使用');
      if(!x.matrix||x.matrix.dimension!==0)return invalid('相关需要无量纲的精确矩阵');
      return call('TransformMap',x).projectiveMap!.world.entries;
    }
    return world(call(x.kind==='sphere'?'SphereMatrix':'QuadricMatrix',x).matrix!.entries);
  };

  // Complete a planar frame by one transverse coordinate point. The fourth
  // given point sets the three relative column scales within its carrier.
  function frame(group:readonly Value[]){
    // The four cyclic intersections determine the four input lines again.
    const pts=group[0].kind==='line'?group.map((l,i)=>call('IntersectLines',l,group[(i+1)%4])):group;
    const [a,b,c,d]=pts;
    const plane=(compute(kernel,{protocolVersion:1,op:'plane-through',
      points:[a.coordinates!,b.coordinates!,c.coordinates!]}) as Value).coordinates!;
    const k=plane.findIndex(x=>!zero(x));
    const basis=transpose([a.coordinates!,b.coordinates!,c.coordinates!,identity[k]]);
    const weights=mul(inv(basis),point(d)).flat();
    if(!zero(weights[3]))return invalid('每组四个元素须共面');
    if(weights.slice(0,3).some(zero))return invalid('每组三点不可共线, 三线不可共点');
    return {basis:mul(basis,diagonal([...weights.slice(0,3),'1'])),plane};
  }
  function correspondence(v:readonly Value[]){
    const source=frame(v.slice(-8,-4)),target=frame(v.slice(-4));
    if(v.length===10){
      if(!samePlane(source.plane,v[0]))return invalid('第一组元素不在所选原平面内');
      if(!samePlane(target.plane,v[1]))return invalid('第二组元素不在所选像平面内');
    }
    return {...map(mul(target.basis,inv(source.basis))),plane:source.plane};
  }
  function perspective([c,p,q]:readonly Value[]){
    const center=point(c);
    function normalizedPlane(x:Value){
      const row=transpose(point(x)),z=mul(row,center)[0][0];
      if(zero(z))return invalid('投影中心不能在原平面或像平面上');
      return transpose(normalize(point(x),z));
    }
    // Fix the centre and common axis, project each x in p to x-C(q.x)/(q.C).
    return {...map(op('Add',identity,mul(center,op('Subtract',normalizedPlane(p),normalizedPlane(q))))),plane:p.coordinates};
  }
  const frameColumns=(vertices:readonly HomogeneousInput[])=>transpose(vertices.map(p=>normalize(column(p),p[3]).flat()));
  function contained(x:Value,plane:HomogeneousInput){
    const same=(a:HomogeneousInput)=>compute(kernel,{protocolVersion:1,op:'equivalent',a,b:plane})===true;
    if(x.kind==='point'||x.kind==='line'||x.kind==='segment'){
      const basis=x.kind==='point'?point(x):transpose(x.points.slice(0,2));
      return mul([plane],basis)[0].every(zero);
    }
    if(x.plane)return same(x.plane);
    if(x.parameterMap){
      // All coefficients of p.F(t) must vanish, including those at infinity.
      const m=x.parameterMap;
      const covector=m.frame?mul([plane],frameColumns(m.frame)):[plane];
      const columns=new Map<string,Z[]>();
      if(!m.homogeneous&&!m.frame)columns.set('0,0',['0','0','0','1']);
      m.polynomials.forEach((terms,i)=>{
        for(const t of terms){
          const key=t.powers.join(','),c=columns.get(key)??['0','0','0','0'];
          c[i]=t.coefficient;columns.set(key,c);
        }
      });
      return [...columns.values()].every(c=>zero(mul(covector,column(c))[0][0]));
    }
    const e=x.equations?.find(q=>q.degree===1);
    if(!e)return undefined;
    const coefficients:[string,string,string,string]=['0','0','0','0'];
    for(const t of e.terms)coefficients[t.powers.indexOf(1)]=t.coefficient;
    if(!e.frame)return same(coefficients);
    const worldPlane=compute(kernel,{protocolVersion:1,op:'construct',tool:'BaryPlane',
      points:e.frame,scalars:coefficients}) as Value;
    return same(worldPlane.coordinates!);
  }
  function samePlane(a:HomogeneousInput,b:Value){
    return compute(kernel,{protocolVersion:1,op:'equivalent',a,b:b.coordinates!})===true;
  }
  function restriction(values:readonly Value[],inverse:boolean){
    const [h,p]=values,x=values.at(-1)!,q=values.length===4?values[2]:undefined;
    const plane=p.coordinates!,action=h.projectiveMap!;
    if(h.plane&&!samePlane(h.plane,p))
      return {status:'invalid' as const,reason:'给定平面与对应的原平面不同'};
    const source=(v:Value)=>action.conjugate?conjugateObject(kernel,v):v;
    const image=inverse||q?call('TransformPlane',matrix(action.world.entries),source(p)).coordinates!:undefined;
    if(q&&!samePlane(image!,q))return {status:'invalid' as const,reason:'给定平面与对应的像平面不同'};
    const ok=contained(x,inverse?image!:plane);
    if(ok===undefined)return {status:'unsupported' as const,reason:'无法确认曲线的精确载面'};
    if(!ok)return {status:'invalid' as const,reason:inverse?'对象不在对应的像平面内':'对象不在对应的原平面内'};
    return {status:'valid' as const,inputs:[matrix((inverse?action.inverse:action.world).entries),source(x)]};
  }
  function fromMatrix(values:readonly Value[],conjugate=false){
    const a=form(values.at(-1)!);
    if(values.length===1)return correlation(a,conjugate);
    const vertices=checkedFrame(values.slice(0,-1),kernel);
    const b=inv(frameColumns(vertices));
    return correlation(world(mul(transpose(b),mul(a,sigma(b,conjugate)))),conjugate);
  }
  function fromPairs(values:readonly Value[]){
    const target=values.slice(5).map(v=>call('PointFromMatrix',matrix(point(v))));
    return call('Projectivity',...values.slice(0,5),...target);
  }
  // A correlation acts by A sigma(x) and A^-T sigma(p). Only explicitly
  // conjugate correlations have nontrivial sigma, including on inversion.
  function correlation(a:Rows,conjugate?:boolean):Value{
    return conjugate?{...matrix(a),conjugateCorrelation:true}:matrix(a);
  }
  function hermitian(values:readonly Value[]){
    const data=values.at(-1)!.matrix;
    if(!data||!op('Subtract',data.entries,transpose(sigma(data.entries,true))).every(row=>row.every(zero)))
      return invalid('需要 Hermitian 矩阵, 即共轭转置等于自身');
    return fromMatrix(values,true);
  }
  function nullPolarity([v]:readonly Value[]){
    if(v.kind==='curve'&&!v.cubic)return invalid('请选择非退化扭三次曲线');
    const family=v.cubic?(compute(kernel,{...geometryRequest('Klein:AssociatedComplex',[]),coefficients:v.cubic.entries}) as Value).lineFamily:v.lineFamily;
    if(family?.type!=='complex')return invalid('零配极需要一般线性线丛');
    return compute(kernel,{...geometryRequest('Klein:FamilyMatrix',[]),coefficients:family.constraints.flat()}) as Value;
  }
  const inverse=([h]:readonly Value[])=>correlation(world(transpose(sigma(form(h),h.conjugateCorrelation))),h.conjugateCorrelation);
  function image([h,x]:readonly Value[]){
    const a=form(h);
    const act=(p:Rows)=>sigma(p,h.conjugateCorrelation);
    if(x.kind==='point')return call('PlaneFromMatrix',matrix(mul(a,act(point(x)))));
    if(x.kind==='plane')return call('PointFromMatrix',matrix(mul(dual(a),act(point(x)))));
    if(x.kind==='lineFamily'){
      const f=x.lineFamily;
      if(f?.type!=='star'&&f?.type!=='field')return invalid('请选择点星或平面线场');
      // On Plücker coordinates the duality is J times the second compound.
      // Transport the whole family by the inverse on its defining rows.
      const action=inducedKlein(new Linear(kernel),matrix(a),true);
      const rows=mul(act(f.constraints),inv(action));
      return compute(kernel,geometryRequest('Klein:KleinSection',[],rows.flat())) as Value;
    }
    const planes=x.points.slice(0,2).map(p=>call('PlaneFromMatrix',matrix(mul(a,act(column(p))))));
    return {...call('IntersectPlanes',...planes),extent:'line' as const};
  }
  function self([h,x]:readonly Value[]){
    if(h.plane)return planeDual(kernel).self(h,x);
    const a=form(h);
    if(x.kind==='line'){
      const basis=transpose(x.points.slice(0,2));
      return truth(mul(transpose(basis),mul(a,sigma(basis,h.conjugateCorrelation))).every(row=>row.every(zero)));
    }
    return truth(zero(mul(transpose(point(x)),mul(x.kind==='plane'?dual(a):a,sigma(point(x),h.conjugateCorrelation)))[0][0]));
  }
  function absolute([h]:readonly Value[]){
    if(h.conjugateCorrelation)return invalid('共轭相关的绝对点条件含复共轭, 不能按齐次二次曲面处理');
    const a=form(h),s=op('Add',a,transpose(a));
    if(s.every(row=>row.every(zero)))return invalid('交替型相关的全部点均为绝对点, 不能确定二次曲面');
    return call('QuadricFromMatrix',matrix(s));
  }
  function compose(left:Value,right:Value){
    const a=left.projectiveMap?.world.entries??form(left),b=right.projectiveMap?.world.entries??form(right);
    const l=!!(left.projectiveMap?.conjugate||left.conjugateCorrelation),r=!!(right.projectiveMap?.conjugate||right.conjugateCorrelation);
    // The left factor acts on a plane exactly when the right is a correlation.
    return {entries:mul(right.projectiveMap?a:dual(a),sigma(b,l)),conjugate:l!==r};
  }
  function product([left,right]:readonly Value[]){
    const {entries,conjugate}=compose(left,right);
    return conjugate?conjugateMap(kernel,{dimension:0,entries}):map(entries);
  }
  function mixed([left,right]:readonly Value[]){
    if(left.plane||right.plane)return invalid('空间相关只能与作用于整个空间的直射变换复合');
    const {entries,conjugate}=compose(left,right);
    return correlation(world(entries),conjugate);
  }
  function checkedPlane(p:HomogeneousInput,data:MatrixValue):Value{
    const q=data.entries;
    if(data.dimension!==0||q.length!==4||q.some(row=>row.length!==4)||!op('Subtract',q,transpose(q)).every(row=>row.every(zero)))
      return invalid('平面配极需要无量纲四阶对称矩阵');
    const plane=call('PlaneFromMatrix',matrix(column(p))).coordinates!;
    const basis=new Linear(kernel).basis([plane]);
    inv(mul(transpose(basis),mul(q,basis)));
    return {...matrix(q),plane};
  }
  function planar([c]:readonly Value[]){
    const {plane,coefficients}=exactConicForm(c);
    return checkedPlane(plane,call('QuadricMatrix',{kind:'quadric',points:[],coefficients}).matrix!);
  }
  const local=planeDual(kernel);
  return {perspective,fromMatrix,fromPairs,image,self,absolute,correspondence,restriction,checkedPlane,
    inverse,product,mixed,planar,nullPolarity,hermitian,
    planeMatrix:local.fromMatrix,planePairs:local.fromPairs,planarProduct:local.compose,
    planarImage:local.image,inversePlanar:local.inverse,
    planarPreimage:([h,x]:readonly Value[])=>local.image([local.inverse([h]),x]),
    quadric:([q]:readonly Value[])=>matrix(form(q)),
    conjugateCorrelation:(v:readonly Value[])=>fromMatrix(v,true),
    inverseImage:([h,x]:readonly Value[])=>image([inverse([h]),x]),
    polarity:([h]:readonly Value[])=>{
      if(h.plane&&h.matrix)return local.isPolarity(h);
      const a=form(h);return truth(equal(a,transpose(sigma(a,h.conjugateCorrelation))));
    },
    commute:([l,r]:readonly Value[])=>truth(equal(compose(l,r).entries,compose(r,l).entries)),
    conjugate:([q,p,r]:readonly Value[])=>truth(zero(mul(transpose(point(p)),mul(form(q),point(r)))[0][0]))
  };
}
