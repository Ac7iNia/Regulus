import type {Equation,GeometryValue,KernelPort,LineInput} from '@projective3d/contracts';
import {coefficient,compute,encode,fraction} from '@projective3d/library';
import {axes,FormArithmetic,pair,type Complex} from './singular-polynomial.ts';

function readLines(values:readonly GeometryValue[]){
  return values.map((v):LineInput=>{
    if(v.kind!=='line'&&v.kind!=='segment'||v.points.length!==2)throw new RangeError('请选择直线');
    if(v.approximate||v.precision&&v.precision.tier!=='exact')throw new Error('三次曲面需要精确直线');
    return [v.points[0],v.points[1]];
  });
}

const triples=axes.flatMap(i=>axes.slice(i).flatMap(j=>axes.slice(j).map(k=>[i,j,k])));
const zero:Complex=['0','0'],one:Complex=['1','0'];
const isZero=([re,im]:Complex)=>re==='0'&&im==='0';
const nonUnique='通过这些直线的三次曲面不唯一';
const inconsistent='不存在通过这些直线的三次曲面';

// Dragged endpoints often have long exact decimal coordinates. Clear
// denominators once per projective line, before forming cubic products.
function clearDenominators(wedge:Complex[]){
  if(!wedge.every(([x,y])=>y==='0'&&/^-?\d+(?:\/[1-9]\d*)?$/.test(x)))return wedge;
  const q=wedge.map(([x])=>coefficient(x));
  let scale=1n;
  for(const [,d] of q){
    scale*=fraction(scale,d)[1];
    if(scale>=1n<<2048n)return wedge;
  }
  return q.map(([n,d]):Complex=>[String(n*(scale/d)),'0']);
}

// Fraction-free forward reduction. Each echelon pivot is a minor.
// Scaling the free coordinate by the final pivot makes back substitution
// integral too (Cramer's rule). All 48 original rows certify the result.
function integerSolution(rows:bigint[][]):Complex[]{
  const exact=(a:bigint,b:bigint)=>{
    if(a%b)throw new Error('三次曲面消元整除校验失败');
    return a/b;
  };
  const pivots:{row:bigint[];column:number}[]=[];
  const limit=1n<<16384n;
  for(const source of rows){
    const next=source.slice();
    let previous=1n;
    for(const {row,column} of pivots){
      const factor=next[column];
      for(let j=0;j<next.length;j++){
        if(next[j]||factor&&row[j])next[j]=exact(row[column]*next[j]-factor*row[j],previous);
      }
      previous=row[column];
    }
    const column=next.findIndex(x=>x!==0n);
    if(column<0)continue;
    if(next.some(x=>x>=limit||x<=-limit))throw new Error('三次曲面消元超出精确计算预算');
    pivots.push({row:next,column});
    if(pivots.length===triples.length-1)break;
  }
  if(pivots.length!==triples.length-1)throw new RangeError(nonUnique);
  const solution=triples.map(()=>0n);
  const dot=(row:bigint[])=>row.reduce((s,x,j)=>s+x*solution[j],0n);
  const last=pivots.at(-1)!,scale=last.row[last.column];
  solution[solution.findIndex((_,j)=>!pivots.some(p=>p.column===j))]=scale;
  for(let i=pivots.length-1;i>=0;i--){
    const {row,column}=pivots[i];
    solution[column]=exact(-dot(row),row[column]);
  }
  if(rows.some(dot))throw new RangeError(inconsistent);
  return solution.map(x=>[encode(fraction(x,scale)),'0']);
}

class CubicSystem extends FormArithmetic{
  private seen=new Set<string>();
  sum(a:Complex,b:Complex):Complex{return [this.add(a[0],b[0]),this.add(a[1],b[1])];}
  negative([x,y]:Complex):Complex{return [this.mul('-1',x),this.mul('-1',y)];}
  reciprocal([x,y]:Complex):Complex{
    const norm=this.add(this.mul(x,x),this.mul(y,y));
    const scale=this.real('1/('+norm+')');
    return [this.mul(x,scale),this.mul(this.mul('-1',y),scale)];
  }

