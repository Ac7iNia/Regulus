import {tensorArrows} from './algebraLimitMaps.ts';
import {algebraRegistry,canQuotient,coproductNames,coproductOptions,supportsMapResult,type AlgebraTool,type AlgebraValue as Value} from '@projective3d/basic/algebra';

type Param=AlgebraTool['params'][number];
export const limitTools=new Set(['Substructure','Quotient','ProductOf','Coproduct','DirectSum','TensorProduct']);
const based=new Set(['space','module','algebra']);
const base=(v:Value)=>v.base as Value|undefined;
export const tensorFactor=(v:Value)=>v.kind==='tensor'||v.kind==='element'&&!v.formal&&(v.owner as Value)?.family==='space';
const origin=(v:Value)=>v.kind==='tensor'?(v.left as Value??(v.factors as Value[]|undefined)?.[0]):v.owner as Value;
const tensorField=(v:Value)=>(origin(v)?.base as Value|undefined)?.objectId;
const names=new Map(Object.entries({
  group:'群',ring:'环',field:'域',space:'向量空间',module:'模',algebra:'代数'
}));
const denominators=new Map(Object.entries({
  group:'正规子群',ring:'理想',space:'子空间',module:'子模',algebra:'双侧理想'
}));

function subobject(v:Value){
  if(v.family==='abstract')return true;
  switch(v.kind){
    case 'group':return (!v.generator&&!v.step)||Number(v.size)<=64;
    case 'ring':return v.family==='residue'&&!v.step;
    case 'field':return v.family==='extension';
    case 'module':return v.family==='module'&&!v.parent&&!v.kernel&&base(v)?.family==='residue'&&!base(v)?.step;
    case 'algebra':return v.family==='matrix'&&!v.parent;
    case 'space':return v.family==='space';
    default:return false;
  }
}

export function coproductChoice(source:Value,choice?:string){
  const options=coproductOptions(source);
  const preferred=source.commutative&&source.declared||source.constraint==='Abelian'||source.abelian&&source.declared||source.coproductCategory==='Ab';
  const category=options.find(c=>coproductNames[c]===choice)??options[preferred?options.length-1:0];
  return {category,options,selected:coproductNames[category]};
}

export function acceptsLimit(id:string,index:number,value:Value,source?:Value){
  if(id==='Quotient'&&index===1)return !!source&&canQuotient(source,value);
  if(id==='TensorProduct'&&tensorFactor(value)){
    if(!index)return true;
    return !!source&&tensorFactor(source)&&!!tensorField(source)&&tensorField(source)===tensorField(value);
  }
  const types=algebraRegistry.get(id)?.params[0]?.accept;
  if(!types?.includes(value.kind)||!names.has(value.kind))return false;
  if(id==='Substructure')return subobject(value);
  if(id==='TensorProduct'&&value.kind==='module'&&base(value)?.kind!=='field'&&
    !['residue','polynomial','polynomialQuotient'].includes(String(base(value)?.family)))return false;
  if(id==='Coproduct'&&(value.kind==='ring'&&value.step||value.kind==='algebra'&&value.algebraBasis))return false;
  if(!index)return true;
  if(!source||value.kind!==source.kind)return false;
  return !based.has(value.kind)||!!base(source)?.objectId&&base(source)?.objectId===base(value)?.objectId;
}

function data(source:Value):Param[]{
  const n=Number(source.n);
  const coordinates=Number.isInteger(n)&&n>0&&n<=64?Array.from({length:n},(_,i)=>Number(i===0)):[];
  switch(source.kind){
    case 'ring':return [{label:'生成元',example:'2'}];
    case 'space':return [{label:'列向量矩阵',example:coordinates.length?JSON.stringify(coordinates.map(x=>[x])):''}];
    case 'module':return [{label:'生成向量列表',example:coordinates.length?JSON.stringify([coordinates]):''}];
    case 'algebra':return [{label:'张成矩阵列表',example:n<=16?JSON.stringify([coordinates.map(a=>coordinates.map(b=>a*b))]):''}];
    default:return [];
  }
}

