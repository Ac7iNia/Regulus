import {assembled,bounded,construct,same,type Structure,type Element} from './structures.ts';
import {binary,largeBinary,isZero,one,scalar,scalarValue,zero,type Scalar} from './scalar.ts';
import {sparseOperation} from './sparseMatrix.ts';
import {selectedMatrixOperation} from './worksheetKernel.ts';
import {workLimit,checkShape,encode,kernel,matrix,matrixBudget,readMatrix,reduce,type Arithmetic} from './matrices.ts';
import {integerPair,smallProduct} from './matrixShortcuts.ts';
import {integerProduct,InconsistentSystem} from './matrixInteger.ts';
import {inlineMatrix,isMatrix} from './expressions.ts';
import {fail,field,integer,literal,named,operations,owner,pick,range,requireArgs,text,tool,verdict,type Resolve} from './extendedCommon.ts';
import type {AlgebraValue as Value} from './types.ts';

const space=pick('向量空间','space'),columns=text('列向量矩阵','[[1,0],[0,1]]');
export const linearTools=[
  tool('FieldMatrix','指定基域的矩阵','fieldMatrix','M',pick('域','field'),text('矩阵','[[1,2],[0,1]]')),
  tool('LinearMap','线性映射','map','f',pick('定义域','space'),pick('陪域','space'),text('映射矩阵','[[1,0],[0,1]]')),
  tool('Subspace','列张成的子空间','space','U',space,columns),
  tool('Basis','有序基','basis','B',space,columns),
  tool('ChangeBasis','换基矩阵','fieldMatrix','P',pick('原基','basis'),pick('新基','basis')),
  tool('DirectSum','向量空间直和','space','D',pick('第一空间','space'),pick('第二空间','space')),
  tool('QuotientSpace','商空间','space','Q',space,pick('子空间','space')),
  tool('Injection','直和嵌入','map','j',pick('直和','space'),text('分量序号','1')),
  tool('Compose','映射复合','map','h',pick('外层映射','map'),pick('内层映射','map')),
  tool('Image','像','image','I',pick('映射或矩阵','map','matrix','fieldMatrix','element'))
];

