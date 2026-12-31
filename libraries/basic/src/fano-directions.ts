import type {Equation,ExactComplexInput as Z,HomogeneousInput as H} from '@projective3d/contracts';
import {coefficient,CoefficientField,complexCoordinates,Ring,univariate as poly} from '@projective3d/library';
import {axes,FormArithmetic,pair,rational} from './singular-polynomial.ts';
import {Linear,tr,zero} from './projective/dynamics-linear.ts';
import {phaseRoots} from './fano-diagonal.ts';

type Direction=readonly [Z,Z];

// Distinct projective roots. Repeated contact never yields extra members.
// The parameter at infinity is tested separately against every binary row.
export function directions(g:poly.Poly,infinity:boolean){
  const result:Direction[]=[];
  if(g.length>37)throw new Error('母线方向的精确根分离超出预算');
  const {roots,factors}=poly.decompose(g);
  const lift=poly.isolatedCoordinates(factors,[[poly.zero,poly.one]]);
  for(const {interval:[a,b],multiplicity} of roots){
    const z=poly.compare(a,b)?lift(multiplicity,poly.encode(a),poly.encode(b))?.[0]:poly.encode(a);
    if(!z)throw new Error('母线方向坐标超出精确编码预算');
    result.push(['1',z]);
  }
  if(infinity)result.push(['0','1']);
  for(const f of factors)if(f.nonReal)
    for(const root of complexCoordinates(f,[]))result.push(['1',root.parameter]);
  if(result.length!==factors.reduce((n,f)=>n+f.coefficients.length-1,+infinity))
    throw new Error('母线方向的复根计数未通过核验');
  return result;
}

const trim=(row:Z[])=>{while(row.length&&zero(row.at(-1)!))row.pop();return row;};
const complexZero:Z=['0','0'];
const infinite='过该点的曲面直线有无穷多条, 不能用序号选取';

// Arithmetic in the selected embedding, not a floating approximation.
// Coefficients of the binary direction polynomial are in ascending
// powers of the second coordinate. Infinity is a separate chart.
export class DirectionField{
  readonly a:FormArithmetic;
  readonly o:Linear;
  constructor(arithmetic:FormArithmetic){
    this.a=arithmetic;
    this.o=new Linear(arithmetic.kernel);
  }
  add(x:Z,y:Z):Z{
    const [a,b]=pair(x),[c,d]=pair(y);
    return [this.a.add(a,c),this.a.add(b,d)];
  }
  mul(x:Z,y:Z):Z{return this.a.complexProduct(pair(x),pair(y));}
  sub(x:Z,y:Z){return this.add(x,this.mul('-1',y));}
  private monic(x:Z[]){
    const lead=x.at(-1)!;
    return x.map((v,i)=>i===x.length-1?'1':zero(v)?'0':this.o.div(v,lead));
  }
  common(x:Z[],y:Z[]){
    while(y.length){
      const divisor=this.monic(y);
      while(x.length>=y.length){
        const c=x.pop()!,shift=x.length+1-y.length;
        for(let i=0;i<divisor.length-1;i++)x[shift+i]=this.sub(x[shift+i],this.mul(divisor[i],c));
        trim(x);
      }
      [x,y]=[divisor,x];
    }
    return x;
  }
  private squareRoot(z:Z):Z{
    const [x,y]=pair(z);
    const root=(s:string)=>this.a.real('sqrt('+s+')');
    if(y==='0'){
      const sign=rational.test(x)?coefficient(x)[0]:(()=>{
        const f=new CoefficientField([x]);
        return f.sign(f.read(x));
      })();
      return sign<0n?['0',root('-('+x+')')]:root(x);
    }
    // Re sqrt(z)>0 chooses a unique square root off the real axis.
    const r=root('(sqrt(('+x+')^2+('+y+')^2)+('+x+'))/2');
    return [r,this.a.real('('+y+')/(2*('+r+'))')];
  }
  // For (t+b)^d=c with real algebraic c, isolate one positive radius and
  // adjoin phases afterwards. Computing all paired conjugates of the
  // field norm can need far larger intermediate extensions.
  private radial(h:Z[]){
    const d=h.length-1;
    const b=this.mul('1/'+d,h[d-1]);
    // Check every nonconstant coefficient against the binomial recurrence.
    let value:Z='1';
    for(let i=d-1;i>=0;i--){
      value=this.mul(this.mul((i+1)+'/'+(d-i),b),value);
      if(i&&!zero(this.sub(value,h[i])))return;
    }
    const [c,y]=pair(this.sub(value,h[0]));
    // A quarter-turn reduces a purely imaginary odd power to a real
    // one. Keep the phases in a shared field for incidence predicates.
    if(c==='0'&&y!=='0'&&d%2&&rational.test(y)){
      const q=coefficient(y),i:Z=['0','1'];
      return phaseRoots(this.a.kernel,d)(d%4===1?q:poly.negate(q)).map(t=>this.sub(this.mul(i,t),b));
    }
    if(y!=='0'||rational.test(c))return;
    const f=new CoefficientField([c]);
    const sign=f.sign(f.read(c))<0n?-1n:1n;
    const equation=Array<Z>(h.length).fill('0');
    equation[d]='1';
    equation[0]=sign<0n?c:this.a.mul('-1',c);
    const {roots,factors}=poly.decompose(this.norm(equation));
    const read=poly.isolatedCoordinates(factors,[[poly.zero,poly.one]]);
    for(const {interval:[lo,hi],multiplicity} of roots){
      if(poly.compare(hi,poly.zero)<=0n)continue;
      const x=poly.compare(lo,hi)?read(multiplicity,poly.encode(lo),poly.encode(hi))?.[0]:poly.encode(lo);
      if(!x)throw new Error('母线方向的模长超出编码预算');
      if(this.a.add(this.a.real('('+x+')^'+d),pair(equation[0])[0])!=='0')continue;
      return phaseRoots(this.a.kernel,d)([sign,1n]).map(q=>this.sub(this.mul(x,q),b));
    }
    throw new Error('无法认证选定嵌入的母线方向模长');
  }
  private norm(row:Z[]){
    // Generate candidates over Q via the product with the conjugate,
    // then the field norm. Only the original selected polynomial can
    // accept a candidate. The norm is never used as a membership test.
    let real:string[];
    if(row.every(z=>pair(z)[1]==='0'))real=row.map(z=>pair(z)[0]);
    else{
      if(row.length>19)throw new Error('复母线方向的范数次数超出预算');
      real=Array<string>(2*row.length-1).fill('0');
      for(const [i,x] of row.entries())for(const [j,y] of row.entries()){
        const [a,b]=pair(x),[c,d]=pair(y);
        real[i+j]=this.a.add(real[i+j],this.a.add(this.a.mul(a,c),this.a.mul(b,d)));
      }
    }
    if(real.every(x=>rational.test(x)))return real.map(coefficient);
    const field=new CoefficientField(real);
    const degree=field.dimension*(real.length-1);
    if(degree>36)throw new Error('母线方向的数域范数次数超出预算');
    const r=new Ring(['a','t']),f=r.scalar(poly.zero),g=r.scalar(poly.zero);
    field.f.forEach((c,i)=>r.append(f,[i,0],c));
    real.forEach((v,j)=>field.read(v).forEach((c,i)=>r.append(g,[i,j],c)));
    const result=Array<poly.Poly[number]>(degree+1).fill(poly.zero);
    for(const {powers:[i,j],value} of r.resultant(f,g).values()){
      if(i||j>degree)throw new Error('母线方向的消元变量未分离');
      result[j]=value;
    }
    if(!result[degree][0])throw new Error('母线方向的范数次数未通过核验');
    return result;
  }
  roots(input:Z[],infinity:boolean):Direction[]{
    const row=trim(input);
    if(!row.length)throw new Error(infinite);
    if(row.length>37)throw new Error('母线方向的精确根分离超出预算');
    const h=this.monic(row);
    let values:Z[]=[];
    if(h.length===2)values=[this.mul('-1',h[0])];
    const radial=h.length>=3?this.radial(h):undefined;
    if(radial)values=radial;
    else if(h.length===3){
      const centre=this.mul('-1/2',h[1]);
      const d=this.sub(this.mul(centre,centre),h[0]);
      if(zero(d))values=[centre];
      else{
        const q=this.squareRoot(d);
        values=[this.sub(centre,q),this.add(centre,q)];
      }
    }
    else if(h.length>3){
      const candidates=directions(this.norm(h),false);
      values=candidates.flatMap(([,t])=>{
        const v=h.reduceRight((s,c)=>this.add(c,this.mul(t,s)),complexZero);
        return zero(v)?[t]:[];
      });
      const repeated=this.common(h.slice(),h.slice(1).map((z,i)=>this.mul(z,String(i+1))));
      if(values.length!==h.length-repeated.length)throw new Error('选定嵌入的母线方向数未通过核验');
    }
    const rows:Direction[]=values.map(t=>['1',t]);
    if(infinity)rows.push(['0','1']);
    return rows;
  }
}

