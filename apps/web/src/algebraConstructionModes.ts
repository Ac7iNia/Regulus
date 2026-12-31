import {acceptsLimit,canonicalActions,limitMode,limitTools,tensorFactor} from './algebraLimits.ts';
import {algebraRegistry,supportsMapResult,type AlgebraTool,type AlgebraValue as Value} from '@projective3d/basic/algebra';

// A palette item chooses a concrete, replayable worksheet command. The
// stored expression never depends on which tab or selector was active.
type Param=AlgebraTool['params'][number];
const group=(v:Value)=>v.kind==='group'&&v.family!=='abstract';
const vector=(v:Value)=>v.kind==='element'&&!v.formal&&(v.owner as Value)?.family==='space';

export function overloadAccepts(id:string,i:number,v:Value,source?:Value):boolean|undefined{
  if(limitTools.has(id))return acceptsLimit(id,i,v,source);
  switch(id){
    case 'Apply':
      if(i>0&&source?.rule==='bilinear'){
        const factors=(source.source as Value).factors as Value[];
        return v.kind==='element'&&!v.formal&&factors[i-1]?.objectId===(v.owner as Value)?.objectId;
      }
      break;
    case 'Subgroup': return group(v)&&((!v.generator&&!v.step)||Number(v.size)<=64);
    case 'Kernel':
    case 'Image': return i===0&&supportsMapResult(id,v);
    case 'Inclusion':
    case 'Projection':
    case 'Injection':
      return i===0&&canonicalActions(v).some(([cmd])=>cmd===id||id==='Projection'&&cmd==='FactorProjection');
    case 'BilinearForm': return v.family==='space';
    case 'EvaluateForm':
      if(i===0)return v.kind==='form';
      return vector(v)&&(!source||(source.space as Value).objectId===(v.owner as Value).objectId);
    case 'Tensor': return tensorFactor(v)&&acceptsLimit('TensorProduct',i,v,source);
    case 'Dimension': if(v.kind==='homSpace')return v.dimension!==undefined||v.rank!==undefined;
  }
}

function generator(g:Value|undefined,many:boolean):string{
  if(g?.family==='table'){
    const labels=g.labels as string[];
    return many?'['+labels.slice(0,2).join(',')+']':labels[0];
  }
  if(g&&['symmetric','alternating','permutation'].includes(String(g.family))){
    const n=Number(g.n),identity=Array.from({length:n},(_,i)=>i+1);
    const p=[...identity],q=[...identity];
    if(n>=2&&g.family==='symmetric')[p[0],p[1]]=[2,1];
    if(n>=3)[q[0],q[1],q[2]]=[2,3,1];
    const gens=g.permutations as number[][]|undefined;
    const examples=gens?.slice(0,2)??(g.generator?[g.generator]:g.family==='alternating'?[q,identity]:[p,q]);
    return JSON.stringify(many?examples:examples[0]);
  }
  if(g?.step)return '['+Number(g.step)%Number(g.n)+']';
  if(many&&g?.family==='cyclic')return JSON.stringify([2%Number(g.n),3%Number(g.n)]);
  return many?'[2,3]':'4';
}

function formCoefficients(n:number,k:number){
  if(k===2)return JSON.stringify(Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>Number(i===j))));
  const count=n**k;
  if(!Number.isSafeInteger(count)||count>1024)return '';
  // Sum of products of equal-index coordinates. Last index varies fastest.
  const stride=n>1?(count-1)/(n-1):1;
  return JSON.stringify(Array.from({length:count},(_,i)=>Number(i%stride===0)));
}

export function constructionMode(tool:AlgebraTool,source?:Value,choice?:string){
  const id=tool.id;
  let command=algebraRegistry.get(id)!.command;
  let params=tool.params;
  let selector:Param|undefined;
  let selected='';
  const subgroup=id==='Substructure'&&source?.kind==='group'&&source.family!=='abstract';
  if(!subgroup&&limitTools.has(id))return limitMode(tool,source,choice);
  if(['AbstractGroup','AbstractRing','AbstractAlgebra'].includes(id)){
    const choices=id==='AbstractGroup'?['群','Abel 群']:id==='AbstractRing'?['环','交换环']:['结合代数','交换代数'];
    selected=choice&&choices.includes(choice)?choice:choices[0];
    selector={label:'结构类型',choices};
  }else if(id==='Subgroup'||subgroup){
    const choices=source?.step||source?.generator?['生成元列表']:Number(source?.size)>64?['单个生成元']:['单个生成元','生成元列表'];
    selected=choice&&choices.includes(choice)?choice:choices[0];
    if(choices.length>1)selector={label:'输入方式',choices};
    const many=selected==='生成元列表';
    command=many?(subgroup?'Substructure':'GeneratedSubgroup'):'Subgroup';
    params=[subgroup?{...params[0],label:'母结构'}:params[0],{label:many?'生成元列表':'生成元',example:generator(source,many)}];
  }else if(id==='Apply'&&source?.rule==='bilinear'){
    params=[params[0],{label:'第一元素',accept:['element']},{label:'第二元素',accept:['element']}];
  }else if(id==='Projection'){
    const input={...params[0],label:'商结构, 直和或乘积'};
    const split=!!source?.factors;
    command=split?'FactorProjection':'Projection';
    params=split?[input,{label:'分量序号',choices:['1','2']}]:[input];
  }else if(id==='Injection'){
    params=[{...params[0],label:'直和或群余积'},{label:'分量序号',choices:['1','2']}];
  }else if(id==='BilinearForm'){
    const n=Number(source?.n??2);
    const choices=Array.from({length:7},(_,i)=>String(i+2)).filter(k=>n**Number(k)<=1024);
    selected=choice&&choices.includes(choice)?choice:'2';
    selector={label:'元数',choices};
    const two=selected==='2';
    command=two?'BilinearForm':'MultilinearForm';
    params=[params[0],{label:two?'系数矩阵':'字典序系数',example:formCoefficients(n,Number(selected))}];
  }else if(id==='EvaluateForm'){
    const arity=Number(source?.arity??2);
    params=[{label:'多线性型',accept:['form']},...Array.from({length:arity},(_,i)=>({label:'向量 '+(i+1),accept:['element']}))];
  }else if(id==='Tensor'){
    params=algebraRegistry.get('TensorProduct')!.params;
  }
  function formula(args:string[],right?:Value){
    if(selected==='Abel 群')return 'ConstrainedGroup(Abelian)';
    if(selected==='交换环')return 'Ring(Commutative)';
    if(selected==='交换代数')return 'Algebra('+args[0]+',Commutative)';
    const actual=id==='Tensor'&&(source?.kind==='tensor'||right?.kind==='tensor')?'TensorProduct':command;
    const inputs=actual==='MultilinearForm'&&id==='BilinearForm'?[args[0],selected,args[1]]:args;
    return actual+'('+inputs.join(',')+')';
  }
  return {params,selector,selected,formula};
}
