import type {AlgebraValue as Value} from './types.ts';
import {mathLimits} from '@projective3d/contracts';
import {Ring} from '@projective3d/library';
import {equationArithmetic} from './geometry.ts';
import {selectedArithmetic,selectedLiteral} from './worksheetKernel.ts';
import {classicalArithmetic,classicalEqual} from './classicalArithmetic.ts';
import {binary,largeBinary,encodeScalar,imaginaryUnit,one,parseComponent,scalar,scalarValue,zero} from './scalar.ts';
import {sparseLiteral} from './sparseMatrix.ts';
import {checkShape,denseCommands,matrix,matrixAxis,matrixOperation} from './matrices.ts';

type Resolve=(name:string)=>Value|undefined;
type Call=(id:string,args:string[],resolve:Resolve)=>Value|undefined;
type Result={name?:string;value?:Value;error?:string;equation?:boolean};
type Domain='R'|'C'|'Q';
const namePattern=/^[a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*$/;
const greek='alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split(' ');
const letters='αβγδεζηθικλμνξοπρστυφχψω';
const commands=new Map(Object.entries({
  coloneq:':=',coloneqq:':=',colon:':',ratio:':',cdot:'*',times:'*',div:'/',det:'Det',
  left:'',right:'',mleft:'',mright:'',displaystyle:'',quad:' ',qquad:' ',lparen:'(',rparen:')',lbrack:'[',rbrack:']',
  le:'<=',leq:'<=',ge:'>=',geq:'>=',ne:'!=',neq:'!=',lt:'<',gt:'>',sin:'sin',cos:'cos',exp:'exp',ln:'ln',log:'log',
  varphi:'ϕ',varepsilon:'ϵ',vartheta:'ϑ',varrho:'ϱ',imaginaryI:'i',exponentialE:'e'
}));
greek.forEach((word,i)=>{
  commands.set(word,letters[i]);
  commands.set(word[0].toUpperCase()+word.slice(1),letters[i].toUpperCase());
});
const maxDepth=48;
export function formulaTooLong(input:string){
  if(input.length<=16384)return false;
  if(input.length>mathLimits.requestBytes)return true;
  if(/^\s*(?:[\wΑ-Ωα-ωϕϵϑϱ]+\s*(?::=|≔|=)\s*)?ClassifyLarge\s*\(/.test(input))return false;
  return input.length>65536&&!/(?:Large|Sparse)Matrix\s*\(/.test(input)||!/(?:Field)?Matrix\s*(?:\(|\})/.test(input);
}

// Keep multi-letter names intact. Geometry's implicit coordinate products
// would silently change worksheet names such as "uv" inside a fraction.
export function normalizeExpression(input:string):string{
  if(formulaTooLong(input))return input.trim();
  const text=input.trim().replace(/[−–]/g,'-').replace(/[×·⋅]/g,'*').replace(/÷/g,'/').replace(/≔/g,':=')
    .replace(/[₀-₉]+/g,digits=>'_'+[...digits].map(c=>'₀₁₂₃₄₅₆₇₈₉'.indexOf(c)).join(''))
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,digits=>'^'+[...digits].map(c=>'⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)).join(''))
    .replace(/\\left\s*\[\s*\\begin\{array\}\{c+\}([\s\S]*?)\\end\{array\}\s*\\right\s*\]/g,
      (_,body:string)=>'\\begin{bmatrix}'+body+'\\end{bmatrix}')
    .replace(/\\begin\{([bpv]?matrix)\}([\s\S]*?)\\end\{\1\}/g,(_,env:string,body:string)=>{
      const rows=body.trim().replace(/\\\\\s*$/,'').split(/\\\\/);
      const matrix='['+rows.map(row=>'['+row.replaceAll('&',',')+']').join(',')+']';
      return env==='vmatrix'?'Det('+matrix+')':matrix;
    })
    .replace(/\\(?:,|;|!|:| )/g,' ')
    .replace(/\\([a-zA-Z]+)/g,(all,word)=>commands.get(word)??all)
    .replace(/\\(?:mathrm|operatorname|mathit|mathbb|text)\s*\{([^{}]*)\}/g,'$1')
    .replace(/:\s*=/g,':=').replace(/(?<=[Α-Ωα-ωϕϵϑϱ])\s+(?=_)/g,'').replace(/_\s*\{\s*(\d+)\s*\}/g,'_$1');
  // Read fractions recursively. Other braces are still needed as
  // argument delimiters, including superscripts in a fraction numerator.
  let at=0;
  function group(depth:number):string{
    if(depth>maxDepth)throw new Error('公式嵌套过深');
    let out='';
    while(at<text.length&&text[at]!=='}'){
      const match=text[at]==='\\'&&/^\\[dt]?frac\b/.exec(text.slice(at));
      if(match){
        at+=match[0].length;
        const part=()=>{
          while(/\s/.test(text[at]??''))at++;
          if(text[at]!=='{')throw new Error('分数缺少花括号 {...}');
          at++;
          const result=group(depth+1);
          if(text[at++]!=='}')throw new Error('分数未闭合');
          return result;
        };
        out+='(('+part()+')/('+part()+'))';
      }else if(text[at]==='{'){
        at++;
        out+='('+group(depth+1)+')';
        if(text[at++]!=='}')throw new Error('花括号未闭合');
      }else out+=text[at++];
    }
    return out;
  }
  try{
    const result=group(0);
    if(at===text.length)return result.trim();
  }catch{
    // Leave an incomplete draft readable; the evaluator will still see
    // the definition name and report syntax errors only when requested.
  }
  return text;
}

// Delimit at top level only. Constructor arguments stay as source text,
// even when an argument contains a matrix, a vector or a nested call.
export function argumentsOf(source:string,start:number){
  const args:string[]=[],stack:string[]=[];
  let from=start+1;
  for(let i=start;i<source.length;i++){
    const ch=source[i];
    if(ch==='('||ch==='['){
      stack.push(ch==='('?')':']');
      if(stack.length>maxDepth)throw new Error('公式嵌套过深');
    }else if(ch===')'||ch===']'){
      if(stack.pop()!==ch)throw new SyntaxError('括号不匹配');
      if(!stack.length){
        const last=source.slice(from,i).trim();
        if(last||args.length)args.push(last);
        if(args.some(arg=>!arg))throw new SyntaxError('缺少参数');
        return {args,end:i+1};
      }
    }else if(ch===','&&stack.length===1){
      args.push(source.slice(from,i).trim());
      from=i+1;
    }
  }
  throw new SyntaxError('括号未闭合');
}

// Parse shape once for both worksheet scalars and FieldMatrix. Only the
// latter can choose how to interpret a fraction in a finite field.
export function matrixRows(args:string[],explicit=false,large=false):string[][]{
  const limit=large?mathLimits.matrixDenseAxisLimit:matrixAxis;
  let expectedWidth:number|undefined;
  if(explicit&&args.length&&!/^[[(]/.test(args[0])){
    const size=(raw:string)=>{
      const n=Number(raw);
      if(!/^\d+$/.test(raw)||n<1||n>limit)throw new Error('矩阵行列数须为 1 至 '+limit+' 的整数');
      return n;
    };
    const height=size(args[0]),width=args.length===1?height:size(args[1]);
    if(args.length<=2)return Array.from({length:height},(_,i)=>
      Array.from({length:width},(_,j)=>args.length===1&&i===j?'1':'0'));
    if(args.length!==height+2)throw new Error('矩阵行数与声明不符');
    args=args.slice(2);
    expectedWidth=width;
  }else if(args.length===1&&/^\[\s*\[/.test(args[0])){
    const outer=argumentsOf(args[0],0);
    if(outer.end!==args[0].length)throw new SyntaxError('矩阵格式无效');
    args=outer.args;
  }
  if(!args.length||args.length>1024)throw new Error('矩阵需要 1 至 1024 行');
  return args.map(row=>{
    if(!/^[[(]/.test(row))throw new SyntaxError('需要矩阵行');
    const {args:cells,end}=argumentsOf(row,0);
    if(end!==row.length)throw new SyntaxError('矩阵格式无效');
    checkShape(args.length,cells.length,!explicit);
    if(explicit&&args.length*cells.length>1024&&Math.max(args.length,cells.length)>limit)
      throw new Error('矩阵行列数须为 1 至 '+limit+' 的整数');
    expectedWidth??=cells.length;
    if(cells.length!==expectedWidth)throw new Error('矩阵各行长度须一致并符合声明');
    return cells;
  });
}

const matrixOps=new Set([...denseCommands,'Rank','Transpose','Inverse','Kernel','Ker','ker','Image','Im','im','Add','Multiply','Solve']);
const pairedMatrixOps=new Set(['Add','Multiply','Solve','Subtract']);
export const inlineMatrix=(s:string)=>/^(?:\(\s*)*(?:(?:Field|Large|Sparse)?Matrix|Inverse|Transpose|Add|Multiply|Solve|Subtract|Conjugate|DualTransform|Rref|Inertia)\s*\(/.test(s);
export const isMatrix=(v?:Value)=>v?.kind==='matrix'||v?.kind==='fieldMatrix'||(v?.owner as Value|undefined)?.family==='matrix';
function matrixLookup(id:string,resolve:Resolve,evalCell:(arg:string)=>Value,args:string[]):Resolve{
  if(args.length!==(pairedMatrixOps.has(id)?2:1)||!args.some(inlineMatrix))return resolve;
  const cache=new Map<string,Value>();
  // Evaluate commands before dispatch so the outer operation owns the result.
  // Solve may return a solution family. Other overloads may produce non-matrices.
  for(const raw of args)if(inlineMatrix(raw)&&!cache.has(raw)){
    const v=evalCell(raw);
    if(!isMatrix(v))throw new Error('需要矩阵结果');
    cache.set(raw,v);
  }
  return raw=>cache.get(raw)??resolve(raw);
}

const priority=new Map([['+',1],['-',1],['*',2],['/',2],['^',4]]);
function evaluator(domain:Domain,resolve:Resolve,call:Call){
  let ring:Ring|undefined;
  // A named geometry import can populate an entire matrix. Only share it
  // across the current expression, never across worksheet edits.
  let matrices:Map<string,Value|undefined>|undefined;
  const matrixName:Resolve=key=>{
    matrices??=new Map();
    if(!matrices.has(key))matrices.set(key,resolve(key));
    return matrices.get(key);
  };
  function operate(op:string,a:Value,b:Value,large:boolean){
    if(a.kind==='ringPolynomial'||b.kind==='ringPolynomial')return classicalArithmetic(op,a,b);
    if(a.kind==='polynomial'||b.kind==='polynomial')return equationArithmetic(ring??=new Ring([...'xyzw']),op,a,b);
    if(a.algebraic||b.algebraic)return selectedArithmetic(op,a,b);
    const extended=large||a.matrixMode==='extended'||b.matrixMode==='extended';
    return encodeScalar((extended?largeBinary:binary)(op,scalar(a),scalar(b)),extended);
  }
  // Generated cells also consume the shared budget. Reject huge nested
  // expansions without lifting the scalar-only expression limit.
  let budget=1+1024,cellsLeft=4*mathLimits.matrixDenseAxisLimit**2;
  function evaluate(source:string,level=0,inMatrix=false,wide=false):Value{
    let at=0;
    const spaces=()=>{while(/\s/.test(source[at]??''))at++;};
    function expression(minimum:number,depth:number):Value{
      if(depth>maxDepth)throw new Error('公式嵌套过深');
      if((inMatrix?--cellsLeft:--budget)<0)throw new Error('计算步骤超出上限');
      function readCells(args:string[],explicit=false,large=false){
        const rows=matrixRows(args,explicit,large).map(row=>row.map(cell=>{
          if(cell!=='0'&&cell!=='1'){
            const v=evaluate(cell,depth+1,explicit||inMatrix,large);
            if(large&&v.kind==='scalar'&&v.algebraic)return v;
            return scalar(v);
          }
          if((explicit||inMatrix?--cellsLeft:--budget)<0)throw new Error('计算步骤超出上限');
          return cell==='1'?one:zero;
        }));
        if(rows.every(row=>row.every(x=>!('kind' in x))))
          return matrix(rows as (typeof one)[][],large);
        return selectedLiteral(rows.map(row=>row.map(x=>'kind' in x?x:encodeScalar(x,true))));
      }
      spaces();
      const ch=source[at];
      let value:Value;
      if(ch==='+'||ch==='-'){
        at++;
        const operand=expression(3,depth+1);
        if(operand.kind==='polynomial'||operand.kind==='ringPolynomial')value=ch==='-'?operate('*',scalarValue(binary('-',zero,one)),operand,wide):operand;
        else if(ch==='-')value=operate('-',scalarValue(zero),operand,wide);
        else value=operand.kind==='scalar'&&operand.algebraic?operand:encodeScalar(scalar(operand),wide||operand.matrixMode==='extended');
      }else if(ch==='('){
        at++;
        value=expression(0,depth+1);
        spaces();
        if(source[at++]!==')')throw new SyntaxError('括号不匹配');
      }else if(ch==='['){
        const {args,end}=argumentsOf(source,at);
        at=end;
        value=readCells(args);
      }else{
        const token=/^(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-ZΑ-Ωα-ωϕϵϑϱ][a-zA-ZΑ-Ωα-ωϕϵϑϱ0-9]*(?:_\d+)*)/.exec(source.slice(at))?.[0];
        if(!token)throw new SyntaxError('需要数字, 名称或括号');
        at+=token.length;
        spaces();
        if(/^[\d.]/.test(token))value=encodeScalar([parseComponent(token,wide),zero[1]],wide);
        else if(source[at]==='('){
          const {args,end}=argumentsOf(source,at);
          at=end;
          const nested=(input:string)=>evaluate(input,depth+1,inMatrix);
          if(token==='Matrix'||token==='LargeMatrix')value=readCells(args,true,token==='LargeMatrix');
          else if(token==='SparseMatrix')value=sparseLiteral(args,raw=>argumentsOf(raw,0),s=>scalar(evaluate(s,depth+1,true)));
          else if(token==='Det'||token==='Determinant'){
            if(args.length!==1)throw new Error('行列式需要一个矩阵');
            const lookup=matrixLookup(token,matrixName,nested,args);
            const result=call(token,args,lookup);
            if(result)value=result;
            else{
              const input=inlineMatrix(args[0])?lookup(args[0])!:nested(args[0]);
              if(args[0].startsWith('[')&&Array.isArray(input.entries)&&input.entries.length>mathLimits.compactMatrixAxis)
                throw new Error('直接输入行列式支持 8 阶以内, 更大矩阵请使用 Matrix');
              value=matrixOperation('Det',input);
            }
          }else{
            const result=call(token,args,matrixOps.has(token)?matrixLookup(token,matrixName,nested,args):resolve);
            if(!result)throw new SyntaxError('未识别的构造 '+token);
            value=result;
          }
        }else if(token==='i'&&domain==='C')value=scalarValue(imaginaryUnit);
        else{
          const result=resolve(token);
          if(!result)throw new SyntaxError(token==='i'?'虚数单位需要复数域':'未定义 '+token);
          value=result;
        }
      }
      for(;;){
        spaces();
        // Numeric coefficients are unambiguous. Never split a multi-letter
        // name or guess that an unresolved function was multiplication.
        const implicit=/[\d)]/.test(source.slice(0,at).trimEnd().slice(-1))&&/[a-zA-ZΑ-Ωα-ωϕϵϑϱ(]/.test(source[at]??'');
        const op=implicit?'*':source[at],rank=priority.get(op);
        if(rank===undefined||rank<minimum)return value;
        if(!implicit)at++;
        const right=expression(op==='^'?rank:rank+1,depth+1);
        value=operate(op,value,right,wide);
      }
    }
    const result=expression(0,level);
    if(at!==source.length)throw new SyntaxError('表达式未完整解析');
    return result;
  }
  return evaluate;
}

export function evaluateExpression(input:string,domain:Domain,resolve:Resolve,call:Call):Result{
  let text=normalizeExpression(input);
  const result:Result={};
  const assignment=text.indexOf(':=');
  if(assignment>=0){
    const name=text.slice(0,assignment).trim();
    if(!namePattern.test(name))return {error:'定义左侧需要合法名称'};
    result.name=name;
    text=text.slice(assignment+2).trim();
  }
  if(formulaTooLong(input))return {...result,error:'公式过长'};
  const trailing=text.endsWith('=')&&!text.endsWith('==');
  if(trailing)text=text.slice(0,-1).trim();
  // Only relations at the outer level belong to the worksheet statement.
  // Solve(x=1,x) and Classify(a*x=1,x,a) own their inner relation.
  const parts:string[]=[];
  let depth=0,start=0,equation=false;
  for(let i=0;i<text.length;i++){
    if(text[i]==='('||text[i]==='[')depth++;
    if(text[i]===')'||text[i]===']')depth--;
    if(!depth&&text[i]==='='){
      if(text[i+1]!=='=')equation=true;
      else{parts.push(text.slice(start,i));start=i+2;i++;}
    }
  }
  parts.push(text.slice(start));
  const requested=!!result.name||trailing||parts.length>1;
  try{
    if(result.name==='i'&&domain==='C')throw new Error('复数域中 i 为虚数单位');
    if(equation){
      if(!result.name&&parts.length===1)return {equation:true};
      throw new Error('定义或判等中不能嵌入方程');
    }
    if(parts.length>2||parts.some(part=>!part.trim()))throw new SyntaxError('需要完整表达式');
    if(/^Symbol\s*\(\s*\)$/.test(text)){
      if(!result.name)throw new Error('请为自由符号指定名称');
      return {...result,value:{kind:'symbol',display:result.name}};
    }
    const evaluate=evaluator(domain,resolve,call);
    const value=evaluate(parts[0]);
    if(parts.length===1)return {...result,value};
    const right=evaluate(parts[1]);
    if(value.kind==='ringPolynomial'||right.kind==='ringPolynomial'){
      const equal=classicalEqual(value,right);
      return {...result,value:{kind:'boolean',display:equal?'真':'假',equal}};
    }
    if(value.algebraic||right.algebraic){
      const difference=selectedArithmetic('-',value,right);
      const equal=difference.real==='0'&&difference.imaginary==='0';
      return {...result,value:{kind:'boolean',display:equal?'真':'假',equal}};
    }
    const a=scalar(value),b=scalar(right);
    const equal=a.every(([n,d],i)=>n===b[i][0]&&d===b[i][1]);
    return {...result,value:{kind:'boolean',display:equal?'真':'假',equal}};
  }catch(error){
    // An ordinary unknown formula remains a manuscript entry. Explicit
    // definitions and evaluation requests always receive a diagnostic.
    if(error instanceof SyntaxError&&!requested)return {};
    return {...result,error:error instanceof Error?error.message:'表达式无效'};
  }
}