// At a smooth point, the tangent plane modulo P is a binary space.
// Expand F(zP + B + tC) directly. A direction t belongs to the surface
// iff it kills *all* coefficients in z. The highest allowed power of t
// in each row tests the omitted direction C, including multiple roots.
export function algebraicTangent(e:Equation,p:H,gradient:readonly Z[],a:FormArithmetic,r:Ring){
  const K=new DirectionField(a),i=p.findIndex(z=>!zero(z));
  if(gradient.every(zero))throw new Error('奇点的母线方向尚未分离');
  const [B,C]=tr(K.o.basis([gradient,axes.map(j=>i===j?'1':'0')]));
  if(!B||!C)throw new Error('切方向标架未通过核验');
  const d=e.degree,base=d+1;
  r.spend(base*base*e.terms.length);
  const rows=Array.from({length:base},(_,j)=>Array<Z>(base-j).fill(complexZero));
  for(const {powers,coefficient:c} of e.terms){
    let terms=new Map<number,Z>([[0,c]]);
    for(const j of axes)for(let k=0;k<powers[j];k++){
      r.spend(terms.size*3);
      const out=new Map<number,Z>();
      for(const [m,v] of terms)for(const [shift,z] of [[0,B[j]],[1,C[j]],[base,p[j]]] as const){
        if(zero(z))continue;
        const q=K.add(out.get(m+shift)??complexZero,K.mul(v,z));
        if(zero(q))out.delete(m+shift);else out.set(m+shift,q);
      }
      terms=out;
    }
    for(const [m,v] of terms){
      const j=Math.floor(m/base),k=m%base;
      rows[j][k]=K.add(rows[j][k],v);
    }
  }
  let g:Z[]=[],infinity=true;
  for(const row of rows){
    if(!zero(row.at(-1)!))infinity=false;
    if(trim(row).length)g=g.length?K.common(g,row):row;
    if(g.length===1&&!infinity)return [];
  }
  return K.roots(g,infinity).map(([s,t])=>({u:p,
    v:axes.map(j=>K.add(K.mul(s,B[j]),K.mul(t,C[j]))) as unknown as H}));
}
