import type {AlgebraTool,AlgebraValue} from './types.ts';
import {binary,one,parseReal,scalar,scalarValue,zero,type Scalar} from './scalar.ts';

type Param=AlgebraTool['params'][number];
const param=(label:string,example:string):Param=>({label,example});
const pick=(label:string,...accept:string[]):Param=>({label,accept});
const tool=(id:string,label:string,kind:string,prefix:string,...params:Param[]):AlgebraTool=>({id,label,kind,prefix,params});
const parents=['group','ring','field','ideal','space','module','algebra'];
const group=pick('群','group'),ring=pick('剩余类环','ring'),field=pick('域','field');
const space=pick('向量空间','space'),structure=pick('所属结构',...parents);
const elementParam=pick('元素','element'),left=pick('左元素','element'),right=pick('右元素','element');
const vector=pick('第一向量','element'),other=pick('第二向量','element');
const degree=param('次数','4'),dimension=param('维数','2');

const declarations=[
  [tool('AbstractGroup','群','group','G'),'Grp'],
  [tool('AbstractRing','环','ring','R'),'Ring'],
  [tool('AbstractField','域','field','F'),'Fld'],
  [tool('AbstractModule','模','module','M'),'Mod'],
  [tool('AbstractVectorSpace','向量空间','space','V'),'Vect'],
  [tool('AbstractAlgebra','代数','algebra','A'),'Alg']
] as const;

export const structureTools:AlgebraTool[]=[
  ...declarations.map(([descriptor])=>descriptor),
  tool('CyclicGroup','循环群','group','G',param('阶','12')),
  tool('SymmetricGroup','对称群','group','G',degree),
  tool('AlternatingGroup','交错群','group','A',degree),
  tool('AlternatingSubgroup','交错子群','group','H',pick('对称群','group')),
  tool('Subgroup','单生成子群','group','H',group,param('生成元','4')),
  tool('QuotientGroup','商群','group','Q',group,pick('正规子群','group')),
  tool('ResidueRing','剩余类环','ring','R',param('模数','12')),
  tool('Ideal','主理想','ideal','I',ring,param('生成元','4')),
  tool('QuotientRing','商环','ring','Q',ring,pick('理想','ideal')),
  tool('PrimeField','素域','field','F',param('素数','7')),
  tool('Field','标准数域','field','K',{label:'数域',choices:['Q','R','C']}),
  tool('VectorSpace','有限维向量空间','space','V',field,dimension),
  tool('FreeModule','自由模','module','M',pick('基环','ring','field'),param('秩','2')),
  tool('MatrixAlgebra','全矩阵代数','algebra','A',field,param('矩阵阶数','2')),
  tool('BilinearForm','双线性型','form','B',space,param('系数矩阵','[[1,0],[0,1]]')),
  tool('Tensor','向量张量积','tensor','T',vector,other),
  tool('Element','结构元素','element','a',structure,param('取值或坐标','3')),
  tool('Map','映射','map','f',pick('定义域',...parents),pick('陪域',...parents)),
  tool('IdentityMap','恒等映射','map','f',structure),
  tool('Projection','自然投影','map','p',pick('商结构','group','ring','space','module')),
  tool('Inclusion','包含映射','map','j',pick('子结构','group','ideal','space','ring','field','module','algebra')),
  tool('Kernel','投影的核','kernel','N',pick('映射','map')),
  tool('Apply','映射求值','element','b',pick('映射','map'),elementParam),
  tool('Add','加法','element','s',left,right),
  tool('Multiply','乘法或群运算','element','c',left,right),
  tool('Inverse','逆元','element','b',elementParam),
  tool('Scale','标量乘法','element','v',pick('标量元素','element'),pick('模, 向量或矩阵元素','element')),
  tool('EvaluateForm','双线性型求值','element','b',pick('双线性型','form'),vector,other),
  tool('Order','阶或基数','integer','n',pick('有限结构或群元素',...parents,'element','orbit','stabilizer')),
  tool('Dimension','维数或自由模的秩','integer','d',pick('线性结构','space','module','algebra')),
];

