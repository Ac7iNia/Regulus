import {preview,numericOnly} from './numeric-construction.ts';
import {mathLimits} from '@projective3d/contracts';
import type {ConstructionDefinition as Definition,GeometryValue as Value,KernelPort,ObjectKind,ExactComplexInput} from '@projective3d/contracts';
import {isEquation,scaleEquation,sumEquations} from './equation-combination.ts';
import {compute,featureKey,geometryRequest,guarded,locus,output,surfaceResolution,type ConstructionRegistry} from '@projective3d/library';
import {BASIC_IMPORT,matrixOperations,vectorTools} from './catalog.ts';
import {blockSystem} from './block-systems.ts';
import {splitArguments} from './formula.ts';
import {framePlan,resolveFrameSlots} from './frame-values.ts';
import {DomainError,quantities,scalarOf} from './quantities.ts';
import {asFormula} from './symbolic.ts';
import {nestedMatrix} from './symbolic-matrices.ts';

type Atom='point'|'vector'|'matrix'|'scalar';
type Kind=Atom|'list'|'surface'|'plane'|'sphere'|'quadric'|'line'|'segment'|'tetrahedron';
type Context={d:Definition;kernel:KernelPort;inputs:readonly Value[];q:ReturnType<typeof quantities>;previous?:Value};
type Node={kind:Kind;element?:Atom;read:(context:Context)=>Value};
export const linearTools=['LinearPoint','LinearVector','LinearMatrix','LinearScalar','LinearList','LinearSurface','LinearQuadric'];
const outputs:Kind[]=['point','vector','matrix','scalar','list','surface','quadric'];
const kinds:Record<string,ObjectKind>={p:'point',m:'matrix',v:'vector',s:'scalar',t:'tetrahedron',f:'surface',n:'plane',h:'sphere',q:'quadric',l:'line',e:'segment'};
const code=new Map(Object.entries(kinds).map(([k,v])=>[v,k]));
const commands=[...matrixOperations,...vectorTools];
const spaces=(s:string)=>s.replace(/\s+/g,'');
const scalar=(scalar:NonNullable<Value['scalar']>):Value=>({kind:'scalar',points:[],scalar});
const number=(text:string):Node=>({kind:'scalar',read:({q})=>scalar(q.evalNode({op:'literal',text}))});

