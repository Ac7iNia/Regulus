import {bounded,compose,construct,element,type Structure} from './structures.ts';
import {isZero,scalar} from './scalar.ts';
import {matrix,reduce} from './matrices.ts';
import {product} from './extendedLinear.ts';
import {exactSource,fail,field,integer,literal,named,operations,owner,pick,range,requireArgs,sequence,text,tool,verdict,type Resolve} from './extendedCommon.ts';
import type {AlgebraValue as Value} from './types.ts';

const group=pick('群','group'),set=pick('集合','set');
export const finiteTools=[
  tool('SetElement','集合元素','element','x',set,text('元素标识','e')),
  tool('FiniteSet','有限集合','set','X',text('元素标识','[e,g]')),
  tool('BinaryOperation','二元运算','operation','m',set,text('运算表','[[e,g],[g,e]]')),
  tool('TableGroup','运算表群','group','G',pick('二元运算','operation')),
  tool('PermutationGroup','生成群','group','G',text('生成元','[[2,1,3],[2,3,1]]')),
  tool('MatrixGroup','矩阵生成群','group','G',pick('域','field'),text('生成元','[[[0,-1],[1,0]]]')),
  tool('GeneratedSubgroup','多生成元子群','group','H',group,text('生成元','[2,3]')),
  tool('PresentedGroup','群呈示声明','group','G',text('生成元','[x,y]'),text('等于单位元的关系','[x^2,y^3]')),
  tool('ConstrainedGroup','带约束的群声明','group','G',{label:'性质约束',choices:['Abelian','Finite','Cyclic']}),
  tool('DirectProduct','群直积','group','D',pick('第一群','group'),pick('第二群','group')),
  tool('FactorProjection','分量投影','map','p',pick('直积或直和','group','space'),text('分量序号','1')),
  tool('Elements','有限元素列表','set','X',pick('有限结构','group','ring','field','ideal','set')),
  tool('ElementAt','按序号提取元素','element','a',pick('有限结构','group','ring','field','ideal','set'),text('序号','1')),
  tool('Contains','成员判定','boolean','b',pick('结构','group','ring','field','ideal','set','space'),pick('元素','element'))
];
type Model={labels:string[];table:number[][];unit:number};
type Hom=Value&{source:Value;target:Value;images:number[]};
const limit=64;
function compact(text:string){
  if(/\d\s+\d/.test(text))return fail('数字之间需要分隔符');
  return text.replace(/\s+/g,'');
}
function names(raw:string){
  const labels=sequence(raw);
  if(!labels.length||labels.length>limit||new Set(labels).size!==labels.length||labels.some(x=>!/^([\p{L}][\p{L}\d_]*|-?\d+)$/u.test(x)||x.length>48))
    return fail('需要 1 至 64 个不同的元素标识');
  return labels;
}
function index(labels:string[],text:string){
  const i=labels.indexOf(compact(text));
  if(i===-1)return fail(text+' 不属于此结构');
  return i;
}
function validate(table:number[][],labels:string[]){
  const all=range(labels.length);
  const unit=all.find(i=>all.every(j=>table[j][i]===j&&table[i][j]===j));
  if(unit===undefined)return fail('运算表没有双侧单位元');
  for(const i of all){
    if(!all.some(j=>table[i][j]===unit&&table[j][i]===unit))return fail(labels[i]+' 没有双侧逆元');
    for(const j of all)for(const k of all){
      if(table[table[i][j]][k]!==table[i][table[j][k]])return fail('结合律不成立, 见 '+[labels[i],labels[j],labels[k]].join(','));
    }
  }
  return unit;
}
function model(g:Value):Model{
  if(g.kind!=='group'||!g.size||Number(g.size)>limit)return fail('此操作需要阶不超过 64 的具体有限群');
  if(g.family==='table')return g as Value&Model;
  const s=g as Structure;
  if(s.family==='cyclic'){
    const labels=range(s.size!).map(i=>String(i*(s.step??1)));
    return {labels,unit:0,table:labels.map((_,i)=>labels.map((_,j)=>(i+j)%labels.length))};
  }
  if(s.family!=='permutation'&&s.family!=='alternating'&&s.family!=='symmetric')return fail('此群尚无有限表示');
  const labels:string[]=[];
  if(s.permutations)labels.push(...s.permutations.map(x=>JSON.stringify(x)));
  else if(s.generator){
    let p=range(s.n).map(i=>i+1);
    for(let i=0;i<s.size!;i++){
      labels.push(JSON.stringify(p));
      p=compose(s.generator,p);
    }
  }else{
    function visit(p:number[],left:number[],odd:boolean){
      if(!left.length&&(!odd||s.family==='symmetric'))labels.push(JSON.stringify(p));
      left.forEach((x,j)=>visit([...p,x],left.filter(i=>i!==x),odd!==!!(j%2)));
    }
    visit([],range(s.n).map(i=>i+1),false);
  }
  const permutations=labels.map(p=>JSON.parse(p) as number[]);
  return {labels,unit:index(labels,JSON.stringify(range(s.n).map(i=>i+1))),table:permutations.map(p=>permutations.map(q=>index(labels,JSON.stringify(compose(p,q)))))};
}
function tableGroup(labels:string[],table:number[][],display:string,extra:Partial<Value>={}):Value{
  if(labels.length>limit||labels.join().length>16384)return fail('有限群超出展开上限');
  const unit=validate(table,labels);
  return {kind:'group',family:'table',size:labels.length,n:labels.length,labels,table,unit,display,
    signature:JSON.stringify([labels,table]),...extra};
}
function generate<T>(generators:T[],identity:T,multiply:(p:T,q:T)=>T,key:(p:T)=>string){
  if(!generators.length||generators.length>16)return fail('需要 1 至 16 个生成元');
  const values=[identity],labels=[key(identity)];
  for(const p of values)for(const q of generators){
    const v=multiply(p,q),label=key(v);
    if(labels.includes(label))continue;
    if(values.length===limit||label.length>1024)return fail('生成的群超过 64 个元素或表示过大');
    values.push(v);
    labels.push(label);
  }
  return tableGroup(labels,values.map(p=>values.map(q=>index(labels,key(multiply(p,q))))),'⟨'+generators.map(key).join(',')+'⟩');
}
function closure(m:Model,generators:number[]){
  const set=new Set([m.unit]);
  for(const i of set)for(const j of generators)set.add(m.table[i][j]);
  return [...set];
}
function subgroup(g:Value,m:Model,ids:number[]):Value{
  const selected=[...new Set(ids)].sort((a,b)=>a-b);
  const labels=selected.map(i=>m.labels[i]);
  if(['symmetric','alternating','permutation'].includes(String(g.family))){
    return {kind:'group',family:'permutation',parent:g,n:g.n,permutations:labels.map(x=>JSON.parse(x)),size:labels.length,display:'{'+labels.join(',')+'}'};
  }
  return tableGroup(labels,selected.map(i=>selected.map(j=>selected.indexOf(m.table[i][j]))),'{'+labels.join(',')+'}',{parent:g});
}
function quotient(g:Value,h:Value,onlyCheck:boolean){
  if(!h.parent)return fail('缺少母群');
  exactSource(g,h.parent as Value);
  const m=model(g),sub=model(h).labels.map(x=>index(m.labels,x));
  const classes:number[]=[],reps:number[]=[];
  for(const i of range(m.labels.length)){
    if(classes[i]!==undefined)continue;
    for(const j of sub)classes[m.table[i][j]]=reps.length;
    reps.push(i);
  }
  for(const i of reps)for(const j of sub)if(classes[m.table[j][i]]!==classes[i]){
    const why='子群不正规, 左右陪集在 '+m.labels[i]+' 处不同';
    return onlyCheck?verdict(false,why):fail(why);
  }
  if(onlyCheck)return verdict(true,'所有左右陪集一致');
  return tableGroup(reps.map(i=>'['+m.labels[i]+']'),reps.map(i=>reps.map(j=>classes[m.table[i][j]])),g.display+' / '+h.display,{kernel:h,classes});
}
function hom(source:Value,target:Value,images:number[],label='f'):Hom{
  return {kind:'map',rule:'homomorphism',source,target,images,display:label+' ∶ '+source.display+' → '+target.display};
}
export function byGenerators(g:Value,h:Value,raw:string,images:string){
  const m=model(g),n=model(h),inputs=sequence(raw),outputs=sequence(images);
  if(!inputs.length||inputs.length>64||inputs.length!==outputs.length)return fail('生成元与像须一一指定');
  const generators=inputs.map(x=>index(m.labels,x)),targets=outputs.map(x=>index(n.labels,x));
  const result:number[]=[];
  result[m.unit]=n.unit;
  const queue=[m.unit];
  // Different words ending at the same vertex must give the same image.
  for(const i of queue)generators.forEach((j,k)=>{
    const ij=m.table[i][j],image=n.table[result[i]][targets[k]];
    if(result[ij]!==undefined){
      if(result[ij]!==image)return fail('生成元像违反关系, 见 '+m.labels[i]+' · '+m.labels[j]);
    }else{result[ij]=image;queue.push(ij);}
  });
  if(queue.length!==m.labels.length)return fail('所给元素不生成定义域');
  return hom(g,h,result);
}
function member(g:Value,text:string):Value{
  if(g.family==='table'||g.kind==='set'){
    const labels=g.labels as string[];
    const k=index(labels,text);
    return {kind:'element',owner:g,position:k,display:labels[k],detail:'属于 '+g.display};
  }
  return element(g as Structure,compact(text));
}
function mapping(f:Value):Hom{
  if(f.rule==='homomorphism')return f as Hom;
  const g=f.source as Value,h=f.target as Value,m=model(g),n=model(h);
  if(f.rule==='identity')return hom(g,h,range(m.labels.length));
  if(f.rule==='inclusion')return hom(g,h,m.labels.map(x=>index(n.labels,x)));
  if(f.rule==='projection')return hom(g,h,m.labels.map(x=>index(n.labels,construct('Apply',[f,member(g,x)]).display)));
  return fail('请选择已验证的群同态');
}
function mapResult(id:string,f:Hom,b?:Value){
  const {images,source:g,target:h}=f;
  const m=model(g),n=model(h),image=new Set(images);
  switch(id){
    case 'Apply':
      if(!owner(b)||b!.formal)return fail('请选择具体元素');
      exactSource(owner(b)!,g);
      return member(h,n.labels[images[index(m.labels,b!.display)]]);
    case 'Compose': {
      if(b?.kind!=='map')return fail('请选择内层映射');
      const inner=mapping(b);
      exactSource(inner.target,g);
      return hom(inner.source,h,inner.images.map(i=>images[i]),'f ∘ g');
    }
    case 'Image': return subgroup(h,n,[...image]);
    case 'Kernel': return f.projectionKernel as Value??subgroup(g,m,range(images.length).filter(i=>images[i]===n.unit));
    case 'Inverse':
      if(image.size!==images.length||image.size!==n.labels.length)return fail('同态非双射');
      return hom(h,g,range(image.size).map(i=>images.indexOf(i)),'f⁻¹');
    default: {
      const injective=image.size===images.length,surjective=image.size===n.labels.length;
      return verdict(id==='IsInjective'?injective:id==='IsSurjective'?surjective:injective&&surjective,'逐项核验有限群同态的像');
    }
  }
}

