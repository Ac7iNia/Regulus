import type {Equation,ExactComplexInput as Z,GeometryValue as Value,HomogeneousInput as Point,KernelPort} from '@projective3d/contracts';
import {compute,exactConicForm,worldEquation} from '@projective3d/library';
import {field,real,singularRoots} from './quartics-field.ts';
import {pencilRoots} from './quartics-roots.ts';
import {FormArithmetic,axes,pair} from '../singular-polynomial.ts';

export type Vector=readonly Z[];
export type Matrix=readonly Vector[];
export const zero=(x:Z)=>pair(x).every(s=>s==='0');
export const empty=(v:Vector)=>v.every(zero);
export const point=(v:Vector):Point=>{
  if(v.length!==4||empty(v))throw Error('齐次点不能全零');
  return [v[0],v[1],v[2],v[3]];
};
export class InvalidPencil extends Error{}
export const reject=(reason:string):never=>{throw new InvalidPencil(reason);};
const terms=['2000','0200','0020','0002','1100','1010','1001','0110','0101','0011'];
const coord=(x:Z)=>{
  const [a,b]=pair(x);
  if(b!=='0')throw Error('此提取需要可认证的实系数代表');
  return a;
};
const pack=([a,b]:readonly [string,string]):Z=>b==='0'?a:[a,b];
export class Forms extends FormArithmetic{
  constructor(kernel:KernelPort){super(kernel);}
  plus(x:Z,y:Z):Z{
    const [a,b]=pair(x),[c,d]=pair(y);
    return pack([this.add(a,c),this.add(b,d)]);
  }
  times(x:Z,y:Z){return pack(this.complexProduct(pair(x),pair(y)));}
  neg(x:Z){return this.times('-1',x);}
  sub(x:Z,y:Z){return this.plus(x,this.neg(y));}
  minor(a:Z,b:Z,c:Z,d:Z){return this.sub(this.times(a,d),this.times(b,c));}
  dot(a:Vector,b:Vector){return a.reduce<Z>((v,x,i)=>this.plus(v,this.times(x,b[i])),'0');}
  bilinear(m:Matrix,x:Vector,y:Vector){return this.dot(x,m.map(row=>this.dot(row,y)));}
  restrict(m:Matrix,basis:Matrix){return basis.map(x=>basis.map(y=>this.bilinear(m,x,y)));}
  multiple(a:Vector,b:Vector){
    const k=a.findIndex(x=>!zero(x));
    return k<0||a.every((x,i)=>zero(this.minor(a[k],x,b[k],b[i])));
  }
  cross([a,b,c]:Vector,[d,e,f]:Vector){
    return [this.minor(b,c,e,f),this.minor(c,a,f,d),this.minor(a,b,d,e)];
  }
  join(m:Matrix,v:Vector){return m[0].map((_,j)=>this.dot(m.map(r=>r[j]),v));}
  mix(a:Matrix,b:Matrix,[u,v]:Vector){
    return a.map((row,i)=>row.map((x,j)=>this.plus(this.times(u,x),this.times(v,b[i][j]))));
  }
  matrix(c:Vector){
    if(c.length!==10)throw Error('需要齐次二次型');
    let k=4;
    const a:Z[][]=axes.map(i=>axes.map(j=>i===j?c[i]:'0'));
    for(const i of axes)for(const j of axes)if(i<j)a[i][j]=a[j][i]=this.times('1/2',c[k++]);
    return a;
  }
  coefficients(m:Matrix,free:readonly number[]){
    const index=axes.map(i=>free.indexOf(i));
    const get=(i:number,j:number)=>m[index[i]]?.[index[j]]??'0';
    return [...axes.map(i=>get(i,i)),...axes.flatMap(i=>axes.filter(j=>j>i).map(j=>this.times('2',get(i,j))))];
  }
  // det(u A+v B) in descending powers of u. Keeping all slots retains
  // the v-axis member even if the ordinary polynomial drops in degree.
  determinant(a:Matrix,b:Matrix):Z[]{
    if(a.length===1)return [a[0][0],b[0][0]];
    const out:Z[]=Array(a.length+1).fill('0');
    const omit=(m:Matrix,j:number)=>m.slice(1).map(row=>row.filter((_,k)=>k!==j));
    for(let j=0;j<a.length;j++){
      const minor=this.determinant(omit(a,j),omit(b,j));
      for(const [k,x] of minor.entries())for(const [h,m] of [a,b].entries()){
        const t=this.times(m[0][j],x);
        out[k+h]=j%2?this.sub(out[k+h],t):this.plus(out[k+h],t);
      }
    }
    return out;
  }
  kernelBasis(entries:Matrix){
    const r=compute(this.kernel,{protocolVersion:1,op:'construct',tool:'MatrixKernel',
      matrices:[{entries,dimension:0}]}) as Value;
    const rows=r.matrix!.entries;
    return rows[0].map((_,j)=>rows.map(row=>row[j]));
  }
  roots(c:Vector,a?:Matrix,b?:Matrix):{ratio:Z[];multiplicity:number}[]{
    if(empty(c))return reject('判别式恒零, 不能唯一编号');
    let result:{ratio:Z[];multiplicity:number}[];
    const rational=(x:Z)=>/^[-+]?\d+(?:\/\d+)?$/.test(real(x)??'');
    if(c.length===4&&!c.every(rational)){
      // Four-point generators are singular by construction. Strip their
      // known projective parameter factors before asking for a field
      // extension. Complex and radical coordinates need no ordering.
      if(zero(c[0])||zero(c[3])){
        const infinity=zero(c[3]);
        result=this.roots(infinity?c.slice(0,3):c.slice(1));
        const existing=result.find(x=>zero(x.ratio[infinity?0:1]));
        if(existing)existing.multiplicity++;
        else if(infinity)result.push({ratio:['0','1'],multiplicity:1});
        else result.unshift({ratio:['1','0'],multiplicity:1});
        return result;
      }
      // As in the spatial pencil, first test entry ratios by synthetic
      // division, then lift any residual roots in the current field.
      return pencilRoots(field(this.kernel),c,a?.flat()??[],b?.flat()??[])
        .map(({s,t,m})=>({ratio:[s,t],multiplicity:m}));
    }
    if(c.length===3&&!c.every(rational)){
      // A non-rational singular parameter may still define two exact
      // lines in an admissible quadratic extension of its field.
      const [a,b,d]=c;
      const root=(u:Z,v:Z,multiplicity=1)=>({ratio:[u,v],multiplicity});
      if(zero(d))result=zero(b)?[root('0','1',2)]:[root(b,this.neg(a)),root('0','1')];
      else{
        const delta=this.sub(this.times(b,b),this.times('4',this.times(a,d)));
        const sqrt=field(this.kernel).sqrt(delta),u=this.times('2',d);
        result=zero(delta)?[root(u,this.neg(b),2)]:[root(u,this.sub(this.neg(b),sqrt)),root(u,this.sub(sqrt,b))];
      }
      for(const {ratio:[u,v]} of result)if(!zero(this.dot(c,[this.times(u,u),this.times(u,v),this.times(v,v)])))
        throw Error('二次参数未能通过代入核验');
    }else{
      result=singularRoots(c).map(({s,t,m})=>({ratio:[s,t],multiplicity:m}));
    }
    if(result.reduce((n,x)=>n+x.multiplicity,0)!==c.length-1)throw Error('参数重数核验失败');
    return result;
  }
}

