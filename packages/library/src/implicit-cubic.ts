import type {ConstructionDefinition,ConstructionResult,Equation,KernelPort} from '@projective3d/contracts';
import {frameMatrix} from './coordinate-frame.ts';
import {cubicPreview} from './cubic-preview.ts';
import {substitute} from './equations.ts';
import {coefficient,times,type Rational} from './polynomial.ts';
import {add,difference,divide,encode,negate,one,product,scale,trim,zero,type Poly} from './roots.ts';

// This 20-by-12 coefficient matrix is larger than a user Matrix. Reduce it
// over Q with a separate bit bound, and require nullity exactly two.
function pencilBasis(rows:Rational[][]){
  function bounded(q:Rational){
    if(q.some(n=>n.toString(2).length>4096))throw new Error('扭三次曲线系数超出精确计算预算');
    return q;
  }
  const pivots:number[]=[],columns=Array.from({length:12},(_,i)=>i);
  for(const j of columns){
    const k=pivots.length,at=rows.findIndex((row,i)=>i>=k&&row[j][0]);
    if(at<0)continue;
    [rows[k],rows[at]]=[rows[at],rows[k]];
    const pivot=rows[k].map(x=>bounded(divide(x,rows[k][j])));
    rows[k]=pivot;
    for(const [i,row] of rows.entries())if(i!==k&&row[j][0])
      rows[i]=row.map((x,l)=>bounded(difference(x,times(row[j],pivot[l]))));
    pivots.push(j);
  }
  if(pivots.length!==10)return;
  const free=columns.filter(i=>!pivots.includes(i));
  return columns.map(i=>free.map(j=>pivots.includes(i)?negate(rows[pivots.indexOf(i)][j]):i===j?one:zero));
}

// A twisted cubic is not the complete intersection of two quadrics.
// Its three defining quadrics have two independent linear syzygies.
// For each [s:t], the syzygy pencil gives three linear equations in P³.
// Their signed maximal minors give a candidate cubic parameterization.
export function implicitCubic(d:ConstructionDefinition,equations:Equation[],kernel:KernelPort):ConstructionResult{
  const unsupported={status:'unsupported',reason:'需要三个独立且共同确定扭三次曲线的二次方程'} as const;
  if(equations.length!==3||equations.some(e=>e.degree!==2))return unsupported;
  const axes=[0,1,2,3],rows=new Map<string,string[]>();
  equations.forEach((e,i)=>{
    for(const term of e.terms)for(const j of axes){
      const powers=[...term.powers];
      powers[j]++;
      const key=powers.join(),row=rows.get(key)??Array<string>(12).fill('0');
      row[4*i+j]=term.coefficient;
      rows.set(key,row);
    }
  });
  const basis=pencilBasis([...rows.values()].map(row=>row.map(coefficient)));
  // Any constant linear dependence would already yield four syzygies.
  if(!basis)return unsupported;
  const pencil=equations.map((_,i)=>axes.map(j=>trim(basis[4*i+j])));
  const minor=(i:number,j:number)=>add(product(pencil[1][i],pencil[2][j]),product(pencil[1][j],pencil[2][i]).map(negate));
  const map=axes.map(axis=>{
    const [i,j,k]=axes.filter(x=>x!==axis);
    const p=add(add(product(pencil[0][i],minor(j,k)),product(pencil[0][j],minor(k,i))),product(pencil[0][k],minor(i,j)));
    return axis%2?p.map(negate):p;
  });
  // Verify the input equations identically, then require an invertible
  // 4x4 coefficient matrix in FixedTwistedCubic. Three independent
  // quadrics through a projective image of [s³:s²t:st²:t³] span its ideal
  // in degree two, excluding extra components or an incomplete branch.
  if(equations.some(e=>substitute({...e,frame:undefined},map).length))return unsupported;
  const frame=equations[0].frame;
  const world=frame?frameMatrix(frame).map(row=>row.reduce<Poly>((p,x,i)=>add(p,scale(map[i],x)),[])):map;
  const coefficients=world.flatMap(p=>axes.map(i=>encode(p[i]??zero)));
  const cubic=kernel.evaluate({protocolVersion:1,op:'construct',tool:'FixedTwistedCubic',coefficients});
  if(cubic.status!=='exact')return unsupported;
  return cubicPreview(d,cubic.value as Parameters<typeof cubicPreview>[1]);
}
