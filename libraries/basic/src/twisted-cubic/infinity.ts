import type {ExactComplexInput,TwistedCubicValue} from '@projective3d/contracts';
import {CoefficientField,restrictPath,coefficient,fraction,plus,times,univariate as poly,type Rational as Q} from '@projective3d/library';

const {one,zero,divide,difference,negate,encode,product,scale,add}=poly;
const two=fraction(2n),three=fraction(3n);
type Parameter=[ExactComplexInput,ExactComplexInput];
export type Direction={multiplicity:number;real:boolean};
export function directions(cubic:TwistedCubicValue):Direction[]{
  const simple={multiplicity:1,real:true};
  switch(cubic.affineType){
    case 'hyperbola':return [simple,simple,simple];
    case 'ellipse':return [simple,{...simple,real:false},{...simple,real:false}];
    case 'hyperbolic-parabola':return [simple,{...simple,multiplicity:2}];
    case 'parabola':return [{...simple,multiplicity:3}];
    default:return [];
  }
}

export function rationalEntry(z:ExactComplexInput){
  const [re,im]=typeof z==='string'?[z,'0']:z;
  return im==='0'&&/^-?\d+(?:\/\d+)?$/.test(re)?re:undefined;
}

export function directionLimit(cubic:TwistedCubicValue){
  if(!cubic.affineType)return '此参数化尚不能自动分离实与非实方向';
}

function realRoot(f:ReturnType<typeof poly.decompose>,index:number){
  const {interval:[a,b],multiplicity}=f.roots[index];
  const lo=encode(a),hi=encode(b);
  if(lo===hi)return lo;
  const result=poly.isolatedCoordinates(f.factors,[[zero,one]])(multiplicity,lo,hi);
  if(!result)throw new Error('无穷远参数超出代数根表示范围');
  return result[0];
}

// Translate t=z-shift so the monic polynomial is z³+pz+q.
function depressed(f:Q[]){
  const [d,c,b]=f.slice(0,3).map(x=>divide(x,f[3]));
  const shift=divide(b,three);
  const p=difference(c,times(b,shift));
  const q=plus(difference(d,times(c,shift)),times(two,times(shift,times(shift,shift))));
  return {shift,p,q};
}

function squareResolvent(A:Q[],p:Q,q:Q){
  const B=add(A,[p]);
  return poly.decompose(add(product(A,product(B,B)),[negate(times(q,q))]));
}

// For z1 < z2 < z3 use the largest positive difference y=z3-z1 as
// one generator for all three roots. Then A=z2²=(-4p-y²)/3 and
// A(A+p)²=q², so z2=3q/(p+y²). This permits mixed constructions
// (a line, a cross ratio, etc.) without composita of isolated roots.
function splitReal(f:Q[],i:number){
  const {shift,p,q}=depressed(f);
  const origin=encode(negate(shift));
  if(!q[0])return i===1?origin:origin+(i?'+':'-')+'sqrt('+encode(negate(p))+')';
  const A=scale([times(fraction(4n),p),zero,one],fraction(-1n,3n));
  const result=squareResolvent(A,p,q);
  if(result.roots.length!==6)throw new Error('未能分离三个实方向');
  const y=realRoot(result,5);
  const mid='('+encode(times(three,q))+')/(('+encode(p)+')+('+y+')^2)';
  return origin+(i===1?'+('+mid+')':'-(('+mid+')'+(i===0?'+':'-')+y+')/2');
}

// Non-real roots of a real binary cubic occur as one conjugate pair.
// For a quadratic or a rational third root, one square root suffices.
function conjugatePair(f:Q[],roots:ReturnType<typeof poly.decompose>):[string,string]{
  const real=roots.roots[0]?.interval;
  if(f.length===3||real&&poly.compare(...real)===0n){
    const [c,b,a]=f.length===3?f:poly.quotient(f,[negate(real[0]),one]);
    const center=divide(negate(b),times(two,a));
    const square=difference(divide(c,a),times(center,center));
    return [encode(center),'sqrt('+encode(square)+')'];
  }
  // Shift to z³+pz+q. If r is the real root and y>0 the imaginary
  // part of either remaining root, A=r²=4(y²-p)/3 and A(A+p)²=q².
  // For q!=0 the non-real roots have non-real squares, hence the unique
  // positive y isolates one real generator for BOTH components.
  const {shift,p,q}=depressed(f);
  if(!q[0])return [encode(negate(shift)),'sqrt('+encode(p)+')'];
  const A=scale([negate(p),zero,one],fraction(4n,3n));
  const result=squareResolvent(A,p,q);
  if(result.roots.length!==2||result.roots[1].interval[0][0]<0n)throw new Error('未能分离共轭参数');
  const y=realRoot(result,1);
  const center='('+encode(negate(shift))+')+('+encode(times(three,q))+')/(2*(4*('+y+')^2-('+encode(p)+')))';
  return [center,y];
}