function coefficient(v:Value):ExactComplexInput{
  const c=v.scalar??v.measure;
  if(c?.dimension!==0)throw new DomainError('线性组合的系数须无量纲');
  if(v.measure)return v.measure.value;
  if(v.scalar?.exact===undefined)throw new Error('系数需要精确值');
  return v.scalar.exact;
}
function apply(ctx:Context,id:string,values:Value[],params:Value[]=[],large=false){
  if(values.some(v=>v.approximate)){
    if(!numericOnly.has(id)||params.some(v=>!v.scalar||v.scalar.dimension!==0))throw new Error('此运算需要精确输入');
    const result=preview({...ctx.d,kind:id==='Translate'?'point':id==='Dot'||id==='Length'?'scalar':'vector',
      tool:{...ctx.d.tool,name:id}},values,params.map(v=>v.scalar!),ctx.kernel);
    if(result.status!=='valid')throw new Error(result.reason);
    return result.value;
  }
  if(values.some(v=>v.symbolicMatrix)||params.some(v=>v.symbolic||v.symbolicComplex))
    return nestedMatrix(ctx.d,id,values,params,ctx.kernel,undefined,large);
  return compute(ctx.kernel,geometryRequest(id,values,params.map(coefficient))) as Value;
}
function operation(id:string,kind:Kind,args:Node[],params:Node[]=[]):Node{
  if(params.some(a=>a.kind!=='scalar'))throw new Error('系数须为标量');
  return {kind,read(ctx){
    return apply(ctx,id,args.map(a=>a.read(ctx)),params.map(p=>p.read(ctx)));
  }};
}
function scale(a:Node,c:Node){
  return operation(a.kind==='matrix'?'MatrixScale':'Scale',a.kind,[a],[c]);
}
function binary(op:string,a:Node,b:Node):Node{
  const left=a.kind,right=b.kind;
  if(isEquation(left)||isEquation(right)){
    if(isEquation(left)&&isEquation(right)&&(op==='+'||op==='-'))
      return {kind:'surface',read:ctx=>sumEquations(a.read(ctx),b.read(ctx),op==='-')};
    if(op==='*'&&left==='scalar')return binary('*',b,a);
    if(op==='/'&&right==='scalar')return binary('*',a,binary('/',number('1'),b));
    if(op==='*'&&right==='scalar')
      return {kind:'surface',read:ctx=>scaleEquation(a.read(ctx),b.read(ctx))};
    throw new Error('线性组合请用标量乘方程, 再对同次方程求和');
  }
  if(left==='list'||right==='list')return pairwise(op,a,b);
  if(left==='scalar'&&right==='scalar')return {kind:'scalar',
    read:ctx=>scalar(ctx.q.binary(op,scalarOf(a.read(ctx)),scalarOf(b.read(ctx))))};
  if(op==='+'||op==='-'){
    if(left===right&&(left==='matrix'||left==='vector'))
      return operation((left==='matrix'?'Matrix':'')+(op==='+'?'Add':'Subtract'),left,[a,b]);
    if(left==='point'&&right==='point'&&op==='-')return operation('Vector','vector',[b,a]);
    if(left==='vector'&&right==='point'&&op==='+')return operation('Translate','point',[b,a]);
    if(left==='point'&&right==='vector')return operation('Translate','point',[a,op==='+'?b:scale(b,number('-1'))]);
  }
  if(op==='*'){
    if(left==='matrix'&&right==='vector')return operation('MatrixVector','vector',[a,b]);
    if(left==='matrix'&&right==='matrix')return operation('MatrixMultiply','matrix',[a,b]);
    if(left==='scalar'&&(right==='matrix'||right==='vector'))return scale(b,a);
    if(right==='scalar'&&(left==='matrix'||left==='vector'))return scale(a,b);
  }
  if(op==='/'&&right==='scalar'&&(left==='matrix'||left==='vector'))return scale(a,binary('/',number('1'),b));
  throw new Error('线性运算的对象类型不匹配');
}
// A list is an ordered, homogeneous value. Repeated inputs are intentional.
// Store the element kind in the expression signature so a later redefinition
// cannot make Element(L,i) silently return a different geometric type.
const listCalls=['list','element','count','join','reverse','sum','mean'];
const atomKinds:Atom[]=['point','matrix','vector','scalar'];
function list(element:Atom,items:readonly Value[]):Value{
  if(!items.length||items.length>32)throw new DomainError('列表需要 1 至 32 个元素');
  if(items.some(v=>v.kind!==element||v.approximate||v.symbolic||v.symbolicComplex||v.scalar&&v.scalar.exact===undefined))
    throw new DomainError('列表需要同一类型的精确元素');
  return {kind:'list',points:[],list:{element,items}};
}
const isAtom=(k:Kind):k is Atom=>atomKinds.includes(k as Atom);
function listNode(args:Node[]):Node{
  const kind=args[0]?.kind;
  if(!kind||!isAtom(kind)||args.length>32||args.some(a=>a.kind!==kind))
    throw new Error('请给出 1 至 32 个同类的点, 向量, 矩阵或标量');
  return {kind:'list',element:kind,read:ctx=>list(kind,args.map(a=>a.read(ctx)))};
}
function items(a:Node,ctx:Context){
  const v=a.read(ctx).list;
  if(!v||v.element!==a.element)throw new DomainError('列表的元素类型已改变, 请检查引用');
  return v.items;
}
function expand(a:Node,ctx:Context):Node[]{
  if(!a.element)return [a];
  return items(a,ctx).map(v=>({kind:a.element!,read:()=>v}));
}
// Match two ordered lists by position. Only a non-list operand is shared
// across all entries. A list of length one is never silently repeated.
function pairwise(op:string,a:Node,b:Node):Node{
  const single=(x:Node):Node=>x.element?{kind:x.element,read:x.read}:x;
  const element=binary(op,single(a),single(b)).kind;
  if(!isAtom(element))throw new Error('列表的元素类型不支持此运算');
  return {kind:'list',element,read(ctx){
    const entries=(x:Node)=>{
      if(x.element)return expand(x,ctx);
      const value=x.read(ctx);
      return [{kind:x.kind,read:()=>value}];
    };
    const left=entries(a),right=entries(b);
    if(a.element&&b.element&&left.length!==right.length)throw new DomainError('逐项运算需要两个等长列表');
    return list(element,Array.from({length:Math.max(left.length,right.length)},(_,i)=>
      binary(op,left[a.element?i:0],right[b.element?i:0]).read(ctx)));
  }};
}
function elementAt(values:readonly Value[],index:Value){
  const raw=coefficient(index);
  const n=typeof raw==='string'?Number(raw):raw[1]==='0'?Number(raw[0]):NaN;
  if(!Number.isInteger(n)||n<1||n>values.length)throw new DomainError('列表序号须为 1 到 '+values.length+' 之间的整数');
  return values[n-1];
}
function listOperation(name:string,args:Node[]):Node{
  if(name==='list')return listNode(args);
  const [a,b]=args,element=a?.element;
  if(!element)throw new Error('请先给出一个列表');
  if(name==='element'){
    if(args.length===2&&b.element==='scalar')return {kind:'list',element,read(ctx){
      const source=items(a,ctx);
      return list(element,items(b,ctx).map(index=>elementAt(source,index)));
    }};
    if(args.length!==2||b.kind!=='scalar')throw new Error('请给出列表和从 1 开始的序号');
    return {kind:element,read:ctx=>elementAt(items(a,ctx),b.read(ctx))};
  }
  if(name==='join'){
    if(args.length<2||args.some(x=>x.element!==element))throw new Error('合并需要至少两个同类列表');
    return {kind:'list',element,read:ctx=>list(element,args.flatMap(x=>items(x,ctx)))};
  }
  if(args.length!==1)throw new Error('此操作只需一个列表');
  if(name==='reverse')return {kind:'list',element,read:ctx=>list(element,[...items(a,ctx)].reverse())};
  if(name==='count')return {kind:'scalar',read:ctx=>number(String(items(a,ctx).length)).read(ctx)};
  if(element==='point'&&name==='sum')throw new Error('点不能直接相加, 求重心请用 Mean');
  return {kind:element,read(ctx){
    const args=expand(a,ctx),weight=binary('/',number('1'),number(String(args.length)));
    if(element==='point'){
      if(args.length===1){
        const p=args[0].read(ctx);
        if((compute(ctx.kernel,{protocolVersion:1,op:'point',point:p.coordinates!}) as {location:string}).location!=='finite')
          throw new DomainError('重心需要有限点');
        return p;
      }
      return operation('AffineCombination','point',args,args.map(()=>weight)).read(ctx);
    }
    const total=args.reduce((x,y)=>binary('+',x,y));
    return (name==='mean'?binary('*',total,weight):total).read(ctx);
  }};
}
function combineLists(name:'affine'|'combine',objects:Node,weights:Node):Node{
  const kind=objects.element;
  if(weights.element!=='scalar'||!kind||(name==='affine'?kind!=='point':kind!=='vector'&&kind!=='matrix'))
    throw new Error('请给出同类对象的列表和标量系数列表');
  return {kind,read(ctx){
    const a=expand(objects,ctx),b=expand(weights,ctx);
    if(a.length!==b.length)throw new DomainError('对象和系数的数量须相同');
    return call(name,[...a,...b]).read(ctx);
  }};
}
function call(name:string,args:Node[]):Node{
  if(/^(?:bary)?quadric$/.test(name)||name==='quadricform'){
    const chart=args.slice(0,-1),bary=chart.length>0;
    if(args.at(-1)?.kind!=='matrix'||name==='quadricform'&&bary||name==='baryquadric'&&!bary||
      bary&&!(chart.length===1&&chart[0].kind==='tetrahedron'||chart.length===4&&chart.every(x=>x.kind==='point')))
      throw new Error('请给出标架和二次型矩阵');
    return operation((bary?'Bary':'')+'QuadricFromMatrix','quadric',args);
  }
  if(/^(world|bary)?(matrix|plucker)$/.test(name)){
    const last=args.at(-1)?.kind;
    const chart=args.slice(0,-1),bary=chart.length>0;
    if((name.startsWith('world')&&bary)||(name.startsWith('bary')&&!bary)
       ||bary&&!(chart.length===1&&chart[0].kind==='tetrahedron'||chart.length===4&&chart.every(x=>x.kind==='point')))
      throw new Error('请指定世界坐标或一个有序四面体标架');
    const line=last==='line'||last==='segment';
    if(line&&name.endsWith('plucker'))return operation('Klein:Plucker','matrix',args);
    const kind=line?'Line':last==='point'?'Point':last==='plane'?'Plane':last==='sphere'?'Sphere':last==='quadric'?'Quadric':undefined;
    if(!kind||name.endsWith('plucker'))throw new Error('请检查需要提取坐标的几何对象');
    return operation((bary?'Bary':'')+kind+'Matrix','matrix',args);
  }
  if(listCalls.includes(name))return listOperation(name,args);
  if(args.length===2&&args.some(a=>a.element)&&['add','subtract','multiply'].includes(name))
    return binary(name==='add'?'+':name==='subtract'?'-':'*',args[0],args[1]);
  if(name==='substitute'&&(args[0]?.element==='matrix'||args[0]?.kind==='matrix')){
    if(args.length!==3||args[1].kind!=='scalar'||args[2].kind!=='scalar')
      throw new Error('请给出矩阵或矩阵列表, 自由符号和代入值');
    const group=args[0].element==='matrix';
    return {kind:args[0].kind,element:args[0].element,read(ctx){
      const symbol=args[1].read(ctx),target=symbol.symbolic?.tree,replacement=args[2].read(ctx);
      if(target?.op!=='symbol')throw new DomainError('请指定自由符号');
      let used=false;
      const values=group?items(args[0],ctx):[args[0].read(ctx)];
      const results=values.map(v=>{
        const sources=v.linearProblem?.sources??[v.symbolicMatrix,v.imaginaryMatrix];
        if(!sources.some(rows=>rows?.some(row=>row.some(t=>asFormula(t).ids.includes(target.id)))))return v;
        used=true;
        return nestedMatrix(ctx.d,'MatrixSubstitute',[v,symbol],[replacement],ctx.kernel,target.id);
      });
      if(!used)throw new DomainError('矩阵中未引用这个符号');
      return group?list('matrix',results):results[0];
    }};
  }
  const extended=largeBlockCall.test(name);
  const blockName=extended?name.slice(0,-5):name;
  if(extended&&(blockName==='det'||blockName==='inverse')){
    if(args.length!==1||args[0].kind!=='matrix')throw new Error('请指定一个方阵');
    const det=blockName==='det';
    return {kind:det?'scalar':'matrix',read:ctx=>
      apply(ctx,det?'MatrixDet':'MatrixInverse',[args[0].read(ctx)],[],true)};
  }
  const blocks=matrixOperations.find(t=>t.command.toLowerCase()===blockName&&/^Matrix(Solve|Rank|Nullity|Kernel|Rref)$/.test(t.id));
  if(blocks&&args.some(a=>a.kind==='list')){
    if(args.length!==blocks.inputs.length||args.some(a=>a.element!=='matrix'))throw new Error('请使用矩阵块列表');
    return {kind:blocks.kind as Kind,read:ctx=>apply(ctx,blocks.id,
      blockSystem(items(args[0],ctx),args[1]&&items(args[1],ctx),extended),[],extended)};
  }
  if((name==='columns'||name==='rows')&&args.length===1&&args[0].element==='vector'){
    return {kind:'matrix',read:ctx=>call(name,expand(args[0],ctx)).read(ctx)};
  }
  if((name==='combine'||name==='affine')&&args.length===2&&args.some(a=>a.kind==='list'))
    return combineLists(name,args[0],args[1]);
  if(name==='rows'||name==='columns'){
    if(!args.length||args.length>8||args.some(a=>a.kind!=='vector'))throw new Error('请按顺序给出 1 至 8 个向量');
    return {kind:'matrix',read:ctx=>{
      const vectors=args.map(a=>a.read(ctx).vector!),dimension=vectors[0].dimension;
      if(vectors.some(v=>v.dimension!==dimension))throw new DomainError('各向量须同量纲');
      const rows=vectors.map(v=>v.components),entries=name==='rows'?rows:[0,1,2].map(i=>rows.map(r=>r[i]));
      return compute(ctx.kernel,{protocolVersion:1,op:'construct',tool:'Matrix',matrices:[{entries,dimension}]}) as Value;
    }};
  }
  if(name==='affine'||name==='combine'){
    if(args.length%2||args.length<4||args.length>64)throw new Error('请给出 2 至 32 个对象及等长的系数列');
    const objects=args.slice(0,args.length/2),weights=args.slice(args.length/2);
    if(weights.some(w=>w.kind!=='scalar'))throw new Error('系数须为标量');
    if(name==='affine'&&objects.every(p=>p.kind==='point'))return operation('AffineCombination','point',objects,weights);
    if(name==='combine'&&objects.every(v=>v.kind==='vector'||v.kind==='matrix'))
      return objects.map((x,i)=>scale(x,weights[i])).reduce((a,b)=>binary('+',a,b));
    throw new Error('仿射组合需要点, 线性组合需要同类的向量或矩阵');
  }
  if(['sinh','cosh','tanh','asin','acos','atan','asinh','acosh','atanh','sqrt','abs','sin','cos','tan','exp','ln','log'].includes(name)&&args.length===1&&args[0].kind==='scalar')
    return {kind:'scalar',read:ctx=>scalar(ctx.q.unary(name,scalarOf(args[0].read(ctx))))};
  const item=commands.find(t=>t.command.toLowerCase()===name&&t.inputs.length+(t.scalars??0)===args.length&&
    t.inputs.every((k,i)=>k===args[i].kind));
  if(!item)throw new Error('请检查 '+name+' 的输入类型与个数');
  return operation(item.id,item.kind as Kind,args.slice(0,item.inputs.length),args.slice(item.inputs.length));
}

