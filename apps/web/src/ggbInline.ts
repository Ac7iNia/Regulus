import type {GgbRecipe,GgbRef} from './ggbTypes.ts';

// Only single-result geometry can occur inside a scalar or another argument.
// The ordinary command translator still checks the overload and output count.
const geometry=new Set(['Distance','Length','Radius','Midpoint','Center','Segment','Line','Ray','Plane',
  'Circle','Sphere','Vector','OrthogonalLine','OrthogonalPlane','PerpendicularLine','PerpendicularPlane',
  'AngularBisector','AngleBisector','Intersect','Polar','Mirror','Reflect','Translate','TriangleCenter']);
export type GgbExpression={atom:string}|{op:string;args:GgbExpression[]};
const scalarFunctions=new Set(['sqrt','sin','cos','tan','sinh','cosh','tanh','asin','acos','atan',
  'exp','ln','abs','x','y','z','Distance']);
type Scalar={body:string;dimension:number};

// Parse the whole input before resolving names. Invalid syntax, even after a
// valid command, must never prompt expansion of geometry or a macro.
export function ggbSyntax(raw:string,formula=false){
  if(raw.length>(formula?2048:512))throw new Error('内联表达式过长');
  const input=raw.trim().replace(/−/g,'-').replace(/[·×]/g,'*'),tokens:string[]=[];
  const token=/\s*([\p{L}_][\p{L}\p{N}_'′{}]{0,63}|(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d{1,3})?|[()[\],+*/^°-])/uy;
  while(token.lastIndex<input.length){
    const next=token.exec(input);
    if(!next||tokens.length>=(formula?256:96))throw new Error('内联表达式格式不支持或项目过多');
    if(formula&&/^[\d.]/.test(tokens.at(-1)??'')&&/^[\p{L}_(]/u.test(next[1]))tokens.push('*');
    tokens.push(next[1]);
  }
  let index=0;
  function close(expected:string){
    if(tokens[index++]!==expected)throw new Error('内联表达式括号不匹配');
  }
  function expression(depth:number,min=1):GgbExpression{
    if(depth>16)throw new Error('内联表达式嵌套过深');
    const atom=tokens[index++];
    let left:GgbExpression;
    if(atom==='('){
      left=expression(depth+1);
      close(')');
    }else if(atom==='-'||atom==='+'){
      left={op:atom,args:[expression(depth+1,3)]};
    }else if(!atom||!/^[\p{L}_\d.]/u.test(atom)){
      throw new Error('内联表达式缺少参数');
    }else if(tokens[index]==='['||tokens[index]==='('){
      if(!formula&&atom!=='sqrt'&&!geometry.has(atom))throw new Error('暂不支持此内联命令');
      const end=tokens[index++]==='['?']':')';
      const args=[expression(depth+1)];
      while(tokens[index]===','){
        if(args.length>=4||atom==='sqrt')throw new Error('内联参数数量不符');
        index++;
        args.push(expression(depth+1));
      }
      close(end);
      // Non-builtins are opaque source names, never renderer/command syntax.
      // Only the formula compiler can resolve them to a local function.
      left=formula&&!scalarFunctions.has(atom)?{op:'call',args:[{atom},...args]}:{op:atom,args};
    }else left={atom};
    if(formula&&tokens[index]==='^'){
      index++;
      const bracket=tokens[index]==='(';
      if(bracket)index++;
      const negative=tokens[index]==='-';
      if(negative)index++;
      const exponent=tokens[index++];
      if(!/^\d{1,2}$/.test(exponent)||Number(exponent)>12)throw new Error('仅支持 -12 至 12 的整数指数');
      if(bracket)close(')');
      left={op:'^',args:[left,{atom:(negative?'-':'')+exponent}]};
    }
    if(formula&&tokens[index]==='°'){
      index++;
      left={op:'°',args:[left]};
    }
    for(;;){
      const op=tokens[index];
      const precedence=op==='*'||op==='/'?2:op==='+'||op==='-'?1:0;
      if(precedence<min)return left;
      index++;
      left={op,args:[left,expression(depth+1,precedence+1)]};
    }
  }
  const tree=expression(0);
  if(index!==tokens.length)throw new Error('内联表达式有多余内容');
  return tree;
}

export function inlineArgument(raw:string,lookup:(name:string)=>GgbRef|undefined,
  emit:(recipe:GgbRecipe)=>GgbRef,call:(name:string,args:GgbRef[])=>GgbRef):GgbRef{
  // A GeoGebra number used as a length counts world coordinate units. Use an
  // exact hidden world point for that unit, independent of the active frame
  // and of any distance in the input that could vanish during a drag.
  let unit:GgbRef|undefined;
  function length(s:Scalar):Scalar{
    unit??=emit({kind:'点',body:'(1,0,0)'});
    return {body:'('+s.body+'*x('+unit.label+'))',dimension:1};
  }
  function scalar(expr:GgbExpression):Scalar{
    const value=compile(expr);
    if(!('kind' in value))return value;
    const dimension=value.kind==='长度'||value.kind==='线段'?1:
      value.kind==='常数'||value.kind==='数值'?0:undefined;
    if(dimension===undefined)throw new Error('内联算式需要数值或长度');
    return {body:value.label,dimension};
  }
  function compile(expr:GgbExpression):GgbRef|Scalar{
    if('atom' in expr){
      const ref=lookup(expr.atom);
      if(!ref)throw new Error('所需的 GGB 输入缺失或无法转换 '+expr.atom);
      return ref;
    }
    const {op,args}=expr;
    if(geometry.has(op))return call(op,args.map(argument));
    let a=scalar(args[0]);
    if(op==='sqrt'){
      if(a.dimension%2)throw new Error('开方需要偶数长度量纲');
      return {body:'sqrt('+a.body+')',dimension:a.dimension/2};
    }
    if(args.length===1)return op==='+'?a:{body:'(-'+a.body+')',dimension:a.dimension};
    let b=scalar(args[1]);
    if(op==='+'||op==='-'){
      if(a.dimension===0&&b.dimension===1)a=length(a);
      if(a.dimension===1&&b.dimension===0)b=length(b);
      if(a.dimension!==b.dimension)throw new Error('内联加减两项量纲不符');
    }else if(op==='/'&&a.dimension===0&&b.dimension===1)a=length(a);
    const dimension=a.dimension+(op==='*'?b.dimension:op==='/'?-b.dimension:0);
    return {body:'('+a.body+op+b.body+')',dimension};
  }
  function argument(expr:GgbExpression):GgbRef{
    const value=compile(expr);
    if('kind' in value)return value;
    if(value.dimension!==0&&value.dimension!==1)throw new Error('内联参数仅支持纯数或长度');
    return emit({kind:value.dimension?'长度':'数值',body:'Scalar('+value.body+')'});
  }
  return argument(ggbSyntax(raw));
}