// For a real algebraic section W(s,t), solve on the source P¹, never
// on the sampled curve. CubicIdealPoint checks the selected lift against
// the original homogeneous matrix, including the parameter pole [0:1].
const algebraicRoots=new WeakMap<TwistedCubicValue,string[]>();
export class SectionLimit extends Error{}
function finiteRoots(cubic:TwistedCubicValue,row:string[]){
  const known=algebraicRoots.get(cubic);
  if(known)return known;
  // A degree-12 norm of a cubic over two independent quadratic fields
  // can stall an interactive edit. Keep the direct norm at most sextic.
  const generators=new Set(row.flatMap(x=>Array.from(x.matchAll(/\b(sqrt|alg)\(([^();]*)(?:;[^()]*)?\)/g),
    ([,op,f])=>op==='sqrt'?f:op+'('+f+')')));
  if(generators.size!==1||row.some(x=>/sqrt\([^)]*\(/.test(x))||new CoefficientField(row).f.length>3)
    throw new SectionLimit('无穷远截式超过精确分离的数域预算');
  const e={degree:3,terms:row.map((coefficient,i)=>({coefficient,powers:[i,0,0,3-i]}))};
  const {section}=restrictPath([[zero,one],[],[],[one]],e,1);
  const roots=section.roots.map(r=>{
    const p=r.coordinates;
    if(!p||p[3]!=='1'||typeof p[0]!=='string'||r.multiplicity!==1)
      throw new Error('无穷远截式的参数未通过核验');
    return p[0];
  });
  if(roots.length!==(cubic.affineType==='ellipse'?1:3))throw new Error('无穷远截式与分类不一致');
  algebraicRoots.set(cubic,roots);
  return roots;
}

function algebraicParameter(cubic:TwistedCubicValue,index:number):Parameter{
  const row=cubic.entries.slice(12).map(x=>typeof x==='string'?x:x[0]);
  const [a,b,c,d]=row.map(x=>'('+x+')');
  const pole:Parameter=['0','1'];
  const lead=row[3];
  if(cubic.affineType==='parabola')return lead==='0'?pole:['1','-'+c+'/(3*'+d+')'];
  if(cubic.affineType==='hyperbolic-parabola'){
    if(lead==='0')return row[2]==='0'?(index?pole:['1','-'+a+'/'+b]):
      (index?['1','-'+b+'/(2*'+c+')']:pole);
    // For a double root r and simple root q, q+2r=-c/d.
    const r='(9*'+d+'*'+a+'-'+b+'*'+c+')/(2*('+c+'^2-3*'+d+'*'+b+'))';
    return ['1',index?r:'-'+c+'/'+d+'-2*('+r+')'];
  }
  if(lead==='0'){
    if(cubic.affineType==='ellipse'?!index:index===2)return pole;
    const center='-'+b+'/(2*'+c+')',square=a+'/'+c+'-('+center+')^2';
    if(cubic.affineType==='ellipse')return ['1',[center,(index===1?'':'-')+'sqrt('+square+')']];
    return ['1',center+(index?'+':'-')+'sqrt(-('+square+'))'];
  }
  const roots=finiteRoots(cubic,row);
  if(cubic.affineType!=='ellipse'||index===0)return ['1',roots[index]];
  // Divide by the unique real root. The two remaining roots share
  // their exact real part and have opposite imaginary parts.
  const r='('+roots[0]+')',center='-('+c+'/'+d+'+'+r+')/2';
  const square=b+'/'+d+'-2*('+center+')*'+r+'-('+center+')^2';
  return ['1',[center,(index===1?'':'-')+'sqrt('+square+')']];
}

// Simple real parameters first, in increasing order, then [0:1].
// A multiple root takes one slot; non-real slots are +Im, -Im.
export function idealParameter(cubic:TwistedCubicValue,index:number):Parameter{
  const values=cubic.entries.slice(12).map(rationalEntry);
  if(!values.every((x):x is string=>x!==undefined))return algebraicParameter(cubic,index);
  const f=poly.trim(values.map(coefficient));
  const roots=poly.decompose(f);
  const branch=directions(cubic)[index];
  if(cubic.affineType==='ellipse'&&f.length===4&&branch.real){
    const [lo,hi]=roots.roots[0].interval;
    if(poly.compare(lo,hi)===0n)return ['1',encode(lo)];
    // Recover the remaining root from the same generator as the pair.
    const [re]=conjugatePair(f,roots);
    return ['1',encode(negate(divide(f[2],f[3])))+'-2*('+re+')'];
  }
  if(!branch.real){
    const [re,im]=conjugatePair(f,roots);
    return ['1',[re,index===1?im:'-('+im+')']];
  }
  const ordered=roots.roots.map((r,i)=>({i,m:r.multiplicity}));
  if(f.length<4)ordered.push({i:-1,m:4-f.length});
  ordered.sort((a,b)=>a.m-b.m);
  const at=ordered[index];
  if(!at||at.m!==branch.multiplicity)throw new Error('无穷远截式与分类不一致');
  if(at.i===-1)return ['0','1'];
  // Lift a remaining pair together, so two conjugate real directions of
  // a quadratic share the square-root field for downstream constructions.
  const irrational=roots.roots.filter(r=>poly.compare(...r.interval)!==0n);
  if(irrational.length===3)return ['1',splitReal(f,at.i)];
  if(irrational.length===2){
    const k=irrational.indexOf(roots.roots[at.i]);
    if(k!==-1){
      let g=f;
      for(const root of roots.roots)if(poly.compare(...root.interval)===0n)g=poly.quotient(g,[negate(root.interval[0]),one]);
      const [c,b,a]=g,center=divide(negate(b),times(two,a));
      const square=difference(times(center,center),divide(c,a));
      return ['1',encode(center)+(k?'+':'-')+'sqrt('+encode(square)+')'];
    }
  }
  return ['1',realRoot(roots,at.i)];
}