export function surfaceMatrix(v:Value,o:Forms){
  if(v.coefficients)return o.matrix(v.coefficients);
  const eq=v.equations?.length===1&&worldEquation(v.equations[0]);
  if(!eq||eq.degree!==2)return reject('截线对合要求两个二次曲面');
  return o.matrix(terms.map(key=>eq.terms.find(t=>t.powers.join('')===key)?.coefficient??'0'));
}

export function pencil(inputs:readonly Value[],o:Forms){
  const four=inputs.length===4,forms=four?[]:inputs.map(exactConicForm);
  const corners=four?inputs.map(p=>p.coordinates!):[];
  const plane=four?point(o.kernelBasis(corners.slice(0,3))[0]):forms[0].plane;
  const pivot=plane.findIndex(x=>!zero(x)),free=axes.filter(i=>i!==pivot);
  if(pivot<0)return reject('载平面无效');
  const basis=free.map(i=>axes.map(j=>j===i?plane[pivot]:j===pivot?o.neg(plane[i]):'0'));
  const project=(p:Point)=>{
    if(!zero(o.dot(p,plane)))return reject('点或载线不在曲线束平面上');
    return free.map(i=>p[i]);
  };
  const lift=(v:Vector)=>point(o.join(basis,v));
  let a:Matrix,b:Matrix;
  if(four){
    const [A,B,C,D]=corners.map(project);
    for(const [x,y,z] of [[A,B,C],[A,B,D],[A,C,D],[B,C,D]])if(zero(o.dot(o.cross(x,y),z)))
      return reject('完全四点形要求任意三点不共线');
    const product=(l:Vector,r:Vector)=>l.map((x,i)=>l.map((y,j)=>o.times('1/2',o.plus(o.times(x,r[j]),o.times(y,r[i])))));
    a=product(o.cross(A,B),o.cross(C,D));b=product(o.cross(A,C),o.cross(B,D));
  }else{
    if(!o.multiple(plane,forms[1].plane))return reject('两条圆锥曲线必须共面');
    [a,b]=forms.map(f=>o.restrict(o.matrix(f.coefficients),basis));
  }
  if(empty(b.flat())||o.multiple(a.flat(),b.flat()))return reject('曲线束需要两个线性无关的二次型');
  function equations(){
    const eq=(degree:number,coeff:Vector,keys:string[]):Equation=>({degree,terms:keys.flatMap((key,i)=>
      zero(coeff[i])?[]:[{powers:[...key].map(Number),coefficient:coord(coeff[i])}])});
    return [eq(1,plane,['1000','0100','0010','0001']),...[a,b].map(m=>eq(2,o.coefficients(m,free),terms))];
  }
  return {plane,free,project,lift,a,b,equations,corners};
}