// A small typed expression tree. Only a bound formula and its input signature
// are stored. No temporary objects, mutable names or execution code are saved.
// Validation, evaluation and slider updates share the typed program, never
// values. A program only refers to input slots. Keep large pastes short lived.
const programs=new Map<string,{node:Node;inputs:ObjectKind[]}>();
const largeBlockCall=/^(solve|rank|nullity|kernel|rref|det|inverse)large$/;
function compile(source:string,signature:string){
  if(!/^(?:[psvmtfnhqlePSVM]{1,64}|_)$/.test(signature)||source.length>mathLimits.scalar||source.includes('#'))throw new Error('线性表达式无效或过长');
  const cacheKey=source.length<=1024?signature+':'+source:'';
  const cached=cacheKey&&programs.get(cacheKey);
  if(cached)return cached;
  const inputs=signature==='_'?[]:[...signature].map(k=>kinds[k]??'list');
  const {expressions,values}=framePlan('Linear',[source]);
  const seen=new Set<number>();
  const slots=values.map(({index,key})=>{
    if(!inputs[index]||key&&inputs[index]!=='tetrahedron')throw new Error('线性表达式引用无效');
    seen.add(index);
    const kind:Kind=key?'scalar':inputs[index] as Kind;
    const element=kind==='list'?kinds[signature[index].toLowerCase()] as Atom:undefined;
    return {kind,element};
  });
  if(seen.size!==inputs.length)throw new Error('线性表达式包含多余依赖');
  let count=0;
  function parse(s:string,depth=0):Node{
    if(!s||++count>mathLimits.scalar||depth>mathLimits.nesting)throw new Error('请检查表达式或分步运算');
    const next=(s:string)=>parse(s,depth+1);
    let nesting=0;
    const add:number[]=[],mul:number[]=[];
    for(let i=0;i<s.length;i++){
      const ch=s[i];
      if(ch==='(')nesting++;
      if(ch===')'&&--nesting<0)throw new Error('括号不匹配');
      if(nesting||i===0)continue;
      if((ch==='+'||ch==='-')&&!'+-*/^'.includes(s[i-1]))add.push(i);
      if(ch==='*'||ch==='/')mul.push(i);
    }
    if(nesting)throw new Error('括号不匹配');
    const breaks=add.length?add:mul,split=breaks[0];
    if(breaks.length===1)return binary(s[split],next(s.slice(0,split)),next(s.slice(split+1)));
    if(breaks.length){
      // Read a flat run iteratively. Do not reassociate products or reorder
      // subtractions in expressions containing matrices, vectors or points.
      const first=next(s.slice(0,split)),steps:Node[]=[];
      let left=first;
      for(let i=0;i<breaks.length;i++){
        const k=breaks[i],right=next(s.slice(k+1,breaks[i+1]));
        left=binary(s[k],{kind:left.kind,element:left.element,read:ctx=>ctx.previous!},right);
        steps.push(left);
      }
      return {kind:left.kind,element:left.element,read(ctx){
        const local={...ctx,previous:first.read(ctx)};
        for(const step of steps)local.previous=step.read(local);
        return local.previous;
      }};
    }
    if(s[0]==='+')return next(s.slice(1));
    if(s[0]==='-')return binary('*',number('-1'),next(s.slice(1)));
    if(s[0]==='('&&s.endsWith(')'))return next(s.slice(1,-1));
    const ref=/^@(0|[1-9]\d*)$/.exec(s);
    if(ref&&slots[Number(ref[1])])return {...slots[Number(ref[1])],read:ctx=>{
      const value=ctx.inputs[Number(ref[1])];
      if(value.kind==='list'&&value.list?.element!==slots[Number(ref[1])].element)
        throw new DomainError('列表的元素类型已改变, 请检查引用');
      return value;
    }};
    if(/^(?:\d+(?:\.\d*)?|\.\d+|pi|e)$/.test(s))return number(s);
    const power=/^(.+)\^(-?\d+)$/.exec(s);
    if(power){
      const a=next(power[1]),n=Number(power[2]);
      if(a.kind!=='scalar'||Math.abs(n)>32)throw new Error('此处只支持标量的整数幂');
      return {kind:'scalar',read:ctx=>scalar(ctx.q.power(scalarOf(a.read(ctx)),n))};
    }
    const f=/^([A-Za-z]+)\((.*)\)$/.exec(s);
    if(!f)throw new Error('请检查线性表达式中的名称与运算符');
    const name=f[1].toLowerCase();
    const args=splitArguments(f[2]);
    if((name==='affine'||name==='combine')&&args.length===2){
      if(name==='combine'&&args.every(s=>s.startsWith('(')&&s.endsWith(')'))){
        const items=splitArguments(args[0].slice(1,-1));
        if(items.some(s=>/^@\d+$/.test(s)&&isEquation(slots[Number(s.slice(1))]?.kind))){
          const weights=splitArguments(args[1].slice(1,-1));
          if(!items.length||items.length>64||items.length!==weights.length)throw new Error('请提供至多 64 个方程和一一对应的系数');
          return items.map((s,i)=>binary('*',next(s),next(weights[i]))).reduce((a,b)=>binary('+',a,b));
        }
      }
      const cols=args.map(x=>x.startsWith('(')&&x.endsWith(')')?
        listNode(splitArguments(x.slice(1,-1)).map(next)):next(x));
      if(args.every(a=>a.startsWith('('))&&splitArguments(args[0].slice(1,-1)).length!==splitArguments(args[1].slice(1,-1)).length)
        throw new Error('对象和系数的数量须相同');
      return combineLists(name,cols[0],cols[1]);
    }
    return call(name,args.map(next));
  }
  const node=parse(expressions[0]);
  if(!outputs.includes(node.kind))throw new Error('请先提取坐标或输入完整的线性组合');
  const plan={node,inputs};
  if(cacheKey){
    if(programs.size>=128)programs.delete(programs.keys().next().value!);
    programs.set(cacheKey,plan);
  }
  return plan;
}

