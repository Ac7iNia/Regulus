import {mathLimits,type GeometryValue,type ScalarValue} from '@projective3d/contracts';
import {compile,polynomialInLocals,type Expr} from './expressions.ts';
import {numberOf,scalarOf} from './quantities.ts';

// Evaluate only subexpressions independent of the local coordinates. This
// recovers rational coefficients such as AB^2 or cos(theta_AB) before
// deciding whether a polynomial is exact or display-only.
export function foldCoefficients(name:string,expressions:readonly string[],evaluate:(e:Expr)=>ScalarValue){
  const refs:GeometryValue[]=[];
  const local=new Map<Expr,boolean>();
  function varies(e:Expr):boolean{
    if(local.has(e))return local.get(e)!;
    if(e.op==='binary'){
      const path:Extract<Expr,{op:'binary'}>[]=[];
      let node:Expr=e;
      while(node.op==='binary'&&!local.has(node)){path.push(node);node=node.a;}
      let dependent=varies(node);
      while(path.length){
        const part=path.pop()!;
        dependent=dependent||varies(part.b);
        local.set(part,dependent);
      }
      return dependent;
    }
    const dependent=e.op==='local'||(e.op==='unary'||e.op==='power')&&varies(e.a);
    local.set(e,dependent);return dependent;
  }
  function render(e:Expr):string{
    if(e.op==='local')return e.name;
    if(e.op==='literal'&&!['pi','e'].includes(e.text))return e.text;
    if(!varies(e)){
      const scalar=evaluate(e);
      refs.push({kind:'scalar',points:[],scalar,approximate:!scalar.exact});
      return '@'+(refs.length-1);
    }
    if(e.op==='binary'){
      // Preserve left-associative order and right-hand brackets, without
      // converting a flat sum into thousands of nested parentheses.
      const ops='+-'.includes(e.operator)?'+-':'*/';
      if(!ops.includes(e.operator))throw new Error('不支持此系数');
      let node:Expr=e;
      const path:Extract<Expr,{op:'binary'}>[]=[];
      while(node.op==='binary'&&ops.includes(node.operator)&&varies(node)){
        path.push(node);node=node.a;
      }
      const parts=[render(node)];
      for(const term of path.reverse())parts.push(term.operator,render(term.b));
      return '('+parts.join('')+')';
    }
    if(e.op==='power')return '('+render(e.a)+')^'+e.exponent;
    if(e.op==='unary')return e.operator+'('+render(e.a)+')';
    throw new Error('不支持此系数');
  }
  const {trees}=compile(name,expressions,true);
  return {expressions:trees.map(render),refs};
}

// Check the size before concatenating potentially repeated large coefficients.
export function substituteCoefficients(expressions:readonly string[],read:(index:number)=>string){
  return expressions.map(source=>{
    let length=source.length;
    return source.replace(/@(\d+)/g,(token,i)=>{
      const coefficient=read(Number(i));
      length+=coefficient.length+2-token.length;
      if(length>mathLimits.expanded)throw new Error('代入系数后表达式过长');
      return '('+coefficient+')';
    });
  });
}

// The real plotter also accepts sqrt(x) and rational functions with holes.
// Check the original syntax before folding constants. Substituting a decimal
// approximation, or cancelling a variable denominator, would change the locus.
export function algebraicEquationParameters(name:string,expressions:readonly string[],refs:readonly GeometryValue[],evaluate:(e:Expr)=>ScalarValue){
  if(!refs.every(v=>v.scalar?.exact&&!v.approximate&&v.scalar.dimension===0))return;
  if(!compile(name,expressions,true).trees.every(polynomialInLocals))return;
  const folded=foldCoefficients(name,expressions,evaluate);
  if(!folded.refs.every(v=>v.scalar?.exact&&v.scalar.dimension===0))return;
  return substituteCoefficients(folded.expressions,i=>folded.refs[i].scalar!.exact!);
}

// Convert the finite binary64 approximation to decimal polynomial syntax.
// This path is exclusively for the real preview, including homogeneous forms.
export function displayParameters(expressions:readonly string[],refs:readonly GeometryValue[]){
  return substituteCoefficients(expressions,i=>{
    const v=scalarOf(refs[i]);
    if(v.exact&&/^-?\d+(?:\/\d+)?$/.test(v.exact))return v.exact;
    const x=numberOf(v);
    if(!x&&!v.exact)throw new Error('系数精度不足, 无法确定是否为零');
    const [m,n]=Math.abs(x).toExponential().split('e'),digits=m.replace('.',''),offset=Number(n)+1;
    const decimal=offset<=0?'0.'+'0'.repeat(-offset)+digits:
      offset>=digits.length?digits.padEnd(offset,'0'):digits.slice(0,offset)+'.'+digits.slice(offset);
    return (x<0?'-':'')+decimal;
  });
}
