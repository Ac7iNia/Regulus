import {times} from './polynomial.ts';
import {add,common,divRem,one,extensionProduct,product,quotient,scale,type Poly} from './roots.ts';
import {preparePencil} from './rank-pencil.ts';

export function squareFree(a:Poly){
  const derivative=a.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
  return common(quotient(a,common(a,derivative)),[]);
}

export function diagonal(rows:Poly[][],width:number,large=false){
  if(large){
    const pencil=pencilDiagonal(rows,width);
    if(pencil)return pencil.levels;
  }
  return reduce(rows,width,large);
}
export function pencilDiagonal(rows:Poly[][],width:number){
  const prepared=preparePencil(rows,width);
  if(prepared)return {levels:prepared.levels??reduce(prepared.reduced,width,true),infinity:prepared.infinity};
}

// Over Q[t] Euclidean row and column operations are invertible at every
// specialization. We only need a diagonal, not the divisibility chain of
// Smith normal form. Count surviving entries at each isolated real root.
function reduce(rows:Poly[][],width:number,large=false){
  const multiply=large?extensionProduct:product;
  const a=rows.map(row=>row.slice(0,width)),out:Poly[]=[];
  let budget=2_000_000;
  function check(p:Poly){
    if((budget-=1+p.length)<0||p.some(q=>q.some(v=>v.toString(2).length>8192)))
      throw new Error('单参数秩分层的系数或工作量超过预算');
    return p;
  }
  function swap(i:number,j:number){
    for(const row of a)[row[i],row[j]]=[row[j],row[i]];
  }
  for(let k=0;k<Math.min(a.length,width);k++){
    let r=-1,c=-1,size=Infinity;
    find:for(let i=k;i<a.length;i++)for(let j=k;j<width;j++){
      const d=a[i][j].length;
      if(d&&d<size){size=d;r=i;c=j;if(d===1)break find;}
    }
    if(r<0)break;
    [a[r],a[k]]=[a[k],a[r]];
    swap(c,k);
    // Every restart strictly decreases the pivot degree.
    reduce:while(true){
      const pivot=a[k][k];
      for(let i=k+1;i<a.length;i++)if(a[i][k].length){
        const {q,r}=divRem(a[i][k],pivot);
        a[i][k]=check(r);
        if(q.length){
          const neg=scale(check(q),[-1n,1n]);
          for(let j=k+1;j<width;j++)if(a[k][j].length)
            a[i][j]=check(add(a[i][j],multiply(neg,a[k][j])));
        }
        if(r.length){[a[k],a[i]]=[a[i],a[k]];continue reduce;}
      }
      // Column k now has a single entry, so this changes only row k.
      for(let j=k+1;j<width;j++)if(a[k][j].length){
        const {r}=divRem(a[k][j],pivot);
        a[k][j]=check(r);
        if(r.length){swap(j,k);continue reduce;}
      }
      out.push(pivot.length===1?[one]:squareFree(pivot));
      break;
    }
  }
  return out;
}
