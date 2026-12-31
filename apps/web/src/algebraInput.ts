import {partValue} from './algebraFragments.ts';
import {normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import type {AlgebraSheet} from './algebraSheets.ts';
import type {FormulaRow,Recipe} from './algebraDocument.ts';
import {captureValue} from './algebraSharing.ts';
import {bindFormula,replayInput} from './algebraScope.ts';

const pattern=/\bFreeze\s*\(\s*([\p{L}][\p{L}\d_]*|\\?#\d+|\\?%)\s*\)|\bPick([A-Za-z]+)\(\s*(\\?#\d+)\s*\)|\\?#\d+|(?<![\p{L}\d.)\]}\\])\\?%/gu;
const spelling=(raw:string)=>raw.replace(/[\s\\]/g,'');

// Match unchanged shortcuts against their prior generated tokens, not the
// new row at the same printed position. The original text is kept verbatim.
function savedTokens(row?:FormulaRow){
  const saved=new Map<string,string[]>();
  if(!row?.expression)return saved;
  const text=normalizeExpression(row.draft.value);
  const keys=[...text.matchAll(pattern)];
  const tokens=(row.expression.match(/\b(?:Pick[a-zA-Z]+|Ref)_\d+\b/g)??[]).filter(token=>!text.includes(token));
  if(keys.length!==tokens.length)return saved;
  keys.forEach(([raw],i)=>{
    const key=spelling(raw),list=saved.get(key)??[];
    list.push(tokens[i]);
    saved.set(key,list);
  });
  return saved;
}

// Numbers enter references. The stored target is an immutable ID.
export function bindInput(sheet:AlgebraSheet,input:string,editId?:string){
  const scope=sheet.scope;
  const stop=editId?scope.rows.findIndex(row=>row.id===editId):scope.rows.length;
  const original=scope.rows[stop];
  if(!/#\d|%|Freeze\s*\(/.test(input)&&!original?.fixed)return {entry:bindFormula(input,scope,editId),extra:{}};
  const saved=savedTokens(original);
  const formulas=scope.rows.filter(row=>!row.heading&&row.layout!=='prose');
  const previous=scope.rows.slice(0,stop).findLast(row=>!row.heading&&row.layout!=='prose');
  const references=new Map<string,string>(),fixed:Record<string,Recipe>={};
  const picked=new Map<string,AlgebraValue>();
  const text=normalizeExpression(input);
  // Freezing a named input keeps the literal spelling in the draft. Do not
  // silently reconnect an unchanged frozen operand to its live namesake.
  if(original?.fixed){
    const generated=new Set([...saved.values()].flat());
    const names=new Set(text.split(':=').at(-1)?.match(/[\p{L}][\p{L}\d_]*/gu));
    for(const [name,recipe] of Object.entries(original.fixed)){
      if(generated.has(name)||!names.has(name))continue;
      const value=replayInput(recipe,scope.drawing);
      if(!value)throw new Error('固定来源不可用');
      fixed[name]=recipe;
      picked.set(name,value);
    }
  }
  let next=0;
  const expression=text.replace(pattern,(raw:string,arg?:string,role?:string,target?:string)=>{
    const key=(arg??target??raw).replace(/^\\/,'');
    const old=saved.get(spelling(raw))?.shift();
    let token:string;
    do{token=(role?'Pick'+role+'_':'Ref_')+(++next);}while(scope.names.has(token)||input.includes(token));
    const recipe=old&&original?.fixed?.[old];
    if(recipe){
      const value=replayInput(recipe,scope.drawing);
      if(!value)throw new Error('固定来源不可用');
      fixed[token]=recipe;
      picked.set(token,value);
      return token;
    }
    const id=(old&&original?.bindings?.[old])??(key==='%'?previous?.id:key.startsWith('#')?formulas[Number(key.slice(1))-1]?.id:scope.names.get(key));
    const value=id&&scope.results.get(id)?.value;
    if(!id||!value)throw new Error('引用结果不可用, 请重新选择');
    if(id===editId)throw new Error('不能自引用当前行');
    if(arg){
      fixed[token]=captureValue(sheet,id);
      picked.set(token,value);
    }else references.set(token,id);
    if(role){
      const part=partValue(formulas.find(row=>row.id===id),role,scope);
      if(!part)throw new Error('子式已变化, 请重新选择');
      picked.set(token,part);
    }
    return token;
  });
  if(!next)return {entry:bindFormula(input,scope,editId,picked),extra:picked.size?{fixed}:{}};
  const entry=bindFormula(expression,scope,editId,picked,references);
  if(!entry.value)throw new Error(entry.error??'引用结果无法用于该运算');
  return {entry,extra:{expression,...Object.keys(fixed).length&&{fixed}}};
}
