import type {ConstructionResult,GeometryValue,HomogeneousInput,KernelPort,ToolSpecification} from '@projective3d/contracts';
import {coefficient,complexLiteral,compute,guarded,output,precisionLimit,type ConstructionRegistry as ToolRegistry} from '@projective3d/library';
import {basicReference} from './index.ts';
import {polygonInputs} from './metadata.ts';
import {sectionRing} from './tetrahedron/section.ts';

type XY=readonly [string,string];
const rational=/^-?\d+(?:\/\d+)?$/;
const sign=(x:bigint)=>x===0n?0:x>0n?1:-1;
const invalid=(reason:string):ConstructionResult=>({status:'invalid',reason});

// On the ordered real embedding sqrt(s²)/s is ±1. Require an exact
// certificate even if the projected vertices have identical binary64 values.
function exactSign(kernel:KernelPort,source:string){
  const real=(s:string)=>(compute(kernel,{protocolVersion:1,op:'real',source:s}) as {exact:string}).exact;
  const s=real(source);
  if(s==='0')return 0;
  if(rational.test(s))return s.startsWith('-')?-1:1;
  const direction=real('sqrt(('+s+')^2)/('+s+')');
  if(direction==='1')return 1;
  if(direction==='-1')return -1;
  throw {status:'unsupported'};
}

function predicates(kernel:KernelPort,xy:XY[]){
  const p=xy.map(([x,y])=>{
    if(!rational.test(x)||!rational.test(y))return;
    const [a,b]=coefficient(x),[c,d]=coefficient(y);
    return [a*d,c*b,b*d] as const;
  });
  const diff=(i:number,j:number,axis:0|1)=>'(('+xy[i][axis]+')-('+xy[j][axis]+'))';
  const compare=(i:number,j:number,axis:0|1)=>{
    if(xy[i][axis]===xy[j][axis])return 0;
    const a=p[i],b=p[j];
    return a&&b?sign(a[axis]*b[2]-b[axis]*a[2]):exactSign(kernel,diff(i,j,axis));
  };
  // Coordinate ranks suffice for all bounding boxes and equality tests.
  const ranks=(axis:0|1)=>{
    const order=p.map((_,i)=>i).sort((i,j)=>compare(i,j,axis));
    const rank:number[]=[];
    let next=0;
    for(const [k,i] of order.entries()){
      if(k&&compare(i,order[k-1],axis)!==0)next++;
      rank[i]=next;
    }
    return rank;
  };
  const turn=(i:number,j:number,k:number)=>{
    const a=p[i],b=p[j],c=p[k];
    if(a&&b&&c)return sign(
      a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]));
    return exactSign(kernel,diff(j,i,0)+'*'+diff(k,i,1)+'-'+diff(j,i,1)+'*'+diff(k,i,0));
  };
  return {x:ranks(0),y:ranks(1),turn};
}

