import {coefficient,plus,times,univariate as q,type Rational as Q} from '@projective3d/library';
import {equations,list,reader} from './classification.ts';
import {format,solutionCharts} from './symbolicLinear.ts';
import {accepts,jointSolution} from './symbolicRoots.ts';
import {latex,symbolicOperation} from './symbolic.ts';
import {check,constant,parser,type Domain,type Resolve} from './symbolicRational.ts';
import type {AlgebraValue} from './types.ts';

function relation(input:string){
  const parts=input.replaceAll('≤','<=').replaceAll('≥','>=').replaceAll('≠','!=').split(/(<=|>=|!=|==|=|<|>)/);
  if(parts.length!==3||!parts[0].trim()||!parts[2].trim())throw new Error('请输入完整的关系式');
  return {lhs:parts[0],op:parts[1],rhs:parts[2]};
}

type Row={coeff:Q[];strict:boolean};
function affine(row:Q[],names:string[]){
  const terms=row.map((c,j)=>{
    if(!c[0])return '';
    const a=q.encode(c);
    return names[j]?(a==='1'?'':a==='-1'?'-':a+'*')+names[j]:a;
  }).filter(Boolean);
  return terms.join('+').replaceAll('+-','-')||'0';
}
// Each projection retains all lower/upper bound pairs. The projected
// inequality is strict exactly when at least one source bound was strict.
function eliminate(input:Row[],names:string[]){
  let rows=input;
  const conditions:string[]=[];
  for(let j=names.length-1;j>=0;j--){
    const upper:Row[]=[],lower:Row[]=[],next:Row[]=[];
    for(const row of rows){
      const pivot=row.coeff[j];
      if(!pivot[0]){next.push(row);continue;}
      const positive=pivot[0]>0n;
      const coeff=check(row.coeff.map(c=>q.divide(c,positive?pivot:q.negate(pivot))));
      coeff[j]=q.zero;
      (positive?upper:lower).push({...row,coeff});
      const op=positive?row.strict?'<':'≤':row.strict?'>':'≥';
      conditions.push(names[j]+op+affine(positive?coeff.map(q.negate):coeff,names));
    }
    if(lower.length*upper.length+next.length>128)throw new Error('不等式组消元超过预算');
    for(const a of lower)for(const b of upper)next.push({
      coeff:check(a.coeff.map((v,i)=>plus(v,b.coeff[i]))),strict:a.strict||b.strict
    });
    rows=next;
  }
  if(rows.some(r=>!accepts(r.strict?'<':'<=',r.coeff.at(-1)![0])))return '∅';
  return [...new Set(conditions)].reverse().join(', ')||'全部';
}

function rref(rows:Q[][],columns:number){
  const matrix=rows.map(row=>row.slice());
  const pivots:number[]=[];
  for(let j=0;j<columns;j++){
    const i=pivots.length,r=matrix.findIndex((row,k)=>k>=i&&row[j][0]!==0n);
    if(r<0)continue;
    [matrix[i],matrix[r]]=[matrix[r],matrix[i]];
    const pivot=matrix[i][j];
    matrix[i]=check(matrix[i].map(c=>q.divide(c,pivot)));
    matrix.forEach((row,k)=>{
      if(i!==k&&row[j][0])matrix[k]=check(row.map((v,t)=>q.difference(v,times(row[j],matrix[i][t]))));
    });
    pivots.push(j);
  }
  return {rank:pivots.length,empty:matrix.slice(pivots.length).some(row=>row[columns][0]!==0n)};
}