function validate(d:Definition){
  const {expressions,scalars}=d.parameters;
  if(expressions?.length!==1||scalars?.length!==(d.kind==='list'?2:1))throw new Error('线性表达式数据不完整');
  const plan=compile(expressions[0],scalars[0]);
  if(plan.node.kind!==d.kind||plan.node.element!==scalars[1])throw new Error('线性表达式结果类型不匹配');
  return plan;
}
export const linearInputs=(d:Definition)=>validate(d).inputs;
export const linearOutputs:readonly Kind[]=outputs;
export function registerLinear(registry:ConstructionRegistry){
  linearTools.forEach((name,i)=>registry.register({
    reference:{package:BASIC_IMPORT.package,version:BASIC_IMPORT.version,name},inputs:[],output:outputs[i],
    domain:'Typed linear expressions',degeneracy:'Exact operations with consistent dimensions',guarantee:'dynamic-expression',
    expressionInputs:linearInputs,acceptsSymbolic:true,acceptsNumeric:['point','vector','scalar'].includes(outputs[i]),
    evaluate:guarded((d,inputs,kernel)=>{
      try{
        const {node}=validate(d);
        const {refs}=resolveFrameSlots(kernel,name,d.parameters.expressions!,[],inputs);
        const value=node.read({d,kernel,inputs:refs,q:quantities(kernel,refs)});
        if(d.kind==='surface'){
          const eq=value.equations?.[0];
          if(!eq?.terms.length)throw new DomainError('方程线性组合恒为零, 不能确定唯一曲面');
          return locus('surface',[eq],surfaceResolution(d,36),d.appearance?.bounds,kernel);
        }
        return output(kernel,value);
      }catch(error){
        if(!(error instanceof Error))throw error;
        return {status:error instanceof DomainError?'invalid':'unsupported',reason:error.message};
      }
    })
  }));
}