// n is the modulus, permutation degree, linear dimension or matrix size.
// A subgroup/ideal keeps ambient coordinates. A quotient keeps the kernel,
// hence its parent, without materializing cosets or a multiplication table.
type Family='table'|'permutation'|'cyclic'|'symmetric'|'alternating'|'residue'|'prime'|'Q'|'R'|'C'|'space'|'module'|'matrix';
export type Structure=AlgebraValue & {
  family:Family;n:number;permutations?:number[][];size?:number;step?:number;generator?:number[];
  parent?:Structure;kernel?:Structure;projection?:'reduce'|'sign'|'identity'|'trivial';
  base?:Structure;
};
export type Element=AlgebraValue & {owner:Structure;permutation?:number[];entries:AlgebraValue[]};
type Mapping<T extends AlgebraValue=Structure>=AlgebraValue & {source:T;target:T;rule:'identity'|'projection'|'inclusion'};
type Form=AlgebraValue & {space:Structure;entries:AlgebraValue[]};
const fail=(message:string):never=>{throw new Error(message);};
const integer=(n:number|bigint):AlgebraValue=>({kind:'integer',display:String(n)});
function sameIdentity(a:AlgebraValue,b:AlgebraValue){
  if(a===b)return;
  if(!a.objectId||a.objectId!==b.objectId)fail('结构来源不同, 请先使用明确的映射');
  if(a.kind!==b.kind||a.family!==b.family)fail('结构定义已变化, 请重新计算');
}
export function same(a:Structure,b:Structure){
  if(a===b)return;
  sameIdentity(a,b);
  // A frozen result and a redefined structure may have the same row ID.
  if(a.permutations?.map(p=>p.join()).join(';')!==b.permutations?.map(p=>p.join()).join(';'))fail('结构定义已变化, 请重新计算');
  if(a.signature!==b.signature||a.n!==b.n||a.step!==b.step||a.generator?.join()!==b.generator?.join()){
    fail('结构定义已变化, 请重新计算');
  }
  for(const key of ['base','parent','kernel'] as const){
    const x=a[key],y=b[key];
    if(x&&y)same(x,y);
    else if(x||y)fail('结构来源已变化, 请重新计算');
  }
}
export function bounded(text:string,max:number,min=1){
  const value=Number(text);
  if(!/^\d+$/.test(text)||value<min||value>max)fail('需要 '+min+' 到 '+max+' 之间的整数');
  return value;
}
function gcd(a:number,b:number){
  while(b)[a,b]=[b,a%b];
  return a;
}
function finite(family:'cyclic'|'residue'|'prime',n:number):Structure{
  if(family==='prime'){
    if(n<2)fail('特征必须是素数');
    for(let d=2;d*d<=n;d++)if(n%d===0)fail('特征必须是素数');
  }
  const kind={cyclic:'group',residue:'ring',prime:'field'}[family];
  const display={cyclic:'C_'+n,residue:'ℤ/'+n+'ℤ',prime:'𝔽_'+n}[family];
  return {kind,display,family,n,size:n};
}
function permutations(family:'symmetric'|'alternating',n:number,parent?:Structure):Structure{
  let size=1;
  for(let i=2;i<=n;i++)size*=i;
  if(family==='alternating'&&n>=2)size/=2;
  return {kind:'group',display:(family==='symmetric'?'S_':'A_')+n,n,size,family,...(parent?{parent}:{})};
}
const permGroup=(s:Structure)=>s.family==='permutation'||s.family==='symmetric'||s.family==='alternating';
const indices=(n:number)=>Array.from({length:n},(_,i)=>i+1);
export const compose=(p:number[],q:number[])=>q.map(i=>p[i-1]);
export function invert(p:number[]){
  const q:number[]=[];
  p.forEach((value,i)=>q[value-1]=i+1);
  return q;
}
function parity(p:number[]){
  let result=0;
  for(let i=0;i<p.length;i++)for(let j=0;j<i;j++)if(p[j]>p[i])result^=1;
  return result;
}
// Degree <= 12 keeps single-generator orbits small. Never enumerate S_n.
function orbit(p:number[],target?:number[]){
  if(!p.length||p.length>12||new Set(p).size!==p.length||p.some(i=>!Number.isInteger(i)||i<1||i>p.length)){
    return fail('置换的像无效');
  }
  const identity=indices(p.length);
  let q=identity,found=false,length=0;
  do{
    if(target&&q.every((x,i)=>x===target[i]))found=true;
    q=compose(p,q);
    length++;
  }while(!q.every((x,i)=>x===identity[i]));
  return {length,found};
}
function subgroup(s:Structure,text:string):Structure{
  if(s.generator||s.step)fail('暂不支持从单生成子群继续构造子群');
  if(permGroup(s)){
    const generator=element(s,text).permutation!;
    return {kind:'group',family:s.family==='permutation'?'symmetric':s.family,parent:s,n:s.n,generator,size:orbit(generator).length,
      display:'⟨['+generator.join(',')+']⟩',detail:'属于 '+s.display};
  }
  const step=gcd(s.n,Number(residue(text,s.n)));
  return {kind:s.kind==='group'?'group':'ideal',family:s.family,n:s.n,parent:s,step,size:s.n/step,
    display:s.kind==='group'?'⟨'+step%s.n+'⟩':'('+step%s.n+')',detail:'属于 '+s.display};
}
function quotient(s:Structure,h:Structure):Structure{
  // The standalone standard A_n has a canonical inclusion in S_n on
  // the very same letters. Bind that inclusion only for this quotient.
  if(!h.parent&&!h.kernel&&!s.kernel&&h.family==='alternating'&&s.family==='symmetric'&&!s.generator&&s.n===h.n){
    h={...h,parent:s};
  }
  if(!h.parent)return fail('缺少相应的子群或理想');
  same(s,h.parent);
  let depth=0;
  for(let q:Structure|undefined=s;q;q=q.kernel?.parent){
    if(++depth>24)fail('商结构嵌套过深');
  }
  const detail=s.display+' / '+h.display;
  if(!permGroup(s)){
    if(!h.step||h.family!==s.family)return fail('需要对应的子群或理想');
    const stride=s.step??1;
    if(h.step%stride||s.n%h.step||s.size!==s.n/stride||h.size!==s.n/h.step)return fail('子群或理想的步长与母结构不相容');
    return {...finite(s.kind==='group'?'cyclic':'residue',h.step/stride),kernel:h,projection:'reduce',detail};
  }
  if(h.size===s.size)return {...finite('cyclic',1),kernel:h,projection:'trivial',detail};
  if(s.family==='symmetric'&&h.size&&h.size*2===s.size&&(h.generator?parity(h.generator)===0:h.family==='alternating')){
    return {...finite('cyclic',2),kernel:h,projection:'sign',detail};
  }
  if(s.family==='permutation'||h.family==='permutation')return fail('此置换商群需要有限陪集表示');
  if(h.size===1){
    const copy=permutations(s.family==='alternating'?'alternating':'symmetric',s.n);
    return {...copy,kernel:h,projection:'identity',detail};
  }
  if(h.generator){
    // Adjacent transpositions generate S_n. Products of one fixed
    // transposition with each of them generate A_n. A failed conjugacy
    // check is an explicit witness, distinct from an unsupported case.
    const swap=(i:number)=>{
      const p=indices(s.n);
      [p[i],p[i+1]]=[p[i+1],p[i]];
      return p;
    };
    for(let i=0;i<s.n-1;i++){
      const x=s.family==='symmetric'?swap(i):compose(swap(0),swap(i));
      if(!orbit(h.generator,compose(compose(x,h.generator),invert(x))).found)fail('子群不正规, 无法构造商群');
    }
  }
  return fail('暂不支持此置换商群的表示');
}

