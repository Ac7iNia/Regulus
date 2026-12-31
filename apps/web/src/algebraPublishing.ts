import {evaluateFormula} from '@projective3d/basic/algebra';
import type {AlgebraSheet} from './algebraSheets.ts';
import type {FormulaRow} from './algebraDocument.ts';
import {formulaLatex} from './formulaMath.ts';
import {displayNotation} from './algebraNotation.ts';

export function declareSymbols(sheet:AlgebraSheet,source:string){
  if(sheet.stale)throw new Error('请先重新计算当前工作表');
  const names=source.split(/[,\s]+/).filter(Boolean);
  if(!names.length||names.length>64)throw new Error('请输入 1 至 64 个名称');
  const taken=new Set(sheet.scope.names.keys());
  const appended=names.map((name):FormulaRow=>{
    if(taken.has(name))throw new Error('名称已存在或重复: '+name);
    taken.add(name);
    const value=name+':=Symbol()';
    const check=evaluateFormula(value,sheet.domain,()=>undefined);
    if(check.name!==name||check.value?.kind!=='symbol'||!/^\p{L}[\p{L}\d_]*$/u.test(name))throw new Error('符号名称无效: '+name);
    return {id:crypto.randomUUID(),draft:{format:'text',value}};
  });
  sheet.revise([...sheet.snapshot().rows,...appended]);
}

const escapes:Record<string,string>={'\\':'\\textbackslash{}','^':'\\textasciicircum{}','~':'\\textasciitilde{}'};
function quote(value:string){return value.replace(/[\\^~%#&$_{}]/g,c=>escapes[c]??'\\'+c);}
function math(latex:string|undefined,fallback:string){
  // Raw workbook LaTeX can contain arbitrary commands. Emit a restricted
  // math subset; other content remains printable as literal text.
  const safe=latex?.replace(/\\(?:frac|dfrac|tfrac|cdot|times|div|sqrt|operatorname|mathrm|mathsf|mathbb|text|left|right|in|to|ne|neq|le|ge|leq|geq|sin|cos|tan|log|ln|exp|infty|alpha|beta|gamma|delta|pi|theta|lambda|phi|omega|colon|det|cup|cap|varnothing)\b/g,'');
  let depth=0;
  if(!latex||safe===undefined||/[\\%#&$~]|(?:\^\^)/.test(safe)||
    [...safe].some(c=>c==='{'?++depth>64:c==='}'&&--depth<0)||depth)return quote(fallback)+'\\par';
  return '\\['+latex+'\\]';
}
export function manuscriptLines(sheet:AlgebraSheet){
  const scope=sheet.scope;
  return sheet.snapshot().rows.map(row=>{
    const input=row.draft.value,heading=row.heading,prose=row.layout==='prose';
    const formula=heading||prose?undefined:displayNotation(row,scope)??formulaLatex(input);
    const result=row.layout==='hidden'?undefined:scope.results.get(row.id);
    const output=result?.error??result?.value?.display;
    const latex=result?.value?.latex;
    return {input,heading,prose,formula,output,math:typeof latex==='string'?latex:output&&!result?.error?formulaLatex(output):undefined};
  });
}
export function manuscriptTex(sheet:AlgebraSheet){
  const lines=['\\documentclass[UTF8]{ctexart}','\\usepackage{amsmath,amssymb}','\\begin{document}','\\section*{'+quote(sheet.name)+'}'];
  for(const line of manuscriptLines(sheet)){
    if(line.heading)lines.push('\\'+'sub'.repeat(line.heading-1)+'section*{'+quote(line.input)+'}');
    else if(line.prose)lines.push(quote(line.input)+'\\par');
    else{
      lines.push(math(line.formula,line.input));
      if(line.output)lines.push(math(line.math,line.output));
    }
  }
  return lines.concat('\\end{document}','').join('\n');
}
