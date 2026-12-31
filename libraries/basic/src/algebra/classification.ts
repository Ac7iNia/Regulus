import {mathLimits,type SymbolicTerm as Term,type LinearRanks} from '@projective3d/contracts';
import {coefficient,univariate as q,formalExpression,multiRankProfile,polynomialMatrix,rankRootZero,rankStrata,rationalForm,type AlgebraMode} from '@projective3d/library';
import {argumentsOf} from './expressions.ts';
import type {AlgebraValue as Value} from './types.ts';
import type {Domain,Resolve} from './symbolicRational.ts';

import {number,pair,multipleRank,solutionCharts,format} from './symbolicLinear.ts';
import {solutionSummary} from './solutionVectors.ts';
const identifier=/^[A-Za-z][A-Za-z0-9]*(?:_\d+)*$/;
const order=(a:string,b:string)=>a<b?-1:Number(a>b);

// Budget the unreduced tree, including powers of denominators. The existing
// exact rank algorithm operates on original denominators, not an unguarded
// simplified matrix. Neither chart coordinates nor geometry symbols enter it.
export function reader(resolve:Resolve,domain:Domain,maxPower:12|36|256=12){
  const large=maxPower===256,axis=large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis;
  const symbols=new Set<string>();
  let operations=large?262144:16384;
  function bound(t:Term):number{
    if(--operations<0)throw new Error('表达式超出分类预算');
    if(t.op==='symbol')return 1;
    if(t.op==='number'){
      if(t.value.exact!.length>80)throw new Error('分类系数过长');
      return 1;
    }
    if(t.op==='unary')return bound(t.a);
    if(t.op==='binary')return bound(t.a)+bound(t.b);
    return bound(t.a)*Math.max(1,Math.abs(t.exponent));
  }
  function symbol(id:string){
    if(!identifier.test(id)||domain==='C'&&id==='i')throw new Error('请输入有效的参数');
    const value=resolve(id);
    if(value&&value.kind!=='symbol')throw new Error('参数不能已绑定数值或结构');
    return id;
  }
  function parse(text:string){
    const input=text.replace(/\^\s*\(\s*([+-]?\d+)\s*\)/g,'^$1')
      .replace(/(^|[+\-*/(\s])(\d+(?:\.\d+)?)\s*(?=[A-Za-z(])/g,'$1$2*')
      .replace(/\)\s*(?=[A-Za-z(])/g,')*');
    if(input.length>1024)throw new Error('请分段输入参数式');
    const {tree}=formalExpression(input,name=>{
      const value=resolve(name);
      if(value?.kind==='scalar'&&value.imaginary==='0')return {tree:number(String(value.real)),dimension:0};
      if(value?.kind==='integer')return {tree:number(value.display),dimension:0};
      symbols.add(symbol(name));
      return {tree:{op:'symbol',id:name},dimension:0};
    },maxPower);
    if(bound(tree)>(large?1024:64)||symbols.size>(large?32:10))throw new Error('参数式超出展开预算');
    return tree;
  }
  function matrix(source:string){
    const read=(s:string)=>{
      if(!s.startsWith('['))throw new Error('参数矩阵需要方括号');
      const {args,end}=argumentsOf(s,0);
      if(end!==s.length||!args.length||args.length>axis)throw new Error('参数矩阵最多 '+axis+' 行 '+axis+' 列');
      return args;
    };
    const rows=read(source).map(r=>read(r).map(parse));
    if(rows.some(row=>row.length!==rows[0].length))throw new Error('矩阵各行长度须一致');
    return rows;
  }
  return {parse,matrix,symbol,symbols};
}
function tex(input:string){
  return input.replaceAll('*','\\,').replaceAll('≠','\\ne ').replace(/\^(-?\d+)/g,'^{$1}').replace(/_(\d+)/g,'_{$1}');
}

export function manyVariables(mode:AlgebraMode,text:string,domain:Domain,resolve:Resolve):Value{
  const r=reader(resolve,domain),tree=r.parse(text);
  const ids=[...r.symbols].sort(order);
  if(ids.length<2)throw new Error('请输入多元有理式');
  const form=rationalForm(tree,ids,mode);
  const display=[form.text,...form.conditions].join(', ').replace(/@(\d+)/g,(_,i)=>ids[Number(i)]);
  if(display.length>4096)throw new Error('多元结果过长');
  return {kind:'expression',display,latex:tex(display),detail:form.warning,
    tree,variables:ids,conditions:form.conditions.map(s=>s.replace(/@(\d+)/g,(_,i)=>ids[Number(i)]))};
}

export function parameterMatrix(source:string,domain:Domain,resolve:Resolve):Value{
  const r=reader(resolve,domain,36),terms=r.matrix(source);
  const variables=[...r.symbols],variable=variables[0];
  if(!variables.length||variables.some(id=>resolve(id)?.kind!=='symbol'))throw new Error('参数矩阵需要已声明的自由符号');
  const body=terms.map(row=>row.map(t=>format(t,variables).text));
  const latex='\\begin{bmatrix}'+body.map(row=>row.map(tex).join('&')).join('\\\\')+'\\end{bmatrix}';
  return {kind:'parameterMatrix',variable,variables,terms,latex,display:source};
}

// Extract ax+b without evaluating the expression at sample points. A
// denominator involving x cannot be removed without changing the domain.
function linear(t:Term,x:string):[Term|undefined,Term]{
  if(t.op==='symbol'&&t.id===x)return [number('1'),number('0')];
  if(t.op==='number'||t.op==='symbol')return [undefined,t];
  const [a,b]=linear(t.a,x);
  if(t.op==='unary')return [a&&{...t,a},{...t,a:b}];
  if(t.op==='power'){
    if(!a)return [undefined,t];
    if(t.exponent===1)return [a,b];
    throw new Error('分类只接受关于未知数的一次方程');
  }
  const [c,d]=linear(t.b,x),op=t.operator;
  if(op==='+'||op==='-')return [a||c?pair(op,a??number('0'),c??number('0')):undefined,pair(op,b,d)];
  if(c&&(a||op==='/'))throw new Error('分类只接受关于未知数的一次方程');
  return [a?pair(op,a,d):c?pair(op,b,c):undefined,pair(op,b,d)];
}

export function list(source:string,limit=12){
  if(!source.startsWith('['))return [source];
  const {args,end}=argumentsOf(source,0);
  if(end!==source.length||!args.length||args.length>limit)throw new Error('需要 1 至 '+limit+' 项的列表');
  return args;
}
export function equations(r:ReturnType<typeof reader>,source:string,unknowns:string[]){
  if(new Set(unknowns).size!==unknowns.length||unknowns.length>10)throw new Error('请指定不重复的未知数, 至多 10 个');
  const a:Term[][]=[],b:Term[][]=[];
  for(const row of list(source)){
    const sides=row.split(/==?/);
    if(sides.length!==2)throw new Error('每行需要一个等式');
    let residual=pair('-',r.parse(sides[0]),r.parse(sides[1]));
    const coefficients:Term[]=[];
    for(const x of unknowns){
      const [c,d]=linear(residual,x);
      if(c&&unknowns.some(y=>linear(c,y)[0]))throw new Error('方程组含未知数乘积');
      coefficients.push(c??number('0'));
      residual=d;
    }
    a.push(coefficients);
    b.push([{op:'unary',operator:'-',a:residual}]);
  }
  unknowns.forEach(x=>r.symbols.delete(x));
  return {a,b};
}
export function diagonalLiteral(entries:string[],axis:number=mathLimits.matrixAxis){
  if(!entries.length||entries.length>axis)throw new Error('对角矩阵限 1 至 '+axis+' 阶');
  return '['+entries.map((t,i)=>'['+entries.map((_,j)=>i===j?t:'0').join(',')+']').join(',')+']';
}
// Rank and consistency are already proven when constructing coordinates.
// Exceeding a separate formula budget must not discard the classification.
function chartsFor(...args:Parameters<typeof solutionCharts>){
  try{return solutionCharts(...args);}
  catch(e){
    if(e instanceof Error&&/预算|超出|过大|过长|最多|上限|过多/.test(e.message))return [];
    throw e;
  }
}
export function classify(args:string[],domain:Domain,resolve:Resolve,large=false):Value{
  const axis=large?mathLimits.matrixDenseAxisLimit:mathLimits.matrixAxis;
  if(domain!=='R')throw new Error('参数分类需要实数工作表');
  if(!args.length||args.length>5)throw new Error('请指定参数矩阵或一次方程和参数');
  const r=reader(resolve,domain,large?256:36);
  let source=args[0].replace(/^Rank\s*\((.*)\)$/,'$1').trim();
  if(/^diag\s*\(/i.test(source)){
    const diagonal=argumentsOf(source,source.indexOf('('));
    if(diagonal.end!==source.length||diagonal.args.length>axis)throw new Error('请检查对角矩阵');
    source=diagonalLiteral(diagonal.args,axis);
  }
  let a:Term[][],b:Term[][]|undefined,unknowns:string[]=[];
  const known=identifier.test(source)?resolve(source):undefined;
  const system=source.includes('='),augmented=args.length===3&&args[1].startsWith('[[');
  if(system){
    if(args.length!==3)throw new Error('请依次给出一次方程, 未知数和参数');
    unknowns=list(args[1]).map(r.symbol);
    ({a,b}=equations(r,source,unknowns));
  }else{
    if(known?.kind==='parameterMatrix'){
      a=known.terms as Term[][];
      for(const name of known.variables as string[])r.symbols.add(name);
    }else a=r.matrix(source);
    if(augmented)b=r.matrix(args[1]);
    if(b&&b.length!==a.length)throw new Error('增广矩阵的行数不符');
  }
  const params=args.slice(system||augmented?2:1).flatMap(s=>list(s,large?32:12)).map(r.symbol);
  if(!params.length)params.push(...r.symbols);
  if(!params.length||new Set(params).size!==params.length||params.some(id=>unknowns.includes(id))||
    [...r.symbols].some(id=>!params.includes(id)))throw new Error('请完整指定参数并与未知数区分');
  if(params.length>1){
    if(!large&&!b&&Math.max(a.length,a[0].length,params.length)<=4)return {...multipleRank(a,params),matrix:a};
    const profile=multiRankProfile(polynomialMatrix(params,a,b,false,large?'large':undefined));
    const label=(s:string)=>s.replace(/@(\d+)/g,(_,i)=>params[+i]);
    const domain=profile.domain.map(p=>label(p)+'≠0');
    const uncovered:string[]=[];
    const cases=profile.strata.map(({zero,nonzero,ranks,witness,feasibility})=>{
      const condition=[...domain,...zero.map(p=>label(p)+'=0'),
        ...nonzero.map(group=>'('+group.map(p=>label(p)+'≠0').join(' 或 ')+')')].join(', ')||'全部参数';
      const {rank,augmented}=ranks;
      const info={rank,augmented,condition,witness,feasibility};
      if(!b)return {...info,result:'秩 '+rank};
      if(rank!==augmented)return {...info,result:'无解'};
      const charts=chartsFor(a,b,rank,params,undefined,unknowns);
      const result=rank===profile.columns?'唯一解':'无穷多解';
      if(!charts.length)uncovered.push(condition);
      return {...info,charts,result:charts.length?solutionSummary(result,charts,unknowns):result+' (未展开解向量)'};
    });
    const branches=domain.length?[{condition:'非 ('+domain.join(', ')+')',result:'无定义'},...cases]:cases;
    const full=branches.map(c=>c.condition+' | '+c.result).join(', ');
    const display=full.length<=32768?full:branches.length+' 个参数分支';
    return {kind:'classification',profile,variables:params,matrix:a,rhs:b,cases:branches,unknowns,display,
      complete:!uncovered.length,uncovered,detail:'各条件下秩和解成立, 无见证的条件可能为空'};
  }
  const [variable]=params;
  const profile=rankStrata(variable,a,b,large);
  const show=(ranks?:LinearRanks)=>{
    if(!ranks)return '无定义';
    const {rank,augmented}=ranks;
    if(augmented===undefined)return '秩 '+rank;
    return rank<augmented?'无解':rank===profile.columns?'唯一解':'无穷多解';
  };
  const terms=profile.polynomial.map((c,i)=>c==='0'?'':(c[0]==='-'?'':'+')+
    (i&&c==='1'?'':i&&c==='-1'?'-':c)+(i?variable+(i===1?'':'^'+i):'')).reverse().join('').replace(/^\+/,'');
  function branch(condition:string,ranks?:LinearRanks,at?:string,interval?:q.Interval){
    const result=show(ranks);
    if(!b||!ranks||ranks.rank!==ranks.augmented)return {condition,result};
    const zero=interval&&rankRootZero(variable,polynomial,interval,large);
    const specialize=(m:Term[][])=>zero?m.map(row=>row.map(t=>zero(t)?number('0'):t)):m;
    const charts=chartsFor(specialize(a),specialize(b),ranks.rank,[variable],at,unknowns);
    if(!charts.length)return {condition,result:result+' (未展开解向量)',uncovered:true};
    return {condition,charts,result:solutionSummary(result,charts,unknowns)};
  }
  const polynomial=profile.polynomial.map(v=>coefficient(v));
  const cases=profile.roots.map(({ranks,interval:[lo,hi]},i)=>branch(
    lo===hi?variable+'='+lo:variable+'=RootR('+terms+','+(i+1)+')',ranks,lo===hi?lo:undefined,lo===hi?undefined:[coefficient(lo),coefficient(hi)]));
  // A nonzero polynomial of degree d excludes at most d integer candidates.
  let witness=0;
  while(witness<polynomial.length&&!q.valueAt(polynomial,[BigInt(witness),1n])[0])witness++;
  cases.push(branch(cases.length?'其余实数':'全部实数',profile.generic));
  const choices=cases.map((item,i)=>{
    const root=profile.roots[i];
    const point=root?root.ranks&&root.interval[0]===root.interval[1]?root.interval[0]:undefined:
      witness<polynomial.length?String(witness):undefined;
    return point===undefined?item:{...item,witness:[point]};
  });
  const full=cases.map(c=>c.condition+' | '+c.result).join(', ');
  // Individual branches retain their complete vectors and conditions.
  const display=full.length<=4096?full:cases.length+' 个参数分支, 一般'+show(profile.generic);
  const detail=profile.roots.some(({interval:[lo,hi]})=>lo!==hi)?'RootR 表示按升序编号的不同实根':undefined;
  const uncovered=cases.filter(c=>'uncovered' in c).map(c=>c.condition);
  return {kind:'classification',profile,cases:choices,display,detail,unknowns,variables:params,matrix:a,rhs:b,uncovered,complete:!uncovered.length};
}