export function reduce(value:bigint,n:number){
  const m=BigInt(n);
  return (value%m+m)%m;
}
function residue(text:string,n:number){
  if(!/^[+-]?\d+$/.test(text)||text.length>1024)fail('需要整数代表元, 最多 1024 个字符');
  return reduce(BigInt(text),n);
}
export function reciprocal(value:bigint,n:number){
  let a=BigInt(n),b=value,x=0n,y=1n;
  while(b){
    const q=a/b;
    [a,b]=[b,a-q*b];
    [x,y]=[y,x-q*y];
  }
  if(a!==1n)fail('元素在此环中不可逆');
  return reduce(x,n);
}
const modular=(s:Structure)=>['residue','prime','cyclic'].includes(s.family);
export const whole=(a:bigint):Scalar=>[[a,1n],zero[1]];
const unwrapFraction=(s:string)=>s.replace(/^\(\(([+-]?\d+)\)\/\(([+-]?\d+)\)\)$/,'$1/$2');
const real=(s:string)=>parseReal(unwrapFraction(s));
export function coefficient(s:Structure,text:string):Scalar{
  if(modular(s)){
    if(s.family==='prime'&&text.includes('/')){
      const fraction=unwrapFraction(text).split('/');
      if(fraction.length!==2)fail('需要整数或分数');
      const a=residue(fraction[0],s.n),b=residue(fraction[1],s.n);
      return whole(reduce(a*reciprocal(b,s.n),s.n));
    }
    return whole(residue(text,s.n));
  }
  if(!text.endsWith('i'))return [real(text),zero[1]];
  if(s.family!=='C')fail('此数域不接受虚部');
  if(text.endsWith('*i')&&!/[\d)]\*i$/.test(text))fail('虚部系数无效');
  const value=text.slice(0,-1).replace(/\*$/,'');
  const cut=Math.max(value.lastIndexOf('+'),value.lastIndexOf('-'),0);
  const imaginary=value.slice(cut);
  return [cut?real(value.slice(0,cut)):zero[0],real(/^[+-]?$/.test(imaginary)?imaginary+'1':imaginary)];
}
export function arithmetic(s:Structure,op:'+'|'*',a:Scalar,b:Scalar):Scalar{
  if(!modular(s))return binary(op,a,b);
  const x=a[0][0],y=b[0][0];
  return whole(reduce(op==='+'?x+y:x*y,s.n));
}
function list(text:string,n:number,matrix=false):string[]{
  const error=matrix?'需要 '+n+' × '+n+' 矩阵, 使用 [[...],[...]]':'需要 '+n+' 个分量, 使用 [...]';
  if(!text.startsWith('[')||!text.endsWith(']'))return fail(error);
  const body=text.slice(1,-1);
  if(matrix){
    const rows=body.split(/(?<=\]),(?=\[)/);
    if(rows.length!==n)return fail(error);
    return rows.flatMap(row=>list(row,n));
  }
  const items=body?body.split(','):[];
  if(items.length!==n||items.some(x=>!x||/[\[\]]/.test(x)))return fail(error);
  return items;
}
export function table(entries:AlgebraValue[],columns:number){
  const rows=[];
  for(let i=0;i<entries.length;i+=columns)rows.push('['+entries.slice(i,i+columns).map(x=>x.display).join(', ')+']');
  return '['+rows.join(', ')+']';
}
export function permutation(owner:Structure,p:number[]):Element{
  if(new Set(p).size!==owner.n)fail('置换的像不能重复');
  if(owner.family==='permutation'&&!owner.permutations?.some(t=>t.join()===p.join()))fail('置换不属于指定群');
  if(owner.family==='alternating'&&parity(p))fail('交错群只接受偶置换');
  if(owner.generator&&!orbit(owner.generator,p).found)fail('该置换不在指定子群中');
  return {kind:'element',owner,permutation:p,entries:[],display:'['+p.join(', ')+']',detail:'属于 '+owner.display};
}
export function assembled(owner:Structure,values:Scalar[]):Element{
  if(owner.step&&values[0][0][0]%BigInt(owner.step)!==0n){
    fail(owner.kind==='group'?'该元素不在指定子群中':'该元素不在指定理想中');
  }
  const entries=values.map(scalarValue);
  const display=owner.family==='matrix'?table(entries,owner.n):
    owner.base?'['+entries.map(x=>x.display).join(', ')+']':entries[0].display;
  return {kind:'element',owner,entries,display,detail:'属于 '+owner.display};
}
export function element(s:Structure,text:string):Element{
  if(permGroup(s))return permutation(s,list(text,s.n).map(t=>bounded(t,s.n)));
  if(s.base){
    const base=s.base;
    if(s.n===0&&text==='[]')return assembled(s,[]);
    return assembled(s,list(text,s.n,s.family==='matrix').map(x=>coefficient(base,x)));
  }
  return assembled(s,[coefficient(s,text)]);
}
function inverse(a:Element):Element{
  const s=a.owner;
  if(a.permutation)return permutation(s,invert(a.permutation));
  if(s.base||s.kind==='ideal')return fail('暂不支持此结构的逆元');
  const z=scalar(a.entries[0]);
  if(s.family==='cyclic')return assembled(s,[whole(reduce(-z[0][0],s.n))]);
  if(modular(s))return assembled(s,[whole(reciprocal(z[0][0],s.n))]);
  return assembled(s,[binary('/',one,z)]);
}
function combine(a:Element,b:Element,product:boolean){
  const s=a.owner;
  same(s,b.owner);
  if(a.permutation){
    if(!product)return fail('请使用置换复合');
    return permutation(s,compose(a.permutation,b.permutation!));
  }
  const base=s.base??s,x=a.entries.map(scalar),y=b.entries.map(scalar);
  if(product&&s.base){
    if(s.family!=='matrix')return fail('向量与模元素没有默认乘法');
    return assembled(s,matrixProduct(base,x,y,s.n,s.n,s.n));
  }
  const op=product&&s.family!=='cyclic'?'*':'+';
  return assembled(s,x.map((z,i)=>arithmetic(base,op,z,y[i])));
}

