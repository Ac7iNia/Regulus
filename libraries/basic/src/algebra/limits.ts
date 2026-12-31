import {applyTensorMap,hasTensorUnits,tensorMap} from './tensorMaps.ts';
import {bounded,construct} from './structures.ts';
import {exactSource,fail,integer,named,owner,pick,range,requireArgs,sequence,text,tool,verdict,type Resolve} from './extendedCommon.ts';
import {linearOperation} from './extendedLinear.ts';
import {moduleOperation} from './extendedModules.ts';
import {polynomialOperation} from './extendedPolynomial.ts';
import {coproductCategory,isAbelianGroup,isCommutative} from './coproducts.ts';
import {finiteOperation,sumInjection} from './extendedGroups.ts';
import {homOperation} from './extendedHom.ts';
import type {AlgebraValue as Value} from './types.ts';

const additive=['space','module'];
const based=[...additive,'algebra'];
const structures=['group','ring',...based];
const tensor=[...based,'element','tensor'];
const pair=(kinds:string[])=>[pick('第一对象',...kinds),pick('第二对象',...kinds)];
export const limitTools=[
  tool('Substructure','子结构','limit','H',pick('母结构',...structures,'field'),text('生成数据','[2,3]')),
  tool('Quotient','商结构','limit','Q',pick('母结构',...structures),pick('子结构','group','ideal',...based)),
  tool('ProductOf','乘积','limit','P',...pair(structures)),
  tool('Coproduct','余积','limit','C',...pair(structures)),
  tool('DirectSum','直和','space','D',...pair(additive)),
  tool('TensorProduct','张量积','tensor','T',...pair(tensor))
];
const operations=new Set(limitTools.map(t=>t.id));
const definitions=['Element','RingElement','AlgebraElement'];
function commonBase(a:Value,b:Value){
  if(!based.includes(a.kind))return;
  if(!a.base||!b.base)return fail('需要明确指定共同的基环或基域');
  exactSource(a.base as Value,b.base as Value);
  return a.base as Value;
}
function compatible(a:Value,b:Value,kind:string){
  if(a.kind!==b.kind)return fail(kind+'需要两端为同类结构');
  if(a.kind==='field')return fail('域范畴中不提供此一般构造');
  if(!structures.includes(a.kind))return fail(kind+'需要适用的代数结构');
  return commonBase(a,b);
}
function substructure(a:Value,args:string[],resolve:Resolve):Value{
  if(![...structures,'field'].includes(a.kind))return fail('请选择母结构');
  const raw=args[1];
  if(a.family==='abstract'){
    const abelian=isAbelianGroup(a);
    const normal=raw==='Normal'&&a.kind==='group';
    const ideal=raw==='Ideal'&&['ring','algebra'].includes(a.kind);
    if(args.length!==1&&!(args.length===2&&(normal||ideal)))return fail('抽象结构只能声明子结构, 正规子群或双侧理想');
    return {kind:ideal?'ideal':a.kind,family:'abstract',parent:a,declared:true,...(a.base?{base:a.base}:{}),
      ...(normal||abelian?{normal:true,abelian}:ideal?{twoSided:true}:{}),display:ideal?'I':'H',
      detail:'声明为 '+a.display+' 的'+(normal?'正规子群':ideal?'双侧理想':'子结构')};
  }
  requireArgs('Substructure',args,a.kind==='field'?1:2);
  switch(a.kind){
    case 'group': {
      const single=!raw.startsWith('[')||['symmetric','alternating','permutation'].includes(String(a.family))&&/^\[\s*\d/.test(raw);
      const command=single?'Subgroup':'GeneratedSubgroup';
      return finiteOperation(command,args,resolve)??construct('Subgroup',[a,raw]);
    }
    case 'field': return polynomialOperation('Subfield',args,resolve)!;
    case 'ring': return polynomialOperation('Subring',args,resolve)!;
    case 'module': return moduleOperation('Submodule',args,resolve)!;
    case 'algebra': return moduleOperation('Subalgebra',args,resolve)!;
    case 'space': return linearOperation('Subspace',args,resolve)!;
    default: return fail('不支持该子结构');
  }
}
function quotient(a:Value,b:Value,args:string[],resolve:Resolve):Value{
  if(a.kind==='field')return fail('子域不是理想, 不提供一般商域');
  if(!structures.includes(a.kind))return fail('请选择可取商的母结构');
  if(a.family==='abstract'||b.homKernel){
    if(!b.parent)return fail('请选择有明确母结构的子结构');
    exactSource(a,b.parent as Value);
    if(a.kind==='group'&&(b.kind!=='group'||!b.normal))return fail('抽象商群需要声明的正规子群');
    if(['ring','algebra'].includes(a.kind)&&(!b.twoSided||b.kind!=='ideal'&&!(a.kind==='algebra'&&b.kind==='algebra')))return fail('取商需要双侧理想');
    if(additive.includes(a.kind)&&a.kind!==b.kind)return fail('子结构类型与母结构不符');
    return {kind:a.kind,family:'abstract',kernel:b,...(a.base?{base:a.base}:{}),display:a.display+' / '+b.display,
      ...(isAbelianGroup(a)?{abelian:true}:{}),...(isCommutative(a)?{commutative:true}:{}),
      ...(a.size&&b.size&&Number(a.size)%Number(b.size)===0?{size:Number(a.size)/Number(b.size)}:{}),
      ...(b.zeroKernel&&dimension(a)!==undefined?{dimension:dimension(a)}:{}),
      detail:b.homKernel?'按同态核取商':'按已声明的子结构取商',declared:true};
  }
  if(a.kind==='group'&&b.kind==='group')
    return finiteOperation('QuotientGroup',args,resolve)??construct('QuotientGroup',[a,b]);
  if(a.kind==='ring'&&b.kind==='ideal'&&['residue','polynomial'].includes(String(a.family)))
    return polynomialOperation('QuotientRing',args,resolve)??construct('QuotientRing',[a,b]);
  if(a.kind==='module'&&b.kind==='module')return moduleOperation('QuotientModule',args,resolve)!;
  if(a.kind==='space'&&b.kind==='space')return linearOperation('QuotientSpace',args,resolve)!;
  if(a.kind==='algebra'&&a.family==='matrix'&&!a.parent&&b.kind==='algebra'&&b.parent&&Array.isArray(b.algebraBasis)){
    exactSource(a,b.parent as Value);
    // A nonzero entry of X yields all matrix units in the two-sided ideal
    // generated by X via E_ij X E_kl. Full matrix algebras are simple.
    const dimension=b.algebraBasis.length,display=a.display+' / '+b.display;
    if(dimension===0)return {kind:'algebra',family:'matrix',n:a.n,base:a.base,kernel:b,display,matrixQuotient:true};
    if(dimension===Number(a.n)**2)return {kind:'algebra',family:'abstract',dimension:0,size:1,base:a.base,kernel:b,display,detail:'零代数'};
    return fail('全矩阵代数的非零真子代数不是双侧理想');
  }
  return fail('取商需要相应的正规子群, 双侧理想, 子空间或子模');
}
// Use the same admissibility checks on the command and picker paths.
// Only small explicit group models enumerate cosets.
export function canQuotient(a:Value,b:Value){
  if(!a.objectId||!b.objectId)return false;
  if(b.parent&&(b.parent as Value).objectId!==a.objectId)return false;
  if(!b.parent&&!(a.family==='symmetric'&&b.family==='alternating'))return false;
  try{
    return !!quotient(a,b,['A','B'],name=>name==='A'?a:name==='B'?b:undefined);
  }catch{return false;}
}
function formal(a:Value,b:Value,construction:string,display:string,detail:string):Value{
  const key=construction==='TensorProduct'?'tensorFactors':construction==='Coproduct'&&!additive.includes(a.kind)?'summands':'factors';
  return {kind:a.kind,family:'abstract',display,detail,[key]:[a,b],...(a.base?{base:a.base}:{}),
    ...(a.kind==='algebra'?{tensorUnits:hasTensorUnits(a,b)}:{}),construction};
}
function freeModule(m:Value){
  return m.family==='module'&&!m.parent&&!m.kernel;
}
function matrixAlgebra(m:Value){
  return m.family==='matrix'&&!m.parent;
}
function dimension(v:Value){
  if(v.family==='space'||freeModule(v))return Number(v.n);
  if(matrixAlgebra(v))return Number(v.n)**2;
  if(Array.isArray(v.algebraBasis))return v.algebraBasis.length;
  if(Array.isArray(v.moduleBasis))return v.moduleBasis.length;
  return typeof v.dimension==='number'?v.dimension:undefined;
}
const symbols:Record<string,string>={ProductOf:' × ',Coproduct:' ∐ ',DirectSum:' ⊕ ',TensorProduct:' ⊗ '};
function combine(id:string,a:Value,b:Value,args:string[],resolve:Resolve):Value{
  const base=compatible(a,b,'构造');
  const display=a.display+(id==='Coproduct'&&additive.includes(a.kind)?symbols.DirectSum:symbols[id])+b.display;
  if(id==='DirectSum'&&!additive.includes(a.kind))return fail('直和只适用于同一基环或基域上的向量空间或模');
  if(id==='TensorProduct'){
    if(!base)return fail('张量积需要同一基环或基域上的向量空间, 模或代数');
    if(a.kind==='module'&&base.kind!=='field'&&!['residue','polynomial','polynomialQuotient'].includes(String(base.family)))
      return fail('模张量积要求已知交换基环, 或明确的左右模结构');
    const n=Number(a.n)*Number(b.n);
    if(a.family==='space'&&b.family==='space'&&n<=16)return {kind:'space',family:'space',n,base,display,tensorFactors:[a,b],detail:'按两组坐标基的字典序排列'};
    if(freeModule(a)&&freeModule(b)&&n<=16)return {kind:'module',family:'module',n,base,display,tensorFactors:[a,b],detail:'自由模的张量积基'};
    if(matrixAlgebra(a)&&matrixAlgebra(b)&&n<=8)
      return {kind:'algebra',family:'matrix',n,base,display,tensorFactors:[a,b],detail:'按矩阵单位的 Kronecker 积表示'};
    const x=dimension(a),y=dimension(b);
    const result=formal(a,b,id,display,'在 '+base.display+' 上的形式张量积');
    if(x!==undefined&&y!==undefined&&Number.isSafeInteger(x*y))result.dimension=x*y;
    return result;
  }
  if(additive.includes(a.kind)){
    // In these additive categories binary products and coproducts are
    // represented by the same biproduct, with both sets of canonical maps.
    const n=Number(a.n)+Number(b.n);
    if(a.family==='space'&&b.family==='space'&&n<=16)
      return {...linearOperation('DirectSum',args,resolve)!,display};
    if(freeModule(a)&&freeModule(b)&&n<=16)
      return {kind:'module',family:'module',n,base,factors:[a,b],display,signature:JSON.stringify([a.objectId,a.n,b.objectId,b.n])};
    const result=formal(a,b,id,display,'有限双积, 具有分量投影和嵌入');
    const x=dimension(a),y=dimension(b);
    if(x!==undefined&&y!==undefined&&Number.isSafeInteger(x+y))result.dimension=x+y;
    return result;
  }
  if(id==='Coproduct'){
    const category=args[2];
    if(category==='Ab'){
      const sum=combine('ProductOf',a,b,args.slice(0,2),resolve);
      return {...sum,display:a.display+' ⊕ '+b.display,abelian:true,detail:'Abel 群的有限直和'};
    }
    if(a.kind==='group')return formal(a,b,id,a.display+' ∗ '+b.display,'群自由积, 由两个典范嵌入确定');
    if(a.step||b.step||a.algebraBasis||b.algebraBasis)return fail('各因子未约定共有同一个乘法单位元, 无法构造自由积');
    if(category==='CAlg'){
      const tensor=combine('TensorProduct',a,b,args.slice(0,2),resolve);
      return {...tensor,commutative:true,summands:[a,b],detail:'交换代数在共同基域上的张量积'};
    }
    if(a.family==='residue'&&b.family==='residue'){
      // Unital maps from Z/m and Z/n to T exist precisely when both m
      // and n annihilate 1_T, equivalently gcd(m,n) annihilates 1_T.
      let x=Number(a.n),y=Number(b.n);
      while(y)[x,y]=[y,x%y];
      return {...construct('ResidueRing',[String(x)]),summands:[a,b],detail:'保幺环余积, 模数为两个模数的最大公因数'};
    }
    if(category==='CRing')return {...formal(a,b,id,a.display+' ⊗ℤ '+b.display,'交换环在整数环上的张量积'),commutative:true};
    return formal(a,b,id,a.display+' ∗ '+b.display,a.kind==='ring'?'保幺环自由积, 在整数环上合并单位元':'保幺结合代数自由积, 合并共同基域');
  }
  if(a.kind==='group'&&a.family!=='abstract'&&b.family!=='abstract'&&Number(a.size)*Number(b.size)<=64)
    return finiteOperation('DirectProduct',args,resolve)!;
  const result=formal(a,b,id,display,'逐分量运算的直积');
  if(a.kind==='ring'&&a.family==='residue'&&b.family==='residue'||matrixAlgebra(a)&&matrixAlgebra(b)){
    result.family='cartesian';
    result.signature=JSON.stringify([a.objectId,a.n,b.objectId,b.n]);
  }
  const count=Number(a.size)*Number(b.size);
  if(Number.isSafeInteger(count))result.size=count;
  const x=dimension(a),y=dimension(b);
  if(x!==undefined&&y!==undefined&&Number.isSafeInteger(x+y))result.dimension=x+y;
  return result;
}

function makePair(r:Value,parts:Value[]):Value{
  return {kind:'element',owner:r,parts,display:'('+parts.map(x=>x.display).join(', ')+')',detail:'属于 '+r.display};
}
function pairOperation(id:string,args:string[],a:Value,b?:Value):Value|undefined{
  const arity=(n:number)=>requireArgs(id,args,n);
  if(a.family==='cartesian'){
    if(definitions.includes(id)){
      if(args.length===1)return;
      arity(2);
      if(id!=='Element'&&id!==(a.kind==='ring'?'RingElement':'AlgebraElement'))return fail('成员类型与直积不符');
      const raw=sequence(args[1]);
      if(raw.length!==2)return fail('直积元素需要两个分量');
      return makePair(a,(a.factors as Value[]).map((factor,i)=>construct('Element',[factor,raw[i]])));
    }
    if(id==='IsField'&&a.kind==='algebra')return verdict(false,'两个非零矩阵代数的直积有零因子');
    if(id==='IsField'&&Number(a.size)>0&&(a.factors as Value[]).every(f=>Number(f.size)>1))
      return verdict(false,'两个非零环的直积有零因子');
    if(['Ideal','Subring','Subalgebra','FreeModule'].includes(id))return fail('尚不支持此直积上的构造');
  }
  if(id==='Apply'&&a.rule==='component'){
    arity(2);
    if(!owner(b)||b!.formal)return fail('需要直积元素');
    exactSource(a.source as Value,owner(b)!);
    return (b!.parts as Value[])[Number(a.component)];
  }
  if(id==='Apply'&&a.rule==='identity'&&(a.source as Value).family==='cartesian'){
    arity(2);
    if(!owner(b)||b!.formal)return fail('需要直积元素');
    exactSource(a.source as Value,owner(b)!);
    return makePair(a.source as Value,b!.parts as Value[]);
  }
  if(id==='Scale'&&String(owner(b)?.family)==='cartesian'){
    arity(2);
    if(a.formal||b!.formal||owner(b)!.kind!=='algebra')return fail('需要具体代数元素');
    return makePair(owner(b)!,(b!.parts as Value[]).map(v=>construct('Scale',[a,v])));
  }
  if(String(owner(a)?.family)!=='cartesian')return;
  if(id==='Inverse')return fail('请分别在直积因子中验证逆元');
  if(id!=='Add'&&id!=='Multiply')return;
  arity(2);
  if(!owner(b)||a.formal||b!.formal)return fail('需要同一结构中的具体元素');
  exactSource(owner(a)!,owner(b)!);
  const right=b!.parts as Value[];
  return makePair(owner(a)!,(a.parts as Value[]).map((x,i)=>construct(id,[x,right[i]])));
}

function canonical(id:string,a:Value,args:string[]):Value|undefined{
  if(id==='Inclusion'&&a.family==='abstract'&&a.parent){
    requireArgs(id,args,1);
    return {kind:'map',rule:'inclusion',source:a,target:a.parent,display:'ι ∶ '+a.display+' → '+(a.parent as Value).display};
  }
  if(id==='Projection'&&a.construction==='Quotient'&&(a.family==='abstract'||a.matrixQuotient)){
    requireArgs(id,args,1);
    const source=(a.kernel as Value).parent as Value;
    return {kind:'map',rule:'projection',source,target:a,display:'π ∶ '+source.display+' → '+a.display};
  }
  if(!['Projection','Injection','Coprojection'].includes(id)||!a.construction)return;
  const factors=(a.factors??a.summands) as Value[]|undefined;
  if(!factors)return;
  if(id==='Injection'&&a.kind!=='group'&&!additive.includes(a.kind))return fail('未指定从因子到积的保幺嵌入');
  if(id==='Projection'&&a.summands)return fail('余积没有指定到因子的投影');
  if(id==='Injection'&&a.summands&&a.kind!=='group')return fail('请使用 Coprojection, 余积的典范映射未必单射');
  if(id==='Coprojection'&&a.construction!=='Coproduct')return fail('请选择余积');
  requireArgs(id,args,2);
  const k=bounded(args[1],2)-1,factor=factors[k],out=id==='Projection';
  const source=out?a:factor,target=out?factor:a;
  const resolve=(key:string)=>key==='src'?source:target;
  if(a.coproductCategory==='Ab'&&a.family==='table'&&!out)return sumInjection(a,k);
  if(a.coproductCategory==='CAlg'&&id==='Coprojection')return tensorMap(a,args);
  if(a.family==='module'){
    const offset=k?Number(factors[0].n):0;
    const rows=range(Number(target.n)).map(i=>range(Number(source.n)).map(j=>Number(out?j===i+offset:i===j+offset)));
    return homOperation('Homomorphism',['src','dst',JSON.stringify(rows)],resolve);
  }
  if(a.family==='space'&&id==='Coprojection')return linearOperation('Injection',args,()=>a);
  if(a.family==='residue'&&a.summands)return homOperation('Homomorphism',['src','dst','1'],resolve);
  if(a.family==='cartesian'){
    if(!out)return fail('本直积未指定保幺嵌入');
    return {kind:'map',rule:'component',source,target,component:k,display:'π_'+(k+1)+' ∶ '+a.display+' → '+factor.display};
  }
  if(a.family==='abstract'){
    const symbol=out?'π':'ι';
    return {kind:'map',rule:'declared',source,target,component:k,display:symbol+'_'+(k+1)+' ∶ '+source.display+' → '+target.display,
      detail:'典范映射, 未给出可求值的坐标'};
  }
}

export function limitOperation(id:string,args:string[],resolve:Resolve):Value|undefined{
  const a=named(args[0],resolve);
  if(!a){
    if(operations.has(id)||id==='TensorMap')return fail('请选择已有的代数对象');
    return;
  }
  if(id==='TensorMap')return tensorMap(a,args);
  if(id==='Apply'&&a.rule==='bilinear')return applyTensorMap(a,args,resolve);
  if(id==='Substructure')return {...substructure(a,args,resolve),construction:id};
  const b=(operations.has(id)||['Apply','Scale','Add','Multiply','IsNormal'].includes(id))?named(args[1],resolve):undefined;
  if(operations.has(id)){
    const categoryOption=id==='Coproduct'&&args.length===3;
    if(!categoryOption)requireArgs(id,args,2);
    if(!b)return fail('请选择第二个代数对象');
    if(id==='TensorProduct'&&['element','tensor'].includes(a.kind))return;
    if(id==='Quotient')return {...quotient(a,b,args,resolve),construction:id};
    if(id==='Coproduct'){
      compatible(a,b,'余积');
      const category=coproductCategory(a,b,args[2]);
      const inputs=additive.includes(a.kind)?args.slice(0,2):[args[0],args[1],category];
      return {...combine(id,a,b,inputs,resolve),construction:id,coproductCategory:category};
    }
    const product=combine(id,a,b,args,resolve);
    if(id==='ProductOf'&&a.kind==='group'&&isAbelianGroup(a)&&isAbelianGroup(b))product.abelian=true;
    if(isCommutative(a)&&isCommutative(b))product.commutative=true;
    return {...product,construction:id};
  }
  if(id==='Order'&&a.construction&&a.size===undefined&&a.dimension!==undefined&&a.kind==='algebra'){
    requireArgs(id,args,1);
    const size=(a.base as Value)?.size,n=Number(a.dimension);
    if(!n)return integer(1);
    if(size&&Number.isSafeInteger(n)&&n<=1024)return integer(BigInt(Number(size))**BigInt(n));
    return fail('尚无可计算的有限基数');
  }
  if(id==='Order'&&a.construction&&a.size!==undefined){
    requireArgs(id,args,1);
    return integer(Number(a.size));
  }
  if(id==='Dimension'&&a.construction&&a.dimension!==undefined){
    requireArgs(id,args,1);
    return integer(Number(a.dimension));
  }
  if(id==='IsAbelian'&&a.family==='abstract'&&isAbelianGroup(a)){
    requireArgs(id,args,1);
    return {...verdict(null,'按 Abel 群的声明或构造条件使用交换性'),status:'conditional'};
  }
  if(id==='IsSurjective'&&a.rule==='component'){
    requireArgs(id,args,1);return verdict(true,'每个分量值均可用另一个因子的零元补全');
  }
  if(id==='Apply'&&a.rule==='projection'&&(a.target as Value).matrixQuotient){
    requireArgs(id,args,2);
    if(!owner(b)||b!.formal)return fail('需要具体代数元素');
    exactSource(a.source as Value,owner(b)!);
    return construct('Element',[a.target as Value,b!.display]);
  }
  if(id==='IsNormal'&&a.normal&&a.homKernel&&b){
    requireArgs(id,args,2);exactSource(a.parent as Value,b);
    return verdict(true,'群同态的核为正规子群');
  }
  if(id==='IsNormal'&&a.declared&&a.normal&&b){
    requireArgs(id,args,2);
    exactSource(a.parent as Value,b);
    return verdict(null,'正规性为声明条件, 尚未独立验证');
  }
  return canonical(id,a,args)??pairOperation(id,args,a,b);
}
