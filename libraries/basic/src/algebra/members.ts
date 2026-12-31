import type {AlgebraTool,AlgebraValue} from './types.ts';

// The evaluator shares one arithmetic representation. The registry exposes
// distinct constructors and object types, including results of maps and sums.
const specifications=[
  ['group','GroupElement','群元素','群','g'],
  ['ring','RingElement','环元素','环','a'],
  ['ideal','IdealElement','理想元素','理想','a'],
  ['field','FieldElement','域元素','域','c'],
  ['space','VectorSpaceElement','向量','向量空间','v'],
  ['module','ModuleElement','模元素','模','m'],
  ['algebra','AlgebraElement','代数元素','代数','a']
] as const;

export const memberTypes=specifications.map(([owner,id,label,parent,prefix])=>({
  owner,type:owner+'Element',id,label,prefix,
  params:[{label:parent,accept:[owner]},{label:'取值或坐标',example:'3'}],
  kind:'element'
} satisfies AlgebraTool&{owner:string;type:string}));

export function objectType(value:AlgebraValue){
  if(value.kind!=='element')return value.kind;
  const owner=value.owner as AlgebraValue;
  if(owner.kind==='set')return 'setElement';
  const spec=memberTypes.find(t=>t.owner===owner.kind);
  if(!spec)throw new Error('元素的所属结构无效');
  return spec.type;
}