function neutral(x:Value):boolean|null{
  const g=owner(x);
  if(!g||x.formal)return null;
  if(g.family==='table')return x.position===g.unit;
  if(Array.isArray(x.permutation))return x.permutation.every((v,i)=>v===i+1);
  if(Array.isArray(x.parts)){
    const flags=x.parts.map(neutral);
    return flags.includes(false)?false:flags.includes(null)?null:true;
  }
  if(Array.isArray(x.entries))return x.entries.every(t=>isZero(scalar(t)));
  return null;
}
function listOf(g:Value){
  if(g.kind==='group')return model(g).labels;
  if(g.kind==='set')return g.labels as string[];
  if(!['residue','prime'].includes(String(g.family))||Number(g.size)>1024)return fail('请选择支持浏览的有限结构, 至多 1024 个元素');
  return range(Number(g.size)).map(i=>String(i*Number(g.step??1)));
}
function productGroup(g:Value,h:Value){
  if(Number(g.size)*Number(h.size)>limit)return fail('群直积最多 64 个元素');
  const m=model(g),n=model(h);
  const pairs=m.labels.flatMap((_,i)=>n.labels.map((_,j)=>[i,j]));
  return tableGroup(pairs.map(([i,j])=>'['+m.labels[i]+','+n.labels[j]+']'),
    pairs.map(([i,j])=>pairs.map(([k,l])=>m.table[i][k]*n.labels.length+n.table[j][l])),
    g.display+' × '+h.display,{factors:[g,h],pairs});
}
// For a finite biproduct in Ab the unused component is the actual unit,
// which need not occupy index zero in a user-defined table.
export function sumInjection(sum:Value,k:number){
  const pair=sum.factors as Value[],source=pair[k],other=model(pair[1-k]);
  const n=model(pair[1]).labels.length;
  return hom(source,sum,range(Number(source.size)).map(i=>k?other.unit*n+i:i*n+other.unit),'ι');
}
const finiteModel=(g?:Value)=>g?.kind==='group'&&['table','permutation'].includes(String(g.family));
const mapOps=new Set(['Apply','Compose','Kernel','Image','Inverse','IsIsomorphism','IsInjective','IsSurjective']);
export function finiteOperation(id:string,args:string[],resolve:Resolve):Value|undefined{
  const arity=(n:number)=>requireArgs(id,args,n);
  if(id==='FiniteSet'){
    arity(1);
    const labels=names(args[0]);
    return {kind:'set',family:'set',size:labels.length,labels,signature:JSON.stringify(labels),display:'{'+labels.join(',')+'}'};
  }
  if(id==='PresentedGroup'||id==='ConstrainedGroup'){
    const constraint=id==='ConstrainedGroup';
    arity(constraint?1:2);
    if(constraint){
      if(!['Abelian','Finite','Cyclic'].includes(args[0]))return fail('请选择群的性质');
      return {kind:'group',family:'abstract',constraint:args[0],display:'Grp',detail:'约束 '+args[0]};
    }
    const gens=names(args[0]),relations=sequence(args[1]);
    if(!relations.length||gens.some(g=>!/^\p{L}$/u.test(g))||relations.some(r=>!/^\p{L}(?:\^-?\d+)?(?:\*?\p{L}(?:\^-?\d+)?)*$/u.test(r)||r.match(/\p{L}/gu)!.some(x=>!gens.includes(x))))return fail('关系应由声明的单字母生成元及其整数次幂组成');
    return {kind:'group',family:'abstract',generators:gens,relations,display:'Grp',detail:'⟨'+gens.join(',')+' | '+relations.join(',')+'⟩'};
  }
  if(id==='PermutationGroup'){
    arity(1);
    const data=sequence(args[0]),n=sequence(data[0]).length;
    const ambient=construct('SymmetricGroup',[String(n)]) as Structure;
    const gens=data.map(raw=>element(ambient,compact(raw)).permutation!);
    const group=generate(gens,range(n).map(i=>i+1),compose,x=>JSON.stringify(x));
    return {kind:'group',family:'permutation',n,size:group.size,display:group.display,permutations:(group.labels as string[]).map(s=>JSON.parse(s))};
  }
  const a=named(args[0],resolve);
  if(!a)return;
  if(id==='BinaryOperation'){
    arity(2);
    if(a.kind!=='set')return fail('请选择有限集合');
    const labels=a.labels as string[],rows=sequence(args[1]).map(sequence);
    if(rows.length!==labels.length||rows.some(r=>r.length!==labels.length))return fail('运算表的行列数应与集合基数相同');
    const table=rows.map((row,i)=>row.map((x,j)=>{
      if(!labels.includes(x))return fail('运算不封闭, '+labels[i]+' · '+labels[j]+' = '+x);
      return index(labels,x);
    }));
    return {kind:'operation',set:a,table,display:args[1]};
  }
  if(id==='TableGroup'){
    arity(1);
    if(a.kind!=='operation')return fail('请选择运算表');
    return tableGroup((a.set as Value).labels as string[],a.table as number[][],'('+ (a.set as Value).display+', ·)',{operationId:a.objectId});
  }
  if(id==='MatrixGroup'){
    arity(2);
    const base=field(a),op=operations(base),gens=sequence(args[1]).map(raw=>literal(base,raw));
    if(!gens.length)return fail('请输入矩阵生成元');
    const n=gens[0].length;
    if(n>6||gens.some(rows=>rows.length!==n||rows[0].length!==n))return fail('需要同阶方阵, 至多 6 阶');
    for(const rows of gens)if(reduce(rows.map(r=>r.slice()),n,true,op).length!==n)return fail('生成矩阵必须可逆');
    const unit=literal(base,JSON.stringify(range(n).map(i=>range(n).map(j=>Number(i===j)))));
    return {...generate(gens,unit,(x,y)=>product(x,y,op),x=>matrix(x).display),coefficientField:base};
  }
  if(id==='GeneratedSubgroup'||id==='Subgroup'&&finiteModel(a)){
    arity(2);
    const m=model(a),gens=id==='Subgroup'?[args[1]]:sequence(args[1]);
    return subgroup(a,m,closure(m,gens.map(x=>index(m.labels,x))));
  }
  if(id==='ElementAt'||id==='Elements'){
    arity(id==='Elements'?1:2);
    if(id==='ElementAt'&&['cyclic','prime','residue'].includes(String(a.family))){
      return member(a,String((bounded(args[1],Number(a.size))-1)*Number(a.step??1)));
    }
    const labels=listOf(a);
    if(id==='ElementAt')return member(a.kind==='set'&&a.source?a.source as Value:a,labels[bounded(args[1],labels.length)-1]);
    return {kind:'set',family:'set',source:a,labels,size:labels.length,display:'{'+labels.join(',')+'}'};
  }
  if(['Element','GroupElement','SetElement'].includes(id)&&(a.kind==='set'||a.family==='table')&&args.length===2){
    if(id==='GroupElement'&&a.kind!=='group'||id==='SetElement'&&a.kind!=='set')return fail('所属结构不匹配');
    return member(a,args[1]);
  }
  if(id==='IsAbelian'&&finiteModel(a)){
    arity(1);
    const m=model(a);
    for(const [i,row] of m.table.entries())for(const [j,x] of row.entries()){
      if(x!==m.table[j][i])return verdict(false,m.labels[i]+' 与 '+m.labels[j]+' 不交换');
    }
    return verdict(true,'运算表关于主对角线对称');
  }
  if(id==='Projection'&&a.family==='table'){
    if(a.factors){
      arity(2);
      const k=bounded(args[1],2)-1;
      return hom(a,(a.factors as Value[])[k],(a.pairs as number[][]).map(pair=>pair[k]),'π');
    }
    arity(1);
    if(!a.kernel)return fail('请选择商群或直积');
    return {...hom((a.kernel as Value).parent as Value,a,a.classes as number[],'π'),projectionKernel:a.kernel};
  }
  if(id==='Inclusion'&&finiteModel(a)&&a.parent){
    arity(1);
    const g=a.parent as Value,labels=model(g).labels;
    return hom(a,g,model(a).labels.map(x=>index(labels,x)),'ι');
  }
  if(id==='Order'&&a.kind==='set'){arity(1);return integer(Number(a.size));}
  if(id==='Order'&&owner(a)?.family==='table'){
    arity(1);
    const m=model(owner(a)!),k=index(m.labels,a.display);
    let i=k,n=1;
    while(i!==m.unit){i=m.table[i][k];n++;}
    return integer(n);
  }
  if(id==='Inverse'&&owner(a)?.family==='table'){
    arity(1);
    const g=owner(a)!,m=model(g),k=index(m.labels,a.display);
    return member(g,m.labels[m.table[k].indexOf(m.unit)]);
  }
  const b=named(args[1],resolve);
  if(a.kind==='map'&&mapOps.has(id)&&(a.rule==='homomorphism'||
    (a.source as Value)?.kind==='group'&&['Compose','Image','IsIsomorphism','Inverse'].includes(id)&&a.rule!=='declared')){
    arity(id==='Apply'||id==='Compose'?2:1);
    return mapResult(id,mapping(a),b);
  }
  if(id==='Apply'&&a.rule==='identity'&&b&&owner(b)?.family==='table'){
    arity(2);
    exactSource(a.source as Value,owner(b)!);
    return member(owner(b)!,b.display);
  }
  if(id==='Operate'){
    arity(3);
    if(a.kind!=='operation')return fail('请选择二元运算');
    const c=named(args[2],resolve),s=a.set as Value,labels=s.labels as string[];
    if(!owner(b)||!owner(c))return fail('请选择集合元素');
    exactSource(s,owner(b)!);exactSource(s,owner(c)!);
    return member(s,labels[(a.table as number[][])[index(labels,b!.display)][index(labels,c!.display)]]);
  }
  if(!b)return;
  if(id==='DirectProduct'){arity(2);return productGroup(a,b);}
  if(id==='QuotientGroup'&&(finiteModel(a)||finiteModel(b))){
    arity(2);
    if(a.kind!=='group'||b.kind!=='group')return fail('商群需要群和正规子群');
    return quotient(a,b,false);
  }
  if(id==='IsNormal'&&(finiteModel(a)||finiteModel(b))){
    arity(2);
    if(a.objectId&&a.objectId===b.objectId)return verdict(true,'群在自身中正规');
    if(!a.parent||(a.parent as Value).objectId!==b.objectId)return verdict(null,'缺少已验证的包含映射');
    return quotient(b,a,true);
  }
  if(id==='Contains'&&a.family==='abstract'&&a.parent&&owner(b)){
    arity(2);
    if(owner(b)!.objectId===a.objectId){exactSource(a,owner(b)!);return verdict(true,'直接成员');}
    exactSource(a.parent as Value,owner(b)!);
    if(a.zeroKernel)return verdict(neutral(b),'检验是否为单位元或零元');
    if(a.kernelComponent!==undefined&&Array.isArray(b.parts))
      return verdict(neutral(b.parts[Number(a.kernelComponent)]),'检验投影分量是否为零');
    return verdict(null,'未指定可验证成员关系的规则');
  }
  if(id==='Contains'&&owner(b)&&['group','ring','field','ideal','set'].includes(a.kind)){
    arity(2);
    if(b.formal)return verdict(null,'形式元素没有具体取值');
    if(a.objectId&&owner(b)!.objectId===a.objectId){exactSource(a,owner(b)!);return verdict(true,'直接成员');}
    const parent=(a.parent??a.source) as Value|undefined;
    if(!parent)return verdict(null,'缺少共同的母结构');
    exactSource(parent,owner(b)!);
    if(a.family==='table'||a.kind==='set')return verdict((a.labels as string[]).includes(compact(b.display)),'逐项检查');
    if(a.family==='permutation')return verdict((a.permutations as number[][]).some(p=>JSON.stringify(p)===compact(b.display)),'逐项检查');
    if(a.step)return verdict(Number(b.display)%Number(a.step)===0,'按生成步长检查');
    try{member(a,b.display);return verdict(true,'对应子结构的成员');}catch{return verdict(false,'不满足成员条件');}
  }
  if(owner(a)?.family==='table'||owner(a)?.kind==='set'){
    if(id!=='Multiply'&&id!=='Add')return;
    arity(2);
    if(id!=='Multiply'||owner(a)!.kind!=='group'||!owner(b)||a.formal||b.formal)return fail('请选择具体群元素并使用群运算');
    const g=owner(a)!,m=model(g);
    exactSource(g,owner(b)!);
    return member(g,m.labels[m.table[index(m.labels,a.display)][index(m.labels,b.display)]]);
  }
}
