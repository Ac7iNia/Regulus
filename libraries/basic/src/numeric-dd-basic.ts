import type {ConstructionDefinition,ConstructionResult,GeometryValue,NumericCertificate,ScalarValue} from '@projective3d/contracts';
import {checkedValue,dd,ddAdd,ddSub,ddMul,ddDiv,ddSqrt,ddAtan2,ddUnary,numericCertificate,numericPaths,
  propagateCertificate,tetrahedronFaces,type DD} from '@projective3d/library';
import {bounded,shapeCondition,validRadius} from './numeric-vector.ts';
import {rememberPlane,sectionOrientation} from './numeric-branch.ts';
import {type Triple,add,sub,mul,dot,cross,high,length,scale,one,zero,origin,unitRound,
  rational,pair,ddBasis,ddBall,unit,direction,normal,norm} from './numeric-dd-basic-source.ts';

const half=dd(.5),two=dd(2),minus=dd(-1);
const abs=(a:DD)=>a.hi<0?ddMul(minus,a):a;
const size=(p:readonly Triple[])=>Math.max(...p.map(scale));
const shape=(p:readonly Triple[])=>shapeCondition(p.map(high));
const offset=(p:Triple,u:Triple,k:DD=one)=>add(p,mul(u,k));
const foot=(p:Triple,a:Triple,u:Triple)=>offset(a,u,dot(sub(p,a),u));
const square=(x:DD)=>ddMul(x,x);
const sign=(a:DD)=>Math.sign(a.hi)||Math.sign(a.lo);
const reject=():never=>{throw new RangeError('无法稳定确定双倍精度构造');};