function mapping<T extends AlgebraValue>(source:T,target:T,rule:Mapping['rule']):Mapping<T>{
  const label={identity:'id',inclusion:'ι',projection:'π'}[rule];
  return {kind:'map',source,target,rule,display:label+' ∶ '+source.display+' → '+target.display};
}
function apply(f:Mapping,a:Element):Element{
  same(f.source,a.owner);
  const s=f.target;
  if(f.rule==='projection'){
    switch(s.projection){
      case 'sign': return element(s,String(parity(a.permutation!)));
      case 'trivial': return element(s,'0');
      case 'reduce': return element(s,String(BigInt(a.entries[0].real as string)/BigInt(f.source.step??1)));
      case 'identity': break;
      default: return fail('不支持此自然投影');
    }
  }
  return a.permutation?permutation(s,a.permutation):assembled(s,a.entries.map(scalar));
}
function order(a:Structure|Element):AlgebraValue{
  if(a.kind==='element'){
    const {owner,entries,permutation:p}=a as Element;
    if(owner.kind!=='group')return fail('元素的阶仅支持群元素');
    return integer(p?orbit(p).length:owner.n/gcd(owner.n,Number(entries[0].real)));
  }
  const s=a as Structure;
  if(s.size)return integer(s.size);
  if(s.base&&s.n===0)return integer(1);
  if(s.base?.size&&Number.isSafeInteger(s.n))return integer(BigInt(s.base.size)**BigInt(dim(s)));
  return fail('仅支持有限结构的阶或基数');
}