  // The two columns of the skew matrix at a nonzero Plücker minor
  // span the line, including lines wholly in the plane at infinity.
  restrictions(line:LineInput){
    const {plucker}=compute(this.kernel,{protocolVersion:1,op:'line',line,normalize:true}) as GeometryValue;
    const key=JSON.stringify(plucker);
    if(this.seen.has(key))throw new RangeError('双六中存在重合直线');
    this.seen.add(key);
    const coordinates=clearDenominators(plucker!.map(pair));
    const wedge=axes.map(()=>axes.map(()=>zero));
    let pivot:number[]|undefined,n=0;
    for(const i of axes)for(const j of axes)if(i<j){
      const z=coordinates[n++];
      wedge[i][j]=z;
      wedge[j][i]=this.negative(z);
      if(!isZero(z))pivot??=[i,j];
    }
    if(!pivot)throw new RangeError('直线退化');
    const [u,v]=pivot.map(i=>wedge[i]);
    // Expand each monomial on s*u + t*v. Vanishing requires all
    // four coefficients of the binary cubic, with no affine chart.
    const columns=triples.map(([i,j,k])=>{
      const a=this.complexProduct(u[i],u[j]),c=this.complexProduct(v[i],v[j]);
      const b=this.sum(this.complexProduct(u[i],v[j]),this.complexProduct(v[i],u[j]));
      return [this.complexProduct(a,u[k]),
        this.sum(this.complexProduct(a,v[k]),this.complexProduct(b,u[k])),
        this.sum(this.complexProduct(b,v[k]),this.complexProduct(c,u[k])),this.complexProduct(c,v[k])];
    });
    return axes.map(i=>columns.map(c=>c[i]));
  }

  // The general matrix ABI is limited to 8 columns. Keep this fixed
  // 20-column system sparse and use the same bounded exact arithmetic.
  uniqueSolution(rows:Complex[][]):Complex[]{
    if(rows.every(row=>row.every(([x,y])=>y==='0'&&/^-?\d+$/.test(x))))
      return integerSolution(rows.map(row=>row.map(([x])=>BigInt(x))));
    const pivots=new Map<number,Complex[]>();
    // Once rank 19 is witnessed, the remaining rows can only reject
    // the candidate. Test all original rows below by direct substitution.
    for(const source of rows){
      if(pivots.size===triples.length-1)break;
      const row=source.slice();
      for(let j=0;j<row.length;j++){
        if(isZero(row[j]))continue;
        const pivot=pivots.get(j);
        if(!pivot){
          const scale=this.reciprocal(row[j]);
          for(let k=j+1;k<row.length;k++)if(!isZero(row[k]))row[k]=this.complexProduct(scale,row[k]);
          row[j]=one;
          pivots.set(j,row);
          break;
        }
        const factor=this.negative(row[j]);
        for(let k=j+1;k<row.length;k++)if(!isZero(pivot[k]))
          row[k]=this.sum(row[k],this.complexProduct(factor,pivot[k]));
      }
    }
    if(pivots.size!==triples.length-1)throw new RangeError(nonUnique);
    const answer=triples.map(()=>zero);
    for(let j=answer.length-1;j>=0;j--){
      const pivot=pivots.get(j);
      if(!pivot){answer[j]=one;continue;}
      for(let k=j+1;k<answer.length;k++)
        answer[j]=this.sum(answer[j],this.complexProduct(pivot[k],answer[k]));
      answer[j]=this.negative(answer[j]);
    }
    for(const row of rows){
      const residual=row.reduce((s,c,i)=>this.sum(s,this.complexProduct(c,answer[i])),zero);
      if(!isZero(residual))throw new RangeError(inconsistent);
    }
    return answer;
  }
}

// The 12-line case is supplied by a separately verified double six.
export function cubicThroughLines(values:readonly GeometryValue[],kernel:KernelPort):Equation{
  if(values.length!==12)throw new RangeError('需要双六的全部十二条直线');
  const lines=readLines(values);
  const system=new CubicSystem(kernel);
  // Start with the given star a1..a5,b6 before the constructed lines.
  const ordered=[...lines.slice(0,5),lines[11],...lines.slice(5,11)];
  const coefficients=system.uniqueSolution(ordered.flatMap(line=>system.restrictions(line)));
  // The free coefficient is normalized to one, so conjugate
  // proportionality is equivalent to reality of every coefficient.
  if(coefficients.some(([,im])=>im!=='0'))throw new Error('当前隐式曲面需要实系数方程');
  return {degree:3,terms:triples.flatMap((indices,i)=>{
    const [coefficient]=coefficients[i];
    const powers=axes.map(j=>indices.filter(k=>j===k).length);
    return coefficient==='0'?[]:[{powers,coefficient}];
  })};
}
