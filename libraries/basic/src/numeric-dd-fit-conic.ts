import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {dd,ddAdd as plus,ddSub as minus,ddMul as times,ddDiv as div,ddSqrt,numericConicResult,
  output,type DD,type NumericConicChart} from '@projective3d/library';
import {add,cross,ddBall,ddBasis,direction,dot,high,length,mul,norm,normal,one,scale,sub,unit,unitRound,words,zero,
  type Triple} from './numeric-dd-basic-source.ts';
import {abs,attempt,finish,fitDirection,half,inner,mean,neg,offset,point,readWords,simpleRoot,sourceError,sq,two} from './numeric-dd-fit.ts';
import {checkFitAxis,orientation,rememberPlane,sectionOrientation} from './numeric-branch.ts';
import {bounded,shapeCondition} from './numeric-vector.ts';

type Chart={origin:Triple;x:Triple;y:Triple;scale:DD;a:DD;c:DD;e:DD;f:DD};
type Model={chart:Chart;estimate:number;residual:number};
const twice=(x:DD)=>times(two,x);
const diff=(a:DD,b:DD,c:DD,d:DD)=>minus(times(a,b),times(c,d));
function terms([u,v,w]:Triple){
  return [sq(u),twice(times(u,v)),sq(v),twice(times(u,w)),twice(times(v,w)),sq(w)];
}
function adj([a,b,c,d,e,f]:DD[]){
  return [diff(c,f,e,e),diff(d,e,b,f),diff(a,f,d,d),diff(b,e,c,d),diff(b,d,a,e),diff(a,c,b,b)];
}
function toLocal(p:Triple,{origin,x,y,scale:r}:Pick<Chart,'origin'|'x'|'y'|'scale'>):Triple{
  const d=sub(p,origin);
  return [div(dot(d,x),r),div(dot(d,y),r),one];
}
function orthogonality({x,y}:Chart){
  return Math.max(abs(minus(dot(x,x),one)),abs(minus(dot(y,y),one)),abs(dot(x,y)));
}
function readChart(v:GeometryValue):Chart{
  const h=v.previewConic;
  if(!h||v.conic?.rank!==3||!(h.scale>0)||!h.a||!h.c&&!h.e)throw new RangeError('缺少可用的圆锥曲线');
  const data=readWords(v,[...h.origin,...h.x,...h.y,h.scale,h.a,h.c,h.e,h.f]);
  const chart={origin:words(data),x:words(data.slice(3)),y:words(data.slice(6)),scale:data[9],
    a:data[10],c:data[11],e:data[12],f:data[13]};
  if(orthogonality(chart)>1e-28)throw new RangeError('圆锥曲线坐标架精度不足');
  return chart;
}

function focal(inputs:readonly GeometryValue[],hyperbola:boolean):Model{
  const [a,b,p]=inputs.map(v=>ddBasis(v)[0]);
  const origin=mul(add(a,b),half),x=unit(sub(b,a)),r=sub(p,origin);
  const normal=cross(x,r),y=cross(unit(normal),x);
  const h=times(half,norm(sub(b,a))),sum=times(half,plus(norm(sub(p,a)),norm(sub(p,b))));
  // The half-difference of the focal distances is h*|x|/sum. Recover
  // the smaller squared semiaxis from the product identity near a focus.
  const u=dot(x,r),v=dot(y,r),difference=div(times(h,u.hi<0?neg(u):u),sum);
  let b2=times(minus(sum,h),plus(sum,h)),d2=times(minus(h,difference),plus(h,difference));
  if(b2.hi>d2.hi)d2=div(sq(times(h,v)),b2);
  else b2=div(sq(times(h,v)),d2);
  const major=hyperbola?difference:sum,minor=ddSqrt(hyperbola?d2:b2);
  const size=major.hi>minor.hi?major:minor,A=sq(div(minor,size)),B=sq(div(major,size));
  const chart={origin,x,y,scale:size,a:A,c:hyperbola?neg(B):B,e:zero,f:neg(times(A,B))};
  const focus=times(size,ddSqrt(minus(div(chart.f,chart.c),div(chart.f,chart.a))));
  const residual=Math.max(length(sub(offset(origin,x,neg(focus)),a)),length(sub(offset(origin,x,focus),b)))/size.hi;
  const condition=Math.max(1,length(r)/h.hi)/Math.min(h.hi,length(normal),major.hi,minor.hi);
  const estimate=condition*inputs.reduce((s,input,i)=>s+sourceError(input)*scale([a,b,p][i]),0);
  return {chart,residual,estimate};
}