function linear(kind:'space'|'module'|'algebra',base:Structure,n:number):Structure{
  if(kind==='module'&&base.size===1)fail('零环上的自由模没有唯一秩');
  const matrix=kind==='algebra';
  const display=matrix?'M_'+n+'('+base.display+')':'('+base.display+')^'+n;
  return {kind,display,base,n,family:matrix?'matrix':kind};
}
const dim=(s:Structure)=>s.family==='matrix'?s.n*s.n:s.n;
function matrixProduct(base:Structure,x:Scalar[],y:Scalar[],rows:number,inner:number,cols:number){
  const result:Scalar[]=[];
  for(let i=0;i<rows;i++)for(let j=0;j<cols;j++){
    let sum=zero;
    for(let k=0;k<inner;k++){
      const term=arithmetic(base,'*',x[i*inner+k],y[k*cols+j]);
      sum=arithmetic(base,'+',sum,term);
    }
    result.push(sum);
  }
  return result;
}
function scale(c:Element,v:Element){
  const base=v.owner.base;
  if(!base)return fail('仅支持向量, 模元素或矩阵的数乘');
  same(base,c.owner);
  const factor=scalar(c.entries[0]);
  return assembled(v.owner,v.entries.map(x=>arithmetic(base,'*',factor,scalar(x))));
}
function tensor(u:Element,v:Element):AlgebraValue{
  const left=u.owner,right=v.owner;
  if(left.kind!=='space'||right.kind!=='space')return fail('需要两个向量空间的元素');
  same(left.base!,right.base!);
  const entries=matrixProduct(left.base!,u.entries.map(scalar),v.entries.map(scalar),left.n,1,right.n).map(scalarValue);
  return {kind:'tensor',left,right,entries,display:table(entries,right.n),detail:left.display+' ⊗ '+right.display};
}
function form(space:Structure,text:string):Form{
  const entries=list(text,space.n,true).map(x=>scalarValue(coefficient(space.base!,x)));
  return {kind:'form',space,entries,display:table(entries,space.n),detail:space.display+' × '+space.display+' → '+space.base!.display};
}
function evaluateForm(b:Form,u:Element,v:Element){
  same(b.space,u.owner);
  same(b.space,v.owner);
  const {n,base}=b.space;
  // Ordinary transpose, including over C.
  const row=matrixProduct(base!,u.entries.map(scalar),b.entries.map(scalar),1,n,n);
  return assembled(base!,matrixProduct(base!,row,v.entries.map(scalar),1,n,1));
}