// A projective chart solver may first impose W=0 (or a later boundary),
// losing multiplicity transverse to that chart. Work instead in the two
// local affine directions at the point. If there is a smooth equation,
// solve it formally as y = c*x² + ... in tangent/normal coordinates.
export function localMultiplicity({project,a,b}:ReturnType<typeof pencil>,o:Forms,P:Point){
  const p=project(P),k=p.findIndex(v=>!zero(v));
  const [u,v]=[0,1,2].filter(i=>i!==k).map(i=>[0,1,2].map(j=>i===j?'1':'0'));
  const at=(m:Matrix,x:Vector)=>o.bilinear(m,p,x);
  if(!zero(at(a,p))||!zero(at(b,p)))throw Error('候选基点未满足原式');
  const f=[at(a,u),at(a,v)],g=[at(b,u),at(b,v)];
  if(!zero(o.minor(f[0],f[1],g[0],g[1])))return 1;
  // Both germs are homogeneous quadratics. A shared line has already
  // been excluded by the global component test.
  if(empty(f)&&empty(g))return 4;
  const [smooth,other,d]=empty(f)?[b,a,g] as const:[a,b,f] as const;
  const normal=zero(d[0])?v:u,tangent=o.join([u,v],[d[1],o.neg(d[0])]);
  const residual=o.mix(smooth,other,[o.neg(at(other,normal)),at(smooth,normal)]);
  if(!zero(o.bilinear(residual,tangent,tangent)))return 2;
  if(zero(o.bilinear(smooth,tangent,tangent)))return reject('两曲线含公共切线分量');
  if(!zero(o.bilinear(residual,tangent,normal)))return 3;
  if(!zero(o.bilinear(residual,normal,normal)))return 4;
  return reject('基点不离散');
}
