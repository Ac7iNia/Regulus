import type {GeometryValue,SymbolicTerm} from '@projective3d/contracts';
import type {ExportMath} from './exportMath.ts';

import {multiRankRows,rankProfile} from './rankProfile.ts';

type Form=NonNullable<GeometryValue['algebra']>;
export function symbolicLines(m:ExportMath,v:GeometryValue,name:(id:string)=>string,precision:number){
  const conditions=new Set<string>(),warnings=new Set<string>();
  function form(f:Form){
    // Substitute IDs after converting the operator stream, so a symbol
    // named like a function, a TeX command or a slot remains one symbol.
    const substitute=(s:string)=>m.real(s).replace(/@(\d+)/g,(_,i)=>m.identifier(name(f.ids[Number(i)])));
    f.conditions.forEach(c=>conditions.add(substitute(c)));
    if(f.warning)warnings.add(m.text(f.warning));
    return substitute(f.text);
  }
  let remaining=8192;
  const wrap=(x:string)=>m.latex?'\\left('+x+'\\right)':'('+x+')';
  function tree(t:SymbolicTerm):string{
    // A compact DAG may denote an exponentially long written expression.
    if(--remaining<0)throw new Error('符号式展开过长, 请先分步整理');
    if(t.op==='symbol')return m.identifier(name(t.id));
    if(t.op==='number'){
      const {exact,piFactor,approximation,dimension}=t.value;
      let text:string;
      if(exact!==undefined)text=m.real(exact);
      else if(piFactor!==undefined)text=wrap(m.real(piFactor))+(m.latex?'\\pi':'*pi');
      else{
        if(approximation===null)throw new Error('符号式含无法表示的数值');
        text=(m.latex?'\\approx ':'≈ ')+m.real(String(Number(approximation.toPrecision(precision))));
        warnings.add(m.text('含近似系数'));
      }
      return wrap(text+m.unit(dimension));
    }
    const a=tree(t.a);
    if(t.op==='power')return wrap(a)+(m.latex?'^{'+t.exponent+'}':'^'+t.exponent);
    if(t.op==='unary'){
      if(!m.latex||t.operator==='+'||t.operator==='-')return t.operator+wrap(a);
      if(t.operator==='sqrt')return '\\sqrt{'+a+'}';
      if(t.operator==='abs')return '\\left|'+a+'\\right|';
      return '\\operatorname{'+t.operator+'}'+wrap(a);
    }
    const b=tree(t.b);
    if(m.latex&&t.operator==='/')return '\\frac{'+a+'}{'+b+'}';
    return wrap(a+(m.latex&&t.operator==='*'?'\\cdot ':t.operator)+b);
  }
  const problem=v.linearProblem;
  if(problem?.condition)form(problem.condition);
  const matrix=(rows:NonNullable<GeometryValue['matrixForms']>)=>{
    const imaginary=rows===problem?.basis?problem.imaginaryBasis:v.imaginaryForms;
    return m.matrix(rows.map((row,i)=>row.map((entry,j)=>{
      const a=form(entry),b=imaginary&&form(imaginary[i][j]);
      return !b||b==='0'?a:wrap(a)+' + '+wrap(b)+(m.latex?'\\,\\mathrm{i}':'i');
    })));
  };
  function lines(){
    if(v.symbolicComplex){
      const [a,b]=v.symbolicComplex.forms.map(form);
      return [wrap(a)+' + '+wrap(b)+(m.latex?'\\,\\mathrm{i}':'i')];
    }
    if(!v.matrixForms)return [v.algebra?form(v.algebra):tree(v.symbolic!.tree)];
    if(problem?.inconsistent)return [m.text('当前条件下无解')];
    if(problem?.operation==='MatrixKernel')return v.matrixForms[0]?.length?
      [m.text('核空间基 ')+matrix(v.matrixForms)]:[m.text('核空间仅含零向量')];
    if(problem?.operation!=='MatrixSolve')return [matrix(v.matrixForms)];
    if(!problem.basis)return [m.text('唯一解 ')+'X='+matrix(v.matrixForms)];
    return [m.latex?'X=X_{0}+K T':'X = X₀ + K T',
      (m.latex?'X_{0}=':'X₀ = ')+matrix(v.matrixForms),'K='+matrix(problem.basis),
      m.text('T 为任意 '+problem.free!.length+' × '+v.matrixForms[0].length+' 矩阵')];
  }
  const dimension=v.symbolicDimension&&!problem?.inconsistent?
    [m.text('量纲 ')+(m.latex?'L^{'+v.symbolicDimension+'}':'L^'+v.symbolicDimension)]:[];
  const ranks=problem?.ranks,report:string[]=[];
  if(ranks){
    const symbol=m.identifier(name(ranks.symbol));
    const math=(s:string)=>m.real(s).replaceAll('@0',()=>symbol);
    const profile=rankProfile(ranks);
    report.push(m.text('实参数分支 ')+symbol);
    if(profile.equation)report.push(math(profile.equation));
    for(const row of profile.rows)report.push((row.value?math(row.value):m.text(row.label))+m.text(' '+row.text));
  }
  const multi=problem?.multiRanks;
  if(multi){
    const table=multiRankRows(multi);
    const symbols=multi.ids.map(id=>m.identifier(name(id)));
    const math=(s:string)=>m.real(s).replace(/@(\d+)/g,(_,i)=>symbols[Number(i)]);
    report.push(m.text('多参数秩分层 ')+symbols.join(', '));
    if(table.restrictions.length)report.push(m.text('原式定义域 ')+table.restrictions.map(math).join(', '));
    for(const row of table.rows){
      const when=row.conditions.length?row.conditions.map(math).join(', '):m.text('全部允许值');
      report.push(when+m.text(' '+row.text+(row.warning?', '+row.warning:'')));
      if(row.witness)report.push(m.text('可行取值 ')+math(row.witness));
    }
  }
  return [...lines(),...dimension,...[...conditions].map(c=>m.text('条件 ')+c),...warnings,...report];
}