type Rows=Scalar[][];
type Block={rows:Rows;base?:Structure;algebra?:Structure;extended?:boolean};
const identity=(n:number)=>range(n).map(i=>range(n).map(j=>i===j?one:zero));
export const transpose=(rows:Rows)=>rows[0].map((_,j)=>rows.map(r=>r[j]));
export function product(a:Rows,b:Rows,op:Arithmetic):Rows{
  if(!b.length||a[0].length!==b.length)return fail('左矩阵的列数须等于右矩阵的行数');
  checkShape(a.length,b[0].length);
  if(op===binary||op===largeBinary)return smallProduct(a,b)??integerProduct(a,b,workLimit(a.length,b.length,b[0].length));
  const columns=b.map(row=>row.flatMap((v,j)=>isZero(v)?[]:[j]));
  return a.map(row=>{
    const result=Array<Scalar>(b[0].length).fill(zero);
    row.forEach((x,k)=>{
      if(!isZero(x))for(const j of columns[k])result[j]=op('+',result[j],op('*',x,b[k][j]));
    });
    return result;
  });
}
function block(value:Value):Block{
  const algebra=owner(value);
  if(value.formal)return fail('形式矩阵没有指定坐标');
  if(algebra?.family==='matrix'){
    const flat=(value.entries as Value[]).map(scalar);
    return {base:field(algebra.base),algebra,rows:range(algebra.n).map(i=>flat.slice(i*algebra.n,(i+1)*algebra.n))};
  }
  if(value.kind==='fieldMatrix')return {base:field(value.base as Value),rows:readMatrix({...value,kind:'matrix'})};
  return {rows:readMatrix(value)};
}
function output(rows:Rows,{base,algebra,extended}:Partial<Block>):Value{
  if(algebra){
    if(algebra.algebraBasis){
      const basis=(algebra.algebraBasis as Value[][]).map(row=>row.map(scalar));
      if(reduce([...basis,rows.flat()],algebra.n**2,true,operations(base)).length!==basis.length)
        return fail('运算结果超出了当前子代数, 请先将元素嵌入母代数后再计算');
    }
    return assembled(algebra,rows.flat());
  }
  const result=matrix(rows,extended);
  return base?{...result,kind:'fieldMatrix',base,detail:'基域 '+base.display}:result;
}
function aligned(a:Block,b:Block){
  if(!!a.algebra!==!!b.algebra||!!a.base!==!!b.base)return fail('矩阵类型或基域不同, 请指定相同的结构');
  if(a.algebra)same(a.algebra,b.algebra!);
  if(a.base)same(a.base,b.base!);
}
function span(rows:Rows,pivots:number[],base?:Structure,extended=false):Value{
  const basis=encode(pivots.map(j=>rows.map(row=>row[j])),extended);
  return {kind:'image',dimension:basis.length,basis,...(base?{base}:{}),
    display:basis.length?'span{'+basis.map(v=>'('+v.map(x=>x.display).join(',')+')').join(',')+'}':'{0}'};
}
function solve(a:Rows,b:Rows,op:Arithmetic,source:Partial<Block>,invert=false):Value{
  if(a.length!==b.length)return fail('系数矩阵和右端行数须相同');
  const n=a[0].length;
  checkShape(n,b[0].length);
  const rows=a.map((r,i)=>[...r,...b[i]]);
  let pivots:number[];
  try{pivots=reduce(rows,n,false,op);}
  catch(error){
    if(!invert&&error instanceof InconsistentSystem)return {kind:'linearSolution',status:'inconsistent',display:'无解'};
    throw error;
  }
  if(invert&&pivots.length!==n)return fail('矩阵奇异, 不可逆');
  for(const row of rows.slice(pivots.length)){
    if(row.slice(n).some(x=>!isZero(x)))return {kind:'linearSolution',status:'inconsistent',display:'无解'};
  }
  const x=range(n).map(()=>Array<Scalar>(b[0].length).fill(zero));
  pivots.forEach((j,i)=>x[j]=rows[i].slice(n));
  const particular=output(x,source);
  if(pivots.length===n)return particular;
  const nullspace=kernel(rows,pivots,n,op);
  if(source.base)nullspace.base=source.base;
  return {kind:'linearSolution',status:'affine',particular,nullspace,display:'特解 '+particular.display+', 各列可加 '+nullspace.display};
}
export function inverse(rows:Rows,op:Arithmetic){
  if(rows.length!==rows[0].length)return fail('逆矩阵需要方阵');
  return readMatrix(solve(rows,identity(rows.length),op,{},true));
}
const matrixOps=new Set(['Add','Multiply','Solve','Rank','Transpose','Inverse','Kernel','Image','Det','Determinant']);
function matrixCase(id:string,a:Value,b:Value|undefined):Value{
  const source=block(a),{rows,base}=source;
  source.extended=!base&&(a.matrixMode==='extended'||b?.matrixMode==='extended');
  const op=base?.family==='prime'?operations(base,matrixBudget):source.extended?largeBinary:binary;
  const n=rows[0].length;
  if(b){
    const rhs=block(b);
    aligned(source,rhs);
    if(id==='Solve')return solve(rows,rhs.rows,op,source);
    if(id==='Multiply')return output(product(rows,rhs.rows,op),source);
    if(rows.length!==rhs.rows.length||n!==rhs.rows[0].length)return fail('矩阵相加需要相同形状');
    return output(rows.map((r,i)=>r.map((x,j)=>op('+',x,rhs.rows[i][j]))),source);
  }
  if(id==='Transpose')return output(transpose(rows),source);
  if(id==='Inverse'){
    if(rows.length!==n)return fail('逆矩阵需要方阵');
    return solve(rows,identity(n),op,source,true);
  }
  const determinant=id==='Det'||id==='Determinant';
  if(determinant&&n!==rows.length)return fail('行列式需要方阵');
  const det={value:one},work=rows.map(r=>r.slice());
  const pivots=reduce(work,n,id!=='Kernel',op,determinant?det:undefined);
  if(id==='Rank')return integer(pivots.length);
  if(id==='Image')return span(rows,pivots,base,source.extended);
  if(id==='Kernel')return {...kernel(work,pivots,n,op),...(base?{base}:{})};
  const value=pivots.length===n?det.value:zero;
  return base?assembled(base,[value]):scalarValue(value);
}