function parabola(inputs:readonly GeometryValue[]):Model{
  const line=ddBasis(inputs[0]),p=ddBasis(inputs[1])[0],x=direction(line);
  const foot=offset(line[0],x,dot(x,sub(p,line[0]))),delta=sub(p,foot);
  const origin=mul(add(foot,p),half),y=unit(delta),r=norm(delta);
  const chart={origin,x,y,scale:r,a:one,c:zero,e:neg(one),f:zero};
  const t=times(r,half),residual=Math.max(length(sub(offset(origin,y,t),p)),
    length(cross(sub(offset(origin,y,neg(t)),line[0]),x)))/r.hi;
  const lever=length(sub(p,line[0]))/length(sub(line[1],line[0]));
  const estimate=(sourceError(inputs[0])*(1+lever)*Math.max(...line.map(scale))+sourceError(inputs[1])*scale(p))/r.hi;
  return {chart,residual,estimate};
}

// A single Jacobi rotation diagonalizes the two-dimensional quadratic
// block without passing the angle, sine or cosine through binary64.
function diagonal([a,b,c,d,e,f]:DD[],frame:Pick<Chart,'origin'|'x'|'y'|'scale'>,noise:number,dual:boolean):Model{
  // In the dual chart the last column is the pole of the line at infinity.
  // Removing its center before diagonalization directly gives the signed
  // squared semiaxes, avoiding an ill-scaled adjugate and a second solve.
  let center=frame.origin;
  if(dual){
    const u=div(d,f),v=div(e,f);
    center=offset(offset(frame.origin,frame.x,times(u,frame.scale)),frame.y,times(v,frame.scale));
    a=minus(sq(u),div(a,f));b=minus(times(u,v),div(b,f));c=minus(sq(v),div(c,f));
    noise*=(1+Math.hypot(abs(u),abs(v)))/abs(f);
  }
  const delta=minus(a,c),twob=twice(b),gap=ddSqrt(plus(sq(delta),sq(twob)));
  const t=gap.hi<=noise?zero:div(twob,plus(delta,delta.hi<0?neg(gap):gap));
  const co=div(one,ddSqrt(plus(one,sq(t)))),si=times(co,t);
  const x=add(mul(frame.x,co),mul(frame.y,si)),y=sub(mul(frame.y,co),mul(frame.x,si));
  const l=plus(a,times(b,t)),m=minus(c,times(b,t));
  const off=abs(minus(times(b,minus(sq(co),sq(si))),times(delta,times(co,si))));
  const axisGain=gap.hi>noise?1/gap.hi:1;
  if(dual){
    const chart={origin:center,x,y,scale:frame.scale,a:m,c:l,e:zero,f:neg(times(l,m))};
    const residual=Math.max(off,abs(minus(times(l,m),diff(a,c,b,b))));
    // Perturbations of either semiaxis have relative gain 1/(2 |lambda|).
    const condition=Math.max(1,.5/abs(l),.5/abs(m),axisGain);
    return {chart,residual,estimate:condition*(noise+residual)};
  }
  const du=plus(times(co,d),times(si,e)),dv=diff(co,e,si,d);
  const u=neg(div(du,l)),v=neg(div(dv,m));
  const k=plus(f,plus(times(du,u),times(dv,v)));
  const origin=offset(offset(frame.origin,x,times(u,frame.scale)),y,times(v,frame.scale));
  const chart={origin,x,y,scale:frame.scale,a:l,c:m,e:zero,f:k};
  // No rank, multiplicity or focal-axis decision is certified at an
  // unresolved singularity. An isotropic block can keep the input axes.
  const condition=Math.max(1,1/abs(l),1/abs(m),1/abs(k),axisGain);
  const residual=Math.max(off,abs(plus(times(l,u),du)),abs(plus(times(m,v),dv)));
  return {chart,residual,estimate:condition*(noise+residual)};
}

