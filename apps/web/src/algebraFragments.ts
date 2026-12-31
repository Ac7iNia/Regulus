import {evaluateFormula,normalizeExpression,type AlgebraValue} from '@projective3d/basic/algebra';
import type {FormulaRow} from './algebraDocument.ts';
import type {Scope} from './algebraScope.ts';

const roles={
  '/':['Num','Den'],'+':['Addend','Summand'],'-':['Minuend','Subtrahend'],
  '*':['Left','Right'],'^':['Base','Exponent']
} as const;
const labels={Num:'分子',Den:'分母',Addend:'第一加数',Summand:'第二加数',Minuend:'被减数',Subtrahend:'减数',
  Left:'左因子',Right:'右因子',Base:'底数',Exponent:'指数'};
type Operator=keyof typeof roles;
export type Role=keyof typeof labels;
export const partName=/^Pick([a-zA-Z]+)_\d+$/;
export function parts(input:string){
  let source='';
  try{source=normalizeExpression(input).replace(/\s*=$/,'');}catch{return [];}
  if(source.length>2048)return [];
  const offset=source.indexOf(':=')+1;
  let start=offset?offset+1:0,end=source.length;
  // Descend only through complete enclosing pairs. A selection names a
  // mathematical role at the root, never an index into displayed glyphs.
  for(let level=0;level<48;level++){
    while(start<end&&/\s/.test(source[start]))start++;
    while(start<end&&/\s/.test(source[end-1]))end--;
    let at=-1,rank=9,depth=0,outer=true,prev='';
    for(let i=start;i<end;i++){
      const ch=source[i];
      if(/\s/.test(ch))continue;
      if(ch==='(')depth++;
      else if(ch===')'){if(--depth<0)return [];if(!depth&&i!==end-1)outer=false;}
      else if(!depth){
        if(!/[\p{L}\d_.+*/^-]/u.test(ch))return [];
        if(prev&&!/[+\-*/^]/.test(prev)&&Object.hasOwn(roles,ch)){
          const r=ch==='^'?3:ch==='*'||ch==='/'?2:1;
          if(r<rank||r===rank&&r!==3){rank=r;at=i;}
        }
      }
      prev=ch;
    }
    if(depth)return [];
    if(at<0){
      if(!outer||source[start]!=='('||source[end-1]!==')')return [];
      start++;end--;continue;
    }
    if(at===end-1)return [];
    return roles[source[at] as Operator].map((role,index)=>{
      const left=index?at+1:start,right=index?end:at;
      return {role,label:labels[role],source,body:source.slice(start,end),text:source.slice(left,right).trim(),
        withText:(value:string)=>source.slice(0,left)+'('+value+')'+source.slice(right)};
    });
  }
  return [];
}
export function partValue(row:FormulaRow|undefined,role:string,scope:Scope){
  if(!row||row.fixed||row.expression||row.link||!scope.results.get(row.id)?.value)return;
  const part=parts(row.draft.value).find(p=>p.role===role);
  if(!part)return;
  const resolve=(name:string)=>scope.results.get(row.bindings?.[name]??'')?.value;
  // Multiplication by zero keeps every original denominator restriction.
  return evaluateFormula('Expand(('+part.text+')+0*('+part.body+'))',scope.domain,resolve).value;
}

export function expandPart(input:string,role:Role,resolve:(name:string)=>AlgebraValue|undefined,domain:Scope['domain']){
  const part=parts(input).find(p=>p.role===role);
  if(!part)throw new Error('子式已变化, 请重新选择');
  const result=evaluateFormula('Expand('+part.text+')',domain,resolve);
  if(!result.value)throw new Error(result.error??'无法展开此子式');
  const {guard,display}=result.value;
  if(Array.isArray(guard)&&guard.length>1)throw new Error('该子式含禁点, 请保留原式并提取子式');
  return part.withText(display);
}

export function ambiguity(input:string,names:ReadonlyMap<string,string>,chosen:ReadonlySet<string>){
  let source='';
  try{source=normalizeExpression(input);}catch{return;}
  const start=source.indexOf(':=')+1;
  for(const hit of source.matchAll(/[\p{L}][\p{L}\d_]*/gu)){
    const word=hit[0];
    if(hit.index<start||word.length>64||chosen.has(word)||!names.has(word)||/^\s*\(/.test(source.slice(hit.index+word.length)))continue;
    const products:string[]=[];
    for(let i=1;i<word.length;i++)if(names.has(word.slice(0,i))&&names.has(word.slice(i)))
      products.push(word.slice(0,i)+'*'+word.slice(i));
    if(products.length)return {word,products,replace:(product:string)=>source.slice(0,hit.index)+'('+product+')'+source.slice(hit.index+word.length)};
  }
}
