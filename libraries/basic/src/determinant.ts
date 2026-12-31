import {mathLimits} from '@projective3d/contracts';
import {splitArguments} from './formula.ts';

// Inline literal determinants must be expanded before binding x,y,z,w.
// Named matrices are left to the matrix kernel, including symbolic ones.
// A division-free expansion preserves singular matrices and all input poles.
function determinant(rows:string[]){
  const matrix=rows.map(r=>{
    const s=r.trim();
    if(!s.startsWith('(')||!s.endsWith(')'))throw new Error('请用括号包住行列式的每一行');
    return splitArguments(s.slice(1,-1));
  });
  const n=matrix.length;
  if(n<1||n>8||matrix.some(row=>row.length!==n||row.some(x=>!x)))
    throw new Error('行列式需要 1 到 8 阶方阵, 每个元素都要填写');
  // Prune literal zeros only if all other entries are unconditionally
  // polynomial. A zero multiplier never erases the domain of 1/t.
  const simple=matrix.every(row=>row.every(x=>/^(?:[+-]?(?:\d+(?:\.\d+)?|[xyzw]))$/u.test(x)));
  const minors=new Map<number,string>();
  const expand=(i:number,mask:number):string=>{
    if(i===n)return '1';
    const hit=minors.get(mask);
    if(hit!==undefined)return hit;
    let out='',negative=false;
    for(let j=0;j<n;j++){
      const bit=1<<j;
      if(!(mask&bit))continue;
      const item=matrix[i][j];
      if(!simple||item!=='0'){
        const minor=expand(i+1,mask^bit);
        if(!simple||minor!=='0'){
          const term='('+item+')'+(minor==='1'?'':'*'+minor);
          out+=(negative?'-':out?'+':'')+term;
          if(out.length>mathLimits.scalar-2)throw new Error('行列式展开过长, 请拆分为低阶子式');
        }
      }
      negative=!negative;
    }
    const result=out?'('+out+')':'0';
    minors.set(mask,result);
    return result;
  };
  return expand(0,(1<<n)-1);
}

export function inlineDeterminants(source:string,depth=0):string{
  if(!/det(?:erminant)?\s*\(/i.test(source))return source;
  if(depth>12)throw new Error('行列式嵌套过深');
  const re=/"(?:[^"\\]|\\.)*"|(?<![\p{L}\p{N}_.])det(?:erminant)?\s*\(\s*(?=(?:matrix\s*\(\s*)?\()/giu;
  let offset=0,out='',m:RegExpExecArray|null;
  while((m=re.exec(source))){
    if(m[0][0]==='"')continue;
    let end=re.lastIndex,level=1;
    for(;level&&end<source.length;end++){
      if(source[end]==='(')level++;
      if(source[end]===')')level--;
    }
    if(level)throw new Error('行列式括号未闭合');
    const body=source.slice(re.lastIndex,end-1).trim();
    const literal=/^matrix\s*\(([\s\S]*)\)$/i.exec(body);
    const rows=splitArguments(literal?.[1]??body);
    if(!literal&&rows.length===1)continue; // Det((A+B)) is a matrix expression.
    out+=source.slice(offset,m.index)+determinant(rows.map(row=>inlineDeterminants(row,depth+1)));
    if(out.length>mathLimits.scalar)throw new Error('展开后的行列式超过公式长度上限');
    offset=re.lastIndex=end;
  }
  return offset?out+source.slice(offset):source;
}
