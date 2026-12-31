import type {SymbolicTerm as Term} from '@projective3d/contracts';
import {polynomialMatrix,rationalForm,sparseElimination} from '@projective3d/library';
import type {AlgebraValue} from './types.ts';
import {pivotCharts} from './solutionPivots.ts';
import {affineChart,explicitChart as chart,type SolutionChart} from './solutionVectors.ts';

export const number=(exact:string):Term=>({op:'number',value:{dimension:0,approximation:null,exact}});
export const pair=(operator:string,a:Term,b:Term):Term=>({op:'binary',operator,a,b});
export function format(t:Term,ids:string[]){
  const value=rationalForm(t,ids);
  const named=(text:string)=>text.replace(/@(\d+)/g,(_,i)=>ids[Number(i)]);
  return {text:named(value.text).replace(/^\((-?\w+)\)\/\((\w+)\)$/,'$1/$2'),guards:value.conditions.map(named)};
}
function subsets(n:number,k:number){
  const all:number[][]=[];
  function next(chosen:number[],start:number){
    if(chosen.length===k){all.push(chosen);return;}
    for(let i=start;i<=n-k+chosen.length;i++)next([...chosen,i],i+1);
  }
  next([],0);
  return all;
}
function determinant(rows:Term[][]):Term{
  if(!rows.length)return number('1');
  if(rows.length===1)return rows[0][0];
  const terms=rows[0].map((entry,i)=>pair('*',entry,determinant(rows.slice(1).map(row=>row.filter((_,j)=>i!==j)))));
  return terms.reduce((a,b,i)=>pair(i%2?'-':'+',a,b));
}
function* minors(matrix:Term[][],size:number){
  const columns=subsets(matrix[0].length,size);
  for(const rows of subsets(matrix.length,size))for(const cols of columns){
    const sub=rows.map(i=>cols.map(j=>matrix[i][j]));
    yield {rows,cols,sub,det:determinant(sub)};
  }
}
const constant=(s:string)=>/^-?\d+(?:\/\d+)?$/.test(s);

// A rank-k locus requires every (k+1)-minor to vanish and some k-minor
// to survive. These Boolean conditions cover all specializations without
// assuming that the pivots of a generic elimination remain nonzero.
export function multipleRank(matrix:Term[][],ids:string[]):AlgebraValue{
  if(matrix.length>4||matrix[0].length>4||ids.length>4)throw new Error('多参数分层限 4 行 4 列和 4 个变量');
  const guards=[...new Set(matrix.flatMap(row=>row.flatMap(t=>format(t,ids).guards)))];
  const levels:string[][]=[['1']];
  for(let k=1;k<=Math.min(matrix.length,matrix[0].length);k++){
    const values=new Set<string>();
    for(const {det} of minors(matrix,k)){
      const s=format(det,ids).text;
      if(s==='0')continue;
      if(constant(s)){values.clear();values.add('1');break;}
      values.add(s);
    }
    if(!values.size)break;
    levels.push([...values]);
  }
  const rank=levels.length-1;
  const cases:{condition:string;result:string;rank?:number;witness?:string[]}[]=[];
  const domain=guards.join(', ');
  if(domain)cases.push({condition:'非 ('+domain+')',result:'无定义'});
  function append(condition:string,k:number,witness?:string[]){
    cases.push({condition:[domain,condition].filter(Boolean).join(', '),result:'秩 '+k,rank:k,witness});
  }
  // A monomial vanishes exactly on its participating coordinate planes.
  const monomial=/^-?(?:\d+(?:\/\d+)?\*?)?(?:[A-Za-z]\w*(?:\^\d+)?(?:\*|$))+$/;
  if(!domain&&levels.flat().every(s=>s==='1'||monomial.test(s))){
    for(let mask=0;mask<2**ids.length;mask++){
      const zeros=new Set(ids.filter((_,i)=>mask&(1<<i)));
      const k=levels.findLastIndex(level=>level.some(s=>!(s.match(/[A-Za-z]\w*/g)??[]).some(id=>zeros.has(id))));
      append(ids.map(id=>id+(zeros.has(id)?'=0':'≠0')).join(', '),k,ids.map(id=>zeros.has(id)?'0':'1'));
    }
  }else{
    for(let k=rank;k>=0;k--){
      const some=levels[k].map(s=>s+'≠0').join(' 或 ');
      const none=levels[k+1]?.map(s=>s+'=0').join(', ');
      const cond=[none,levels[k][0]==='1'?'':'('+some+')'].filter(Boolean).join(', ');
      append(cond||'全部参数',k);
      if(levels[k][0]==='1')break;
    }
  }
  const display=cases.map(c=>c.condition+' | '+c.result).join(', ');
  if(display.length>4096)throw new Error('秩分类条件超过预算, 请拆分矩阵');
  return {kind:'classification',variables:ids,cases,display,complete:true,uncovered:[],
    profile:{symbols:ids,columns:matrix[0].length,generic:{rank}},
    detail:'函数域一般秩 '+rank+'. 各行给出逐点成立的充要条件, 未单独判定条件的可达性'};
}