export function solveSystem(args:string[],domain:Domain,resolve:Resolve):AlgebraValue{
  if(args.length!==2)throw new Error('请给出关系式列表和变量列表');
  const r=reader(resolve,domain);
  const inputs=list(args[0]),names=list(args[1]).map(r.symbol);
  const parts=inputs.map(relation);
  if(names.length===1){
    const [x]=names;
    const read=parser(x,domain,resolve);
    const tests=parts.map(({lhs,rhs,op})=>({f:read.parse('('+lhs+')-('+rhs+')'),op}));
    const display=x+' ∈ '+jointSolution(tests,x,domain);
    const relations=tests.map(({op,f})=>({op,num:f.num.map(q.encode),den:f.den.map(q.encode),guard:f.guard.map(q.encode)}));
    return {kind:'solutions',variable:x,relations,display,latex:latex(display)};
  }
  if(names.length>4||inputs.length>4||new Set(names).size!==names.length)throw new Error('多元系统限四个不同未知数和四行');
  const equal=parts.every(p=>p.op==='='||p.op==='==');
  if(!equal&&domain==='C')throw new Error('复数域不支持有序比较');
  // A triangular system y=f(x), R(x,y)=0 reduces exactly to a single
  // guarded univariate equation. Keep the graph relation for substitution.
  if(equal&&inputs.length===2&&names.length===2){
    for(const [i,p] of parts.entries()){
      const y=p.lhs.trim(),x=names.find(n=>n!==y)!;
      if(!names.includes(y)||!/\^/.test(inputs.join(''))||p.rhs.match(/[A-Za-z]\w*/g)?.includes(y))continue;
      const read=parser(x,domain,resolve),graph=read.parse(p.rhs);
      const other=inputs[1-i].replace(/[A-Za-z]\w*/g,n=>n===y?'('+p.rhs+')':n);
      const result=symbolicOperation('Solve',['('+p.rhs+')*0+'+other,x],domain,resolve);
      const display=result.display+', '+y+'='+p.rhs;
      return {...result,display,latex:latex(display),variables:names,
        graph:{x,y,num:graph.num.map(q.encode),den:graph.den.map(q.encode),guard:graph.guard.map(q.encode)}};
    }
  }
  const {a,b}=equations(r,'['+parts.map(p=>p.lhs+'='+p.rhs).join(',')+']',names);
  if(r.symbols.size)throw new Error('含参数系统请使用参数分类');
  const matrix=a.map((row,i)=>check([...row,...b[i]].map(t=>coefficient(format(t,[]).text))));
  const constraints=matrix.map((row,i)=>({op:parts[i].op,row:row.map(q.encode)}));
  const label='('+names.join(', ')+')';
  if(equal){
    const {rank,empty}=rref(matrix,names.length);
    const chart=empty?undefined:solutionCharts(a,b,rank,[],undefined,names)[0];
    if(!empty&&!chart?.vector)throw new Error('未能认证线性解向量');
    const display=chart?.vector?label+' = ('+chart.vector.join(', ')+')':label+' ∈ ∅';
    return {kind:'solutions',variables:names,display,latex:latex(display),constraints,...chart};
  }
  const inequalities=matrix.flatMap((row,i)=>{
    const op=parts[i].op;
    if(op==='!=')throw new Error('多元不等式组暂不支持不等号 ≠');
    const coeff=[...row.slice(0,-1),q.negate(row.at(-1)!)];
    const strict=op==='<'||op==='>';
    if(op==='='||op==='==')return [{coeff,strict},{coeff:coeff.map(q.negate),strict}];
    return [{coeff:op.startsWith('>')?coeff.map(q.negate):coeff,strict}];
  });
  const display=eliminate(inequalities,names);
  return {kind:'solutions',variables:names,display,constraints};
}

type Stored={num:string[];den:string[];guard:string[];op:string};
function evaluate(f:Stored,t:Q){
  if(!q.valueAt(f.guard.map(coefficient),t)[0])return;
  return q.divide(q.valueAt(f.num.map(coefficient),t),q.valueAt(f.den.map(coefficient),t));
}
export function membership(args:string[],domain:Domain,resolve:Resolve):AlgebraValue{
  const s=resolve(args[0]);
  if(s?.kind!=='solutions'||args.length!==2)throw new Error('需要解集和待检验的点');
  const p=list(args[1]).map(v=>constant(parser(undefined,domain,resolve).parse(v)));
  const names=Array.isArray(s.variables)?s.variables:[s.variable];
  if(names.length!==p.length)throw new Error('解集与点的维数不符');
  let equal:boolean;
  if(Array.isArray(s.constraints)){
    equal=s.constraints.every(({op,row}:{op:string;row:string[]})=>{
      const values=row.map(coefficient);
      const lhs=p.reduce<Q>((sum,t,i)=>plus(sum,times(t,values[i])),q.zero);
      return accepts(op,q.compare(lhs,values.at(-1)!));
    });
  }else if(Array.isArray(s.relations)){
    const x=p[names.indexOf(s.variable)];
    equal=s.relations.every((f:Stored)=>{
      const v=evaluate(f,x);
      return v!==undefined&&accepts(f.op,v[0]);
    });
    if(equal&&s.graph){
      const g=s.graph as Stored&{y:string};
      const y=evaluate(g,x);
      equal=!!y&&!q.compare(p[names.indexOf(g.y)],y);
    }
  }else throw new Error('此解集尚不支持成员检验');
  return {kind:'boolean',display:equal?'真':'假',equal};
}
