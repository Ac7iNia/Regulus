import {matrixOperation} from './matrices.ts';
import {orbitOperation} from './orbitOperations.ts';
import {researchOperation} from './research.ts';
import {fail,named,requireArgs,type Resolve} from './extendedCommon.ts';
import type {AlgebraValue as Value} from './types.ts';

export function supportsMapResult(id:string,value:Value):boolean{
  const kernel=['Kernel','Ker','ker'].includes(id);
  if(!kernel&&!['Image','Im','im'].includes(id))return false;
  if(['action','representation','matrix','fieldMatrix'].includes(value.kind))return true;
  if(value.kind==='element')return !value.formal&&(value.owner as Value)?.family==='matrix';
  if(value.kind!=='map'||value.rule==='bilinear')return false;
  return !kernel||value.rule!=='declared'||!!value.homomorphism||value.component!==undefined;
}

// Preserve the ambient object in a formal result. No element enumeration or
// arithmetic rules are inferred from a signature.
function formal(parent:Value,kernel:boolean,zero=false):Value{
  const ideal=kernel&&['ring','field','ideal'].includes(parent.kind);
  return {kind:ideal?'ideal':parent.kind,parent,family:'abstract',construction:'Substructure',
    ...(parent.base?{base:parent.base}:{}),...(zero?{size:1,zeroKernel:true,...(['space','module','algebra'].includes(parent.kind)?{dimension:0}:{})}:{}),
    ...(kernel?{homKernel:true,...(parent.kind==='group'?{normal:true}:{}),
      ...(['ring','algebra'].includes(parent.kind)?{twoSided:true}:{})}:{}),
    display:zero?(parent.kind==='group'?'{e}':'{0}'):kernel?'ker φ':'im φ',
    detail:zero?'平凡核':kernel?'同态的形式核':'同态的形式像'};
}
export function mapResult(id:string,args:string[],resolve:Resolve):Value|undefined{
  if(id!=='Kernel'&&id!=='Image')return;
  requireArgs(id,args,1);
  const value=named(args[0],resolve),kernel=id==='Kernel';
  if(!value)return;
  if(value.kind==='matrix'&&kernel&&!value.sparse)return matrixOperation(id,value);
  if(value.kind==='action'||value.kind==='representation'){
    const action=value.kind==='action'?value:value.action as Value;
    const k=action.family==='tetrahedral'?researchOperation('ActionKernel',[action]):orbitOperation('OrbitKernel',args,'Q',resolve)!;
    if(kernel)return k;
    const size=Number((action.group as Value).size)/Number(k.size);
    if(!Number.isSafeInteger(size)||size<1)return fail('未确定作用像的阶');
    return {kind:'group',family:'abstract',construction:'Image',size,display:'im ρ',detail:'由作用核得到像群的阶 '+size};
  }
  if(value.kind!=='map')return;
  if(!supportsMapResult(id,value))return fail(value.rule==='bilinear'?'双线性映射不能按一元同态求核或像':'普通映射没有指定同态结构, 无法定义核');
  const source=value.source as Value,target=value.target as Value;
  if(value.rule==='declared'){
    if(!value.homomorphism&&value.component===undefined)
      return {kind:'image',ambient:target,formalImage:true,display:'im(f)',detail:'仅声明了定义域与陪域'};
    return formal(kernel?source:target,kernel);
  }
  if(kernel){
    if(['identity','inclusion','embedding'].includes(String(value.rule)))return formal(source,true,true);
    if(value.rule==='component'){
      const other=(source.factors as Value[])[1-Number(value.component)];
      return {...formal(source,true),kernelComponent:value.component,...(other.size?{size:other.size}:{}),detail:'与另一因子同构'};
    }
  }else{
    if(value.rule==='embedding')return formal(target,false);
    const image=['identity','inclusion'].includes(String(value.rule))?source:
      value.rule==='projection'||value.rule==='component'||value.quotientMap||value.projectionKernel?target:undefined;
    if(image)return {...image,provenanceId:image.objectId};
  }
  // All concrete homomorphisms use the existing type-specific algorithms.
}
