import type {AlgebraValue as Value} from './types.ts';
import {finiteOperation} from './extendedGroups.ts';
import {fail} from './extendedCommon.ts';

// An object can live in more than one category. The category, never just
// the object properties, fixes the universal property of the coproduct.
export const coproductNames={
  Grp:'群 | 自由积',Ab:'Abel 群 | 直和',Ring:'环 | 自由积',CRing:'交换环 | 张量积',
  Alg:'结合代数 | 自由积',CAlg:'交换代数 | 张量积',Mod:'模 | 直和',Vect:'向量空间 | 直和'
} as const;
type Category=keyof typeof coproductNames;
export function isAbelianGroup(g:Value):boolean{
  if(g.kind!=='group')return false;
  if(g.family==='abstract')return g.constraint==='Abelian'||g.constraint==='Cyclic'||g.abelian===true;
  if(g.family==='cyclic'||g.generator)return true;
  if(g.family==='symmetric')return Number(g.n)<=2;
  if(g.family==='alternating')return Number(g.n)<=3;
  return finiteOperation('IsAbelian',['G'],()=>g)?.value===true;
}
export function isCommutative(v:Value):boolean{
  if(v.kind==='ring')return !!v.commutative||['residue','polynomial','polynomialQuotient'].includes(String(v.family));
  return v.kind==='algebra'&&(!!v.commutative||v.family==='matrix'&&v.n===1);
}
export function coproductOptions(v:Value):Category[]{
  switch(v.kind){
    case 'group':return isAbelianGroup(v)?['Grp','Ab']:['Grp'];
    case 'ring':return isCommutative(v)?['Ring','CRing']:['Ring'];
    case 'algebra':return isCommutative(v)?['Alg','CAlg']:['Alg'];
    case 'module':return ['Mod'];
    case 'space':return ['Vect'];
    default:return [];
  }
}
export function coproductCategory(a:Value,b:Value,requested?:string){
  const options=coproductOptions(a);
  const category=options.find(c=>c===(requested??options[0]));
  if(!category||!coproductOptions(b).includes(category))
    return fail('两个因子都必须属于所选范畴, 交换性必须已验证或已声明');
  return category;
}
