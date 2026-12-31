import type {ExactComplexInput as Z,GeometryValue as Value,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {compute,exactConicForm,geometryRequest} from '@projective3d/library';
import {FormArithmetic,pair} from '../singular-polynomial.ts';

export type V=readonly Z[];
export type Family={kind:'point'|'line'|'plane';p:readonly V[]};
export type MapPair=readonly [Family,Family];
const kinds=['point','line','plane'] as const;
export const samples:V[]=[['1','0'],['0','1'],['1','1'],['1','-1'],['1','2'],['1','-2'],['1','3']];
export class InvalidRange {
  readonly status='invalid';
  readonly reason:string;
  constructor(reason:string){this.reason=reason;}
}
export function requireRange(value:unknown,reason='元素不属于指定的一维族或标架退化'):asserts value {
  if(!value)throw new InvalidRange(reason);
}
const zeros=(n:number):Z[]=>Array(n).fill('0');
const unit=(n:number,i:number):Z[]=>zeros(n).map((_,j)=>j===i?'1':'0');
export const zero=(v:Z)=>pair(v).every(x=>x==='0');
const nonzero=(v:V)=>v.some(x=>!zero(x));
const simple=([a,b]:readonly [string,string]):Z=>b==='0'?a:[a,b];

// Four rows per carrier, in descending powers of s. Never normalize the
// individual coefficients: relative scales encode the parameter chart.
export function pack(...families:MapPair):Value{
  const entries=families.flatMap(({kind,p})=>Array.from({length:4},(_,i)=>{
    const v=p[i]??[];
    return [String(kinds.indexOf(kind)+1),String(p.length-1),'0',...v,...zeros(6-v.length)];
  }));
  return {kind:'matrix',points:[],matrix:{entries,dimension:0}};
}
export function pointRangeMap(source:readonly HomogeneousInput[],target:readonly HomogeneousInput[]):Value{
  requireRange(source.length===2&&target.length===2);
  return pack({kind:'point',p:source},{kind:'point',p:target});
}

export class Ranges {
  readonly f:FormArithmetic;
  readonly kernel:KernelPort;
  constructor(kernel:KernelPort){this.kernel=kernel;this.f=new FormArithmetic(kernel);}
  add(x:Z,y:Z){const [a,b]=pair(x),[c,d]=pair(y);return simple([this.f.add(a,c),this.f.add(b,d)]);}
  mul(x:Z,y:Z){return simple(this.f.complexProduct(pair(x),pair(y)));}
  neg(x:Z){return this.mul('-1',x);}
  sub(x:Z,y:Z){return this.add(x,this.neg(y));}
  scale(x:Z,a:V){return a.map(v=>this.mul(x,v));}
  plus(a:V,b:V){return a.map((x,i)=>this.add(x,b[i]));}
  dot(a:V,b:V){return a.reduce<Z>((z,x,i)=>this.add(z,this.mul(x,b[i])),'0');}
  wedge(a:V,b:V){return a.flatMap((x,i)=>a.slice(i+1).map((y,j)=>this.sub(this.mul(x,b[i+j+1]),this.mul(y,b[i]))));}
  same(a:V,b:V){return a.length===b.length&&nonzero(a)&&nonzero(b)&&!nonzero(this.wedge(a,b));}
  inverse(z:Z):Z{
    const [a,b]=pair(z);
    const norm=this.f.add(this.f.mul(a,a),this.f.mul(b,b));
    requireRange(norm!=='0');
    return this.mul(this.f.real('1/('+norm+')'),[a,this.f.mul('-1',b)]);
  }
  // Normalize each pivot to avoid exponential coefficient growth when
  // reparametrizing cubics. Check all surplus equations for incidence.
  coordinates(p:readonly V[],x:V){
    const n=p.length;
    const rows=x.map((a,i)=>[...p.map(v=>v[i]),a]);
    for(let i=0;i<n;i++){
      const k=rows.findIndex((r,j)=>j>=i&&!zero(r[i]));
      requireRange(k>=0,'标架不独立或存在重合元素');
      [rows[i],rows[k]]=[rows[k],rows[i]];
      const u=rows[i]=this.scale(this.inverse(rows[i][i]),rows[i]);
      for(let j=0;j<rows.length;j++)if(j!==i&&!zero(rows[j][i]))
        rows[j]=this.plus(rows[j],this.scale(this.neg(rows[j][i]),u));
    }
    requireRange(rows.slice(n).every(r=>zero(r[n])));
    return p.map((_,i)=>rows[i][n]);
  }
  vector(v:Value):V{
    if(v.kind==='line')return v.plucker??this.wedge(v.points[0],v.points[1]);
    requireRange(v.coordinates&&['plane','point'].includes(v.kind));
    return v.coordinates;
  }
  value(kind:Family['kind'],v:V){
    return compute(this.kernel,geometryRequest(kind==='line'?'PluckerLine':kind==='point'?'HomogeneousPoint':'HomogeneousPlane',[],v)) as Value;
  }
  at({p}:Family,[s,t]:V){
    let a=p[0],b:Z='1';
    for(const x of p.slice(1)){b=this.mul(b,t);a=this.plus(this.scale(s,a),this.scale(b,x));}
    return a;
  }
  param(h:Family,x:V){
    const c=this.coordinates(h.p,x),u=zero(c[0])?samples[1]:c.slice(0,2);
    requireRange(this.same(this.at(h,u),x));
    return this.scale(this.inverse(u.find(x=>!zero(x))!),u);
  }
  image([a,b]:MapPair,x:Value){
    requireRange(x.kind===a.kind);
    return this.value(b.kind,this.at(b,this.param(a,this.vector(x))));
  }
  linear([a,b,c]:readonly V[]){
    const [s,t]=this.coordinates([a,b],c);
    requireRange(!zero(s)&&!zero(t),'三组元素必须分别互异');
    return [this.scale(s,a),this.scale(t,b)];
  }
  change(h:Family,[[a,b],[c,d]]:readonly V[]):Family{
    requireRange(!zero(this.sub(this.mul(a,d),this.mul(b,c))));
    const p=h.p.map(v=>zeros(v.length));
    h.p.forEach((v,i)=>{
      let poly:Z[]=['1'];
      for(let j=1;j<p.length;j++){
        const [x,y]=j<=i?[b,d]:[a,c];
        poly=this.plus([...this.scale(x,poly),'0'],['0',...this.scale(y,poly)]);
      }
      poly.forEach((z,j)=>p[j]=this.plus(p[j],this.scale(z,v)));
    });
    return {kind:h.kind,p};
  }
  transition(from:Family,to:Family){
    requireRange(from.kind===to.kind&&from.p.length===to.p.length,'两族载体不同');
    const m=this.linear(samples.slice(0,3).map(u=>this.param(to,this.at(from,u))));
    requireRange(this.same(from.p.flat(),this.change(to,m).p.flat()),'两族不能复合');
    return m;
  }
  klein(a:V,b:V){
    return this.dot(a,[b[5],this.neg(b[4]),b[3],b[2],this.neg(b[1]),b[0]]);
  }
  form(curve:Value){
    const {plane,coefficients:q}=exactConicForm(curve);
    const polar=(a:V,b:V)=>this.dot(q,[...a.map((x,i)=>this.mul('2',this.mul(x,b[i]))),
      ...a.flatMap((x,i)=>a.slice(i+1).map((y,j)=>this.add(this.mul(x,b[i+j+1]),this.mul(y,b[i]))))]);
    return {plane,polar};
  }
  family(values:readonly Value[],carrier?:Value):Family{
    const kind=values[0].kind;
    requireRange(kind==='line'||kind==='plane'||kind==='point');
    const v=values.map(x=>this.vector(x)),[a,b,c]=v;
    if(carrier?.cubic){
      const q=carrier.cubic.entries;
      const h={kind,p:[0,1,2,3].map(i=>[0,4,8,12].map(j=>q[i+j]))};
      return this.change(h,this.linear(v.map(x=>this.param(h,x))));
    }
    if(!carrier&&(kind!=='line'||zero(this.klein(a,b))))return {kind,p:this.linear(v)};
    const {plane,polar}=carrier?this.form(carrier):{plane:null,polar:this.klein.bind(this)};
    requireRange(v.every(x=>(!plane||zero(this.dot(plane,x)))&&zero(polar(x,x))));
    // On a conic (also in the Klein quadric) choose lifts a,b,c with
    // B(a,b)=B(b,c)=B(c,a), then interpolate by a binary quadratic.
    const [ab,bc,ca]=[polar(a,b),polar(b,c),polar(c,a)];
    requireRange(!zero(ab)&&!zero(bc)&&!zero(ca),'需要非退化圆锥曲线上的三个异点或三条两两异面的直线');
    const x=this.scale(bc,a),y=this.scale(ca,b);
    const p=[x,this.plus(this.scale(ab,c),this.scale('-1',this.plus(x,y))),y];
    this.coordinates(p,a);
    return {kind,p};
  }
  read(v:Value):MapPair{
    const rows=v.matrix?.entries;
    const reason='需要一维射影对应矩阵';
    requireRange(rows&&rows.length===8&&!v.matrix?.dimension&&rows.every(r=>r.length===9),reason);
    const decode=(offset:number):Family=>{
      const [tag,d]=rows[offset],kind=kinds[Number(tag)-1],n=Number(d)+1;
      requireRange(kind&&tag===String(Number(tag))&&d===String(n-1)&&[2,3,4].includes(n)&&
        (kind==='point'||n<=(kind==='line'?3:2)),reason);
      const size=kind==='line'?6:4;
      const p=rows.slice(offset,offset+4).map((r,i)=>{
        requireRange(r[0]===tag&&r[1]===d&&zero(r[2])&&r.slice(i<n?3+size:3).every(zero),reason);
        return r.slice(3,3+size);
      }).slice(0,n);
      this.coordinates(p,p[0]);
      if(kind==='line')for(const u of samples.slice(0,2*n-1)){
        const x=this.at({kind,p},u);
        requireRange(zero(this.klein(x,x)),reason);
      }
      return {kind,p};
    };
    return [decode(0),decode(4)];
  }
  basis(n:number){return Array.from({length:n},(_,i)=>unit(n,i));}
}