// Formal members carry names and ownership only. Keep them out of the
// coordinate and finite-order algorithms even when passed as later inputs.
export function formalMember(owner:AlgebraValue,name:string):AlgebraValue{
  if(!/^[\p{L}][\p{L}\d]*(?:_\d+)*$/u.test(name))return fail('请输入形式成员名称');
  return {kind:'element',owner,formal:name,display:name,detail:'属于 '+owner.display};
}
function isAbstract(value:string|AlgebraValue){
  if(typeof value==='string')return false;
  if(value.kind==='element')return !!value.formal||(value.owner as AlgebraValue).family==='abstract';
  if(value.kind==='map')return (value.source as AlgebraValue).family==='abstract';
  return value.family==='abstract';
}
function abstractOperation(id:string,values:(string|AlgebraValue)[]):AlgebraValue{
  const [a,b]=values as AlgebraValue[];
  if(id==='Element')return formalMember(a,values[1] as string);
  if(id==='IdentityMap')return mapping(a,a,'identity');
  if(id==='Apply'){
    const source=a.source as AlgebraValue;
    sameIdentity(source,b.owner as AlgebraValue);
    if(a.rule==='identity'&&typeof b.formal==='string')return formalMember(source,b.formal);
  }
  return fail('抽象结构尚未给出此操作所需的数据');
}

