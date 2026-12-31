import type {ExactComplexInput,GeometryValue,HomogeneousInput,KernelPort} from '@projective3d/contracts';
import {coefficient,compute,exactConicForm,fraction,geometryRequest,plus,times,type Rational} from '@projective3d/library';

export type Z=ExactComplexInput;
export type V=readonly Z[];
export type M=readonly V[];
export class PonceletError extends Error{
  status:'invalid'|'unsupported';
  constructor(status:'invalid'|'unsupported',reason:string){super(reason);this.status=status;}
}
export function invalid(reason:string):never{throw new PonceletError('invalid',reason);}
export function unsupported(reason:string):never{throw new PonceletError('unsupported',reason);}
const real=(x:Z)=>typeof x==='string'?x:x[1]==='0'?x[0]:undefined;
export const zero=(x:Z)=>real(x)==='0';
const rational=(x:string)=>/^-?\d+(?:\/\d+)?$/.test(x);
function encode([n,d]:Rational){
  const value=d===1n?String(n):n+'/'+d;
  if(value.length>4096)unsupported('Poncelet 迭代系数超出计算预算');
  return value;
}
const scalar=(x:Z):GeometryValue=>({kind:'matrix',points:[],matrix:{dimension:0,entries:[[x]]}});

// Real rational coefficients stay in Q. Algebraic and nonreal arithmetic
// uses the kernel's exact scalar field through dimensionless 1x1 matrices.
export function arithmetic(kernel:KernelPort){
  let budget=12000;
  function exact(op:string,...args:Z[]):Z{
    if(--budget<0)unsupported('Poncelet 代数系数运算超出预算');
    const v=compute(kernel,geometryRequest(op,args.map(scalar))) as GeometryValue;
    return v.matrix!.entries[0][0];
  }
  function add(a:Z,b:Z):Z{
    if(zero(a))return b;
    if(zero(b))return a;
    const x=real(a),y=real(b);
    return x&&y&&rational(x)&&rational(y)?encode(plus(coefficient(x),coefficient(y))):exact('MatrixAdd',a,b);
  }
  function mul(a:Z,b:Z):Z{
    if(zero(a)||zero(b))return '0';
    const x=real(a),y=real(b);
    if(x==='1')return b;
    if(y==='1')return a;
    return x&&y&&rational(x)&&rational(y)?encode(times(coefficient(x),coefficient(y))):exact('MatrixMultiply',a,b);
  }
  function inv(a:Z):Z{
    if(zero(a))invalid('不能除以零');
    const x=real(a);
    if(x&&rational(x)){
      const [n,d]=coefficient(x);
      return encode(fraction(d,n));
    }
    return exact('MatrixInverse',a);
  }
  const sub=(a:Z,b:Z)=>add(a,mul('-1',b));
  const dot=(a:V,b:V)=>a.reduce<Z>((v,x,i)=>add(v,mul(x,b[i])),'0');
  const apply=(a:M,v:V)=>a.map(r=>dot(r,v));
  const cross=(a:V,b:V)=>[0,1,2].map(i=>{
    const j=(i+1)%3,k=(i+2)%3;
    return sub(mul(a[j],b[k]),mul(a[k],b[j]));
  });
  function unit(v:V){
    const pivot=v.find(x=>!zero(x));
    if(!pivot)invalid('退化的射影元素');
    const scale=inv(pivot);
    return v.map(x=>mul(x,scale));
  }
  function equivalent(a:V,b:V){
    const j=a.findIndex(x=>!zero(x));
    return j>=0&&!zero(b[j])&&a.every((x,i)=>zero(sub(mul(x,b[j]),mul(b[i],a[j]))));
  }
  function det(m:M){
    const a=m.map(r=>[...r]);
    let d:Z='1';
    for(let i=0;i<a.length;i++){
      const k=a.findIndex((r,j)=>j>=i&&!zero(r[i]));
      if(k<0)return '0';
      if(k!==i){[a[i],a[k]]=[a[k],a[i]];d=mul(d,'-1');}
      d=mul(d,a[i][i]);
      if(i+1===a.length)break;
      const reciprocal=inv(a[i][i]);
      for(let j=i+1;j<a.length;j++){
        const f=mul(a[j][i],reciprocal);
        if(!zero(f))for(let h=i+1;h<a.length;h++)a[j][h]=sub(a[j][h],mul(f,a[i][h]));
      }
    }
    return d;
  }
  return {add,sub,mul,inv,dot,apply,cross,unit,equivalent,det};
}
// Restrict 2Q to one common chart of the carrier plane. The eliminated
// coordinate may be w. There is no affine division or real-structure test.
export function conicPair(kernel:KernelPort,a:GeometryValue,b:GeometryValue){
  const f=arithmetic(kernel),{dot,mul,sub,apply,equivalent,unit,det}=f;
  const outer=exactConicForm(a),inner=exactConicForm(b);
  if(!equivalent(outer.plane,inner.plane))invalid('两条圆锥曲线必须共面');
  const plane=unit(outer.plane),pivot=plane.findIndex(x=>!zero(x));
  const axes=[0,1,2,3].filter(i=>i!==pivot);
  const basis=axes.map(i=>plane.map((_,j)=>j===pivot?mul('-1',plane[i]):i===j?'1':'0'));
  function lift(p:V):HomogeneousInput{
    const q=plane.map((_,j)=>dot(basis.map(e=>e[j]),p));
    return [q[0],q[1],q[2],q[3]];
  }
  function restrict(p:HomogeneousInput){
    if(!zero(dot(plane,p)))invalid('起点和切线必须在圆锥曲线所在平面内');
    return unit(axes.map(i=>p[i]));
  }
  function form(q:typeof outer){
    if(q.coefficients.length!==10)unsupported('需要齐次二次型系数');
    const [x,y,z,w,xy,xz,xw,yz,yw,zw]=q.coefficients;
    const m=[[mul('2',x),xy,xz,xw],[xy,mul('2',y),yz,yw],[xz,yz,mul('2',z),zw],[xw,yw,zw,mul('2',w)]];
    const rows=basis.map(e=>apply(m,e));
    const result=rows.map(row=>basis.map(e=>dot(row,e)));
    if(zero(det(result)))invalid('Poncelet 构造需要非退化圆锥曲线');
    return result;
  }
  const A=form(outer),B=form(inner);
  if(equivalent(A.flat(),B.flat()))invalid('两条圆锥曲线重合');
  const dual=B.map((_,i)=>f.cross(B[(i+1)%3],B[(i+2)%3]));
  function point(p:V){
    return compute(kernel,geometryRequest('HomogeneousPoint',[],lift(p))) as GeometryValue;
  }
  function line(l:V):GeometryValue{
    const j=l.findIndex(x=>!zero(x));
    const [u,v]=[0,1,2].filter(i=>i!==j).map(i=>lift(l.map((_,k)=>k===i?l[j]:k===j?sub('0',l[i]):'0')));
    const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:[u,v],normalize:true}) as GeometryValue;
    return {kind:'line',points:[u,v],extent:'line',plucker};
  }
  function generator(value:GeometryValue){
    const q=exactConicForm(value);
    if(!equivalent(plane,q.plane))invalid('第三条圆锥曲线必须共面');
    const C=form(q);
    if(equivalent(B.flat(),C.flat()))invalid('曲线束需要两个独立的生成元');
    return C;
  }
  return {f,A,B,dual,point,line,restrict,inner,generator};
}
export type Pair=ReturnType<typeof conicPair>;