function interpolate(inputs:readonly GeometryValue[],dual:boolean):Model{
  const data=inputs.map(ddBasis),points=data.flat(),origin=mean(points);
  const largest=(vs:Triple[])=>vs.reduce((a,b)=>length(a)>length(b)?a:b);
  const relative=points.map(p=>sub(p,origin)),major=largest(relative),x=unit(major);
  // A very long tangent segment must not determine the scale of the
  // entire ellipse. Use RMS distances to the supporting lines.
  const r=dual?ddSqrt(div(data.reduce((s,line)=>{
    const n=cross(sub(line[0],origin),direction(line));
    return plus(s,dot(n,n));
  },zero),dd(data.length))):norm(major);
  const minor=largest(relative.map(p=>cross(x,p))),y=cross(unit(minor),x);
  const frame={origin,x,y,scale:r};
  const local=data.map(([a,b])=>{
    const p=toLocal(a,frame);
    return dual?unit(cross(p,toLocal(b,frame))):p;
  });
  const {q,residual,estimate}=fitDirection(local.map(terms));
  const [a,b,c,d,e,f]=q;
  const errors=local.map((p,i)=>{
    const [u,v]=data[i],err=sourceError(inputs[i]);
    const g=[dot(p,[a,b,d]),dot(p,[b,c,e]),dual?dot(p,[d,e,f]):zero] as const;
    if(!dual)return 2*length(g)*scale(u)*err/r.hi;
    // Differentiate l = a x b. At tangency the normalization term
    // vanishes because l^T Q* l = 0. Ignore the fixed third coordinate.
    const left=toLocal(u,frame),right=toLocal(v,frame);
    const planar=(p:Triple)=>Math.hypot(p[0].hi,p[1].hi);
    return 2*(scale(u)*planar(cross(right,g))+scale(v)*planar(cross(g,left)))*err/(r.hi*length(cross(left,right)));
  });
  const planeError=Math.hypot(...data.map((basis,i)=>Math.max(...basis.map(scale))*sourceError(inputs[i])))/length(minor);
  const result=diagonal(q,frame,Math.max(planeError,estimate(errors)),dual);
  return {...result,residual:Math.max(residual,result.residual)};
}

