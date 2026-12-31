import {mapResult} from './extendedMapResults.ts';
export {supportsMapResult} from './extendedMapResults.ts';
import {limitOperation,limitTools} from './limits.ts';
import {homOperation,homTools,markHom} from './extendedHom.ts';
import {moduleOperation,moduleTools} from './extendedModules.ts';
import {polynomialOperation,polynomialTools} from './extendedPolynomial.ts';
import {finiteOperation,finiteTools} from './extendedGroups.ts';
import {linearOperation,linearTools} from './extendedLinear.ts';
import {exactSource,fail,integer,named,owner,requireArgs,verdict,type Resolve} from './extendedCommon.ts';
import type {AlgebraTool,AlgebraValue} from './types.ts';

const previous=[...linearTools,...finiteTools,...polynomialTools,...moduleTools,...homTools];
export const extendedTools:AlgebraTool[]=[...previous.filter(t=>!limitTools.some(l=>l.id===t.id)),...limitTools];
export const extendedCommands=new Set([...extendedTools.map(t=>t.id),
  'Ker','ker','Im','im','EvaluateForm','Scale','ModuleElement','AlgebraElement','SameObject','MathematicallyEqual','FieldElement','RingElement','IdealElement','IsField','Ideal','QuotientRing','MatrixAlgebra','VectorSpace','FreeModule','Operate','Order','Element','SetElement','GroupElement','QuotientGroup','Subgroup','IsNormal','IsAbelian','Coordinates','Apply','Rank','Add','Multiply','Transpose','Solve','Kernel','Inverse','Dimension',
  'TensorMap','Projection','Coprojection','Injection','Inclusion','Det','Determinant','IsInjective','IsSurjective','IsIsomorphism'
]);

export function extendedOperation(id:string,args:string[],_domain:'R'|'C'|'Q',resolve:Resolve):AlgebraValue|undefined{
  if(!extendedCommands.has(id))return;
  if(id==='Ker'||id==='ker')id='Kernel';
  if(id==='Im'||id==='im')id='Image';
  if(id==='FactorProjection')id='Projection';
  // A generator label is local to its structure. Looking it up in the sheet
  // would add a spurious dependency on an unrelated variable of the same name.
  if(['PresentedGroup','ConstrainedGroup','FiniteSet','PermutationGroup'].includes(id))resolve=()=>undefined;
  const first=named(args[0],resolve);
  if(id==='PolynomialRing'||id==='Ideal'||id.endsWith('Element')&&
    (first?.family==='abstract'||first?.kind==='set'||['table','polynomial','extension','polynomialQuotient'].includes(String(first?.family)))){
    resolve=name=>name===args[0]?first:undefined;
  }
  if(id==='SameObject'||id==='MathematicallyEqual'){
    requireArgs(id,args,2);
    const [a,b]=args.map(x=>named(x,resolve));
    if(!a?.objectId||!b?.objectId)return fail('请选择两个具名对象');
    if(id==='SameObject'||a.objectId===b.objectId)return verdict(a.objectId===b.objectId,'按稳定对象 ID 核验');
    if(a.kind!==b.kind)return verdict(null,'跨类型比较需要指定映射');
    if(a.provenanceId===b.objectId||b.provenanceId===a.objectId||a.provenanceId&&a.provenanceId===b.provenanceId)return verdict(true,'数学来源相同');
    if(a.kind==='element'&&!a.formal&&!b.formal&&owner(a)?.objectId===owner(b)?.objectId){
      exactSource(owner(a)!,owner(b)!);
      return verdict(a.display===b.display,'同一结构中的规范代表');
    }
    if(a.family===b.family&&['space','module','matrix','cyclic','prime','residue','symmetric','alternating','Q','R','C'].includes(String(a.family))
      &&!a.factors&&!b.factors&&!a.tensorFactors&&!b.tensorFactors&&!a.signature&&!b.signature&&!a.parent&&!b.parent&&!a.kernel&&!b.kernel&&
      (a.base as AlgebraValue)?.objectId===(b.base as AlgebraValue)?.objectId){
      return verdict(a.n===b.n,'相同标准模型的参数比较, 未建立结构间的转换');
    }
    return verdict(null,'缺少可比较的规范表示');
  }
  if(first?.kind==='map'&&first.rule==='identity'&&['Inverse','IsIsomorphism','Rank'].includes(id)){
    requireArgs(id,args,1);
    if(id==='Inverse')return {...first,objectId:undefined};
    if(id==='IsIsomorphism')return verdict(true,'恒等映射是自身的逆');
    const space=first.source as AlgebraValue;
    if(space.family==='space')return integer(Number(space.n));
  }
  if(id==='Compose'&&first?.kind==='map'){
    const inner=named(args[1],resolve);
    if(inner?.kind==='map'&&(first.rule==='identity'||inner.rule==='identity')){
      requireArgs(id,args,2);
      exactSource(inner.target as AlgebraValue,first.source as AlgebraValue);
      return {...(first.rule==='identity'?inner:first),objectId:undefined};
    }
  }
  if(id==='Dimension'&&first?.formalImage)return fail('普通映射的形式像没有已知维数');
  const result=mapResult(id,args,resolve)??limitOperation(id,args,resolve)??homOperation(id,args,resolve)??moduleOperation(id,args,resolve)??polynomialOperation(id,args,resolve)??linearOperation(id,args,resolve)??finiteOperation(id,args,resolve);
  if(id==='Kernel'){
    if(result?.objectId)return {...result,provenanceId:result.objectId};
    const f=named(args[0],resolve);
    if(!result&&args.length===1&&f?.rule==='projection'){
      const kernel=(f.target as AlgebraValue).kernel as AlgebraValue|undefined;
      if(kernel?.objectId)return {...kernel,provenanceId:kernel.objectId};
    }
  }
  if(result?.kind==='map'&&!result.homomorphism&&result.rule!=='bilinear'&&(
    ['Projection','Inclusion','Coprojection','Injection','TensorMap'].includes(id)||
    ['linear','homomorphism','coordinates','unital','embedding'].includes(String(result.rule))))return markHom(result);
  return result;
}