export function construct(id:string,args:(string|AlgebraValue)[]):AlgebraValue{
  const spec=structureTools.find(t=>t.id===id);
  if(!spec||args.length!==spec.params.length)return fail('未知操作或参数数量不符');
  const declaration=declarations.find(([descriptor])=>descriptor.id===id);
  if(declaration)return {kind:spec.kind,family:'abstract',display:declaration[1]};
  const values=spec.params.map(({accept,label},i)=>{
    const value=args[i];
    if(accept){
      if(!value||typeof value==='string'||!accept.includes(value.kind))return fail('请选择'+label);
      return value;
    }
    if(typeof value!=='string'||!value.trim()||value.length>16384)return fail('请检查'+label);
    if(id==='Element'&&isAbstract(args[0]))return value.trim();
    if(/\d\s+\d/.test(value))return fail('数字之间需要分隔符');
    return value.replace(/\s+/g,'').replaceAll('−','-');
  });
  // A map signature specifies only its endpoints. It supplies no rule.
  if(id==='Map'){
    const [source,target]=values as AlgebraValue[];
    return {kind:'map',source,target,rule:'declared',display:source.display+' → '+target.display};
  }
  if(id==='Apply'&&(values[0] as AlgebraValue).rule==='declared')return fail('映射尚未指定作用规则');
  if(values.some(isAbstract))return abstractOperation(id,values);
  // Only references validated against the catalog reach these branches.
  const [s,h]=values as Structure[];
  const [a,b,c]=values as Element[];
  const [first,second]=values as string[];
  const f=values[0] as Mapping;
  switch(id){
    case 'CyclicGroup': return finite('cyclic',bounded(first,1000000));
    case 'ResidueRing': return finite('residue',bounded(first,1000000));
    case 'PrimeField': return finite('prime',bounded(first,1000000,2));
    case 'SymmetricGroup': return permutations('symmetric',bounded(first,12));
    case 'AlternatingGroup': return permutations('alternating',bounded(first,12));
    case 'AlternatingSubgroup':
      if(s.family!=='symmetric'||s.generator)return fail('请选择完整的对称群');
      return permutations('alternating',s.n,s);
    case 'Subgroup':
    case 'Ideal': return subgroup(s,second);
    case 'QuotientGroup':
    case 'QuotientRing': return quotient(s,h);
    case 'Field': {
      if(!['Q','R','C'].includes(first))return fail('数域应为 Q, R 或 C');
      return {kind:'field',display:first==='Q'?'ℚ':first==='R'?'ℝ':'ℂ',family:first,n:0};
    }
    case 'VectorSpace': return linear('space',s,bounded(second,16));
    case 'FreeModule': return linear('module',s,bounded(second,16));
    case 'MatrixAlgebra': return linear('algebra',s,bounded(second,8));
    case 'BilinearForm': return form(s,second);
    case 'Tensor': return tensor(a,b);
    case 'Element': return element(s,second);
    case 'IdentityMap': return mapping(s,s,'identity');
    case 'Inclusion':
      if(!s.parent)return fail('请选择有明确母结构的子群或理想');
      return mapping(s,s.parent,'inclusion');
    case 'Projection':
      if(!s.kernel?.parent)return fail('请选择商群或商环');
      return mapping(s.kernel.parent,s,'projection');
    case 'Kernel':
      if(f.rule!=='projection'||!f.target.kernel)return fail('仅支持自然投影的核');
      return f.target.kernel;
    case 'Apply': return apply(f,b);
    case 'Add': return combine(a,b,false);
    case 'Multiply': return combine(a,b,true);
    case 'Inverse': return inverse(a);
    case 'Scale': return scale(a,b);
    case 'EvaluateForm': return evaluateForm(values[0] as Form,b,c);
    case 'Dimension': return integer(dim(s));
    case 'Order': return order(s);
    default: return fail('不支持此操作');
  }
}