type Linear=Value&{source:Structure;target:Structure;entries:Value[][]};
function concrete(a?:Value):Structure{
  if(a?.kind!=='space'||a.family!=='space')return fail('请选择有限维向量空间');
  field(a.base as Value);
  return a as Structure;
}
function coordinateMatrix(base:Structure,text:string,resolve:Resolve){
  const ref=named(text,resolve);
  if(!ref)return literal(base,text);
  const m=block(ref);
  if(!m.base||m.algebra)return fail('请直接输入矩阵或选择已指定基域的矩阵');
  same(base,m.base);
  return m.rows;
}
export function linearMap(source:Structure,target:Structure,rows:Rows,label='L'):Linear{
  same(source.base!,target.base!);
  if(rows.length!==target.n||rows.some(row=>row.length!==source.n))return fail('矩阵行数须为陪域维数, 列数须为定义域维数');
  return {kind:'map',rule:'linear',source,target,entries:encode(rows),display:label+' ∶ '+source.display+' → '+target.display,
    detail:rows.length&&source.n?matrix(rows).display:'零映射'};
}
function subspace(parent:Structure,columns:Rows):Structure{
  const n=columns.length;
  const basis=encode(columns);
  return {kind:'space',family:'space',parent,n,base:parent.base,basis,signature:JSON.stringify(basis),
    display:n?'span{'+basis.map(v=>'('+v.map(x=>x.display).join(',')+')').join(',')+'}':'{0}'};
}
function directSum(left:Structure,right:Structure):Structure{
  same(left.base!,right.base!);
  const n=left.n+right.n;
  if(n>16)return fail('直和维数至多 16');
  return {kind:'space',family:'space',base:left.base,n,factors:[left,right],display:left.display+' ⊕ '+right.display,
    signature:JSON.stringify([left.objectId,left.n,right.objectId,right.n])};
}
function quotientSpace(parent:Structure,sub:Structure):Structure{
  if(!sub.parent||!sub.basis)return fail('须指定子空间');
  same(parent,sub.parent);
  // Eliminate the pivot coordinates using the subspace basis. The remaining
  // coordinates form a canonical representative for each coset in this basis.
  const rows=(sub.basis as Value[][]).map(row=>row.map(scalar));
  const op=operations(parent.base),pivots=reduce(rows,parent.n,false,op);
  const proj=identity(parent.n).map((r,i)=>{
    pivots.forEach((j,k)=>r[j]=op('-',zero,rows[k][i]));
    return r;
  }).filter((_,i)=>!pivots.includes(i));
  return {kind:'space',family:'space',n:proj.length,base:parent.base,kernel:sub,quotient:encode(proj),display:parent.display+' / '+sub.display};
}
function linearPart(f:Linear,id:string,b:Value|undefined):Value{
  const {source:s,target:t}=f,op=operations(s.base);
  const rows=f.entries.map(row=>row.map(scalar));
  const work=rows.map(row=>row.slice());
  const pivots=reduce(work,s.n,false,op);
  switch(id){
    case 'Rank': return integer(pivots.length);
    case 'IsInjective': return verdict(pivots.length===s.n,'秩 '+pivots.length+', 定义域维数 '+s.n);
    case 'IsSurjective': return verdict(pivots.length===t.n,'秩 '+pivots.length+', 陪域维数 '+t.n);
    case 'IsIsomorphism': return verdict(pivots.length===s.n&&s.n===t.n,'检验秩与两空间的维数');
    case 'Kernel': {
      if(f.quotientMap)return t.kernel!;
      const vectors=kernel(work,pivots,s.n,op).basis as Value[][];
      return subspace(s,vectors.map(row=>row.map(scalar)));
    }
    case 'Image': return subspace(t,pivots.map(j=>rows.map(r=>r[j])));
    case 'Inverse':
      if(s.n!==t.n||pivots.length!==s.n)return fail('线性映射非同构, 没有逆映射');
      return linearMap(t,s,s.n?inverse(rows,op):[],'L⁻¹');
    case 'Apply': {
      if(!owner(b)||b!.formal)return fail('线性映射需要具体向量');
      same(s,owner(b)!);
      const x=(b as Element).entries.map(scalar);
      return assembled(t,rows.map(row=>row.reduce((sum,a,i)=>op('+',sum,op('*',a,x[i])),zero)));
    }
    case 'Compose': {
      const inner=b as Linear;
      if(inner?.rule!=='linear')return fail('需要线性映射');
      same(s,inner.target);
      const result=s.n&&t.n?product(rows,inner.entries.map(row=>row.map(scalar)),op):
        range(t.n).map(()=>Array<Scalar>(inner.source.n).fill(zero));
      return linearMap(inner.source,t,result,'L ∘ M');
    }
    default: return fail('不支持此线性映射操作');
  }
}
// Shared by the expression evaluator and already resolved worksheet names.
export function matrixOperands(id:string,a:Value,b?:Value):Value{
  if(a.sparse||b?.sparse)return sparseOperation(id,a,b);
  if(b&&(id==='Solve'||id==='Multiply')){
    const result=integerPair(id,a,b,true);
    if(result)return matrix(result,a.matrixMode==='extended'||b.matrixMode==='extended');
  }
  return matrixCase(id,a,b);
}

