import {assembled,bounded,coefficient,construct,element,same,table,type Structure,type Element} from './structures.ts';
import {encode,reduce} from './matrices.ts';
import {one,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import {exactSource,fail,integer,literal,named,operations,owner,pick,range,requireArgs,sequence,text,tool,verdict,type Resolve} from './extendedCommon.ts';
import {product} from './extendedLinear.ts';
import type {AlgebraValue as Value} from './types.ts';

export const moduleTools=[
  tool('Submodule','生成子模','module','N',pick('自由模','module'),text('生成向量列表','[[2,0],[0,2]]')),
  tool('QuotientModule','商模','module','Q',pick('自由模','module'),pick('子模','module')),
  tool('Subalgebra','矩阵子代数','algebra','B',pick('矩阵代数','algebra'),text('张成矩阵列表','[[[1,0],[0,0]],[[0,0],[0,1]]]')),
  tool('MultilinearForm','多线性型','form','B',pick('向量空间','space'),text('元数','3'),text('字典序系数','[1,0,0,0,0,0,0,1]')),
  tool('TensorProduct','张量积','tensor','T',pick('左张量或向量','tensor','element'),pick('右张量或向量','tensor','element'))
];
function ambient(m:Structure){
  if(m.family!=='module'||m.parent||m.kernel||m.base?.family!=='residue'||m.base.step)return fail('请选择剩余类环上的自由模');
  const count=m.base.n**m.n;
  if(count>512)return fail('此模的元素数超过 512');
  return {count,n:m.base.n};
}
// Encode each residue coordinate as a digit. The generated additive subgroup
// is a submodule over Z/n. No division by a nonunit or rank assumption.
export function coordinates(m:Structure){
  const {n,count}=ambient(m);
  const decode=(i:number)=>range(m.n).map(j=>Math.floor(i/n**j)%n);
  const encode=(coords:number[])=>coords.reduceRight((k,x)=>k*n+x,0);
  const add=(a:number,b:number)=>{
    const y=decode(b);
    return encode(decode(a).map((x,j)=>(x+y[j])%n));
  };
  const code=(x:Element)=>encode(x.entries.map(z=>Number(z.real)));
  return {decode,code,add,count};
}
// Subobjects use ambient coordinates, not the parent's universal maps.
export function ambientCoordinates(m:Structure){
  const {kind,family,n,base}=m;
  return {kind,family,n,base};
}
function submodule(m:Structure,raw:string):Structure{
  const {add,code}=coordinates(m);
  const vectors=sequence(raw);
  if(vectors.length>32)return fail('子模至多 32 个生成向量');
  const gens=vectors.map(v=>code(construct('Element',[m,v]) as Element)),set=new Set([0]);
  for(const k of set)for(const g of gens)set.add(add(k,g));
  const codes=[...set].sort((i,j)=>i-j);
  return {...ambientCoordinates(m),size:codes.length,parent:m,codes,signature:JSON.stringify(codes),
    display:'⟨'+vectors.join(',')+'⟩',detail:'按 '+m.base!.display+' 的标量乘法封闭'};
}
function quotientModule(m:Structure,sub:Structure):Structure{
  const {add,count}=coordinates(m);
  if(!sub?.parent||!Array.isArray(sub.codes))return fail('请选择该模的子模');
  same(m,sub.parent);
  const reps:number[]=[];
  for(let i=0;i<count;i++){
    if(reps[i]!==undefined)continue;
    for(const j of sub.codes)reps[add(i,j)]=i;
  }
  return {...ambientCoordinates(m),size:count/sub.size!,kernel:sub,reps,signature:JSON.stringify(reps),display:m.display+' / '+sub.display};
}
function moduleMember(m:Structure,x:Element){
  const {code,decode}=coordinates((m.parent??m.kernel?.parent)!);
  const k=code(x);
  if(Array.isArray(m.codes)&&!m.codes.includes(k))return fail('向量不属于该子模');
  if(!Array.isArray(m.reps))return x;
  return element(m,JSON.stringify(decode(m.reps[k])));
}
function basisOf(rows:Scalar[][],m:Structure){
  const work=rows.map(r=>r.slice());
  const pivots=reduce(work,m.family==='matrix'?m.n*m.n:m.n,false,operations(m.base));
  return work.slice(0,pivots.length);
}
function inside(rows:Scalar[][],x:Scalar[],m:Structure){
  return basisOf([...rows,x],m).length===rows.length;
}
function algebra(m:Structure,raw:string):Structure{
  if(m.family!=='matrix'||m.parent)return fail('请选择全矩阵代数');
  const data=sequence(raw);
  if(!data.length||data.length>16)return fail('请选择 1 至 16 个张成矩阵');
  const base=m.base!,op=operations(base);
  const basis=basisOf(data.map(s=>{
    const rows=literal(base,s);
    if(rows.length!==m.n||rows[0].length!==m.n)return fail('矩阵形状与母代数不符');
    return rows.flat();
  }),m);
  if(basis.length>8)return fail('暂支持维数至多 8 的矩阵子代数');
  const matrices=basis.map(flat=>range(m.n).map(i=>flat.slice(i*m.n,(i+1)*m.n)));
  for(const a of matrices)for(const b of matrices){
    if(!inside(basis,product(a,b,op).flat(),m))return fail('所给线性张成不对乘法封闭');
  }
  const vectors=encode(basis);
  return {...ambientCoordinates(m),parent:m,algebraBasis:vectors,signature:JSON.stringify(vectors),
    display:'span{'+data.join(',')+'}',detail:'乘法封闭, 不要求包含母代数的单位元'};
}
function components(v:Value){
  if(v.kind==='tensor')return (v.factors??[v.left,v.right]) as Structure[];
  if(owner(v)?.family==='space'&&!v.formal)return [owner(v)!];
  return fail('请选择有坐标的向量或张量');
}
function tensor(factors:Structure[],entries:Scalar[]):Value{
  if(factors.length>8||entries.length>1024)return fail('至多 8 个张量因子, 1024 个分量');
  const coords=entries.map(scalarValue);
  return {kind:'tensor',factors,entries:coords,display:coords.length?table(coords,factors.at(-1)!.n):'[]',detail:factors.map(v=>v.display).join(' ⊗ ')};
}
const vector=(v:Value)=>(v.entries as Value[]).map(scalar);
function outer(x:Scalar[],y:Scalar[],base:Structure){
  if(x.length*y.length>1024)return fail('张量积超过 1024 个分量');
  const op=operations(base);
  return x.flatMap(a=>y.map(b=>op('*',a,b)));
}
function multilinear(v:Structure,k:number,raw:string):Value{
  if(v.family!=='space'||v.n**k>1024)return fail('请选择具体向量空间, 系数至多 1024 个');
  const data=sequence(raw);
  if(data.length!==v.n**k)return fail('需要 '+v.n**k+' 个系数, 末指标变化最快');
  const entries=data.map(c=>scalarValue(coefficient(v.base!,c)));
  return {kind:'form',space:v,arity:k,entries,display:'['+entries.map(x=>x.display).join(',')+']',detail:k+' 元线性型, 末指标变化最快'};
}
function memberOf(parent:Structure,b:Value){
  if(b.formal)return verdict(null,'形式元素没有给出坐标');
  if(parent.objectId===owner(b)!.objectId){
    same(parent,owner(b)!);
    return verdict(true,'直接成员');
  }
  if(!parent.parent)return verdict(null,'缺少共同的母结构');
  same(parent.parent,owner(b)!);
  if(parent.codes){
    const code=coordinates(parent.parent).code(b as Element);
    return verdict((parent.codes as number[]).includes(code),'检查生成子模的所有元素');
  }
  const basis=((parent.basis??parent.algebraBasis??parent.moduleBasis) as Value[][]).map(r=>r.map(scalar));
  return verdict(inside(basis,vector(b),parent.parent),'加入该向量后张成空间维数是否不变');
}
export function moduleOperation(id:string,args:string[],resolve:Resolve):Value|undefined{
  const a=named(args[0],resolve) as Structure|undefined;
  if(!a)return;
  const arity=(n:number)=>requireArgs(id,args,n);
  if(id==='Submodule'){arity(2);return submodule(a,args[1]);}
  if(id==='Subalgebra'){arity(2);return algebra(a,args[1]);}
  if(id==='MultilinearForm'){arity(3);return multilinear(a,bounded(args[1],8,2),args[2]);}
  if(id==='EvaluateForm'&&a.arity){
    arity(Number(a.arity)+1);
    const v=a.space as Structure,op=operations(v.base);
    let values=[one];
    for(const arg of args.slice(1)){
      const x=named(arg,resolve);
      if(!owner(x)||x!.formal)return fail('需要具体向量');
      same(v,owner(x)!);
      values=outer(values,vector(x!),v.base!);
    }
    return assembled(v.base!,[vector(a).reduce((s,c,j)=>op('+',s,op('*',c,values[j])),zero)]);
  }
  if(a.moduleBasis&&id==='Dimension'){arity(1);return integer((a.moduleBasis as Value[][]).length);}
  if(a.moduleBasis&&id==='Order'){
    arity(1);
    if(!a.base?.size)return fail('仅支持有限模');
    return integer(BigInt(a.base.size)**BigInt((a.moduleBasis as Value[][]).length));
  }
  if((a.codes||a.reps)&&id==='Dimension')return fail('此模未验证自由性, 不给出秩');
  if(a.algebraBasis){
    const dimension=(a.algebraBasis as Value[][]).length;
    if(id==='Dimension'){arity(1);return integer(dimension);}
    if(id==='Order'){
      arity(1);
      if(!dimension)return integer(1);
      if(!a.base?.size)return fail('仅支持有限代数的基数');
      return integer(BigInt(a.base.size)**BigInt(dimension));
    }
    if(id==='IsField')return verdict(null,'尚未逐项验证子代数中的可逆性');
  }
  if(a.reps&&id==='Projection'){
    arity(1);
    const source=a.kernel!.parent!;
    return {kind:'map',rule:'projection',source,target:a,display:'π ∶ '+source.display+' → '+a.display};
  }
  if((a.codes||a.reps||a.algebraBasis||a.moduleBasis)&&['ModuleElement','AlgebraElement','Element'].includes(id)&&args.length===2){
    if(id!=='Element'&&id!==(a.kind==='algebra'?'AlgebraElement':'ModuleElement'))return fail('成员类型不符');
    const x=construct('Element',[a,args[1]]) as Element;
    if(!a.algebraBasis&&!a.moduleBasis)return moduleMember(a,x);
    if(!inside(((a.algebraBasis??a.moduleBasis) as Value[][]).map(r=>r.map(scalar)),vector(x),a))return fail(a.algebraBasis?'矩阵不在指定子代数中':'向量不在指定子模中');
    return x;
  }
  const b=named(args[1],resolve);
  if(id==='QuotientModule'){arity(2);return quotientModule(a,b as Structure);}
  if(!b)return;
  if(id==='Contains'&&owner(b)&&(a.basis||a.codes||a.algebraBasis||a.moduleBasis)){
    arity(2);
    return memberOf(a,b);
  }
  if(id==='Apply'&&a.rule==='projection'&&(a.target as Value).reps){
    arity(2);
    if(!owner(b)||b.formal)return fail('请选择模元素');
    exactSource(a.source as Value,owner(b)!);
    const target=a.target as Structure;
    return moduleMember(target,assembled(target,vector(b)));
  }
  if((id==='Add'&&owner(a)?.reps)||(id==='Scale'&&owner(b)?.reps)){
    arity(2);
    const result=construct(id,[a,b]) as Element;
    return moduleMember(result.owner,result);
  }
  if(id==='TensorProduct'){
    arity(2);
    const factors=[...components(a),...components(b)],base=factors[0].base!;
    for(const v of factors)same(base,v.base!);
    return tensor(factors,outer(vector(a),vector(b),base));
  }
  if(id==='Add'&&a.kind==='tensor'&&b.kind==='tensor'){
    arity(2);
    const x=components(a),y=components(b);
    if(x.length!==y.length)return fail('张量阶数不相同');
    x.forEach((v,i)=>same(v,y[i]));
    const right=vector(b),op=operations(x[0].base);
    return tensor(x,vector(a).map((v,i)=>op('+',v,right[i])));
  }
  if(id==='Scale'&&owner(a)&&b.kind==='tensor'){
    arity(2);
    const factors=components(b),base=factors[0].base!;
    same(base,owner(a)!);
    if(a.formal)return fail('请选择具体标量');
    const c=vector(a)[0],op=operations(base);
    return tensor(factors,vector(b).map(v=>op('*',v,c)));
  }
}
