import type {Equation,ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import {encode,equationOf,Ring,validPrecision,worldEquation} from '@projective3d/library';
import {sparseValue} from './sparseMatrix.ts';
import {importMatrix} from './worksheetKernel.ts';
import {checkShape,matrix} from './matrices.ts';
import {binary,isZero,one,parseReal,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import type {AlgebraValue} from './types.ts';

const axes=[...'xyzw'];
type Polynomial=ReturnType<Ring['scalar']>;
function read(ring:Ring,e:Equation){
  if(!Number.isSafeInteger(e.degree)||e.degree<1||e.degree>12)throw new Error('需要 1 至 12 次齐次方程');
  const p:Polynomial=new Map();
  for(const {powers,coefficient} of e.terms){
    if(powers.length!==4||powers.some(n=>!Number.isSafeInteger(n)||n<0)||powers.reduce((a,b)=>a+b,0)!==e.degree)
      throw new Error('需要四元齐次方程');
    ring.append(p,[...powers],parseReal(coefficient));
  }
  return p;
}

// Only the value (including its original basis) crosses the worksheet boundary.
// Do not normalize two equations independently: this changes their pencil.
function polynomial(ring:Ring,p:Polynomial,degree:number,frame?:Equation['frame'],frameId?:string):AlgebraValue{
  const display=ring.print(p);
  if(display.length>65536)throw new Error('多项式超出显示长度上限');
  const terms=Array.from(p.values(),({powers,value})=>({powers,coefficient:encode(value)}));
  const equation:Equation={degree,terms,frame};
  return {kind:'polynomial',equation,display,frameId,detail:frame?'四面体重心坐标':'世界齐次坐标'};
}

const complex=(x:ExactComplexInput):Scalar=>typeof x==='string'?[parseReal(x),zero[1]]:[parseReal(x[0]),parseReal(x[1])];
export function geometryValue(v:GeometryValue):AlgebraValue{
  if(!validPrecision(v)||v.approximate||v.precision&&v.precision.tier!=='exact'||v.symbolic||v.symbolicComplex||v.symbolicMatrix)
    throw new Error('需要已求值的精确几何对象');
  if(v.kind==='point'){
    if(v.coordinates?.length!==4)throw new Error('几何点缺少精确坐标');
    const column=v.coordinates.map(complex),first=column.find(x=>!isZero(x));
    if(!first)throw new Error('齐次坐标不能全零');
    return matrix(column.map(x=>[binary('/',x,first)]));
  }
  if(v.kind==='matrix'){
    if(v.matrix?.dimension!==0)throw new Error('需要无量纲精确矩阵');
    if(v.matrix.basis&&v.matrix.linear?.kind==='solution'){
      const {basis,linear,...part}=v.matrix;
      const particular=geometryValue({...v,matrix:part});
      const dimension=linear.free.length;
      const height=part.sparse?.rows??part.entries.length;
      if(basis.dimension!==0||!dimension||linear.free.some((j,i,ids)=>!Number.isInteger(j)||j<1||j>height||i>0&&j<=ids[i-1])||
        (basis.sparse?basis.sparse.rows!==height||basis.sparse.columns!==dimension:
          basis.entries.length!==height||basis.entries.some(row=>row.length!==dimension)))
        throw new Error('需要正确维数的无量纲核空间基');
      let space;
      if(basis.sparse){
        space={vectors:sparseValue(dimension,basis.sparse.rows,basis.sparse.entries.map(([i,j,z])=>[j-1,i-1,complex(z)]))};
      }else{
        const columns=(importMatrix(basis.entries)?.entries as AlgebraValue[][]|undefined)??
          basis.entries.map(row=>row.map(z=>scalarValue(complex(z))));
        space={basis:columns[0].map((_,j)=>columns.map(row=>row[j]))};
      }
      const display='特解 '+particular.display+', 各列可加核空间的任意向量';
      return {kind:'linearSolution',status:'affine',particular,display,
        nullspace:{kind:'nullspace',dimension,...space,display:'核空间维数 '+dimension}};
    }
    if(v.matrix.sparse){
      const {rows,columns,entries}=v.matrix.sparse;
      return sparseValue(rows,columns,entries.map(([i,j,z])=>[i-1,j-1,complex(z)]));
    }
    const rows=v.matrix.entries,width=rows[0]?.length;
    checkShape(rows.length,width);
    return importMatrix(rows)??matrix(Array.from(rows,row=>{
      if(!Array.isArray(row)||row.length!==width)throw new Error('矩阵各行长度须一致');
      return Array.from(row,complex);
    }));
  }
  const native=v.kind==='plane'?v.coordinates?.length===4:v.coefficients?.length===10;
  const single=v.equations?v.equations.length===1:native||v.quartic||v.isogonalSurface;
  if(!single||v.parameterMap||v.regionDomain||v.regionEmpty)
    throw new Error('需要单个精确隐式方程');
  const e=equationOf(v),ring=new Ring(axes);
  return polynomial(ring,read(ring,e),e.degree,e.frame);
}

// x,y,z,w are coordinate labels in the equation's own ordered basis. Do not
// look up worksheet symbols of the same name, or dehomogenize before deriving.
export function partialEquation(v:AlgebraValue,args:string[]){
  const axis=axes.indexOf(args[1]),order=args[2]??'1';
  if(axis<0||args.length>3||!/^[1-4]$/.test(order))throw new Error('请选择坐标 x, y, z, w 和 1 至 4 阶偏导');
  const e=v.equation as Equation,ring=new Ring(axes);
  let p=read(ring,e);
  for(let i=0;i<Number(order);i++)p=ring.derivative(p,axis);
  const degree=e.degree-Number(order);
  if(degree<=0)return scalarValue([p.get('0,0,0,0')?.value??zero[0],zero[1]]);
  return polynomial(ring,p,degree,e.frame,v.frameId as string|undefined);
}

function rational(v:AlgebraValue){
  const q=scalar(v);
  if(q[1][0])throw new Error('方程运算需要有理实系数');
  return q;
}
function world(e:Equation):Equation{
  return e.terms.length?worldEquation(e):{degree:e.degree,terms:[]};
}
// Share one bounded ring across all products and powers in an expression.
export function equationArithmetic(ring:Ring,op:string,left:AlgebraValue,right:AlgebraValue){
  const a=left.kind==='polynomial'?left:right,b=a===left?right:left;
  let x=a.equation as Equation;
  let frameId=a.frameId as string|undefined;
  if(b.kind==='polynomial'){
    let y=b.equation as Equation;
    if(op!=='*'&&op!=='+'&&op!=='-')throw new Error('方程之间仅支持加减和乘法');
    if(op!=='*'&&x.degree!==y.degree)throw new Error('相加的齐次方程需要同次');
    if(frameId!==b.frameId||x.frame!==y.frame&&JSON.stringify(x.frame)!==JSON.stringify(y.frame)){
      x=world(x);y=world(y);frameId=undefined;
    }
    const degree=op==='*'?x.degree+y.degree:x.degree;
    if(degree>12)throw new Error('多项式总次数上限为 12');
    const p=read(ring,x),q=read(ring,y);
    const result=op==='*'?ring.mul(p,q):op==='+'?ring.sum(p,q):ring.sub(p,q);
    return polynomial(ring,result,degree,x.frame,frameId);
  }
  const q=rational(b),p=read(ring,x);
  if(op==='^'&&a===left){
    const [n,d]=q[0];
    if(d!==1n||n<1n||n*BigInt(x.degree)>12n)throw new Error('方程需要正整数次幂且总次数不超过 12');
    let result=p;
    for(let i=1;i<Number(n);i++)result=ring.mul(result,p);
    return polynomial(ring,result,x.degree*Number(n),x.frame,frameId);
  }
  if(op!=='*'&&!(op==='/'&&a===left))throw new Error('方程与标量仅支持缩放和正整数次幂');
  const factor=op==='/'?binary('/',one,q):q;
  return polynomial(ring,ring.scale(p,factor[0]),x.degree,x.frame,frameId);
}