// Concrete groups reuse the same single/list generator logic as the
// generated-group panel. Declarations carry the chosen premise explicitly.
export function limitMode(tool:AlgebraTool,source?:Value,choice?:string){
  const {id}=tool;
  let params=tool.params;
  let selector:Param|undefined;
  let selected='',extra='';
  if(source&&id==='Coproduct'){
    const mode=coproductChoice(source,choice);
    selected=mode.selected;
    selector={label:'范畴与构造',choices:mode.options.map(c=>coproductNames[c])};
    extra=','+mode.category;
    params=[{...params[0],label:'第一因子'},{label:'第二因子 ('+names.get(source.kind)+')',accept:[source.kind]}];
  }else if(source&&id==='Substructure'){
    const first={...params[0],label:'母结构'};
    if(source.family==='abstract'){
      params=[first];
      const choices=source.kind==='group'?['子群','正规子群']:
        source.kind==='ring'||source.kind==='algebra'?['子'+names.get(source.kind),'双侧理想']:[];
      if(choices.length){
        selected=choice&&choices.includes(choice)?choice:choices[0];
        selector={label:'声明类型',choices};
        extra=selected==='正规子群'?',Normal':selected==='双侧理想'?',Ideal':'';
      }
    }else params=[first,...data(source)];
  }else if(source&&id==='Quotient'){
    params=[{...params[0],label:'母结构'},{label:denominators.get(source.kind)!,accept:['group','ideal','space','module','algebra']}];
  }else if(source&&tensorFactor(source)){
    params=[{...params[0],label:'左张量或向量'},{label:'右张量或向量',accept:['tensor','element']}];
  }else if(source){
    params=[{...params[0],label:'第一因子'},{label:'第二因子 ('+names.get(source.kind)+')',accept:[source.kind]}];
  }
  return {params,selector,selected,formula:(args:string[])=>id+'('+args.join(',')+extra+')'};
}

// A direct sum carries projections and injections. For general coproducts
// use the canonical arrows without claiming that they are injective.
export function canonicalActions(v:Value){
  const actions:string[][]=[];
  const additive=v.kind==='space'||v.kind==='module'||v.coproductCategory==='Ab';
  if(denominators.has(v.kind)&&v.kernel)actions.push(['Projection','提取自然投影','p']);
  if(v.parent&&(names.has(v.kind)||v.kind==='ideal'))actions.push(['Inclusion','提取包含映射','j']);
  if(names.has(v.kind)&&(v.factors||v.summands)){
    for(const i of ['1','2']){
      if(v.factors)actions.push(['FactorProjection','提取第 '+i+' 分量投影','p',i]);
      if(additive&&v.factors||v.kind==='group'&&v.summands)actions.push(['Injection','提取第 '+i+' 分量嵌入','j',i]);
      else if(v.summands)actions.push(['Coprojection','第 '+i+' 个典范映射','j',i]);
    }
  }
  if(v.construction==='TensorProduct'&&v.tensorFactors){
    const [a,b]=v.tensorFactors as Value[];
    for(const {command,label,symbol,component} of tensorArrows(a,b))
      actions.push([command,'提取'+label,symbol,component?String(component):'']);
  }
  for(const id of ['Kernel','Image'] as const){
    if(!supportsMapResult(id,v))continue;
    const tool=algebraRegistry.get(id)!;
    const matrix=v.kind==='matrix'||v.kind==='fieldMatrix';
    actions.push([id,tool.label,id==='Kernel'&&matrix?'K':tool.prefix]);
  }
  if(v.kind==='map'&&(v.rule==='homomorphism'||v.rule==='linear'))actions.push(['IsIsomorphism','同构判定','b']);
  return actions;
}
