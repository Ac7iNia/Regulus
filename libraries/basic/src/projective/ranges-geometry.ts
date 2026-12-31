import type {ExactComplexInput as Z,GeometryValue as Value} from '@projective3d/contracts';
import {compute,geometryRequest} from '@projective3d/library';
import {pair} from '../singular-polynomial.ts';
import {Ranges,pack,requireRange,samples,zero,type Family,type MapPair,type V} from './ranges-math.ts';
import {isPerspective,pencilPerspective} from './perspective.ts';

export class Projectivities extends Ranges {
  isInvolution(v:Value){
    const rows=v.matrix?.entries;
    requireRange(rows&&!v.matrix?.dimension);
    if(rows.length===8&&rows[0].length===9){
      const [a,b]=this.read(v);
      const [[x],[,y]]=this.transition(b,a);
      return zero(this.add(x,y));
    }
    const n=rows.length;
    requireRange(n>=2&&n<=4&&rows.every(r=>r.length===n),'需要二至四阶方阵或一维对应');
    const e=this.basis(n).flat();
    const m2=rows.flatMap(r=>r.map((_,i)=>this.dot(r,rows.map(t=>t[i]))));
    return this.same(e,m2)&&!this.same(e,rows.flat());
  }
  root(z:Z):Z{
    const [a,b]=pair(z),sqrt=(x:string)=>this.f.real('sqrt('+x+')');
    if(b==='0'){
      try{return sqrt(a);}catch{return ['0',sqrt(this.f.mul('-1',a))];}
    }
    const r=sqrt(this.f.add(this.f.mul(a,a),this.f.mul(b,b)));
    const u=sqrt(this.f.mul('1/2',this.f.add(r,a)));
    const x:Z=[u,this.f.real('('+b+')/(2*('+u+'))')];
    requireRange(zero(this.sub(this.mul(x,x),z)),'当前数域无法验证平方根');
    return x;
  }
  fixed([src,dst]:MapPair,index:number){
    const [[a,b],[c,d]]=this.transition(dst,src);
    // s t' - t s' = b s² + (d-a) s t - c t², with s=0 retained.
    const e=this.sub(d,a);
    requireRange(!zero(e)||!zero(b)||!zero(c),'恒等对应的全部元素均不动');
    const uv=zero(c)?(index===1||zero(e)?samples[1]:[e,this.neg(b)]):
      [this.mul('2',c),this.add(e,this.mul(index===1?'1':'-1',this.root(this.add(this.mul(e,e),this.mul('4',this.mul(b,c))))))];
    requireRange(this.same(this.at(src,uv),this.at(dst,uv)));
    return this.value(src.kind,this.at(src,uv));
  }
  involution(values:readonly Value[],curve?:Value){
    const [a,b,c,d]=values;
    if(values.length===4){
      const src=this.family([a,b,c],curve),dst=this.family([b,a,d],curve);
      requireRange(this.same(this.at(dst,this.param(src,this.vector(d))),this.vector(c)));
      return pack(src,dst);
    }
    const kind=a.kind,x=this.vector(a),y=this.vector(b);
    requireRange(kind==='point'||kind==='line'||kind==='plane');
    if(curve){
      const src=this.chart(curve,x),m=[this.param(src,x),this.param(src,y)];
      const h=this.change(src,m);
      return pack(h,{kind,p:h.p.map((v,i)=>i%2?this.scale('-1',v):v)});
    }
    this.coordinates([x,y],x);
    requireRange(kind!=='line'||zero(this.klein(x,y)),'两条异面直线不能唯一确定母线族');
    return pack({kind,p:[x,y]},{kind,p:[x,this.scale('-1',y)]});
  }
  // Cut a conic with the pencil through a supplied point, including the
  // tangent. The residual point is polynomial even at that double section.
  chart(curve:Value,x:V):Family{
    if(curve.cubic){
      const q=curve.cubic.entries;
      return {kind:'point',p:[0,1,2,3].map(i=>[0,4,8,12].map(j=>q[i+j]))};
    }
    const {plane,polar}=this.form(curve);
    const i=plane.findIndex(z=>!zero(z)),j=x.findIndex((z,k)=>k!==i&&!zero(z));
    requireRange(i!==-1&&j!==-1&&zero(this.dot(plane,x))&&zero(polar(x,x)));
    const e=this.basis(4);
    const [u,v]=e.flatMap((a,k)=>k===i||k===j?[]:[this.plus(this.scale(plane[i],a),this.scale(this.neg(plane[k]),e[i]))]);
    const at=(y:V)=>this.plus(this.scale(polar(y,y),x),this.scale(this.mul('-2',polar(x,y)),y));
    const a=at(u),b=at(v),p=[a,this.plus(at(this.plus(u,v)),this.scale('-1',this.plus(a,b))),b];
    this.coordinates(p,x);
    return {kind:'point',p};
  }
  seed(curve:Value){
    const {plane,polar}=this.form(curve);
    const i=plane.findIndex(z=>!zero(z)),e=this.basis(4);
    requireRange(i>=0);
    const basis=e.flatMap((v,k)=>k===i?[]:[this.plus(this.scale(plane[i],v),this.scale(this.neg(plane[k]),e[i]))]);
    for(const x of basis)if(zero(polar(x,x)))return x;
    // The line uv meets the complex conic twice, counting multiplicity.
    const [u,v]=basis,a=polar(u,u),b=polar(u,v),c=polar(v,v);
    const t=this.sub(this.root(this.sub(this.mul(b,b),this.mul(a,c))),b);
    return this.plus(this.scale(c,u),this.scale(t,v));
  }
  fregier(curve:Value,o:V,x:V){
    const {plane,polar}=this.form(curve);
    const q=polar(o,o);
    requireRange(zero(this.dot(plane,o))&&!zero(q),'中心必须在曲线平面内且不在曲线上');
    return this.plus(this.scale(q,x),this.scale(this.mul('-2',polar(o,x)),o));
  }
  join(x:V,y:V){return this.value('line',this.wedge(x,y));}
  meet(l:Value,m:Value){
    return compute(this.kernel,geometryRequest(l.kind==='plane'?'IntersectPlanes':'IntersectLines',[l,m])) as Value;
  }
  center([a,b]:MapPair){
    if(a.kind!=='point'||b.kind!=='point'){
      const center=pencilPerspective(this,[a,b])?.center;
      requireRange(center,'没有唯一的透视中心');
      return this.value('point',center);
    }
    if(a.p.length===2&&b.p.length===2)requireRange(this.isPerspective([a,b]),'没有唯一的透视中心');
    const lines:Value[]=[];
    for(const u of samples){
      const x=this.at(a,u),y=this.at(b,u);
      if(this.same(x,y))continue;
      const l=this.join(x,y);
      if(!lines.some(t=>this.same(this.vector(l),this.vector(t))))lines.push(l);
    }
    requireRange(lines.length>=2,'没有唯一的透视中心');
    const o=this.meet(lines[0],lines[1]);
    for(const l of lines.slice(2))this.coordinates(l.points,this.vector(o));
    return o;
  }
  pointRows([a,b]:MapPair){
    requireRange(a.kind==='point'&&b.kind==='point'&&a.p.length===2&&b.p.length===2,'需要两个直线点列');
    return [this.wedge(a.p[0],a.p[1]),this.wedge(b.p[0],b.p[1])];
  }
  contains(l:V,x:V){
    return this.basis(4).every(e=>zero(this.klein(l,this.wedge(x,e))));
  }
  isPerspective(h:MapPair,k?:Value){return isPerspective(this,h,k);}
  factor([a,b]:MapPair,index:number){
    requireRange(a.kind===b.kind&&a.p.length===2&&b.p.length===2,'透视分解需要两个点列或两个同类的束');
    if(a.kind!=='line'){
      // Plane covectors are homogeneous points in the dual P3.
      const [x,y]=this.factorRows([{kind:'point',p:a.p},{kind:'point',p:b.p}],index,4);
      return pack({kind:a.kind,p:x.p},{kind:a.kind,p:y.p});
    }
    // Complete two rays of the first pencil to a triangle. Its three
    // sides form coordinates on the entire dual plane. In particular,
    // sharing a vertex without sharing that plane is not sufficient.
    const [l,m]=a.p;
    const u=this.value('line',l).points.find(x=>!this.contains(m,x));
    const v=this.value('line',m).points.find(x=>!this.contains(l,x));
    requireRange(u&&v,'第一线束退化');
    const basis=[l,m,this.wedge(u,v)];
    const dual=(h:Family):Family=>({kind:'point',p:h.p.map(x=>{
      requireRange(basis.every(y=>zero(this.klein(x,y))),'透视分解要求两个线束共面');
      return [...this.coordinates(basis,x),'0'];
    })});
    const restore=(h:Family):Family=>({kind:'line',p:h.p.map(([s,t,r])=>
      this.plus(this.plus(this.scale(s,l),this.scale(t,m)),this.scale(r,basis[2])))});
    const [x,y]=this.factorRows([dual(a),dual(b)],index,3);
    const result:MapPair=[restore(x),restore(y)];
    requireRange(this.isPerspective(result),'线束透视分解退化');
    return pack(...result);
  }
  private factorRows([a,b]:MapPair,index:number,dimension:3|4):MapPair{
    const [l,m]=this.pointRows([a,b]);
    // For distinct lines choose X on the first and Y' on the second.
    // Each projection to or from XY' then fixes the meeting element.
    const stages:Family[]=[a];
    if(this.same(l,m)){
      // A self-map needs a third projection in general. Use a temporary
      // line meeting the source at its first mark.
      const v=this.basis(4).slice(0,dimension).find(x=>!this.contains(l,x))!;
      a={kind:'point',p:[a.p[0],v]};
      stages.push(a);
    }
    const k=this.wedge(a.p[0],a.p[1]);
    const u=samples.find(t=>!this.contains(m,this.at(a,t)))!;
    const v=samples.find(t=>!this.same(u,t)&&!this.contains(k,this.at(b,t)))!;
    const h:Family={kind:'point',p:[this.at(a,u),this.at(b,v)]};
    const inverse=this.basis(2).map(t=>this.coordinates([u,v],t));
    stages.push(this.change(h,inverse),b);
    requireRange(index<stages.length,'不同载体的对应只需两次透视');
    requireRange(this.isPerspective([stages[index-1],stages[index]]));
    return [stages[index-1],stages[index]];
  }
  perspective(o:V,l:Value,m:Value){
    requireRange(!this.same(this.vector(l),this.vector(m)),'需要两条不同的载线');
    const [a,b]=m.points;
    this.coordinates([a,b,o],o);
    const p=l.points.map(x=>{
      const [s,t]=this.coordinates([a,b,o],x);
      return this.plus(this.scale(s,a),this.scale(t,b));
    });
    this.coordinates(p,p[0]);
    return pack({kind:'point',p:l.points},{kind:'point',p});
  }
  axis([a,b]:MapPair){
    if(a.kind!=='point'||b.kind!=='point'){
      const axis=pencilPerspective(this,[a,b])?.axis;
      requireRange(axis,'没有唯一的透视轴');
      return this.value('line',axis);
    }
    const [l,m]=this.pointRows([a,b]);
    requireRange(!this.same(l,m)&&zero(this.klein(l,m)),'需要两条相交的载线');
    const [x,y,z]=samples.map(u=>[this.at(a,u),this.at(b,u)])
      .filter(([p,q])=>!this.contains(l,q)&&!this.contains(m,p));
    const cross=([p,q]:V[])=>this.vector(this.meet(this.join(x[0],q),this.join(p,x[1])));
    return this.join(cross(y),cross(z));
  }
  steiner([a,b]:MapPair){
    requireRange(a.kind===b.kind&&a.p.length===2&&b.p.length===2&&a.kind!=='plane','需要两个点列或两个线束');
    const members=samples.slice(0,5).map(u=>{
      const x=this.at(a,u),y=this.at(b,u);
      return a.kind==='point'?this.join(x,y):this.meet(this.value('line',x),this.value('line',y));
    });
    const value=compute(this.kernel,geometryRequest(a.kind==='point'?'ConicLines':'ConicPoints',members)) as Value&{preview:number[]|null};
    requireRange(value.conic?.rank===3,'对应退化, 无唯一非退化圆锥曲线');
    return value;
  }
  quadric([a,b]:MapPair){
    requireRange(a.kind===b.kind&&a.p.length===2&&b.p.length===2&&a.kind!=='line','需要两个异面点列或轴异面的两个面束');
    // The join of [s:t:0:0] and [0:0:s:t] is xw-yz=0.
    // Its dual is the same form, so dualize the basis for plane pencils.
    const basis=[...a.p,...b.p];
    const rows=a.kind==='point'?this.basis(4).map(x=>this.coordinates(basis,x)):this.basis(4).map((_,i)=>basis.map(v=>v[i]));
    this.coordinates(basis,basis[0]);
    const q=([x,y,z,w]:V)=>this.sub(this.mul(x,w),this.mul(y,z));
    const diag=rows.map(q);
    const cross=rows.flatMap((x,i)=>rows.slice(i+1).map((y,j)=>this.sub(q(this.plus(x,y)),this.add(diag[i],diag[i+j+1]))));
    return compute(this.kernel,geometryRequest('QuadricForm',[],[...diag,...cross])) as Value;
  }
}