function triangulate({x,y,turn}:ReturnType<typeof predicates>){
  const n=x.length,order=x.map((_,i)=>i);
  const sorted=order.slice().sort((i,j)=>x[i]-x[j]||y[i]-y[j]);
  for(let i=1;i<n;i++){
    const a=sorted[i-1],b=sorted[i];
    if(x[a]===x[b]&&y[a]===y[b])return '多边形顶点不能重合';
  }
  const between=(v:number[],a:number,b:number,c:number)=>Math.min(v[a],v[c])<=v[b]&&v[b]<=Math.max(v[a],v[c]);
  const overlap=(v:number[],a:number,b:number,c:number,d:number)=>
    Math.max(v[a],v[b])>=Math.min(v[c],v[d])&&Math.max(v[c],v[d])>=Math.min(v[a],v[b]);
  const first=sorted[0],winding=turn((first+n-1)%n,first,(first+1)%n);
  let convex=true;
  for(let i=0;i<n;i++){
    const j=(i+1)%n,k=(i+2)%n;
    const angle=j===first?winding:turn(i,j,k);
    if(angle===0&&!(between(x,i,j,k)&&between(y,i,j,k)))return '多边形相邻边不能重叠';
    if(angle!==winding)convex=false;
    for(let l=i+2;l<n;l++){
      const m=(l+1)%n;
      if(m===i||!overlap(x,i,j,l,m)||!overlap(y,i,j,l,m))continue;
      if(turn(i,j,l)*turn(i,j,m)<=0&&turn(l,m,i)*turn(l,m,j)<=0)return '多边形的边不能自交或重叠';
    }
  }

  // Equal turns alone do not rule out a star. Only after the intersection
  // tests is a fan safe for a strictly convex ring.
  const indices:number[]=[];
  if(convex&&winding){
    for(let i=1;i<n-1;i++)indices.push(0,i,i+1);
    return indices;
  }
  // The lexicographic minimum of a simple ring is a strictly convex corner.
  // A closed ear test keeps every collinear boundary vertex in the mesh.
  const side=(a:number,b:number,c:number)=>winding*turn(a,b,c);
  let cursor=0,skipped=0;
  while(order.length>=3){
    const size=order.length,a=order[(cursor+size-1)%size],b=order[cursor],c=order[(cursor+1)%size];
    const ear=side(a,b,c)>0&&!order.some(i=>i!==a&&i!==b&&i!==c&&
      x[i]>=Math.min(x[a],x[b],x[c])&&x[i]<=Math.max(x[a],x[b],x[c])&&
      y[i]>=Math.min(y[a],y[b],y[c])&&y[i]<=Math.max(y[a],y[b],y[c])&&
      side(a,b,i)>=0&&side(b,c,i)>=0&&side(c,a,i)>=0);
    if(ear){
      indices.push(a,b,c);
      order.splice(cursor,1);
      cursor%=order.length;
      skipped=0;
    }else{
      if(++skipped>=size)return '多边形无法分割为非退化三角形';
      cursor=(cursor+1)%size;
    }
  }
  return indices;
}

/** A face and an independently constructed polygon use the same exact ring.
 * The projection drops one axis with nonzero plane coefficient, so it is
 * injective on the carrier. Display coordinates are requested only at the end. */
export function evaluatePolygon(kernel:KernelPort,points:readonly HomogeneousInput[]):ConstructionResult{
  if(points.length<3)return invalid('多边形至少需要三个顶点');
  try{
    const xyz=points.map(point=>compute(kernel,{protocolVersion:1,op:'affine-real',point}) as string[]);
    const plane=kernel.evaluate({protocolVersion:1,op:'plane-through',points:[points[0],points[1],points[2]]});
    if(plane.status==='non-unique')return invalid('多边形的前三个顶点不能共线或重合');
    if(plane.status!=='exact')throw plane;
    const {coordinates}=plane.value as {coordinates:HomogeneousInput};
    for(const point of points.slice(3))
      if(!compute(kernel,{protocolVersion:1,op:'incident',point,plane:coordinates}))return invalid('多边形顶点必须共面');
    const pivot=coordinates.slice(0,3).findIndex(z=>typeof z==='string'?z!=='0':z[0]!=='0'||z[1]!=='0');
    if(pivot<0)return invalid('多边形需要有限实顶点');
    const u=(pivot+1)%3,v=(pivot+2)%3;
    const indices=triangulate(predicates(kernel,xyz.map(p=>[p[u],p[v]])));
    if(typeof indices==='string')return invalid(indices);
    const result=output(kernel,{kind:'polygon',points,coordinates});
    if(result.status!=='valid'||!result.display)return result;
    return {...result,sampledMap:{vertices:result.display.flat(),indices,normals:[]}};
  }catch(error){
    if(!error||typeof error!=='object'||!('status' in error))throw error;
    if(error.status==='undefined')return invalid('多边形顶点必须是有限实点');
    return {status:'unsupported',reason:'当前数域无法精确判断多边形的顶点和边',...precisionLimit(error)&&{precisionLimit:true}};
  }
}

