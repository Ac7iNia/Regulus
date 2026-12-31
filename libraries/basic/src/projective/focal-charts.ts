import type {GeometryValue as Value,ParameterTerm} from '@projective3d/contracts';
import {compute} from '@projective3d/library';
import {axes, type Form, pair} from '../singular-polynomial.ts';
import {Projectivities} from './ranges-geometry.ts';
import {requireRange,zero,type V} from './ranges-math.ts';

export type Congruence=NonNullable<Value['congruence']>;
export type Chart=Congruence['a'];
const bounds=['-1','1'];
const empty=():Form=>new Map();
const terms=(f:Form):ParameterTerm[]=>Array.from(f.values(),({coefficient,powers})=>({coefficient,powers:[powers[0],powers[1]]}));

/** Convert all endpoints to the same homogeneous world chart before taking
 * derivatives. In particular, normal vectors cannot be computed by crossing
 * two barycentric triples. */
export class LineCharts extends Projectivities {
  real(x:V[number]){
    const [r,i]=pair(x);
    if(i!=='0')throw Error('线汇参数化需要实系数, 可另选实标架或有理曲线');
    return r;
  }
  term(c='1',u=0,v=0){
    const p=empty();
    this.f.accumulate(p,[u,v],c);
    return p;
  }
  combineForms(p:Form[],row:V){
    const x=empty();
    p.forEach((f,i)=>this.f.combine(x,f.values(),this.real(row[i])));
    return x;
  }
  difference(a:Form,b:Form,c:Form,d:Form){
    return this.f.combine(this.f.multiply(a,b),this.f.multiply(c,d).values(),'-1');
  }
  world(value:Value,variable=0){
    const map=value.parameterMap;
    if(!map)throw Error('需要多项式或齐次参数曲面 / 曲线');
    const a=map.polynomials.map(row=>{
      const f=empty();
      for(const t of row){
        const [u,v]=t.powers;
        if(u+v>32)throw Error('线汇参数次数超过 32');
        this.f.accumulate(f,variable?[0,u]:[u,v],t.coefficient);
      }
      return f;
    });
    if(!map.homogeneous)a.push(this.term());
    requireRange(a.length===4,'参数坐标不完整');
    if(!map.frame)return a;
    const cols=map.frame.map(p=>this.scale(this.inverse(p[3]),p));
    return axes.map(i=>this.combineForms(a,cols.map(c=>c[i])));
  }
  directrix(value:Value,index:number){
    if(value.kind==='line'){
      const p=value.points;
      return axes.map(i=>this.combineForms([this.term(),this.term('1',1-index,index)],[p[0][i],p[1][i]]));
    }
    if(value.parameterMap)return this.world(value,index);
    if(value.kind==='circle'||value.kind==='curve'){
      const chart=this.chart(value,this.seed(value));
      return axes.map(i=>this.combineForms(chart.p.map((_,j)=>this.term('1',j*(1-index),j*index)),chart.p.map(p=>p[i])));
    }
    throw Error('线汇准线需要参数曲线, 圆锥曲线或直线');
  }
  // An adapted affine graph chart is obtained by intersecting lines through
  // a point of the quadric with the quadric a second time.
  quadricChart(q:Value){
    const c=q.coefficients;
    if(!c)throw Error('需要精确二次型');
    const [x,y,z,w,a,b,d,e,f,g]=c;
    const form=[[this.mul('2',x),a,b,d],[a,this.mul('2',y),e,f],
      [b,e,this.mul('2',z),g],[d,f,g,this.mul('2',w)]];
    const dot=(s:V,t:V)=>this.dot(s,form.map(row=>this.dot(row,t)));
    const base=this.basis(4);
    // A real nonsingular point exists on any real indefinite quadric.
    // Orthogonalize with the symmetric polar form, never a Hermitian form.
    const signs:(V|undefined)[]=[];
    let seed:V|undefined;
    let cols:V[]=base;
    while(cols.length){
      let p=cols.find(v=>!zero(dot(v,v)));
      if(!p){
        const v=cols.find(t=>cols.some(u=>!zero(dot(t,u))));
        if(!v)break;
        p=this.plus(v,cols.find(u=>!zero(dot(v,u)))!);
      }
      const n=dot(p,p),r=this.root(n),j=pair(r)[1]==='0'?0:1;
      const unit=this.scale(this.inverse(this.real(j?pair(r)[1]:r)),p);
      signs[j]=unit;
      if(signs[1-j]){seed=this.plus(unit,signs[1-j]!);break;}
      let skipped=false;
      cols=cols.filter(v=>{
        if(!skipped&&!zero(dot(p!,v))){skipped=true;return false;}
        return true;
      }).map(v=>this.plus(v,this.scale(this.neg(this.mul(dot(p!,v),this.inverse(n))),p!)));
    }
    if(!seed||!zero(dot(seed,seed)))throw Error('不能确定实二次曲面参数基点');
    const pole=seed.findIndex(x=>!zero(x));
    const basis=[this.term('1',1),this.term('1',0,1),this.term()];
    const dir=axes.map(i=>i===pole?empty():basis.shift()!);
    const gram=axes.map(i=>this.combineForms(dir,form[i]));
    const cross=this.combineForms(gram,seed);
    const norm=empty();
    for(const i of axes)this.f.combine(norm,this.f.multiply(gram[i],dir[i]).values());
    return axes.map(i=>this.combineForms([norm,this.f.multiply(dir[i],cross)],[seed![i],'-2']));
  }
  normals(value:Value){
    const a=value.parameterMap?this.world(value):this.quadricChart(value);
    // d(X/W)=(W dX-X dW)/W². The missing common factor in the
    // numerator is harmless for a line, but W=0 is not a Euclidean chart.
    const [u,v]=[['1','0'],['0','1']].map(d=>{
      const dp=a.map(f=>this.f.derivative(f,d));
      return a.slice(0,3).map((f,i)=>this.difference(a[3],dp[i],f,dp[3]));
    });
    const b=[0,1,2].map(i=>{
      const j=(i+1)%3,k=(i+2)%3;
      return this.difference(u[j],v[k],v[j],u[k]);
    });
    return this.finish(a,[...b,empty()],value.parameterMap?.realPlotRanges??['-4','4','-4','4'],true);
  }
  joins(values:readonly Value[]):Congruence{
    const [x,y]=values;
    if(x.kind==='surface')return this.finish(this.world(x),this.world(y),x.parameterMap!.realPlotRanges);
    const a=this.directrix(x,0);
    if(y)return this.finish(a,this.directrix(y,1),[...x.parameterMap?.realPlotRanges??bounds,...y.parameterMap?.realPlotRanges??bounds]);
    // Modulo t²-st+p the curve has the form A(s,p)+t B(s,p). This
    // symmetric chart has no spurious loss of rank at a double root.
    const monomial:[Form,Form][]=[[this.term(),empty()]];
    const r=a.map(p=>{
      const v=[empty(),empty()];
      for(const {powers:[n],coefficient} of p.values()){
        while(monomial.length<=n){
          const [l,h]=monomial.at(-1)!;
          monomial.push([this.f.multiply(this.term('-1',0,1),h),
            this.f.combine(this.f.multiply(this.term('1',1),h),l.values())]);
        }
        v.forEach((f,i)=>this.f.combine(f,monomial[n][i].values(),coefficient));
      }
      return v;
    });
    const domain=x.parameterMap?.realPlotRanges??bounds;
    return {...this.finish(r.map(v=>v[0]),r.map(v=>v[1]),[...domain,...domain]),secant:true};
  }
  corresponding([h,p]:readonly Value[]){
    const l=p?.coordinates??h.plane;
    requireRange(l&&h.projectiveMap,'需要平面对应或指定原平面');
    if(p&&h.plane)requireRange(this.same(p.coordinates!,h.plane),'原平面与对应的载面不一致');
    const i=l.findIndex(z=>!zero(z));
    const chart=[this.term('1',1),this.term('1',0,1),this.term()];
    const a=axes.map(j=>j===i?empty():chart.shift()!);
    a[i]=this.combineForms(a,this.scale(this.neg(this.inverse(l[i])),l));
    return this.finish(a,h.projectiveMap.world.entries.map(row=>this.combineForms(a,row)),['-2','2','-2','2']);
  }
  branch(source:string){
    const exact=this.f.real(source);
    requireRange(exact==='1'||exact==='2','焦点分支须为 1 或 2');
    return exact==='1'?1 as const:2 as const;
  }
  plucker([x,y]:readonly Value[],slot?:string){
    const index=slot===undefined?undefined:['1','2','3','4','5','6'].indexOf(this.f.real(slot));
    requireRange(index===undefined||index>=0,'图号须为 1 至 6 的整数');
    requireRange(!x.parameterMap?.homogeneous&&!y.parameterMap?.homogeneous,'请分别输入前三项和后三项的世界多项式参数面');
    const p=[...this.world(x).slice(0,3),...this.world(y).slice(0,3)];
    const check=this.difference(p[0],p[5],p[1],p[4]);
    this.f.combine(check,this.f.multiply(p[2],p[3]).values());
    requireRange(!check.size,'给定六个分量不恒满足 Klein 关系');
    const pairs=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));
    const fixed=p.findIndex(f=>f.size===1&&f.has('0,0'));
    const k=index??(fixed>=0?fixed:p.findIndex(f=>f.size));
    requireRange(Number.isInteger(k)&&p[k]?.size,'此 Plücker 分量不能作为局部图');
    const [a,b]=pairs[k].map(i=>axes.map(j=>{
      if(i===j)return empty();
      const t=pairs.findIndex(([r,s])=>r===Math.min(i,j)&&s===Math.max(i,j));
      return this.f.combine(empty(),p[t].values(),i>j?'-1':'1');
    }));
    return this.finish(a,b,x.parameterMap!.realPlotRanges);
  }
  finish(a:Form[],b:Form[],domain:readonly string[],normal=false):Congruence{
    requireRange(axes.some(i=>axes.slice(i+1).some(j=>this.difference(a[i],b[j],a[j],b[i]).size)),
      '两端处处重合, 不能确定直线');
    const display:Record<string,number>={};
    for(const f of [...a,...b])for(const {coefficient:source} of f.values()){
      if(source in display||/^-?\d+(?:\/\d+)?$/.test(source))continue;
      const {approximation}=compute(this.kernel,{protocolVersion:1,op:'real',source}) as {approximation:number|null};
      if(approximation!==null&&Number.isFinite(approximation))display[source]=approximation;
    }
    return {a:a.map(terms),b:b.map(terms),bounds:domain,...normal&&{normal},...Object.keys(display).length&&{display}};
  }
  chartOf(f:Value):Congruence{
    if(f.congruence&&f.kind==='lineFamily')return f.congruence;
    const family=f.lineFamily;
    if(family?.type==='congruence'&&family.axes.length===2&&!family.degenerate)
      return this.joins(family.axes.map(axis=>this.value('line',axis.plucker)));
    throw Error('需要二参数线汇或双准线线性线汇');
  }
}
