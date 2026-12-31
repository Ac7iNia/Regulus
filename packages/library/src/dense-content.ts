import {constant} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import type {Pair,PolynomialMatrix} from './polynomial-matrix.ts';

type Cell={row:Map<number,Pair>;j:number;p:P};

// Split a polynomial matrix as R M C for diagonal R and C. A candidate
// monic form is useful only if each entry on the line is *exactly* a
// rational constant times that form. The returned factors may vanish.
// They are kept in det(A) and in the domain of every inverse entry.
export function splitContent(input:PolynomialMatrix['rows'],{n,ids,ring,zero}:PolynomialMatrix){
  const left=new Map<number,P>(),right=new Map<number,P>();
  if(ids.length===1)return {rows:input,left,right};
  let work=65536;
  function cells(row:Map<number,Pair>){
    const line:Cell[]=[];
    for(const [j,[p,q]] of row)if(j<n){
      if(q.size)return;
      line.push({row,j,p});
    }
    return line;
  }
  function split(line:Cell[],axis:Map<number,P>,index:number){
    if(work<=0||line.length<2||constant(line[0].p))return;
    const ref=line[0].p;
    if(line.some(({p})=>p.size!==ref.size)||(work-=line.length*ref.size)<0)return;
    const pivot=ring.leading(ref).powers.join(),scale=ref.get(pivot)!.value;
    for(const {p} of line){
      const h=p.get(pivot)?.value;
      if(!h)return;
      for(const [key,{value:[a,b]}] of ref){
        const v=p.get(key)?.value;
        if(!v||v[0]*scale[0]*b*h[1]!==a*h[0]*v[1]*scale[1])return;
      }
    }
    axis.set(index,ring.monic(ref));
    for(const {row,j,p} of line)row.set(j,[ring.scalar(p.get(pivot)!.value),zero[1]]);
  }
  const rows=input.map(row=>new Map(row)),columns=Array.from({length:n},():Cell[]=>[]);
  for(const [i,row] of rows.entries()){
    const line=cells(row);
    if(!line)return {rows:input,left:new Map<number,P>(),right};
    split(line,left,i);
    for(const {j} of line)columns[j].push({row,j,p:row.get(j)![0]});
  }
  columns.forEach((line,i)=>split(line,right,i));
  return {rows,left,right};
}