export function linearOperation(id:string,args:string[],resolve:Resolve):Value|undefined{
  const operand=(raw:string)=>matrixOps.has(id)&&inlineMatrix(raw)?resolve(raw):named(raw,resolve);
  const a=operand(args[0]);
  const b=operand(args[1]);
  if(a?.kind==='parameterMatrix'||b?.kind==='parameterMatrix')return;
  if(a&&isMatrix(a)&&matrixOps.has(id)){
    const paired=['Add','Multiply','Solve'].includes(id);
    if(!paired&&args.length!==1)return;
    if(paired&&args.length!==2)return;
    if((a.kind==='matrix'&&a.algebraic)||(paired&&b?.kind==='matrix'&&b.algebraic)){
      if(paired&&!b)return fail('需要两个同类型的矩阵');
      return selectedMatrixOperation(id,a,paired?b:undefined);
    }
    if(!a.sparse&&!b?.sparse){
      if(a.kind==='matrix'&&!paired&&id!=='Image')return;
      if(paired&&!isMatrix(b))return fail('需要两个同类型的矩阵');
    }
    return matrixOperands(id,a,paired?b:undefined);
  }
  if((a?.kind==='nullspace'||a?.kind==='image')&&id==='Dimension'&&args.length===1)return integer(Number(a.dimension));
  const arity=(n:number)=>requireArgs(id,args,n);
  if(a?.kind==='map'&&a.rule==='linear'&&['Rank','Apply','Compose','Inverse','Kernel','Image','IsInjective','IsSurjective','IsIsomorphism'].includes(id)){
    arity(id==='Apply'||id==='Compose'?2:1);
    return linearPart(a as Linear,id,b);
  }
  switch(id){
    case 'FieldMatrix': {
      arity(2);
      const base=field(a);
      return output(literal(base,args[1],true),{base});
    }
    case 'LinearMap': {
      arity(3);
      const s=concrete(a),t=concrete(b);
      return linearMap(s,t,coordinateMatrix(s.base!,args[2],resolve));
    }
    case 'Subspace':
    case 'Basis': {
      arity(2);
      const s=concrete(a),rows=coordinateMatrix(s.base!,args[1],resolve);
      if(rows.length!==s.n)return fail('每一列须为指定空间的向量');
      const pivots=reduce(rows.map(r=>r.slice()),rows[0].length,true,operations(s.base));
      if(id==='Subspace')return subspace(s,pivots.map(j=>rows.map(r=>r[j])));
      if(pivots.length!==s.n||rows[0].length!==s.n)return fail('基须由维数个线性无关的列向量组成');
      return {...matrix(rows),kind:'basis',space:s,detail:'有序基 (按列排列)'};
    }
    case 'ChangeBasis': {
      arity(2);
      if(a?.kind!=='basis'||b?.kind!=='basis')return fail('请选择两组基');
      const s=concrete(a.space as Value);
      same(s,concrete(b.space as Value));
      const rows=(v:Value)=>readMatrix({...v,kind:'matrix'});
      return solve(rows(b),rows(a),operations(s.base),{base:s.base});
    }
    case 'DirectSum': arity(2);return directSum(concrete(a),concrete(b));
    case 'QuotientSpace': arity(2);return quotientSpace(concrete(a),concrete(b));
    case 'Inclusion':
      if(a?.kind==='space'&&a.parent&&a.basis){
        arity(1);
        const sub=concrete(a),parent=concrete(a.parent as Value);
        const basis=(a.basis as Value[][]).map(row=>row.map(scalar));
        return linearMap(sub,parent,basis.length?transpose(basis):range(parent.n).map(()=>[]),'ι');
      }
      return;
    case 'Projection':
    case 'Injection': {
      if(a?.kind!=='space')return;
      const sum=concrete(a);
      if(id==='Projection'&&sum.quotient){
        arity(1);
        return {...linearMap(sum.kernel!.parent!,sum,(sum.quotient as Value[][]).map(r=>r.map(scalar)),'π'),quotientMap:true};
      }
      if(!sum.factors)return fail('请选择直和空间');
      arity(2);
      const pair=sum.factors as Structure[],index=bounded(args[1],2)-1,target=pair[index];
      const offset=index?pair[0].n:0;
      const rows=identity(sum.n).slice(offset,offset+target.n);
      if(id==='Projection')return linearMap(sum,target,rows,'π');
      return linearMap(target,sum,rows.length?transpose(rows):range(sum.n).map(()=>[]),'ι');
    }
    case 'Coordinates':
      if(!owner(a)||owner(a)?.kind!=='space')return;
      arity(2);
      if(b?.kind!=='basis'||a!.formal)return fail('请选择具体向量和基');
      same(owner(a)!,concrete(b.space as Value));
      return solve(readMatrix({...b,kind:'matrix'}),(a as Element).entries.map(x=>[scalar(x)]),operations(owner(a)!.base),{base:owner(a)!.base});
    case 'IdentityMap':
      if(a?.kind==='space'&&a.family==='space'&&args.length===1)return {...construct(id,[a]),entries:encode(identity(Number(a.n)))};
  }
}