// Finite Euclidean operations share a single precision budget. Estimates use
// the unit-or-larger world scale for positions and the unit sphere for
// directions. High words are used for scale estimates, never as coordinates.
export function ddBasic(d:ConstructionDefinition,inputs:readonly GeometryValue[],args:readonly ScalarValue[],
  refs:readonly GeometryValue[],local?:NumericCertificate):ConstructionResult|undefined{
  const op=d.tool.name,sources=[...inputs,...refs],gains=sources.map(()=>1);
  let residual=local?.residual??0,condition=1,parameter=1;
  const resolution=sources.reduce((s,v)=>s+(v.precision?.errorBound??0),16*unitRound+(local?.errorBound??0));
  const measure=(...x:number[])=>{residual=Math.max(residual,...x.map(Math.abs));};
  function amplify(k:number,i?:number){
    if(!Number.isFinite(k)||k*resolution>=1)reject();
    condition=Math.max(condition,k);
    if(i===undefined)for(let j=0;j<inputs.length;j++)gains[j]=Math.max(gains[j],k);
    else gains[i]=Math.max(gains[i],k);
  }
  function arg(i:number){
    const x=args[i],s=x?.exact??d.parameters.scalars?.[i];
    if(x&&x.exact===undefined)return pair(x.numericPair,x.approximation);
    // Serialized path parameters can be literal decimals instead of the
    // canonical rationals returned by the expression evaluator.
    return s===undefined?reject():s.includes('.')?dd(s):rational(s);
  }
  function index(max:number){
    const x=arg(0);
    if(x.lo!==0||!Number.isInteger(x.hi)||x.hi<1||x.hi>max||args[0]&&args[0].exact===undefined)reject();
    return x.hi;
  }
  function finish(result:Extract<ConstructionResult,{status:'valid'}>){
    if(result.display?.some(p=>!bounded(p)))return;
    let bound=condition*(residual+16*unitRound)+parameter*(local?.errorBound??0);
    for(const [i,v] of sources.entries()){
      const gain=i<inputs.length?gains[i]:parameter;
      // The graph adds each upstream bound once, including reference slots.
      bound+=v.approximate?(gain-1)*v.precision!.errorBound:gain*8*unitRound;
    }
    const precision=numericCertificate('dd',residual,bound);
    if(!propagateCertificate(sources.map(v=>v.precision),precision).certified)return;
    return {...result,value:checkedValue(result.value,precision)};
  }
  function point(p:Triple){
    const previewPoint=high(p);
    return finish({status:'valid',value:{kind:'point',points:[],approximate:true,numericComponents:p,previewPoint},display:[previewPoint]});
  }
  function scalar(x:DD,dimension:number,cosine?:DD){
    const angleCosine=cosine&&{dimension:0,approximation:cosine.hi,numericPair:cosine};
    return finish({status:'valid',display:[],value:{kind:'scalar',points:[],approximate:true,
      scalar:{dimension,approximation:x.hi,numericPair:x,angleCosine}}});
  }
  function form(p:readonly Triple[]){
    const previewBasis=p.map(high);
    amplify(shapeCondition(previewBasis));
    const extent=d.kind==='line'||d.kind==='segment'?d.parameters.extent??(d.kind==='segment'?'segment':'line'):undefined;
    return finish({status:'valid',display:previewBasis,value:{kind:d.kind,extent,points:[],approximate:true,
      numericComponents:p.flat(),previewBasis}});
  }
  function planeAt(a:Triple,n:Triple){
    const u=unit(cross(n,Math.abs(n[0].hi)<.8?[one,zero,zero]:[zero,one,zero]));
    return form([a,add(a,u),add(a,cross(n,u))]);
  }
  function round(center:Triple,r:DD,n?:Triple,rim:readonly Triple[]=[]){
    if(!validRadius(r.hi))return;
    amplify(scale(center)/r.hi);
    for(const x of rim){
      const delta=sub(x,center);
      measure(ddSub(norm(delta),r).hi/r.hi);
      if(n)measure(dot(n,delta).hi/r.hi);
    }
    if(n)measure(ddSub(dot(n,n),one).hi);
    else for(const x of center)measure(ddSub(ddSub(ddAdd(x,r),x),r).hi/r.hi,ddAdd(ddSub(ddSub(x,r),x),r).hi/r.hi);
    const c=high(center),sphere={center:c,radius:r.hi},circle=n&&{...sphere,normal:high(n)};
    const value:GeometryValue={kind:d.kind,points:[],approximate:true,previewBall:circle??sphere,
      numericComponents:[...center,r,...(n??[])]};
    if(circle)rememberPlane(circle,op==='CircleThreePoints'?rim:op==='IntersectSpherePlane'?basis(1):basis(2)??[]);
    if(!n)numericPaths.set(value,{field:([x,y,z])=>Math.hypot(x-c[0],y-c[1],z-c[2])-r.hi});
    return finish({status:'valid',display:[c],value,...circle?{circle}:{sphere}});
  }
  const data=inputs.map(v=>v.kind==='circle'||v.kind==='sphere'?[]:ddBasis(v));
  const basis=(i:number)=>data[i],pos=(i:number)=>data[i][0];
  function axis(i:number){
    amplify(shape(basis(i)),i);
    return basis(i).length===2?direction(basis(i)):normal(basis(i));
  }
  function weights(ps:readonly Triple[],ws:readonly DD[],dynamic=false){
    const sum=ws.reduce(ddAdd,zero),total=ws.reduce((s,x)=>s+Math.abs(x.hi),0);
    if(!(Math.abs(sum.hi)>resolution*total))reject();
    const out=ps.reduce((p,a,i)=>offset(p,a,ddDiv(ws[i],sum)),origin);
    const k=size(ps)/scale(out)*total/Math.abs(sum.hi);
    amplify(k);
    if(dynamic){
      parameter=Math.max(1,...ps.map((x,i)=>length(sub(x,out))*Math.max(1,Math.abs(ws[i].hi))/(Math.abs(sum.hi)*scale(out))));
      condition=Math.max(condition,parameter);
    }
    const delta=ps.reduce((p,a,i)=>offset(p,sub(a,out),ws[i]),origin);
    measure(length(delta)/(Math.abs(sum.hi)*scale(out)));
    return out;
  }
  // Solve twice the equal-distance equations in translated coordinates.
  // Substituting all rim points also checks the sign of the oriented volume.
  function circum(ps:readonly Triple[]){
    const [a,b,c,e]=ps,u=sub(b,a),v=sub(c,a),n=cross(u,v),w=e?sub(e,a):n;
    const volume=dot(n,w),inv=ddDiv(half,volume);
    let r=add(mul(cross(v,w),dot(u,u)),mul(cross(w,u),dot(v,v)));
    if(e)r=offset(r,n,dot(w,w));
    const center=offset(a,r,inv),radius=norm(sub(center,a));
    amplify(shape(ps)*(1+radius.hi/scale(center)));
    for(const p of ps)measure(ddSub(norm(sub(center,p)),radius).hi/radius.hi);
    if(!e)measure(dot(sub(center,a),unit(n)).hi/radius.hi);
    return {center,radius,n:e?undefined:unit(n)};
  }
  function center(ps:readonly Triple[],ws:readonly DD[],incenter=false){
    const p=weights(ps,ws);
    if(incenter){
      const distances=ps.map((_,i)=>{
        const f=ps.filter((_,j)=>i!==j),v=sub(p,f[0]);
        return f.length===3?abs(dot(v,normal(f))):norm(cross(v,direction(f)));
      });
      for(const r of distances)measure(ddSub(r,distances[0]).hi/distances[0].hi);
      if(op==='Insphere'){
        amplify(size(ps)/distances[0].hi);
        return round(p,distances[0]);
      }
    }
    return point(p);
  }
  if(/^(Centroid|Incenter|Circumcenter|MongePoint|Symmedian)(Points)?$/.test(op)||op==='Insphere'||op==='Circumsphere'){
    const ps=data.flat(),sym=op.startsWith('Symmedian');
    amplify(shape(ps)*(sym?2:1));
    if(op.startsWith('Centroid'))return center(ps,[one,one,one,one]);
    if(op.startsWith('Incenter')||sym||op==='Insphere'){
      const ws=tetrahedronFaces.map(([i,j,k])=>{
        const n=cross(sub(ps[i],ps[k]),sub(ps[j],ps[k]));
        return sym?dot(n,n):norm(n);
      });
      return center(ps,ws,!sym);
    }
    const {center:o,radius}=circum(ps);
    if(op==='Circumsphere')return round(o,radius,undefined,ps);
    if(op.startsWith('MongePoint')){
      const out=sub(ps.reduce((p,x)=>offset(p,x,half),origin),o);
      amplify(shape(ps)*(size(ps)+scale(o))/scale(out));
      return point(out);
    }
    return point(o);
  }
  if(/^(?:Triangle(Center|Side|Area)(Frame)?|Brocard[12]|(?:Reverse)?AreaVector)$/.test(op)||op==='TriangleCenterFaces'){
    const ps=op==='TriangleCenterFaces'?tetrahedronFaces[Number(d.parameters.scalars?.[1])-1]?.map(i=>basis(0)[i]):data.flat();
    if(!ps||ps.length!==3)return;
    const [a,b,c]=ps,u=sub(b,a),v=sub(c,a);
    amplify(2*shape(ps));
    if(op.endsWith('AreaVector')){
      const area=mul(cross(u,v),op==='AreaVector'?half:dd(-.5));
      for(const edge of [u,v])measure(dot(area,edge).hi/(length(area)*length(edge)));
      const previewVector=high(area),previewBasis=[high(origin),previewVector];
      return finish({status:'valid',display:previewBasis,value:{kind:'vector',points:[],approximate:true,
        numericComponents:area,previewVector,previewVectorDimension:2,previewBasis}});
    }
    if(op.startsWith('Brocard')){
      const step=op==='Brocard1'?2:1,squares=[sub(c,b),v,u].map(edge=>dot(edge,edge));
      const ws=squares.map((x,i)=>ddMul(x,squares[(i+step)%3])),sum=ws.reduce(ddAdd,zero);
      const out=weights(ps,ws);
      // Divide all weights by the product of side squares. Only the
      // reciprocal of the omitted square remains. Its log derivative
      // is bounded by four times the vertex error divided by that side.
      const gain=ws.reduce((g,w,i)=>g+4*ddDiv(w,sum).hi*length(sub(ps[i],out))/
        Math.sqrt(squares[(i+3-step)%3].hi),1);
      amplify(gain*size(ps)/scale(out));
      return point(out);
    }
    if(op.startsWith('TriangleArea'))return scalar(ddMul(norm(cross(u,v)),half),2);
    const sides=[norm(sub(c,b)),norm(v),norm(u)];
    if(op.startsWith('TriangleSide'))return scalar(sides[index(3)-1],1);
    const k=index(6);
    if(k===1||k===2||k===6)return center(ps,sides.map(l=>k===2?one:k===6?square(l):l),k===1);
    const {center:o}=circum(ps);
    if(k===3)return point(o);
    const h=sub(add(add(a,b),c),mul(o,two)),out=k===4?h:mul(add(o,h),half);
    amplify(shape(ps)*(3*size(ps)+2*scale(o))/scale(out)*(k===4?1:.5));
    return point(out);
  }
  function angle(u:Triple,v:Triple,mode:'rays'|'carriers'|'linePlane'='rays'){
    const c=dot(u,v),s=norm(cross(u,v));
    const [y,x]=mode==='linePlane'?[abs(c),s]:[s,mode==='rays'?c:abs(c)];
    const theta=ddAtan2(y,x);
    measure(ddSub(ddAdd(square(x),square(y)),one).hi,ddSub(ddUnary('cos',theta),x).hi,ddSub(ddUnary('sin',theta),y).hi);
    return scalar(theta,0,x);
  }
  function bisect(u:Triple,v:Triple,carriers=false){
    const orient=(a:Triple)=>(a.find(x=>x.hi)?.hi??0)<0?mul(a,minus):a;
    if(carriers){u=orient(u);v=orient(v);}
    const n=cross(u,v);
    amplify(2/length(n));
    const delta=(index(2)===2)!==(carriers&&dot(u,v).hi<0)?minus:one;
    const r=unit(offset(u,v,delta));
    measure(dot(r,unit(n)).hi,ddSub(abs(dot(r,u)),abs(dot(r,v))).hi);
    return r;
  }
  function extent(i:number,t:DD){
    const e=inputs[i].extent;
    if((e==='segment'||e==='ray')&&(sign(t)<0||e==='segment'&&sign(ddSub(t,one))>0))reject();
  }
  function lines(){
    const u=axis(0),v=axis(1),n=cross(u,v),delta=sub(pos(1),pos(0)),det=dot(n,n);
    const t=ddDiv(dot(cross(delta,v),n),det),s=ddDiv(dot(cross(delta,u),n),det);
    const p=offset(pos(0),u,t),q=offset(pos(1),v,s),k=scale(p);
    for(const [i,x] of [t,s].entries()){
      amplify((size(basis(i))+Math.abs(x.hi))/(k*length(n)),i);
      if(op==='IntersectLines')extent(i,ddDiv(x,norm(sub(basis(i)[1],pos(i)))));
    }
    measure(length(sub(p,q))/k,length(cross(sub(p,pos(0)),u))/k,length(cross(sub(p,pos(1)),v))/k);
    return {p,u,v};
  }
  function planes(){
    const n=axis(0),m=axis(1),dir=cross(n,m),u=unit(dir),v=cross(u,n);
    const p=offset(pos(0),v,ddDiv(dot(m,sub(pos(1),pos(0))),dot(m,v)));
    for(const [i,w] of [n,m].entries()){
      const delta=sub(p,pos(i));
      amplify((size(basis(i))+length(delta))/(length(dir)*scale(p)),i);
      measure(dot(delta,w).hi/scale(p),dot(u,w).hi);
    }
    return {p,u,n,m};
  }
  switch(op){
    case 'FaceTriangle':return form(tetrahedronFaces[index(4)-1].map(i=>basis(0)[i]));
    case 'TriangleEdge':case 'TetrahedronEdge':case 'TetrahedronFace':{
      const ids=d.parameters.indices??[];
      if(ids.length!==(d.kind==='plane'?3:2)||new Set(ids).size!==ids.length||ids.some(i=>!basis(0)[i]))return;
      return form(ids.map(i=>basis(0)[i]));
    }
    case 'TrianglePlane':return form(data.flat());
    case 'TrianglePoint':case 'TrianglePointFrame':{
      const ps=data.flat();
      amplify(shape(ps));
      return point(weights(ps,[arg(0),arg(1),arg(2)],true));
    }
    case 'PointOnLine':case 'PointOnPlane':{
      const [a,b,c]=basis(0),t=arg(0),s=c?arg(1):zero;
      extent(0,t);
      // At the exact midpoint, add before scaling. The input uncertainty
      // still depends on the translation, but halving is a binary shift.
      if(!c&&t.hi===.5&&t.lo===0){
        const p=mul(add(a,b),half);
        gains[0]=Math.max(1,size(basis(0))/scale(p));
        parameter=Math.max(1,length(sub(b,a))/scale(p));
        measure(length(add(sub(a,p),sub(b,p)))/scale(p));
        direction(basis(0));
        return point(p);
      }
      const u=sub(b,a),v=c?sub(c,a):origin;
      const p=offset(offset(a,u,t),v,s),k=scale(p);
      amplify(size(basis(0))*(Math.abs(ddSub(ddSub(one,t),s).hi)+Math.abs(t.hi)+Math.abs(s.hi))/k);
      parameter=Math.max(1,length(u)*Math.max(1,Math.abs(t.hi))/k,length(v)*Math.max(1,Math.abs(s.hi))/k);
      // The affine sum can be exact even at a large translation. Inspect
      // the reverse sum instead of multiplying every rounding by the offset.
      measure(length(sub(sub(sub(p,mul(v,s)),mul(u,t)),a))/k);
      if(c)measure(dot(sub(p,a),normal(basis(0))).hi/k);
      else measure(length(cross(sub(p,a),direction(basis(0))))/k);
      return point(p);
    }
    case 'FaceCenter':case 'Altitude':case 'TriangleAngle':case 'TriangleAngleCosine':{
      const ps=data.flat(),i=index(ps.length)-1,rest=ps.filter((_,j)=>j!==i),a=ps[i];
      amplify(2*shape(ps));
      if(op==='FaceCenter')return center(rest,[one,one,one]);
      if(op==='Altitude'){
        const n=normal(rest),p=offset(a,n,dot(n,sub(rest[0],a)));
        measure(dot(n,sub(p,rest[0])).hi/scale(p));
        return form([a,p]);
      }
      const u=unit(sub(rest[0],a)),v=unit(sub(rest[1],a));
      return op==='TriangleAngle'?angle(u,v):scalar(dot(u,v),0);
    }
    case 'CircleThreePoints':case 'SphereFourPoints':{
      const ps=data.flat(),{center,radius,n}=circum(ps);
      return round(center,radius,n,ps);
    }
    case 'CircleAxisPoint':{
      const n=axis(0),p=foot(pos(1),pos(0),n),r=norm(sub(pos(1),p));
      amplify((size(basis(0))+length(sub(pos(1),pos(0))))/Math.min(scale(p),r.hi));
      measure(length(cross(sub(p,pos(0)),n))/r.hi);
      return round(p,r,n,[pos(1)]);
    }
    case 'CircleCenterPointPlane':case 'CircleCenterPointTriangle':{
      const n=axis(2),r=norm(sub(pos(1),pos(0)));
      for(const i of [0,1]){
        const delta=sub(pos(i),pos(2));
        measure(dot(delta,n).hi/r.hi);
        amplify((size(basis(2))+length(delta))/r.hi,2);
      }
      return round(pos(0),r,n,[pos(1)]);
    }
    case 'Foot':case 'PlaneFoot':case 'PerpendicularLineLine':{
      const a=pos(0),b=pos(1),u=axis(1),plane=op==='PlaneFoot';
      const p=plane?offset(a,u,dot(sub(b,a),u)):foot(a,b,u),k=scale(p);
      amplify(scale(a)/k,0);
      amplify((size(basis(1))+length(sub(a,b)))/k,1);
      measure(dot(sub(p,plane?b:a),u).hi/k,length(cross(sub(p,plane?a:b),u))/k);
      return op==='PerpendicularLineLine'?form([a,p]):point(p);
    }
    case 'ParallelLine':case 'PerpendicularLinePlane':return form([pos(0),add(pos(0),axis(1))]);
    case 'PerpendicularLineTetrahedron':{
      if(d.parameters.scalars?.length!==1||!/^[1-4]$/.test(d.parameters.scalars[0]))return;
      const face=tetrahedronFaces[index(4)-1].map(i=>basis(1)[i]);
      amplify(shape(face),1);
      return form([pos(0),add(pos(0),normal(face))]);
    }
    case 'PlanePointLine':return form([...basis(1),pos(0)]);
    case 'PlaneLines':{
      const [a,b]=basis(0),[c,e]=basis(1),u=axis(0);
      const area=(p:Triple)=>length(cross(u,sub(p,a)));
      const [p,q]=area(c)>area(e)?[c,e]:[e,c];
      measure(dot(sub(q,a),normal([a,b,p])).hi/scale(q));
      return form([a,b,p]);
    }
    case 'ParallelPlane':case 'PerpendicularPlanePointLine':return planeAt(pos(0),axis(1));
    case 'PerpendicularPlaneLinePlane':return form([...basis(0),add(pos(0),axis(1))]);
    case 'AngleVectors':{
      for(const i of [0,1])amplify(scale(pos(i))/length(pos(i)),i);
      return angle(unit(pos(0)),unit(pos(1)));
    }
    case 'Angle':case 'AngleBisector':{
      for(const i of [0,2])amplify(shape([pos(1),pos(i)]));
      const p=pos(1),u=unit(sub(pos(0),p)),v=unit(sub(pos(2),p));
      return op==='Angle'?angle(u,v):form([p,add(p,bisect(u,v))]);
    }
    case 'AnglePointLinePoint':{
      const u=axis(1);
      function ray(a:Triple){
        const p=foot(a,pos(1),u);
        amplify((size(basis(1))+length(sub(a,pos(1))))/length(sub(p,a)));
        return unit(sub(a,p));
      }
      return angle(ray(pos(0)),ray(pos(2)));
    }
    case 'AngleLines':case 'AnglePlanes':return angle(axis(0),axis(1),'carriers');
    case 'AngleLinePlane':return angle(axis(0),axis(1),'linePlane');
    case 'DihedralAngle':case 'AngleBisectorPlanePoints':{
      const a=[pos(0),pos(1),pos(2)],b=[pos(0),pos(1),pos(3)];
      amplify(Math.max(shape(a),shape(b)));
      return op==='DihedralAngle'?angle(normal(a),normal(b)):planeAt(pos(0),bisect(normal(a),normal(b)));
    }
    case 'IntersectLines':case 'AngleBisectorLines':{
      const {p,u,v}=lines();
      return op==='IntersectLines'?point(p):form([p,add(p,bisect(u,v,true))]);
    }
    case 'IntersectPlanes':case 'AngleBisectorPlane':{
      const {p,u,n,m}=planes();
      return op==='IntersectPlanes'?form([p,add(p,u)]):planeAt(p,bisect(n,m,true));
    }
    case 'IntersectLinePlane':{
      const a=pos(0),u=sub(basis(0)[1],a),n=axis(1),den=dot(n,u);
      const t=ddDiv(dot(n,sub(pos(1),a)),den),p=offset(a,u,t);
      extent(0,t);
      for(const i of [0,1])amplify((size(basis(i))+length(sub(p,pos(i))))*length(u)/(scale(p)*Math.abs(den.hi)),i);
      measure(dot(n,sub(p,pos(1))).hi/scale(p),length(cross(sub(p,a),axis(0)))/scale(p));
      return point(p);
    }
    case 'IntersectSpherePlane':case 'IntersectSpheres':{
      const {center:a,radius:r}=ddBall(inputs[0]);
      let n:Triple,h:DD,separation=1,maxRadius=r.hi;
      const other=op==='IntersectSpheres'?ddBall(inputs[1]):undefined;
      if(other){
        const delta=sub(other.center,a),d=norm(delta),s=other.radius;
        n=unit(delta);
        h=ddMul(half,ddAdd(d,ddDiv(ddMul(ddSub(r,s),ddAdd(r,s)),d)));
        maxRadius=Math.max(maxRadius,s.hi);
        separation=Math.max(1,maxRadius/d.hi);
      }else{
        n=axis(1);
        h=dot(sub(pos(1),a),n);
      }
      const p=offset(a,n,h),radius=ddSqrt(ddMul(ddSub(r,h),ddAdd(r,h)));
      const k=Math.max(1,maxRadius/radius.hi)*separation/Math.min(radius.hi,scale(p));
      const balls=other?[{center:a,radius:r},other]:[{center:a,radius:r}];
      for(const [i,b] of balls.entries()){
        const delta=sub(p,b.center),s=b.radius.hi;
        amplify(Math.max(scale(b.center),s)*k,i);
        measure(length(cross(delta,n))/s,ddSub(ddAdd(dot(delta,delta),square(radius)),square(b.radius)).hi/(s*s));
      }
      if(!other){
        amplify((size(basis(1))+length(sub(p,pos(1))))*k,1);
        measure(dot(sub(p,pos(1)),n).hi/radius.hi);
      }
      return round(p,radius,n);
    }
    case 'IntersectLineSphere':case 'IntersectLineCircle':case 'IntersectCirclePlane':{
      const section=op==='IntersectCirclePlane',i=section?0:1,branch=index(2);
      const {center,radius,n}=ddBall(inputs[i]);
      let a:Triple,u:Triple,conditionPlane=1;
      if(section){
        if(!n)return;
        const m=axis(1),dir=cross(n,m);
        u=unit(dir);
        // The kernel uses a positive last free spatial coordinate.
        if(sectionOrientation(high(dir),resolution,unitRound,inputs[i].previewBall,n,basis(1))<0)u=mul(u,minus);
        const v=cross(u,n);
        conditionPlane=1/length(dir);
        a=offset(center,v,ddDiv(dot(m,sub(pos(1),center)),dot(m,v)));
      }else{
        a=pos(0);
        u=axis(0);
      }
      const delta=sub(a,center),h=dot(u,delta),closest=sub(delta,mul(u,h)),dist=norm(closest);
      const slope=n?dot(u,n):zero;
      let t:DD;
      if(!section&&n&&Math.abs(slope.hi)>resolution){
        if(branch!==1)return;
        t=ddDiv(dot(n,sub(center,a)),slope);
      }else{
        if(n&&!section)measure(dot(delta,n).hi/radius.hi);
        const root=ddSqrt(ddMul(ddSub(radius,dist),ddAdd(radius,dist)));
        if(!(root.hi>0))return;
        t=ddSub(branch===1?root:ddMul(root,minus),h);
      }
      const p=offset(a,u,t),v=sub(p,center),r=radius.hi;
      const angle=Math.max(Math.abs(slope.hi),Math.abs(dot(v,u).hi)/r);
      const gain=conditionPlane/(angle*Math.min(scale(p),r));
      amplify(Math.max(scale(center),r)*gain,i);
      amplify((size(basis(1-i))+length(sub(p,pos(1-i))))*gain,1-i);
      measure(ddSub(norm(v),radius).hi/r,length(cross(sub(p,a),u))/scale(p));
      if(n)measure(dot(v,n).hi/r);
      if(section)measure(dot(sub(p,pos(1)),normal(basis(1))).hi/scale(p));
      else extent(0,ddDiv(t,norm(sub(basis(0)[1],a))));
      return point(p);
    }
  }
}