export function bindLinear(text:string,definitions:readonly Definition[],aliases:ReadonlyMap<string,Definition>,frame?:Definition,required=false,coefficientInput?:(name:string)=>Definition){
  // F+t*G=0 and H=F+t*G=0 name a member of the same pencil as H=F+t*G.
  // Leave ordinary coordinate equations and map tuples to the implicit parser.
  const zero=/=\s*0\s*$/.test(text);
  const equationNames=()=>new Set(definitions.filter(d=>isEquation(d.kind)).map(d=>d.name));
  if(zero){
    const body=text.replace(/=\s*0\s*$/,'');
    if(!/[+*/-]/.test(body)&&!(/\bCombine\s*\(/i.test(body)))return;
    const equations=equationNames();
    if(!equations.size||!body.match(/[\p{L}_][\p{L}\p{N}_]*'*/gu)?.some(n=>equations.has(n)))return;
    text=body;
  }
  const match=/^(?:([^=(),\s]+)\s*=\s*)?([^=]+)$/.exec(text);
  if(!match||/[@#]/.test(text))return;
  const source=spaces(match[2]),root=/^([A-Za-z]+)\(/.exec(source)?.[1]?.toLowerCase();
  // A dimensioned matrix literal owns the inner commas and cell formulas.
  if(!required&&/^(?:[\w-]+\.)?Matrix\(\d+(?:,|\)$)/i.test(source))return;
  if(!required&&source.startsWith('(')&&source.endsWith(')')){
    let depth=0;
    for(const ch of source){
      if(ch==='(')depth++;
      if(ch===')')depth--;
      if(depth===1&&ch===',')return;
    }
  }
  const conversion=/\b(?:world|bary)?(?:matrix|plucker)\((?!\()/i.test(source)&&!/^\w+\([^()]*\)$/.test(source);
  const linearCall=!root||root==='substitute'||conversion||commands.some(t=>t.command.toLowerCase()===root);
  const namedLists=linearCall&&definitions.some(d=>d.kind==='list')?
    new Set(definitions.filter(d=>d.kind==='list').map(d=>d.name)):undefined;
  const special=conversion||root&&(largeBlockCall.test(root)||['affine','combine','columns','rows',...listCalls].includes(root))
    ||linearCall&&/\b(?:element|list|count|mean|sum|join|reverse|columns|rows|combine|affine)\(/i.test(source)
    ||namedLists&&source.match(/[\p{L}_][\p{L}\p{N}_]*/gu)?.some(token=>namedLists.has(token))&&/[()+*/-]/.test(source);
  // Leave ordinary single calls and their existing qualified IDs untouched.
  if(!required&&!special&&!/[+*/-]/.test(source)&&!/\(.*\(/.test(source))return;
  if(!required&&root&&!special&&!commands.some(t=>t.command.toLowerCase()===root))return;
  if(!required&&root&&!special&&source.endsWith(')')&&/^[a-z]+\([^()]*\)$/i.test(source)&&
     !/[+*/-]/.test(source.slice(source.indexOf('('))))return;
  const refs:Definition[]=[];
  let explicit=conversion?source.replace(/\b(Matrix|Plucker)\(([\p{L}_][\p{L}\p{N}_]*'*)\)/giu,
    (_,op,obj)=>frame?'Bary'+op+'('+frame.name+','+obj+')':'World'+op+'('+obj+')'):source;
  // The coordinate export and its inverse have independent creation
  // frames. Persist the latter even when supplied by the active frame.
  if(conversion&&frame&&root==='quadric'&&explicit.endsWith(')')&&splitArguments(explicit.slice(8,-1)).length===1)
    explicit='BaryQuadric('+frame.name+','+explicit.slice(8);
  // Only infer coefficients for actual equation combinations. Coordinates,
  // undeclared object names and ordinary vector formulas keep their own scope.
  const objects=new Map(definitions.map(d=>[d.name,d]));
  const pencil=coefficientInput&&(/[+*-]/.test(source)||root==='combine')&&
    explicit.match(/[\p{L}_][\p{L}\p{N}_]*'*/gu)?.some(n=>isEquation(objects.get(n)?.kind as ObjectKind));
  const bound=explicit.replace(/[\p{L}_][\p{L}\p{N}_]*'*/gu,(name,offset)=>{
    if(explicit[offset+name.length]==='(')return name;
    const def=objects.get(name)??aliases.get(name);
    const key=!def&&frame&&(name==='k'?'k_op':featureKey(name));
    let object=key?frame:def;
    if(!object&&pencil&&/^[\p{Ll}](?:_?\d+)?$/u.test(name)&&!['x','y','z','w','e'].includes(name)&&match[1]!==name){
      object=coefficientInput!(name);
      objects.set(name,object);
    }
    if(!object)return name;
    let index=refs.indexOf(object);
    if(index<0){index=refs.length;refs.push(object);}
    return '@'+index+(key?'.'+key:'');
  });
  if(!required&&!special&&!refs.some(d=>d.kind==='matrix'||d.kind==='vector'||d.kind==='point'||isEquation(d.kind)))return;
  if(!required&&root&&!special&&/^(?:scale|entry|vector|add|subtract)$/i.test(root)&&
    !/[()+*/-]/.test(source.slice(source.indexOf('(')+1).split(',')[0])&&source.endsWith(')')&&
    !/\)\s*[+*/-]/.test(source))return;
  if(!required&&root==='combine'&&/^combine\([^()]*\)$/i.test(source)&&splitArguments(source.slice(8,-1)).length===4)return;
  if(!required&&!special&&!refs.some(d=>d.kind==='vector'||d.kind==='matrix'||isEquation(d.kind))&&!/@\d+-@\d+/.test(bound))return;
  const signature=refs.map(d=>{
    if(d.kind!=='list')return code.get(d.kind)??'?';
    const kind=/^(SingularPoints|QuarticTorsionPoints|Quartic(?:Cayley|Contact|Sign)Octad|NetCayleyOctad|CayleyOctadPoints)/.test(d.tool.name)?'point':
      /^(TropePlanes|Quartic(?:ProjectiveAutomorphisms|SymmetryPlanes)(?:Curve|QuadricSystem)|(?:Fano)?TritangentPlanes)$/.test(d.tool.name)?'matrix':d.parameters.scalars?.[1] as Atom;
    if(!atomKinds.includes(kind))throw new Error('无法识别列表的元素类型');
    return kind[0].toUpperCase();
  }).join('')||'_';
  if(signature.includes('?'))return;
  const {node}=compile(bound,signature);
  if(zero&&node.kind!=='surface')return;
  return {name:match[1],kind:node.kind,tool:linearTools[outputs.indexOf(node.kind)],
    inputs:refs.map(r=>r.id),parameters:{expressions:[bound],scalars:node.element?[signature,node.element]:[signature]}};
}