function boundedPoint(kernel:KernelPort,polygon:GeometryValue,point:GeometryValue):ConstructionResult{
  const p=point.coordinates,plane=polygon.coordinates;
  if(!p||!plane||polygon.approximate||point.approximate||polygon.points.length<3)
    return {status:'unsupported',reason:'面域判定需要精确的点和多边形'};
  if(!compute(kernel,{protocolVersion:1,op:'incident',point:p,plane}))return invalid('点不在多边形所在平面上');
  const pivot=plane.slice(0,3).findIndex(z=>typeof z==='string'?z!=='0':z[0]!=='0'||z[1]!=='0');
  if(pivot<0)return invalid('需要有限实平面');
  const xy=[...polygon.points,p].map(q=>{
    const a=compute(kernel,{protocolVersion:1,op:'affine-real',point:q}) as string[];
    return [a[(pivot+1)%3],a[(pivot+2)%3]] as const;
  });
  // Half-open crossings count a shared vertex once. Collinear hits on the
  // closed segment are accepted separately, including horizontal edges.
  const {x,y,turn}=predicates(kernel,xy),k=polygon.points.length;
  let inside=false;
  for(let i=0;i<k;i++){
    const j=(i+1)%k;
    if((y[i]-y[k])*(y[j]-y[k])>0)continue;
    const side=turn(i,j,k);
    if(!side&&(x[i]-x[k])*(x[j]-x[k])<=0)return output(kernel,point);
    if((y[i]>y[k])!==(y[j]>y[k])&&side*(y[j]-y[i])>0)inside=!inside;
  }
  return inside?output(kernel,point):invalid('点在多边形外');
}

