import {Linear,fail,tr,unit,zero,type Mat,type Row,type Z} from './dynamics-linear.ts';
import {Ranges} from './ranges-math.ts';

// The exact matrix kernel accepts at most eight columns. A planar action
// has nine unknowns and a spatial one sixteen. Row reduction is shared.
function insertRow(k:Ranges,pivots:Map<number,Row>,row:Row){
  for(const [j,b] of pivots)if(!zero(row[j]))row=k.plus(row,k.scale(k.neg(row[j]),b));
  const p=row.findIndex(x=>!zero(x));
  if(p===-1)return;
  const b=k.scale(k.inverse(row[p]),row);
  for(const [j,r] of pivots)if(!zero(r[p]))pivots.set(j,k.plus(r,k.scale(k.neg(r[p]),b)));
  pivots.set(p,b);
}

export function constraintBasis(o:Linear,d:3|4,sources:readonly Mat[],targets:readonly Mat[],correlation:boolean){
  const k=new Ranges(o.kernel),pivots=new Map<number,Row>();
  for(let i=0;i<sources.length;i++){
    const source=sources[i],target=targets[i];
    // A collineation takes S into U iff every annihilator of U vanishes
    // on A S. For a correlation, U itself annihilates A S (no conjugation).
    if(correlation?source.length+target.length!==d:source.length!==target.length)
      fail(correlation?'每一对相关元素须互为对偶类型':'每一对原像和像的类型须相同');
    const forms=correlation?target:tr(o.basis(target));
    for(const a of forms)for(const x of source)insertRow(k,pivots,a.flatMap(c=>k.scale(c,x)));
  }
  const basis:Mat[]=[];
  for(let j=0;j<d*d;j++)if(!pivots.has(j)){
    basis.push(unit(d).map((r,i)=>r.map((_,l):Z=>{
      const index=d*i+l;
      if(index===j)return '1';
      const b=pivots.get(index);
      return b?k.neg(b[j]):'0';
    })));
  }
  return basis;
}

function allSingular(o:Linear,basis:readonly Mat[]){
  const d=basis[0].length;
  if(o.rank(basis.reduce((a,b)=>o.add(a,b)))===d)return false;
  // A common kernel or cokernel certifies a contradiction, e.g. one
  // point assigned two different planes, even with many free parameters.
  const k=new Ranges(o.kernel);
  function fullSpan(rows:Mat){
    const pivots=new Map<number,Row>();
    for(const row of rows){
      insertRow(k,pivots,row);
      if(pivots.size===d)return true;
    }
    return false;
  }
  if(!fullSpan(basis.flat())||!fullSpan(basis.flatMap(tr)))return true;
  // det(sum t_i A_i) is homogeneous of degree d. On sum t_i = d the
  // integer simplex is unisolvent. Cap the test at 35 matrix ranks.
  if(basis.length>4)return;
  function singular(start:number,left:number,sum?:Mat):boolean{
    if(!left)return o.rank(sum!)<d;
    for(let i=start;i<basis.length;i++){
      if(!singular(i,left-1,sum?o.add(sum,basis[i]):basis[i]))return false;
    }
    return true;
  }
  return singular(0,d);
}

export function uniqueMatrix(o:Linear,basis:readonly Mat[]){
  if(!basis.length)fail('对应条件矛盾, 仅有零矩阵');
  if(basis.length>1){
    if(allSingular(o,basis))fail('对应条件矛盾, 解空间仅含奇异矩阵');
    fail('对应条件不足以确定唯一可逆变换, 矩阵解空间维数为 '+basis.length);
  }
  const m=basis[0];
  if(o.rank(m)!==m.length)fail('对应条件仅确定了奇异矩阵');
  return m;
}
