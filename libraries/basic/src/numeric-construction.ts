import type {ConstructionDefinition,ConstructionResult,DisplayVector3 as Vec,GeometryValue,KernelPort,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {ddConstruction} from './numeric-dd-geometry.ts';
import {ddQuadric} from './numeric-dd-fit-quadric.ts';
import {numericPaths,output,represented,tetrahedronFaces} from '@projective3d/library';
import {DomainError,numberOf} from './quantities.ts';
import {checkMeeting,checkSection,type NumericSource} from './numeric-incidence.ts';
import {circlePlaneSection,fitQuadric,lineSection} from './numeric-quadric.ts';
import {checkQuadricOrientation,rememberPlane} from './numeric-branch.ts';
import {recordSphere} from './numeric-map-horizon.ts';
import {trusted,NumericCheck,shapeCondition,scaleOf,validRadius,sub,dot,add,cross,norm,bounded,unit,error,uncertain,direction,normal,foot} from './numeric-vector.ts';

// This is an explicit list of finite Euclidean drawing operations. Nothing
// below creates homogeneous coordinates, exact predicates or branch IDs.
export const numericConstructions=new Set([
  'Point','Midpoint','Line','Segment','Ray','Plane','PointOnLine','PointOnPlane',
  'Triangle','Tetrahedron','TriangleEdge','TetrahedronEdge','TetrahedronFace','TrianglePoint','TrianglePointFrame',
  'CircleThreePoints','CircleCenterPointPlane','CircleCenterPointTriangle','CircleAxisPoint',
  'SphereRadius','SphereCenterPoint','SphereFourPoints','CircleCenter','SphereCenter',
  'ParallelLine','PerpendicularLinePlane','PerpendicularLineLine','PerpendicularLineTetrahedron','Foot','PlaneFoot',
  'PlanePointLine','PlaneLines','ParallelPlane','PerpendicularPlanePointLine','PerpendicularPlaneLinePlane',
  'Angle','AnglePointLinePoint','AngleLines','AnglePlanes','AngleLinePlane','DihedralAngle',
  'AngleBisector','AngleBisectorLines','AngleBisectorPlane','AngleBisectorPlanePoints',
  'IntersectLines','IntersectLinePlane','IntersectPlanes','IntersectSpherePlane','IntersectSpheres',
  'QuadricPoints','QuadricLines','IntersectLineSphere','IntersectLineQuadric','IntersectLineCircle','IntersectCirclePlane'
]);

function inPlane(p:Vec,a:Vec,n:Vec){
  if(Math.abs(dot(sub(p,a),n))>error(p,a))throw new Error('无法在当前精度下确认共面');
}

export function pointPreview(p:Vec):ConstructionResult{
  if(!bounded(p))throw new Error('近似点超出显示范围');
  return {status:'valid',value:{kind:'point',points:[],previewPoint:p,approximate:true},display:[p]};
}


// These are finite Euclidean operations. General ETC, exact algebraic
// incidence and multiplicities deliberately have no numeric dispatcher.
export const numericOnly=new Set([
  'Brocard1','Brocard2','AreaVector','ReverseAreaVector','FaceTriangle',
  'Vector','VectorComponents','VectorAt','Translate','Add','Subtract','Scale','Combine','Dot','Cross','Length','AngleVectors','LineDirection',
  ...['Centroid','Incenter','Circumcenter','MongePoint','Symmedian'].flatMap(s=>[s,s+'Points']),
  ...['TriangleCenter','TriangleArea','TriangleSide'].flatMap(s=>[s,s+'Frame'])
]);
export function preview(d:ConstructionDefinition,inputs:readonly GeometryValue[],args:ScalarValue[],kernel:KernelPort,
  parameters:readonly GeometryValue[]=[],local?:NumericCertificate):ConstructionResult{
  const op=d.tool.name,sources=[...inputs,...parameters];
  const canCertify=inputs.every(trusted)&&parameters.every(v=>represented(v)||trusted(v))&&
    (!local||local.tier==='certified-numeric'&&(local.mode==='dd'||local.mode==='f64')&&local.certified&&
      Number.isFinite(local.errorBound)&&local.errorBound>=0&&
      Number.isFinite(local.residual)&&local.residual>=0);
  if(numericOnly.has(op)&&!canCertify)throw new Error('此构造需要精确或经误差检查的输入');
  if(op==='IntersectLineQuadric')checkQuadricOrientation(inputs[1]);
  if((d.parameters.precisionMode==='dd'||local?.mode==='dd')&&canCertify){
    const quadric=op==='QuadricPoints'||op==='QuadricLines'||op==='IntersectLineQuadric';
    const extended=quadric?(!parameters.length&&!args.length&&!local?ddQuadric(d,inputs,kernel):undefined):
      ddConstruction(d,inputs,args,parameters,local);
    if(extended)return extended;
  }
  const check=new NumericCheck(sources,canCertify?local:undefined);
  const data=inputs.map(v=>{
    const r=output(kernel,v);
    if(r.status!=='valid'||!r.display||!r.display.length&&!r.surface)throw new Error('数值作图需要可定位的有限实对象');
    const ball=r.circle?{...r.circle,normal:unit(r.circle.normal)}:r.sphere;
    return {basis:r.display,ball,quadric:r.surface?.coefficients};
  });
  const result=calculate(d,inputs,args,kernel,data,check);
  if(!canCertify||result.status!=='valid'||!result.value.approximate)return result;
  const {previewPoint:p,previewBasis:b,previewBall:ball,previewVector:v}=result.value;
  if(ball&&(op==='SphereRadius'||op==='SphereCenterPoint'))recordSphere(ball,inputs[0],d,parameters);
  if(v&&b)check.measure(norm(sub(sub(b[1],b[0]),v))/scaleOf(v));
  if(b&&['line','segment','plane','triangle','tetrahedron'].includes(d.kind)){
    check.amplify(shapeCondition(b));
    if(op==='IntersectPlanes')checkMeeting(check,b[0],data,inputs,direction(b));
    if(op==='AngleBisectorLines')checkMeeting(check,b[0],data,inputs);
  }
  if(p&&op.startsWith('Intersect'))checkMeeting(check,p,data,inputs);
  if(ball){
    const {center,radius,normal:n}=ball;
    check.amplify(scaleOf(center)/radius);
    if(n)check.measure(norm(n)-1);
    // Recover the signed radii from both world-coordinate extrema.
    // Reading back the stored radius alone misses loss in x +/- r.
    else for(const x of center)check.measure(((x+radius)-x)/radius-1,((x-radius)-x)/radius+1);
    if(op.startsWith('Intersect'))checkSection(check,ball,data);
    else if(op!=='SphereRadius'){
      const rim=op==='CircleThreePoints'||op==='SphereFourPoints'?data:[data[1]];
      for(const source of rim){
        const delta=sub(source.basis[0],center);
        check.measure(norm(delta)/radius-1);
        if(n)check.measure(dot(delta,n)/radius);
      }
    }
  }
  // A very thin but still drawable frame may remain a preview. In
  // particular it must not feed certified tetrahedral center formulas.
  return check.finish(result,op==='Tetrahedron');
}

function calculate(d:ConstructionDefinition,inputs:readonly GeometryValue[],args:ScalarValue[],kernel:KernelPort,
  data:NumericSource[],check:NumericCheck):ConstructionResult{
  const op=d.tool.name;
  function checkCenter(points:readonly Vec[],center:Vec,factor=1){
    const [a,b,c,e]=points;
    const u=sub(b,a),v=sub(c,a),n=cross(u,v);
    const scale=scaleOf(...points);
    if(e){
      const w=sub(e,a);
      check.amplify(factor*scale*(norm(n)+norm(cross(v,w))+norm(cross(w,u)))/Math.abs(dot(n,w)));
    }else{
      check.amplify(factor*scale*(norm(u)+norm(v))/norm(n));
      check.measure(dot(unit(n),sub(center,a))/scale);
    }
    const radius=norm(sub(center,a));
    for(const p of points)check.measure(norm(sub(center,p))/radius-1);
  }
  const arg=(i:number)=>{
    if(args[i])return numberOf(args[i]);
    const source=d.parameters.scalars?.[i];
    if(!source)throw new Error('请指定定位参数');
    const value=kernel.evaluate({protocolVersion:1,op:'real',source});
    if(value.status!=='exact')throw new Error('定位参数需要有限实数');
    return numberOf(value.value as ScalarValue);
  };
  const basis=(i:number)=>data[i].basis;
  const pos=(i:number)=>basis(i)[0];
  const ball=(i:number)=>data[i].ball??uncertain();
  const form=(previewBasis:readonly Vec[])=>{
    if(!previewBasis.every(bounded))return uncertain();
    const extent=d.kind==='line'||d.kind==='segment'?d.parameters.extent??(op==='Ray'?'ray':d.kind==='segment'?'segment':'line'):undefined;
    return output(kernel,{kind:d.kind,approximate:true,points:[],previewBasis,extent});
  };
  function line(a:Vec,b:Vec){
    direction([a,b]);
    return form([a,b]);
  }
  function plane(a:Vec,b:Vec,c:Vec){
    normal([a,b,c]);
    return form([a,b,c]);
  }
  function planeAt(a:Vec,n:Vec){
    const u=unit(cross(n,Math.abs(n[0])<.8?[1,0,0]:[0,1,0]));
    return plane(a,add(a,u),add(a,cross(n,u)));
  }
  function round(center:Vec,radius:number,n?:Vec){
    if(!(radius>error(center)&&validRadius(radius)&&bounded(center)))return uncertain();
    const value:GeometryValue={kind:d.kind,points:[],approximate:true,previewBall:{center,radius,normal:n}};
    if(n)rememberPlane(value.previewBall!,op==='CircleThreePoints'?data.map(x=>x.basis[0]):
      op==='IntersectSpherePlane'?basis(1):data[2]?.basis??[]);
    if(!n)numericPaths.set(value,{field:([x,y,z])=>Math.hypot(x-center[0],y-center[1],z-center[2])-radius});
    return output(kernel,value);
  }
  function section(origin:Vec,r:number,n:Vec,h:number){
    const gap=r-Math.abs(h),resolution=check.resolution*Math.max(r,scaleOf(origin));
    if(gap< -resolution)throw new Error('当前没有实交圆');
    if(!(gap>resolution))return uncertain();
    return round(add(origin,n,h),Math.sqrt((r-h)*(r+h)),n);
  }
  function angle(u:Vec,v:Vec,mode:'rays'|'carriers'|'linePlane'){
    const c=dot(u,v),s=norm(cross(u,v));
    check.measure(Math.hypot(c,s)-1);
    const radians=mode==='linePlane'?Math.atan2(Math.abs(c),s):Math.atan2(s,mode==='rays'?c:Math.abs(c));
    const angleCosine={dimension:0,approximation:Math.cos(radians)};
    return {status:'valid',value:{kind:'scalar',points:[],approximate:true,scalar:{dimension:0,approximation:radians,angleCosine}},display:[]} as const;
  }
  function meeting(){
    const u=direction(basis(0)),v=direction(basis(1));
    const n=cross(u,v),det=dot(n,n),delta=sub(pos(1),pos(0));
    if(!(det>check.resolution**2)){
      if(norm(cross(delta,u))<=check.resolution*scaleOf(pos(0),pos(1)))
        throw new Error('两线可能重合, 当前精度无法确定唯一交点');
      throw new Error('两线接近平行, 当前精度无法确定交点');
    }
    const t=dot(cross(delta,v),n)/det,s=dot(cross(delta,u),n)/det;
    const p=add(pos(0),u,t),q=add(pos(1),v,s);
    // A screen-space crossing is insufficient, including for a preview.
    if(norm(sub(p,q))>check.resolution*scaleOf(pos(0),pos(1),p,q))
      throw new Error('两条直线不共面, 当前精度下没有交点');
    if(op==='IntersectLines'){
      for(const [i,x] of [t,s].entries()){
        const extent=inputs[i].extent;
        if(extent==='ray'&&x<0||extent==='segment'&&(x<0||x>norm(sub(basis(i)[1],pos(i)))))return uncertain();
      }
    }
    return p;
  }
  function planeMeeting(){
    const n=normal(basis(0)),m=normal(basis(1));
    if(norm(cross(n,m))<=check.resolution){
      if(Math.abs(dot(n,sub(pos(1),pos(0))))<=check.resolution*scaleOf(pos(0),pos(1)))
        throw new Error('两平面可能重合, 当前精度无法确定唯一交线');
      throw new Error('两平面接近平行, 当前精度无法确定交线');
    }
    const u=unit(cross(n,m));
    const e=cross(u,n),p=add(pos(0),e,dot(m,sub(pos(1),pos(0)))/dot(m,e));
    if(op==='AngleBisectorPlane')checkMeeting(check,p,data,inputs,u);
    return {p,u,n,m};
  }
  function bisect(u:Vec,v:Vec,carriers=false){
    const branch=arg(0);
    if(branch!==1&&branch!==2)throw new DomainError('请选择第 1 或第 2 条分支');
    const firstPositive=(d:Vec):Vec=>(d.find(x=>x!==0)??0)<0?[-d[0],-d[1],-d[2]]:d;
    if(carriers){u=firstPositive(u);v=firstPositive(v);}
    if(norm(cross(u,v))<=check.resolution)return uncertain();
    const d=unit(add(u,v,(branch===2)!==(carriers&&dot(u,v)<0)?-1:1));
    check.amplify(2/norm(cross(u,v)));
    check.measure(Math.abs(dot(d,u))-Math.abs(dot(d,v)),dot(d,unit(cross(u,v))));
    return d;
  }
  const dimension=(i:number)=>inputs[i].vector?.dimension??inputs[i].previewVectorDimension??1;
  function vector(v:Vec,p:Vec=[0,0,0],dim=1){
    if(Math.abs(dim)>1024)throw new Error('量纲指数过大');
    if(!bounded(v)||!bounded(p))return uncertain();
    return output(kernel,{kind:'vector',points:[],approximate:true,previewVector:v,previewVectorDimension:dim,previewBasis:[p,add(p,v)]});
  }
  const component=(i:number)=>inputs[i].previewVector??sub(basis(i)[1],pos(i));
  const scalar=(approximation:number,dimension:number):ConstructionResult=>{
    if(!Number.isFinite(approximation))return uncertain();
    return {status:'valid',value:{kind:'scalar',points:[],scalar:{dimension,approximation},approximate:true},display:[]};
  };
  function center(points:readonly Vec[],weights:number[]){
    const sum=weights.reduce((x,y)=>x+y,0);
    if(!(sum>0&&Number.isFinite(sum)))return uncertain();
    const p=points.reduce((p,v,i)=>add(p,v,weights[i]/sum),[0,0,0] as Vec);
    check.measure(norm(points.reduce((r,v,i)=>add(r,sub(v,p),weights[i]/sum),[0,0,0] as Vec))/scaleOf(p));
    check.amplify(scaleOf(...points)/scaleOf(p));
    if(op.startsWith('Incenter')||op.startsWith('TriangleCenter')&&arg(0)===1){
      const distances=points.map((_,i)=>{
        const face=points.filter((_,j)=>i!==j);
        return face.length===3?Math.abs(dot(sub(p,face[0]),normal(face))):norm(cross(sub(p,face[0]),direction(face)));
      });
      for(const distance of distances)check.measure(distance/distances[0]-1);
    }
    return pointPreview(p);
  }
  if(/^(Centroid|Incenter|Circumcenter|MongePoint|Symmedian)(Points)?$/.test(op)){
    const points=inputs.length===1?basis(0):inputs.map((_,i)=>pos(i));
    const [a,b,c,e]=points;
    const u=sub(b,a),v=sub(c,a),w=sub(e,a),volume=dot(u,cross(v,w));
    check.amplify(shapeCondition(points)*(op.startsWith('Symmedian')?2:1));
    if(Math.abs(volume)<=2*check.resolution*norm(u)*norm(v)*norm(w))return uncertain();
    if(op.startsWith('Centroid'))return center(points,[1,1,1,1]);
    if(op.startsWith('Incenter')||op.startsWith('Symmedian')){
      return center(points,tetrahedronFaces.map(([i,j,k])=>
        norm(cross(sub(points[i],points[k]),sub(points[j],points[k])))**(op.startsWith('Symmedian')?2:1)));
    }
    let o=a;
    for(const [x,y,z] of [[u,v,w],[v,w,u],[w,u,v]])o=add(o,cross(y,z),dot(x,x)/(2*volume));
    checkCenter(points,o,op.startsWith('MongePoint')?2:1);
    return pointPreview(op.startsWith('MongePoint')?sub(points.reduce((p,x)=>add(p,x,.5),[0,0,0] as Vec),o):o);
  }
  if(/^(?:Triangle(Center|Side|Area)(Frame)?|Brocard[12]|(?:Reverse)?AreaVector)$/.test(op)){
    const points=inputs.length===1?basis(0):inputs.map((_,i)=>pos(i));
    const [a,b,c]=points,u=sub(b,a),v=sub(c,a),n=normal(points);
    check.amplify(2*shapeCondition(points));
    const sides=[norm(sub(c,b)),norm(v),norm(u)];
    if(op.endsWith('AreaVector')){
      const area=add([0,0,0],cross(u,v),op==='AreaVector'?.5:-.5);
      for(const edge of [u,v])check.measure(dot(area,edge)/(norm(area)*norm(edge)));
      return vector(area,undefined,2);
    }
    if(op.startsWith('Brocard')){
      const step=op==='Brocard1'?2:1;
      check.amplify(8*shapeCondition(points));
      return center(points,sides.map((x,i)=>(x*sides[(i+step)%3])**2));
    }
    if(op.startsWith('TriangleArea'))return scalar(norm(cross(u,v))/2,2);
    if(op.startsWith('TriangleSide'))return scalar(sides[arg(0)-1],1);
    const index=arg(0);
    if(index===1||index===2||index===6)return center(points,sides.map(l=>index===2?1:index===6?l*l:l));
    const f=cross(n,unit(u)),o=add(add(a,u,.5),f,dot(v,sub(v,u))/(2*dot(v,f)));
    checkCenter(points,o,index===4?3:index===5?2:1);
    const h=add(add(add(a,b),c),o,-2);
    if(index===3||index===4||index===5)return pointPreview(index===3?o:index===4?h:add(o,sub(h,o),.5));
    throw new Error('此特征点需要精确的三角形');
  }
  switch(op){
    case 'Vector':{
      const v=sub(pos(1),pos(0));
      check.amplify(scaleOf(pos(0),pos(1))/scaleOf(v));
      return vector(v,pos(0));
    }
    case 'VectorComponents':return vector([arg(0),arg(1),arg(2)]);
    case 'VectorAt':return vector(component(1),pos(0),dimension(1));
    case 'Translate':{
      if(dimension(1)!==1)throw new Error('平移需要长度量纲的向量');
      const v=component(1),p=add(pos(0),v);
      check.amplify(scaleOf(pos(0))/scaleOf(p),0);
      check.amplify(scaleOf(v)/scaleOf(p),1);
      check.measure(norm(sub(sub(p,pos(0)),v))/scaleOf(v));
      return pointPreview(p);
    }
    case 'LineDirection':return line(pos(0),add(pos(0),component(1)));
    case 'Add':case 'Subtract':case 'Scale':case 'Combine':{
      if(op!=='Scale'&&dimension(0)!==dimension(1))throw new Error('向量量纲须一致');
      const a=component(0),b:Vec=op==='Scale'?[0,0,0]:component(1);
      const x=op==='Scale'||op==='Combine'?arg(0):1,y=op==='Combine'?arg(1):op==='Subtract'?-1:1;
      const v=add(add([0,0,0],a,x),b,y);
      const size=scaleOf(v);
      check.amplify(scaleOf(a)*Math.abs(x)/size,0);
      if(op!=='Scale')check.amplify(scaleOf(b)*Math.abs(y)/size,1);
      if(op==='Scale'||op==='Combine')check.amplify(Math.max(scaleOf(a)*Math.max(1,Math.abs(x)),scaleOf(b)*Math.max(1,Math.abs(y)))/size);
      return vector(v,undefined,dimension(0));
    }
    case 'Dot':case 'Cross':{
      const u=component(0),v=component(1),p=cross(u,v),s=dot(u,v);
      const product=norm(u)*norm(v);
      check.measure((Math.hypot(s,norm(p))-product)/Math.max(1,product));
      // Nonzero cross products carry angular information. The zero
      // vector is still a valid vector, with absolute error in unit scale.
      const size=op==='Cross'?norm(p)||1:Math.max(1,Math.abs(s));
      check.amplify(scaleOf(u)*norm(v)/size,0);
      check.amplify(scaleOf(v)*norm(u)/size,1);
      const dim=dimension(0)+dimension(1);
      if(Math.abs(dim)>1024)throw new Error('量纲指数过大');
      return op==='Cross'?vector(p,undefined,dim):scalar(s,dim);
    }
    case 'Length':return scalar(norm(component(0)),dimension(0));
    case 'AngleVectors':{
      for(const i of [0,1])check.amplify(scaleOf(component(i))/norm(component(i)),i);
      return angle(unit(component(0)),unit(component(1)),'rays');
    }
    case 'Point':return pointPreview([arg(0),arg(1),arg(2)]);
    case 'Midpoint':{
      const p=add(pos(0),sub(pos(1),pos(0)),.5);
      check.amplify(scaleOf(pos(0),pos(1))/(2*scaleOf(p)));
      check.measure(norm(add(sub(pos(0),p),sub(pos(1),p)))/scaleOf(p));
      return pointPreview(p);
    }
    case 'Line':case 'Segment':case 'Ray':return line(pos(0),pos(1));
    case 'Plane':case 'Triangle':return plane(pos(0),pos(1),pos(2));
    case 'FaceTriangle':{
      const [i,j,k]=tetrahedronFaces[arg(0)-1];
      return plane(basis(0)[i],basis(0)[j],basis(0)[k]);
    }
    case 'Tetrahedron':{
      const n=normal([pos(0),pos(1),pos(2)]);
      if(Math.abs(dot(n,sub(pos(3),pos(0))))<=error(pos(0),pos(1),pos(2),pos(3)))return uncertain();
      return form([pos(0),pos(1),pos(2),pos(3)]);
    }
    case 'TriangleEdge':case 'TetrahedronEdge':case 'TetrahedronFace':{
      const ids=d.parameters.indices??[];
      if(ids.length!==(d.kind==='plane'?3:2)||new Set(ids).size!==ids.length||ids.some(i=>!Number.isInteger(i)||!basis(0)[i]))
        throw new DomainError('无效的顶点序号');
      const [a,b,c]=ids.map(i=>basis(0)[i]);
      return c?plane(a,b,c):line(a,b);
    }
    case 'TrianglePoint':case 'TrianglePointFrame':{
      const [a,b,c]=op==='TrianglePoint'?[pos(0),pos(1),pos(2)]:basis(0);
      normal([a,b,c]);
      const x=arg(0),y=arg(1),z=arg(2),sum=x+y+z;
      if(Math.abs(sum)<=check.resolution*norm([x,y,z]))return uncertain();
      const p=add(add(a,sub(b,a),y/sum),sub(c,a),z/sum);
      check.amplify(scaleOf(a,b,c,p)*(Math.abs(x)+Math.abs(y)+Math.abs(z))/(Math.abs(sum)*scaleOf(p)));
      if(args.some(x=>x.exact===undefined)){
        const gains=[a,b,c].map((q,i)=>norm(sub(q,p))*Math.max(1,Math.abs([x,y,z][i]))/(Math.abs(sum)*scaleOf(p)));
        check.amplify(Math.max(...gains));
      }
      return pointPreview(p);
    }
    case 'PointOnLine':case 'PointOnPlane':{
      const [a,b,c]=basis(0),t=arg(0),extent=inputs[0].extent;
      if((extent==='segment'||extent==='ray')&&(t<0||extent==='segment'&&t>1))
        throw new DomainError('参数超出路径的范围');
      const u=c?arg(1):0,q=add(a,sub(b,a),t),p=c?add(q,sub(c,a),u):q;
      check.amplify((1+Math.abs(t)+Math.abs(u))*scaleOf(...basis(0))/scaleOf(p));
      if(args.some(x=>x.exact===undefined))check.amplify(Math.max(norm(sub(b,a))*Math.max(1,Math.abs(t)),
        c?norm(sub(c,a))*Math.max(1,Math.abs(u)):0)/scaleOf(p));
      return pointPreview(p);
    }
    case 'CircleCenter':case 'SphereCenter':return pointPreview(ball(0).center);
    case 'SphereRadius':{
      const r=arg(0);
      const result=round(pos(0),r);
      if(result.status==='valid'&&result.sphere){
        check.measure(norm(sub(result.sphere.center,pos(0)))/r,result.sphere.radius/r-1);
      }
      return result;
    }
    case 'SphereCenterPoint':return round(pos(0),norm(sub(pos(1),pos(0))));
    case 'CircleThreePoints':case 'SphereFourPoints':{
      // A translated orthonormal basis avoids cancellation from squaring
      // world coordinates when the circle lies far from the origin.
      const a=pos(0),b=pos(1),c=pos(2),u=sub(b,a),v=sub(c,a),n=normal([a,b,c]);
      const f=cross(n,unit(u));
      const center=add(add(a,u,.5),f,dot(v,sub(v,u))/(2*dot(v,f)));
      if(op==='CircleThreePoints'){
        checkCenter([a,b,c],center);
        return round(center,norm(sub(a,center)),n);
      }
      const w=sub(pos(3),a),h=dot(w,n);
      if(Math.abs(h)<=error(a,b,c,pos(3)))return uncertain();
      const o=add(center,n,dot(w,add(w,sub(center,a),-2))/(2*h));
      checkCenter([a,b,c,pos(3)],o);
      return round(o,norm(sub(a,o)));
    }
    case 'CircleAxisPoint':{
      const n=direction(basis(0)),center=foot(pos(1),pos(0),n);
      const r=norm(sub(pos(1),center));
      check.measure(norm(cross(sub(center,pos(0)),n))/r);
      const size=Math.min(r,scaleOf(center));
      check.amplify((scaleOf(pos(0))+norm(sub(pos(1),pos(0))))/size,0);
      check.amplify(scaleOf(pos(1))/size,1);
      return round(center,r,n);
    }
    case 'CircleCenterPointPlane':case 'CircleCenterPointTriangle':{
      const n=normal(basis(2));
      inPlane(pos(0),pos(2),n);inPlane(pos(1),pos(2),n);
      const r=norm(sub(pos(1),pos(0)));
      for(const i of [0,1])check.measure(dot(sub(pos(i),pos(2)),n)/r);
      check.amplify((scaleOf(pos(2))+norm(sub(pos(0),pos(2))))/r,2);
      return round(pos(0),norm(sub(pos(1),pos(0))),n);
    }
    case 'Foot':case 'PerpendicularLineLine':{
      const p=foot(pos(0),pos(1),direction(basis(1)));
      // Orthogonal projection is non-expansive in absolute error. The
      // input point's certificate is relative to its own world scale.
      check.amplify(scaleOf(pos(0))/scaleOf(p),0);
      check.amplify((scaleOf(pos(1))+norm(sub(pos(0),pos(1))))/scaleOf(p),1);
      check.measure(dot(sub(p,pos(0)),direction(basis(1)))/scaleOf(p));
      return op==='Foot'?pointPreview(p):line(pos(0),p);
    }
    case 'PlaneFoot':{
      const n=normal(basis(1)),p=add(pos(0),n,dot(sub(pos(1),pos(0)),n));
      check.amplify(scaleOf(pos(0))/scaleOf(p),0);
      check.amplify((scaleOf(pos(1))+norm(sub(pos(0),pos(1))))/scaleOf(p),1);
      check.measure(dot(sub(p,pos(1)),n)/scaleOf(p));
      return pointPreview(p);
    }
    case 'ParallelLine':return line(pos(0),add(pos(0),direction(basis(1))));
    case 'PerpendicularLinePlane':return line(pos(0),add(pos(0),normal(basis(1))));
    case 'PerpendicularLineTetrahedron':{
      const args=d.parameters.scalars;
      if(args?.length!==1||!/^[1-4]$/.test(args[0]))throw new DomainError('所对顶点的序号须为 1 至 4');
      const face=tetrahedronFaces[Number(args[0])-1].map(i=>basis(1)[i]);
      return line(pos(0),add(pos(0),normal(face)));
    }
    case 'PlanePointLine':return plane(pos(1),basis(1)[1],pos(0));
    case 'PlaneLines':{
      const [a,b]=basis(0),[c,e]=basis(1),u=direction([a,b]);
      const area=(p:Vec)=>norm(cross(u,sub(p,a)));
      const [p,q]=area(c)>area(e)?[c,e]:[e,c];
      inPlane(q,a,normal([a,b,p]));
      return plane(a,b,p);
    }
    case 'ParallelPlane':return planeAt(pos(0),normal(basis(1)));
    case 'PerpendicularPlanePointLine':return planeAt(pos(0),direction(basis(1)));
    case 'PerpendicularPlaneLinePlane':return plane(pos(0),basis(0)[1],add(pos(0),normal(basis(1))));
    case 'Angle':{
      for(const i of [0,2])check.amplify(shapeCondition([pos(1),pos(i)]));
      return angle(direction([pos(1),pos(0)]),direction([pos(1),pos(2)]),'rays');
    }
    case 'AnglePointLinePoint':{
      const u=direction(basis(1));
      const ray=(p:Vec)=>{
        const a=foot(p,pos(1),u);
        check.amplify((scaleOf(pos(1),p)+norm(sub(p,pos(1))))/norm(sub(p,a)));
        return direction([a,p]);
      };
      return angle(ray(pos(0)),ray(pos(2)),'rays');
    }
    case 'AngleLines':return angle(direction(basis(0)),direction(basis(1)),'carriers');
    case 'AnglePlanes':return angle(normal(basis(0)),normal(basis(1)),'carriers');
    case 'AngleLinePlane':return angle(direction(basis(0)),normal(basis(1)),'linePlane');
    case 'AngleBisector':{
      const p=pos(1);
      for(const i of [0,2])check.amplify(shapeCondition([p,pos(i)]));
      return line(p,add(p,bisect(direction([p,pos(0)]),direction([p,pos(2)]))));
    }
    case 'AngleBisectorLines':{
      const p=meeting();
      return line(p,add(p,bisect(direction(basis(0)),direction(basis(1)),true)));
    }
    case 'DihedralAngle':case 'AngleBisectorPlanePoints':{
      const n=normal([pos(0),pos(1),pos(2)]),m=normal([pos(0),pos(1),pos(3)]);
      for(const i of [2,3])check.amplify(shapeCondition([pos(0),pos(1),pos(i)]));
      return op==='DihedralAngle'?angle(n,m,'rays'):planeAt(pos(0),bisect(n,m));
    }
    case 'AngleBisectorPlane':{
      const {p,n,m}=planeMeeting();
      return planeAt(p,bisect(n,m,true));
    }
    case 'QuadricPoints':case 'QuadricLines':
      return output(kernel,fitQuadric(data.map(x=>x.basis),op==='QuadricLines',check));
    case 'IntersectLineSphere':case 'IntersectLineQuadric':case 'IntersectLineCircle':
      return pointPreview(lineSection(basis(0),inputs[0].extent,data[1].ball,data[1].quadric,arg(0)));
    case 'IntersectCirclePlane':
      return pointPreview(circlePlaneSection(ball(0),basis(1),arg(0),check.resolution,inputs[0].previewBall));
    case 'IntersectLines':return pointPreview(meeting());
    case 'IntersectLinePlane':{
      const a=pos(0),u=sub(basis(0)[1],a),n=normal(basis(1)),den=dot(n,u);
      if(Math.abs(den)<=check.resolution*norm(u)){
        if(Math.abs(dot(n,sub(pos(1),a)))<=check.resolution*scaleOf(a,pos(1)))
          throw new Error('直线可能位于平面内, 当前精度无法确定唯一交点');
        throw new Error('直线与平面接近平行, 当前精度无法确定交点');
      }
      const t=dot(n,sub(pos(1),a))/den,extent=inputs[0].extent;
      if(extent==='ray'&&t<0||extent==='segment'&&(t<0||t>1))return uncertain();
      return pointPreview(add(a,u,t));
    }
    case 'IntersectPlanes':{
      const {p,u}=planeMeeting();
      return line(p,add(p,u));
    }
    case 'IntersectSpherePlane':{
      const {center,radius}=ball(0),n=normal(basis(1));
      return section(center,radius,n,dot(n,sub(pos(1),center)));
    }
    case 'IntersectSpheres':{
      const {center:a,radius:r}=ball(0),{center:b,radius:s}=ball(1),h=norm(sub(b,a));
      const resolution=check.resolution*Math.max(scaleOf(a,b),r,s);
      if(h>r+s+resolution||h<Math.abs(r-s)-resolution)throw new Error('当前没有实交圆');
      if(h<=resolution)throw new Error('两球可能重合, 当前精度无法确定唯一交圆');
      return section(a,r,direction([a,b]),(h+(r-s)*(r+s)/h)/2);
    }
    default:throw new Error('此作法需要精确参数');
  }
}
