import {ggbSyntax,type GgbExpression} from './ggbInline.ts';
import {ggbAffine} from './ggbAffine.ts';
import {decimal} from './ggbSlider.ts';
import type {GgbRecipe,GgbRef} from './ggbTypes.ts';

type Lookup=(key:string)=>GgbRef|undefined;
type Helper=(recipe:GgbRecipe)=>GgbRef;
const name=/^[\p{L}_][\p{L}\p{N}_'′{}]{0,63}$/u;
const literal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const scalar=(kind:string)=>kind==='常数'||kind==='数值';

// Source variable names bind only inside the coordinate formulas. Rebuild
// the native syntax exclusively from checked tokens and resolved local IDs.
function formulas(lookup:Lookup,helper:Helper){
  let unit:GgbRef|undefined;
  const aliases=new Map<string,string>();
  function reference(key:string){
    const ref=lookup(key);
    if(!ref)throw new Error('未找到表达式输入 '+key);
    return ref;
  }
  // GeoGebra treats coordinate readings as plain numbers. Convert measured
  // lengths to world units before using powers or mixing them with numbers.
  function capture(body:string){
    if(!aliases.has(body))aliases.set(body,helper({kind:'数值',body:'Scalar('+body+')'}).label);
    return aliases.get(body)!;
  }
  return function formula(raw:string,locals=new Map<string,string>()){
    if(literal.test(raw))return decimal(raw);
    const reserved=new Set(locals.values());
    function number(length:string){
      unit??=helper({kind:'点',body:'(1,0,0)'});
      const body='('+length+'/x('+unit.label+'))';
      // Keep point and segment reads outside dummy-variable scope too.
      return reserved.size?capture(body):body;
    }
    function write(expr:GgbExpression,power=1):string{
      if('atom' in expr){
        const {atom}=expr;
        if(locals.has(atom))return locals.get(atom)!;
        if(/^[.\d]/.test(atom))return decimal(atom);
        if((atom==='π'||atom==='pi')&&!lookup(atom))return 'pi';
        const {kind,label}=reference(atom);
        if(kind==='长度'||kind==='线段')return number(label);
        if(!scalar(kind))throw new Error('表达式输入需要标量');
        if(!reserved.has(label))return label.startsWith('-')?'('+label+')':label;
        // A real object named t in Curve(...,s,...) must not turn into the
        // native dummy variable t. Capture it outside the coordinate scope.
        return capture(label);
      }
      const {op,args}=expr;
      if(op==='call'){
        if(args.length!==2||!('atom' in args[0])||locals.size)throw new Error('仅支持在数值处代入一元函数');
        const fn=reference(args[0].atom);
        if(fn.kind!=='函数'||!fn.parameter)throw new Error('需要已定义的本地一元函数');
        const body='Substitute('+fn.label+','+fn.parameter+','+write(args[1],power)+')';
        return helper({kind:'数值',body}).label;
      }
      if(op==='^'){
        const exponent=Number((args[1] as {atom:string}).atom);
        const degree=power*Math.max(1,Math.abs(exponent));
        if(degree>12)throw new Error('嵌套指数超出支持范围');
        return '('+write(args[0],degree)+'^'+exponent+')';
      }
      if(op==='Distance'||op==='x'||op==='y'||op==='z'){
        if(args.length!==(op==='Distance'?2:1))throw new Error('坐标或距离参数数量不符');
        const points=args.map(arg=>{
          if(!('atom' in arg)||locals.has(arg.atom))throw new Error('请指定已有点');
          const point=reference(arg.atom);
          if(point.kind!=='点')throw new Error('坐标和距离需要点');
          return point.label;
        });
        return number(op+'('+points.join(',')+')');
      }
      const a=write(args[0],power);
      if(op==='°')return '('+a+'*pi/180)';
      if(args.length===2&&['+','-','*','/'].includes(op))return '('+a+op+write(args[1],power)+')';
      if(args.length!==1)throw new Error('函数参数数量不符');
      return op==='+'||op==='-'?'('+op+a+')':op+'('+a+')';
    }
    return write(ggbSyntax(raw,true));
  };
}

function split(raw:string){
  if(raw.length>4096)throw new Error('表达式过长');
  const values:string[]=[];
  let start=1,depth=0;
  for(let i=1;i<raw.length-1;i++){
    const c=raw[i];
    if(c==='('||c==='[')depth++;
    if(c===')'||c===']')depth--;
    if(depth<0||depth>16)throw new Error('表达式括号无效');
    if(!depth&&c===','){
      values.push(raw.slice(start,i).trim());
      start=i+1;
    }
  }
  if(depth!==0)throw new Error('表达式括号不匹配');
  return [...values,raw.slice(start,-1).trim()];
}

export function ggbExpression(type:string,exp:string,lookup:Lookup,helper:Helper,key?:string):GgbRecipe|undefined{
  const raw=exp.trim();
  if(type==='function'){
    const match=/^([\p{L}_][\p{L}\p{N}_'′{}]{0,63})\s*\(\s*([\p{L}_][\p{L}\p{N}_'′{}]{0,63})\s*\)\s*=\s*(.+)$/u.exec(raw);
    if(!match||match[1]!==key)throw new Error('需要与对象同名的一元函数定义');
    const parameter=helper({kind:'数值',body:'Symbol()'}).label;
    const body=formulas(lookup,helper)(match[3],new Map([[match[2],parameter]]));
    // Even a constant function must keep its formal argument for Substitute.
    return {kind:'函数',parameter,body:'Scalar(('+body+')+0*'+parameter+')'};
  }
  if(type==='numeric'){
    if(literal.test(raw))return;
    return {kind:'数值',body:'Scalar('+formulas(lookup,helper)(raw)+')'};
  }
  if(type==='list'&&raw.startsWith('{')&&raw.endsWith('}'))
    return ggbParametric('List',split(raw),lookup,helper);
  const vector=type==='vector'||type==='vector3d';
  if((vector||type==='point'||type==='point3d')&&!raw.includes(','))return ggbAffine(raw,vector,lookup);
  if(!raw.startsWith('(')||!raw.endsWith(')')||!vector&&type!==''&&type!=='point'&&type!=='point3d')return;
  if(!type&&!raw.includes(','))return;
  const parts=split(raw);
  if(type?parts.length!==(type.endsWith('3d')?3:2):![2,3].includes(parts.length))throw new Error('坐标数量不符');
  if(parts.length===2)parts.push('0');
  const formula=formulas(lookup,helper);
  return {kind:vector?'向量':'点',body:(vector?'Vector(':'(')+parts.map(p=>formula(p)).join(',')+')'};
}

