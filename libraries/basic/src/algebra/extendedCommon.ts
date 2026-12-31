import {argumentsOf,matrixRows} from './expressions.ts';
import {arithmetic,coefficient,reciprocal,reduce,same,whole,type Structure} from './structures.ts';
import {binary} from './scalar.ts';
import {cost,type Arithmetic} from './matrices.ts';
import type {AlgebraTool,AlgebraValue as Value} from './types.ts';

export type Resolve=(name:string)=>Value|undefined;
export type Param=AlgebraTool['params'][number];
export const pick=(label:string,...accept:string[]):Param=>({label,accept});
export const text=(label:string,example:string):Param=>({label,example});
export const tool=(id:string,label:string,kind:string,prefix:string,...params:Param[]):AlgebraTool=>({id,label,kind,prefix,params});
export const fail=(message:string):never=>{throw new Error(message);};
export const integer=(n:number|bigint):Value=>({kind:'integer',display:String(n)});
export const verdict=(value:boolean|null,detail:string):Value=>({kind:'boolean',value,detail,status:value===null?'unknown':value?'proved':'disproved',display:value===null?'未判定':value?'真':'假'});
export const owner=(a?:Value)=>a?.owner as Structure|undefined;
export const field=(a?:Value):Structure=>{
  if(a?.kind!=='field'||!['Q','R','C','prime'].includes(String(a.family)))return fail('请选择标准数域或素域');
  return a as Structure;
};
export function exactSource(a:Value,b:Value){
  same(a as Structure,b as Structure);
}
export function sequence(raw:string){
  if(!raw?.startsWith('['))return fail('请用 [...] 输入列表');
  const {args,end}=argumentsOf(raw,0);
  if(end!==raw.length)return fail('列表格式无效');
  return args;
}
export function literal(base:Structure,raw:string,explicit=false){
  const declared=explicit&&/^Matrix\s*\(/.test(raw);
  let rows:string[][];
  if(declared){
    const {args,end}=argumentsOf(raw,raw.indexOf('('));
    if(end!==raw.length)return fail('矩阵格式无效');
    rows=matrixRows(args,true);
  }else{
    rows=sequence(raw).map(sequence);
    if(!rows.length||!rows[0].length||rows.some(r=>r.length!==rows[0].length)||rows.length*rows[0].length>1024)
      return fail('请使用非空矩阵, 各行等长, 至多 1024 个标量');
  }
  return rows.map(row=>row.map(item=>{
    if(/\d\s+\d/.test(item))return fail('数字之间需要分隔符');
    return coefficient(base,item.replace(/\s+/g,''));
  }));
}
// Shared by elimination, polynomial arithmetic and bounded matrix groups.
// In a prime field reduce after every operation, including pivot inversion.
export function operations(base?:Structure,budget=180000):Arithmetic{
  return (op,a,b)=>{
    budget-=Math.max(cost(a),cost(b));
    if(budget<0)return fail('超出精确计算预算');
    if(!base||base.family!=='prime')return binary(op,a,b);
    if(op==='-')return whole(reduce(a[0][0]-b[0][0],base.n));
    if(op==='/')return whole(reduce(a[0][0]*reciprocal(b[0][0],base.n),base.n));
    return arithmetic(base,op,a,b);
  };
}
export const range=(n:number)=>Array.from({length:n},(_,i)=>i);
export function requireArgs(id:string,args:string[],n:number){
  if(args.length!==n)return fail(id+' 需要 '+n+' 个参数');
}
export function named(raw:string,resolve:Resolve):Value|undefined{
  if(raw&&/^[\p{L}][\p{L}\d_]*$/u.test(raw))return resolve(raw);
}