function specialize(t:Term,at:string):Term{
  if(t.op==='symbol')return number(at);
  if(t.op==='number')return t;
  if(t.op==='binary')return {...t,a:specialize(t.a,at),b:specialize(t.b,at)};
  return {...t,a:specialize(t.a,at)};
}

// Cover a constant-rank branch by nonsingular pivot minors. Restrict each
// chart to its own pivot condition, including when a different minor can
// keep the rank unchanged. Cramer's rule gives all remaining coordinates.
export function solutionCharts(matrix:Term[][],rhs:Term[][],rank:number,ids:string[],at?:string,reserved:string[]=[]){
  const names=new Set([...ids,...reserved]);
  let next=0,left=2*1024*1024;
  function allocate(){
    let name:string;
    do{name='t_'+(++next);}while(names.has(name));
    names.add(name);
    return name;
  }
  const check=(x:string)=>{
    if((left-=x.length+2)<0)throw new Error('通解展示超出预算');
    return x;
  };
  const a=at?matrix.map(row=>row.map(t=>specialize(t,at))):matrix;
  const b=at?rhs.map(row=>row.map(t=>specialize(t,at))):rhs;
  const charts:SolutionChart[]=[];
  // Small Cramer systems normally include the free names in the ring.
  // Keep them as coordinate indices when all parameter slots are occupied.
  if(ids.length+a[0].length-rank>32&&Math.max(a.length,a[0].length)<=4)
    return pivotCharts(a,b,rank,ids,allocate);
  if(Math.max(a.length,a[0].length)>4){
    // A full-rank square branch has an invertible determinant throughout.
    // A rational specialization is already a constant matrix. For either
    // case the shared fraction-free kernel gives a single valid chart.
    if(at!==undefined||rank===a.length&&rank===a[0].length){
      const matrix=polynomialMatrix(ids,a,b,false,'large');
      const {answer,basis,inconsistent,free}=sparseElimination(matrix,'MatrixSolve',0);
      if(inconsistent||answer.length-free.length!==rank)return [];
      // Expand the common kernel only once. RHS columns have independent
      // affine parameters but share every verified coefficient and pivot.
      const coefficients=basis?.map(row=>row.flatMap(([c],j)=>{
        if(c.op==='number'&&c.value.exact==='0')return [];
        const s=check(format(c,ids).text);
        return s==='0'?[]:[{j,s}];
      }));
      const parameters=b[0].flatMap(()=>free.map(allocate));
      const particular=answer.map(row=>row.map(([t])=>check(format(t,ids).text)));
      return [affineChart('',particular,coefficients??answer.map(()=>[]),parameters,2*1024*1024)];
    }
    // Distinct singleton pivots cover the whole branch if their count
    // equals its rank. No inverse or factorial minor expansion is needed.
    const pivots=new Map<number,number>();
    for(const [i,row] of a.entries()){
      const cols=row.flatMap((t,j)=>format(t,ids).text==='0'?[]:[j]);
      if(!cols.length)continue;
      if(cols.length>1||pivots.has(cols[0]))return pivotCharts(a,b,rank,ids,allocate);
      pivots.set(cols[0],i);
    }
    if(pivots.size!==rank)return pivotCharts(a,b,rank,ids,allocate);
    const free:string[]=[];
    const vectors=b[0].map((_,col)=>a[0].map((_,j)=>{
      const i=pivots.get(j);
      if(i!==undefined)return check(format(pair('/',b[i][col],a[i][j]),ids).text);
      const name=allocate();
      free.push(name);return check(name);
    }));
    return [chart('',vectors,free)];
  }
  for(const {rows,cols,sub,det} of minors(a,rank)){
    const pivot=format(det,ids).text;
    if(pivot==='0')continue;
    const free=a[0].map((_,j)=>j).filter(j=>!cols.includes(j));
    const parameters=b[0].map(()=>free.map(allocate));
    const vectors=parameters.map((vars,col)=>{
      const residual=rows.map(i=>free.reduce((s,j,k)=>pair('-',s,pair('*',a[i][j],{op:'symbol',id:vars[k]})),b[i][col]));
      return a[0].map((_,j)=>{
        if(!cols.includes(j))return vars[free.indexOf(j)];
        const replace=sub.map((row,i)=>row.map((t,k)=>cols[k]===j?residual[i]:t));
        return check(format(pair('/',determinant(replace),det),[...ids,...vars]).text);
      });
    });
    const condition=constant(pivot)||a.length===rank&&a[0].length===rank?'':pivot+'≠0';
    const result=chart(condition,vectors,parameters.flat());
    if(!condition)return [result];
    charts.push(result);
  }
  return charts;
}