export function ggbTuple(raw:string,lookup:Lookup,helper:Helper):GgbRef|undefined{
  const source=raw.trim();
  if(!source.startsWith('(')||!source.endsWith(')')||!source.includes(','))return;
  const parts=split(source);
  if(parts.length===1)return;
  return helper(ggbExpression(parts.length===3?'point3d':'point',source,lookup,helper)!);
}

function entry(item:string,lookup:Lookup,helper:Helper):GgbRef{
  if(name.test(item)){
    const ref=lookup(item);
    if(ref)return ref;
  }
  const tuple=ggbTuple(item,lookup,helper);
  if(tuple)return tuple;
  if(literal.test(item))return {kind:'数值',label:decimal(item)};
  return helper({kind:'数值',body:'Scalar('+formulas(lookup,helper)(item)+')'});
}

function list(entries:GgbRef[]):GgbRecipe{
  const kinds=entries.map(e=>scalar(e.kind)?'数值':e.kind),listKind=kinds[0];
  if(!['数值','长度','点','向量'].includes(listKind)||kinds.some(k=>k!==listKind))throw new Error('列表元素类型不符');
  return {kind:'列表',listKind,body:'List('+entries.map(e=>e.label).join(',')+')'};
}

// Only constant integer bounds may be unrolled. A changing bound would
// change the list's arity and cannot be represented by a fixed native DAG.
function sequence(params:string[],lookup:Lookup,helper:Helper):GgbRecipe{
  if(params.length!==4&&params.length!==5||!name.test(params[1]))throw new Error('序列参数数量或变量无效');
  const [first,last,step=1]=params.slice(2).map(s=>{
    if(!/^[+-]?\d{1,6}$/.test(s))throw new Error('序列范围和步长需要固定整数');
    return Number(s);
  });
  const count=Math.floor((last-first)/step)+1;
  if(!step||count<1||count>32)throw new Error('序列需要 1 到 32 个元素');
  const [raw,variable]=params;
  const refs=Array.from({length:count},(_,i)=>{
    const label=String(first+i*step);
    const local:Lookup=key=>key===variable?{kind:'数值',label}:lookup(key);
    return entry(raw,local,helper);
  });
  return list(refs);
}

export function ggbParametric(nameOfCommand:string,params:string[],lookup:Lookup,helper:Helper):GgbRecipe|undefined{
  if(nameOfCommand==='List'){
    if(!params.length||params.length>32)throw new Error('列表需要 1 到 32 个元素');
    return list(params.map(p=>entry(p,lookup,helper)));
  }
  if(nameOfCommand==='Sequence')return sequence(params,lookup,helper);
  if(nameOfCommand==='Element'){
    const ref=params.length===2&&name.test(params[0])?lookup(params[0]):undefined;
    if(ref?.kind!=='列表'||!ref.listKind)throw new Error('请指定一个已知元素类型的列表');
    const index=formulas(lookup,helper)(params[1]);
    return {kind:ref.listKind,body:'Element('+ref.label+','+index+')'};
  }
  const surface=nameOfCommand==='SurfaceCartesian'||nameOfCommand==='Surface';
  if(!surface&&nameOfCommand!=='CurveCartesian'&&nameOfCommand!=='Curve')return;
  const coords=params.slice(0,-(surface?6:3));
  if(!surface&&coords.length===2)coords.push('0');
  if(coords.length!==3)throw new Error('参数式需要坐标, 局部变量和区间');
  const args=params.slice(surface?-6:-3),locals=new Map<string,string>();
  const formula=formulas(lookup,helper),ranges:string[]=[];
  for(const native of surface?['u','v']:['t']){
    const [variable,lower,upper]=args.splice(0,3);
    if(!name.test(variable)||locals.has(variable))throw new Error('参数式局部变量无效或重名');
    locals.set(variable,native);
    ranges.push(formula(lower),formula(upper));
  }
  const values=coords.map(p=>formula(p,locals));
  return {kind:surface?'参数曲面':'参数曲线',body:(surface?'Surface(':'Curve(')+[...values,...ranges].join(',')+')'};
}
