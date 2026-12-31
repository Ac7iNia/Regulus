import type {AlgebraValue} from '@projective3d/basic/algebra';

const labels=new Map([
  ['defined','定义成立'],['proved','已证成立'],['assumed','假设成立'],
  ['conditional','条件成立'],['unknown','尚未判定'],['disproved','已证不成立']
]);

export function verification(value:AlgebraValue){
  const verdict=value.equal??value.value;
  const conditional=Array.isArray(value.conditions)&&value.conditions.length>0||
    Array.isArray(value.guard)&&value.guard.length>1||value.kind==='classification';
  const implicit=value.kind==='sample'?'defined':value.kind==='boolean'?
    verdict===true?'proved':verdict===false?'disproved':'unknown':conditional?'conditional':'defined';
  const status=typeof value.status==='string'&&labels.has(value.status)?value.status:
    value.status==='divergent'?'disproved':implicit;
  const detail=value.detail??(value.kind==='sample'?'样值只用于查看, 不参与精确判定':
    conditional?value.display:'');
  return {status,label:labels.get(status)!,detail};
}