export function ddConic(id:string,inputs:readonly GeometryValue[],steps:number,radius:number){
  return attempt(()=>{
    const dual=id==='ConicLines';
    const model=id==='Parabola'?parabola(inputs):id==='Ellipse'||id==='Hyperbola'?focal(inputs,id==='Hyperbola'):
      interpolate(inputs,dual);
    const {chart,estimate}=model,{origin,x,y,scale:r,a,c,e,f}=chart;
    if(!(estimate<=1e-28&&r.hi>0&&a.hi&&bounded(high(origin))))return;
    const normal=cross(x,y);
    let residual=Math.max(model.residual,orthogonality(chart));
    // Rebuild every incidence in the final chart. For a line, use its
    // transformed covector and the adjugate of the final primal conic.
    const form=[a,zero,c,zero,e,f],dualForm=adj(form);
    for(const [i,input] of inputs.entries()){
      const local=ddBasis(input).map(p=>{
        residual=Math.max(residual,abs(dot(normal,sub(p,origin)))/r.hi);
        return toLocal(p,chart);
      });
      if(dual)residual=Math.max(residual,abs(inner(terms(unit(cross(local[0],local[1]))),dualForm))/Math.hypot(...dualForm.map(abs)));
      else if(id==='ConicPoints'||i===2)residual=Math.max(residual,abs(inner(terms(local[0]),form))/Math.max(...form.map(abs)));
    }
    if(!(residual<=1e-28))return;
    const display:NumericConicChart={origin:high(origin),x:high(x),y:high(y),scale:r.hi,a:a.hi,c:c.hi,e:e.hi,f:f.hi};
    rememberPlane(display,inputs.slice(0,3).flatMap(ddBasis));
    if(id==='ConicPoints'||dual)
      checkFitAxis(display,unitRound,()=>inputs.flatMap(input=>{
        const basis=ddBasis(input),offsets=basis.map(p=>high(mul(sub(p,origin),div(one,r))));
        return dual?[...offsets,high(direction(basis))]:offsets;
      }));
    return finish(inputs,numericConicResult(display,3,dual?3:undefined,steps,radius),
      [...origin,...x,...y,r,a,c,e,f],residual,estimate);
  });
}

export function ddCarrierPlane(v:GeometryValue,kernel:KernelPort){
  return attempt(()=>{
    let p:Triple,n:Triple;
    if(v.previewConic){
      const chart=readChart(v);
      p=chart.origin;n=unit(cross(chart.x,chart.y));
    }else{
      const ball=ddBall(v);
      if(!ball.n)return;
      p=ball.center;n=ball.n;
    }
    const x=unit(cross(n,abs(n[0])<.8?[one,zero,zero]:[zero,one,zero])),y=cross(n,x);
    const basis=[p,add(p,x),add(p,y)],previewBasis=basis.map(high);
    const residual=length(cross(n,unit(cross(sub(basis[1],p),sub(basis[2],p)))));
    return finish([v],output(kernel,{kind:'plane',points:[],approximate:true,previewBasis}),
      basis.flat(),residual,scale(p)*(sourceError(v)+8*unitRound));
  });
}

export function ddConicSection(inputs:readonly GeometryValue[],branch:string){
  return attempt(()=>{
    const plane=inputs[1].kind==='plane',other=inputs[plane?1:0],curve=inputs[plane?0:1];
    const chart=readChart(curve),{origin,x,y,scale:r,a,c,e,f}=chart;
    const basis=ddBasis(other),n=cross(x,y),m=plane?normal(basis):undefined;
    const inputError=sourceError(other),chartError=sourceError(curve);
    const noise=chartError+inputError*shapeCondition(basis.map(high))+16*unitRound;
    let p=basis[0],d:Triple,t:DD|undefined,residual=0,gain=1;
    if(m){
      const line=cross(n,m);
      gain=1/length(line);
      d=unit(line);
      if(sectionOrientation(high(line),noise,unitRound,curve.previewConic,n,basis)<0)d=mul(d,neg(one));
      const v=cross(d,n);
      p=offset(origin,v,div(dot(m,sub(p,origin)),dot(m,v)));
    }else{
      d=direction(basis);
      const slope=dot(d,n);
      if(abs(slope)>noise){
        if(branch!=='1')return;
        gain=1/abs(slope);
        t=div(dot(n,sub(origin,p)),slope);
      }
    }
    const form=[a,zero,c,zero,e,f],normQ=Math.hypot(...form.map(abs));
    const du=dot(d,x),dv=dot(d,y),piercing=t!==undefined;
    if(t===undefined){
      const [u,v]=toLocal(p,chart);
      const aa=plus(times(a,sq(du)),times(c,sq(dv)));
      const b=twice(plus(times(times(a,u),du),times(plus(times(c,v),e),dv)));
      const root=simpleRoot(aa,b,inner(form,terms([u,v,one])),branch,noise*normQ);
      if(!root)return;
      t=times(root.t,r);
      residual=root.residual;
    }
    const hit=offset(p,d,t),[u,v]=toLocal(hit,chart);
    const gu=times(a,u),gv=plus(times(c,v),e);
    if(!piercing)gain*=Math.max(1,Math.hypot(abs(gu),abs(gv))/abs(plus(times(du,gu),times(dv,gv))));
    const drift=gain*noise*(Math.max(scale(p),scale(origin),scale(basis[0]),r.hi)+abs(t));
    const extent=other.extent;
    if((extent==='segment'||extent==='ray')&&t.hi<=drift||
      extent==='segment'&&minus(norm(sub(basis[1],p)),t).hi<=drift)return;
    // A transverse line only determines a plane piercing. Independently
    // require incidence with the conic and both supporting objects.
    residual=Math.max(residual,abs(inner(terms([u,v,one]),form))/normQ,abs(dot(n,sub(hit,origin)))/r.hi,
      (m?abs(dot(m,sub(hit,basis[0]))):length(cross(sub(hit,basis[0]),d)))/scale(hit));
    if(residual>1e-28)return {status:'unsupported',reason:'当前精度下交点不满足圆锥曲线与截面条件'};
    return point(inputs,hit,residual,drift/scale(hit));
  });
}