export function registerPolygonTools(registry:ToolRegistry){
  registry.register({
    reference:basicReference('RegularApex'),output:'point',guarantee:'exact-supported-field',
    inputs:['point','point','point'],domain:'Ordered finite real equilateral triangle',
    degeneracy:'Repeated vertices or unequal squared side lengths',
    evaluate:guarded((_,inputs,kernel)=>{
      if(inputs.some(v=>v.approximate||!v.coordinates))return {status:'unsupported',reason:'正四面体需要精确的有限实顶点'};
      const [a,b,c]=inputs.map(v=>compute(kernel,{protocolVersion:1,op:'affine-real',point:v.coordinates!}) as string[]);
      const real=(source:string)=>(compute(kernel,{protocolVersion:1,op:'real',source}) as {exact:string}).exact;
      const diff=(p:string[],q:string[])=>p.map((x,i)=>real('('+x+')-('+q[i]+')'));
      const squared=(v:string[])=>real(v.map(x=>'('+x+')^2').join('+'));
      const u=diff(b,a),v=diff(c,a),s=squared(u);
      if(s==='0'||real('('+s+')-('+squared(v)+')')!=='0'||real('('+s+')-('+squared(diff(c,b))+')')!=='0')
        return invalid('三个顶点须构成非退化等边三角形');
      // The signed height is sqrt(2s/3), while |AB x AC| = sqrt(3)s/2.
      const scale=real('sqrt(8/('+s+'))');
      const coordinate=(i:number)=>{
        const j=(i+1)%3,k=(i+2)%3;
        const cross=real('('+u[j]+')*('+v[k]+')-('+u[k]+')*('+v[j]+')');
        return real('((('+a[i]+')+('+b[i]+')+('+c[i]+'))+('+scale+')*('+cross+'))/3');
      };
      const point:HomogeneousInput=[coordinate(0),coordinate(1),coordinate(2),'1'];
      const {coordinates}=compute(kernel,{protocolVersion:1,op:'point',point}) as {coordinates:HomogeneousInput};
      return output(kernel,{kind:'point',coordinates,points:[coordinates]});
    })
  });
  for(const name of ['PointInPolygon','CheckedPolygonPoint']){
    registry.register({
      reference:basicReference(name),output:'point',guarantee:'exact-supported-field',
      inputs:name==='PointInPolygon'?['polygon']:['polygon','point'],
      domain:'Closed simple polygon with finite real vertices',
      degeneracy:'Point outside the polygon or not in its plane',
      evaluate:guarded((d,[polygon,candidate],kernel)=>{
        if(candidate)return boundedPoint(kernel,polygon,candidate);
        const scalars=d.parameters.scalars?.map(complexLiteral);
        if(scalars?.length!==2)return invalid('请输入两个面域参数');
        const point=compute(kernel,{protocolVersion:1,op:'construct',tool:'PointOnPatch',
          points:polygon.points.slice(0,3),scalars}) as GeometryValue;
        return boundedPoint(kernel,polygon,point);
      })
    });
  }
  registry.register({
    reference:basicReference('IntersectTetrahedronPlane'),output:'polygon',guarantee:'exact-supported-field',
    inputs:['tetrahedron','plane'],domain:'Finite real tetrahedron and real plane',
    degeneracy:'Empty intersection or contact at a vertex or edge',
    evaluate:guarded((_,[solid,plane],kernel)=>{
      if(solid.approximate||plane.approximate||solid.points.length!==4||!plane.coordinates)
        return {status:'unsupported',reason:'四面体截面需要精确的顶点和平面'};
      const dual=compute(kernel,{protocolVersion:1,op:'point',point:plane.coordinates}) as {reality:string};
      if(dual.reality!=='real')return {status:'unsupported',reason:'四面体截面需要实平面'};
      const ring=sectionRing(kernel,solid.points,plane.coordinates);
      return typeof ring==='string'?invalid(ring):evaluatePolygon(kernel,ring);
    })
  });
  function add(name:string,kind:ToolSpecification['output'],evaluate:ToolSpecification['evaluate']){
    registry.register({
      reference:basicReference(name),output:kind,guarantee:'exact-supported-field',
      inputs:name==='Polygon'?['point','point','point']:['polygon'],
      ...name==='Polygon'&&{expressionInputs:polygonInputs},
      domain:'Ordered simple polygon of finite coplanar real vertices',
      degeneracy:'Repeated vertices, collinear initial triple, crossing or overlapping edges',
      evaluate:guarded(evaluate),
    });
  }
  add('Polygon','polygon',(_,inputs,kernel)=>{
    if(inputs.some(p=>p.approximate||!p.coordinates))return {status:'unsupported',reason:'多边形需要精确的顶点坐标'};
    return evaluatePolygon(kernel,inputs.map(p=>p.coordinates!));
  });
  add('PolygonEdge','segment',(d,[polygon],kernel)=>{
    const indices=d.parameters.indices??[],n=polygon.points.length;
    const [i,j=(i+1)%n]=indices;
    if(indices.length>2||!Number.isInteger(i)||i<0||i>=n||j!==(i+1)%n)return invalid('请选择多边形的一条边');
    return output(kernel,{kind:'segment',points:d.parameters.scalars?.[0]==='-1'?[polygon.points[j],polygon.points[i]]:[polygon.points[i],polygon.points[j]],extent:'segment'});
  });
  add('PolygonVertex','point',(d,[polygon],kernel)=>{
    const indices=d.parameters.indices??[],i=indices[0];
    if(indices.length!==1||!Number.isInteger(i)||i<0||i>=polygon.points.length)return invalid('多边形顶点序号超出范围');
    const coordinates=polygon.points[i];
    return output(kernel,{kind:'point',coordinates,points:[coordinates]});
  });
  add('PolygonPlane','plane',(_,[polygon],kernel)=>{
    if(!polygon.coordinates)return invalid('多边形缺少所在平面');
    return output(kernel,{kind:'plane',points:polygon.points.slice(0,3),coordinates:polygon.coordinates});
  });
  add('PolygonAreaOf','scalar',(_,[polygon],kernel)=>output(kernel,
    compute(kernel,{protocolVersion:1,op:'construct',tool:'PolygonArea',points:polygon.points}) as GeometryValue));
}
