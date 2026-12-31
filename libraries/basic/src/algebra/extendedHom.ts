import {arithmetic,assembled,construct,element,same,type Structure} from './structures.ts';
import {encode,kernel,matrix,reduce} from './matrices.ts';
import {isZero,one,scalar,zero,type Scalar} from './scalar.ts';
import {exactSource,fail,integer,literal,named,operations,owner,pick,range,requireArgs,tool,verdict,type Resolve} from './extendedCommon.ts';
import {byGenerators} from './extendedGroups.ts';
import {inverse,linearMap,product,transpose} from './extendedLinear.ts';
import {ambientCoordinates,coordinates} from './extendedModules.ts';
import type {AlgebraValue as Value} from './types.ts';

const categories=['group','ring','field','module','space','algebra'];
const ends=[pick('定义域',...categories),pick('陪域',...categories)];
export const homTools=[
  tool('Homomorphism','同态','map','φ',...ends),
  tool('Hom','Hom 空间','homSpace','H',...ends)
];
type Hom=Value&{source:Structure;target:Structure;entries:Value[][]};
type Rows=Scalar[][];
function space(source?:Structure,target?:Structure):Value{
  // Ideals are stored separately. Their inclusion is multiplicative but does
  // not require the ideal to contain the unit of the ambient ring/algebra.
  if(source?.kind==='ideal'&&source.parent&&target&&['ring','algebra'].includes(target.kind)){
    same(source.parent,target);
    return {kind:'homSpace',criterion:target.kind,source,target,detail:'不要求保持乘法单位元',
      display:'Hom('+source.display+','+target.display+')'};
  }
  if(!source||!target||source.kind!==target.kind||!categories.includes(source.kind))return fail('同态的两端须为同类型的结构');
  if(['module','space','algebra'].includes(source.kind)){
    if(!source.base||!target.base)return fail('需要明确的共同基环或基域');
    same(source.base,target.base);
  }
  const dimensions:Partial<Value>={};
  if(source.family==='space'&&target.family==='space'){
    dimensions.dimension=source.n*target.n;
    dimensions.base=source.base;
    dimensions.detail='维数 '+dimensions.dimension;
  }
  if(source.family==='module'&&target.family==='module'&&!source.parent&&!source.kernel&&!target.parent&&!target.kernel){
    dimensions.rank=source.n*target.n;
    dimensions.base=source.base;
    dimensions.detail='自由模的秩 '+dimensions.rank;
  }
  return {kind:'homSpace',criterion:source.kind,source,target,...dimensions,display:'Hom('+source.display+','+target.display+')'};
}
export function markHom(f:Value,homSpace?:Value):Value{
  const s=f.source as Value;
  const criterion=s.kind==='ideal'?(f.target as Value).kind:s.kind;
  return {...f,...(homSpace?{homSpace}:{}),homomorphism:true,criterion};
}
function isHom(f:Value){
  return f.kind==='map'&&(f.homomorphism||['linear','homomorphism','identity','projection','inclusion','embedding'].includes(String(f.rule)));
}
const coordinate=(v:Value)=>(v.entries as Value[]).map(scalar);
const entries=(f:Hom)=>f.entries.map(row=>row.map(scalar));
export function coordinateMap(source:Structure,target:Structure,rows:Rows){
  return {kind:'map',rule:'coordinates',source,target,entries:encode(rows),display:'φ ∶ '+source.display+' → '+target.display,
    detail:matrix(rows).display};
}
function mapMatrix(s:Structure,t:Structure,raw:string){
  const algebraMap=s.kind==='algebra';
  const family=algebraMap?'matrix':'module';
  if(s.family!==family||t.family!==family||s.parent||t.parent||s.kernel||t.kernel)
    return fail('坐标规则需要自由模或全矩阵代数');
  const base=s.base!,rows=literal(base,raw);
  const m=algebraMap?t.n**2:t.n,n=algebraMap?s.n**2:s.n;
  if(rows.length!==m||rows[0].length!==n)return fail('矩阵列数须为源的坐标数, 行数须为目标的坐标数');
  if(algebraMap){
    // Test all E_ij E_kl = delta_jk E_il. Bilinearity extends the
    // certificate to arbitrary matrices in the given bases.
    const op=operations(base),columns=transpose(rows);
    const asMatrix=(v:Scalar[])=>range(t.n).map(i=>v.slice(i*t.n,(i+1)*t.n));
    const units=columns.map(asMatrix);
    rows.forEach((row,k)=>{
      const image=range(s.n).reduce((sum,i)=>op('+',sum,row[i*s.n+i]),zero);
      if(!isZero(op('-',image,k%(t.n+1)===0?one:zero)))return fail('代数同态须保持乘法单位元');
    });
    for(const [i,u] of units.entries())for(const [j,v] of units.entries()){
      const expected=i%s.n===Math.floor(j/s.n)?columns[Math.floor(i/s.n)*s.n+j%s.n]:undefined;
      if(product(u,v,op).flat().some((z,k)=>!isZero(op('-',z,expected?.[k]??zero))))
        return fail('不保持乘法, 见矩阵单位 '+(i+1)+' 和 '+(j+1));
    }
  }
  return coordinateMap(s,t,rows);
}
function characteristic(s:Structure):number|undefined{
  if(s.family==='prime'||s.family==='residue'&&!s.step)return s.n;
  if(['Q','R','C'].includes(s.family))return 0;
  if(['polynomial','polynomialQuotient','extension'].includes(s.family)&&s.base)return s.n===0?1:characteristic(s.base);
}
function scalarHom(source:Structure,target:Structure,oneImage:string){
  if(oneImage!=='1')return fail('仅支持保幺同态, 单位元的像须为 1');
  // A unit alone does not choose an embedding of R or C into C.
  if(source.family==='C'||source.family==='R'&&target.family!=='R')
    return fail('单位元的像不能唯一确定此嵌入, 请显式指定恒等映射或系数域嵌入');
  if(source.kind==='field'&&String(target.family)==='extension'){
    exactSource(source,target.base!);
    return {kind:'map',rule:'embedding',source,target,display:'φ ∶ '+source.display+' → '+target.display};
  }
  if(source.family==='residue'&&target.family==='residue'&&!source.step&&!target.step){
    if(source.n%target.n!==0)return fail('目标环的特征须整除源环的特征');
  }else if(source.family==='prime'&&target.family==='prime'){
    if(source.n!==target.n)return fail('两个素域的特征须一致');
  }else{
    const fields=['Q','R','C'];
    if(fields.indexOf(source.family)<0||fields.indexOf(source.family)>fields.indexOf(target.family))
      return fail('暂不支持此特征或系数域间的同态规则');
  }
  return {kind:'map',rule:'unital',source,target,display:'φ ∶ '+source.display+' → '+target.display};
}
function scalarResult(f:Hom,id:string,b?:Value):Value{
  const {source:s,target:t}=f;
  const onto=s.family==='residue'||s.family===t.family;
  const injective=s.family!=='residue'||s.n===t.n;
  switch(id){
    case 'Apply':
      if(!owner(b)||b!.formal)return fail('需要具体元素');
      same(s,owner(b)!);
      return s.family==='residue'?element(t,b!.display):assembled(t,coordinate(b!));
    case 'IsInjective': return verdict(injective,'检验保幺映射的核');
    case 'IsSurjective': return verdict(onto,'检验标准包含或剩余类投影的像');
    case 'IsIsomorphism': return verdict(injective&&onto,'检验保幺映射是否双射');
    case 'Inverse':
      if(!injective||!onto)return fail('该同态不可逆');
      return scalarHom(t,s,'1');
    case 'Image': {
      if(onto)return t;
      const {objectId,...subset}=s;
      return {...subset,parent:t,provenanceId:objectId};
    }
    case 'Kernel':
      if(s.family==='residue')return construct('Ideal',[s,String(t.n)]);
      return {kind:'ideal',parent:s,zeroIdeal:true,family:'zeroIdeal',size:1,display:'(0)'};
    case 'Compose': {
      if(b?.rule!=='unital')return fail('需要可复合的保幺映射');
      same(b.target as Structure,s);
      return scalarHom(b.source as Structure,t,'1');
    }
    default:return fail('不支持此环同态操作');
  }
}
function multiplication(base:Structure,a:Rows,b:Rows):Rows{
  if(base.family!=='residue')return product(a,b,operations(base));
  return a.map(row=>transpose(b).map(col=>row.reduce((sum,x,k)=>arithmetic(base,'+',sum,arithmetic(base,'*',x,col[k])),zero)));
}
function moduleResult(f:Hom,id:string,rows:Rows){
  const {source:s,target:t}=f,base=s.base!;
  const src=coordinates(s),dst=coordinates(t),preimages=new Map<number,number>(),zeros:number[]=[];
  const image=(i:number)=>multiplication(base,rows,src.decode(i).map(k=>[scalar({kind:'integer',display:String(k)})])).flat();
  for(let i=0;i<src.count;i++){
    const y=dst.code(assembled(t,image(i)));
    if(y===0)zeros.push(i);
    preimages.set(y,i);
  }
  const injective=zeros.length===1,surjective=preimages.size===dst.count;
  if(id==='IsInjective'||id==='IsSurjective'||id==='IsIsomorphism')return verdict(id==='IsInjective'?injective:id==='IsSurjective'?surjective:injective&&surjective,'逐项核验有限模中的核与像');
  if(id==='Inverse'){
    if(!injective||!surjective)return fail('模同态非双射');
    const cols=range(t.n).map(i=>src.decode(preimages.get(base.n**i)!).map(k=>scalar({kind:'integer',display:String(k)})));
    return coordinateMap(t,s,transpose(cols));
  }
  if(id==='Kernel'||id==='Image'){
    const srcKernel=id==='Kernel',ambient=srcKernel?s:t,c=srcKernel?src:dst;
    const ids=srcKernel?zeros:[...preimages.keys()];
    return {...ambientCoordinates(ambient),parent:ambient,codes:ids,size:ids.length,signature:JSON.stringify(ids),
      display:ids.length<=16?'{'+ids.map(i=>JSON.stringify(c.decode(i))).join(',')+'}':srcKernel?'ker φ':'im φ'};
  }
  return fail('一般环上的模不支持按域消元计算线性秩');
}
function coordinateResult(f:Hom,id:string,b?:Value):Value{
  const {source:s,target:t}=f,base=s.base!,rows=entries(f),op=operations(base);
  if(id==='Apply'){
    if(!owner(b)||b!.formal)return fail('需要具体元素');
    same(s,owner(b)!);
    return assembled(t,multiplication(base,rows,coordinate(b!).map(x=>[x])).flat());
  }
  if(id==='Compose'){
    if(b?.rule!=='coordinates')return fail('请选择同类坐标映射');
    same(s,b.target as Structure);
    return coordinateMap(b.source as Structure,t,multiplication(base,rows,entries(b as Hom)));
  }
  if(base.family==='residue')return moduleResult(f,id,rows);
  const work=rows.map(r=>r.slice()),pivots=reduce(work,rows[0].length,false,op);
  const injective=pivots.length===rows[0].length,surjective=pivots.length===rows.length;
  if(id==='Rank')return integer(pivots.length);
  if(id==='IsInjective'||id==='IsSurjective'||id==='IsIsomorphism')
    return verdict(id==='IsInjective'?injective:id==='IsSurjective'?surjective:injective&&surjective,'由线性秩 '+pivots.length+' 判定');
  if(id==='Inverse')return coordinateMap(t,s,inverse(rows,op));
  const parent=id==='Kernel'?s:t;
  const basis=id==='Kernel'?(kernel(work,pivots,rows[0].length,op).basis as Value[][]):
    encode(pivots.map(j=>rows.map(row=>row[j])));
  const key=s.kind==='algebra'?'algebraBasis':'moduleBasis';
  return {...ambientCoordinates(parent),parent,[key]:basis,signature:JSON.stringify(basis),display:id==='Kernel'?'ker φ':'im φ',
    detail:'维数 '+basis.length+(basis.length?' , 基 '+basis.map(v=>'('+v.map(x=>x.display).join(',')+')').join(','):'')};
}
export function homOperation(id:string,args:string[],resolve:Resolve):Value|undefined{
  const a=named(args[0],resolve),b=named(args[1],resolve);
  if(a?.zeroIdeal){
    if((id==='Element'||id==='IdealElement')&&args.length===2){
      const x=element((a.parent as Structure),args[1]);
      if(!isZero(coordinate(x)[0]))return fail('零理想只包含零元');
      return assembled(a as Structure,[zero]);
    }
    if(id==='Contains'&&owner(b)){
      requireArgs(id,args,2);
      if(b!.formal)return verdict(null,'形式元素没有给定取值');
      if(owner(b)!.objectId!==a.objectId)exactSource(a.parent as Value,owner(b)!);
      return verdict(isZero(coordinate(b!)[0]),'按系数域检验零元');
    }
  }
  if(id==='IsIsomorphism'&&a?.kind==='map'&&a.rule==='declared'){
    requireArgs(id,args,1);
    return verdict(null,'尚未指定同态规则');
  }
  if(id==='Hom'){
    if(args.length===1&&a&&isHom(a))return (a.homSpace as Value)??space(a.source as Structure,a.target as Structure);
    if(args.length!==2)return fail('请指定同态, 或者定义域与陪域');
    return space(a as Structure,b as Structure);
  }
  if(id==='Homomorphism'||id==='Element'&&a?.kind==='homSpace'){
    const h=a?.kind==='homSpace'?a:undefined;
    const {source,target}=(h??space(a as Structure,b as Structure)) as Hom;
    const rules=args.slice(h?1:2);
    if(source.kind==='field'||source.kind==='ring'){
      const m=characteristic(source),n=characteristic(target);
      // A unital map out of a field into another field is injective.
      if(source.kind==='field'&&target.kind==='field'&&m!==undefined&&n!==undefined&&m!==n)
        return fail('域同态要求源域与目标域的特征相同');
      if(m!==undefined&&n!==undefined&&m!==0&&(n===0||m%n!==0))return fail('保幺映射要求目标特征整除源特征');
    }
    if(!rules.length)return markHom({kind:'map',rule:'declared',source,target,display:'φ ∶ '+source.display+' → '+target.display},h);
    requireArgs(id,rules,source.kind==='group'?2:1);
    if(String(source.family)==='abstract'||String(target.family)==='abstract')return fail('声明的结构没有验证规则所需的数据');
    const f=source.kind==='group'?byGenerators(source,target,rules[0],rules[1]):
      source.kind==='space'?linearMap(source,target,literal(source.base!,rules[0])):
      source.kind==='module'||source.kind==='algebra'?mapMatrix(source,target,rules[0]):
      scalarHom(source,target,rules[0]);
    return markHom(f,h);
  }
  if(a?.kind==='homSpace'){
    if(id==='Dimension'){
      requireArgs(id,args,1);
      if(a.dimension===undefined&&a.rank===undefined)return fail('未给出具有可计算维数的 Hom 空间');
      return integer(Number(a.dimension??a.rank));
    }
    if(id==='Contains'&&b){
      requireArgs(id,args,2);
      if(!isHom(b))return verdict(null,'未确认此映射为同态');
      const matched=(a.source as Value).objectId===(b.source as Value).objectId&&(a.target as Value).objectId===(b.target as Value).objectId;
      if(matched){exactSource(a.source as Value,b.source as Value);exactSource(a.target as Value,b.target as Value);}
      return verdict(matched,'按同态类型及定义域和陪域的来源核验');
    }
  }
  if(a?.kind==='map'&&(a.rule==='unital'||a.rule==='coordinates')&&['Compose','Inverse','Apply','Kernel','Image','Rank','IsInjective','IsSurjective','IsIsomorphism'].includes(id)){
    requireArgs(id,args,id==='Apply'||id==='Compose'?2:1);
    return (a.rule==='coordinates'?coordinateResult:scalarResult)(a as Hom,id,b);
  }
}