export function ddLandmark(command:string,value:GeometryValue,branch:string,kernel:KernelPort){
  return attempt(()=>{
    const chart=readChart(value),{origin,x,y,scale:r,a,c,e,f}=chart;
    let residual=orthogonality(chart),gain=1;
    if(command==='Center'&&c.hi)
      return point([value],origin,Math.max(residual,abs(e)),sourceError(value)*Math.max(abs(a)/abs(c),abs(c)/abs(a)));
    if(!['Focus','Vertex','Directrix'].includes(command)||!['1','2'].includes(branch))return;
    let axis:Triple,tangent:Triple,vertex:DD,focus:DD,plane:DD;
    if(!c.hi){
      if(branch!=='1')return;
      axis=y;tangent=x;vertex=zero;focus=neg(div(e,twice(a)));plane=neg(focus);
      gain=Math.max(abs(e)/abs(a),abs(a)/abs(e));
      residual=Math.max(residual,abs(plus(twice(times(a,focus)),e)));
    }else{
      const u=neg(div(f,a)),v=neg(div(f,c)),alongX=minus(u,v).hi>=0;
      const major=alongX?u:v,delta=alongX?minus(u,v):minus(v,u);
      axis=alongX?x:y;tangent=alongX?y:x;
      gain=Math.max(abs(u),abs(v))/abs(delta);
      if(!(major.hi>0)||!(delta.hi>0))return;
      const pivot=orientation(alongX?value.previewConic!.x:value.previewConic!.y,sourceError(value)+16*unitRound);
      const sign=(pivot<0)===(branch==='2')?one:neg(one);
      vertex=times(sign,ddSqrt(major));focus=times(sign,ddSqrt(delta));plane=div(major,focus);
      residual=Math.max(residual,abs(minus(sq(focus),delta))/abs(delta),abs(minus(sq(vertex),major))/abs(major));
    }
    const t=times(r,command==='Focus'?focus:command==='Vertex'?vertex:plane),p=offset(origin,axis,t);
    residual=Math.max(residual,abs(minus(dot(sub(p,origin),axis),t))/r.hi);
    gain*=Math.max(1,scale(origin)/scale(p),abs(t)/scale(p));
    if(command!=='Directrix')return point([value],p,residual,gain*sourceError(value));
    const other=add(p,tangent),previewBasis=[high(p),high(other)];
    residual=Math.max(residual,abs(dot(sub(other,p),axis)),c.hi?abs(minus(times(plane,focus),sq(vertex))):abs(plus(plane,focus)));
    return finish([value],output(kernel,{kind:'line',extent:'line',points:[],approximate:true,previewBasis}),
      [...p,...other],residual,gain*scale(p)*sourceError(value));
  });
}
