import {ggbSyntax,type GgbExpression} from './ggbInline.ts';
import {decimal} from './ggbSlider.ts';
import type {GgbRecipe,GgbRef} from './ggbTypes.ts';

// A one-component row is a scalar. Three components are world coordinates
// or vector components, with length exponent tracked across each operation.
type Row={values:string[];dimension:number};
const scalar=(text:string,dimension=0):Row=>({values:[text],dimension});

// Recognize two weights with a common denominator equal to their signed
// numerator sum. Affine evaluates both weights once, rather than once per
// coordinate. No factors disappear, even when the denominator vanishes.
function weightedPair(tree:GgbExpression,lookup:(key:string)=>GgbRef|undefined,read:(expr:GgbExpression)=>Row){
  if(!('op' in tree)||tree.op!=='+'||tree.args.length!==2)return;
  function term(expr:GgbExpression){
    if(!('op' in expr)||expr.op!=='*')return;
    const [weight,point]=expr.args;
    if(!('atom' in point))return;
    const negative='op' in weight&&weight.op==='-'&&weight.args.length===1;
    const fraction=negative?weight.args[0]:weight;
    if(!('op' in fraction)||fraction.op!=='/')return;
    const [numerator,denominator]=fraction.args;
    if(!('atom' in numerator))return;
    return {point:point.atom,weight,negative,numerator:numerator.atom,denominator};
  }
  const a=term(tree.args[0]),b=term(tree.args[1]);
  if(!a||!b||b.negative)return;
  const denominator=a.denominator;
  if(!('op' in denominator)||denominator.op!==(a.negative?'-':'+')||denominator.args.length!==2||
     JSON.stringify(denominator)!==JSON.stringify(b.denominator))return;
  const [p,q]=denominator.args;
  if(!('atom' in p)||!('atom' in q))return;
  if(!(p.atom===b.numerator&&q.atom===a.numerator||!a.negative&&p.atom===a.numerator&&q.atom===b.numerator))return;
  const u=lookup(a.point),v=lookup(b.point);
  if(u?.kind!=='点'||v?.kind!=='点')return;
  const left=read(a.weight),right=read(b.weight);
  if(left.values.length!==1||right.values.length!==1||left.dimension||right.dimension)return;
  return {kind:'点',body:'Affine('+[u.label,v.label,left.values[0],right.values[0]].join(',')+')'};
}

export function ggbAffine(raw:string,vector:boolean,lookup:(key:string)=>GgbRef|undefined):GgbRecipe{
  let budget=80;
  function read(node:GgbExpression):Row{
    if(--budget<0)throw new Error('点或向量组合过长');
    if('atom' in node){
      if(/^[.\d]/.test(node.atom))return scalar(decimal(node.atom));
      const ref=lookup(node.atom);
      if(!ref)throw new Error('未找到点或向量组合的输入 '+node.atom);
      const {kind,label}=ref;
      if(kind==='点'||kind==='向量')return {values:['x','y','z'].map(axis=>axis+'('+label+')'),dimension:1};
      if(kind==='数值'||kind==='常数')return scalar(label);
      if(kind==='长度'||kind==='线段')return scalar(label,1);
      throw new Error('点或向量组合的输入类型无效');
    }
    const {op,args}=node;
    if(!['+','-','*','/'].includes(op))throw new Error('点或向量组合仅支持四则运算');
    const a=read(args[0]);
    if(args.length===1)return {values:a.values.map(x=>'('+op+x+')'),dimension:a.dimension};
    const b=read(args[1]);
    let dimension=a.dimension;
    if(op==='+'||op==='-'){
      if(a.values.length!==b.values.length||dimension!==b.dimension)throw new Error('加减项的类型或量纲不符');
    }else{
      if(b.values.length!==1&&(op==='/'||a.values.length!==1))throw new Error('只允许数乘或除以标量');
      dimension+=op==='*'?b.dimension:-b.dimension;
    }
    // Preserve the original grouping, including a zero denominator even if
    // identical factors would cancel symbolically. Never renormalize weights.
    const values=Array.from({length:Math.max(a.values.length,b.values.length)},(_,i)=>
      '('+(a.values[i]??a.values[0])+op+(b.values[i]??b.values[0])+')');
    return {values,dimension};
  }
  const tree=ggbSyntax(raw,true);
  const pair=!vector&&weightedPair(tree,lookup,read);
  if(pair)return pair;
  const {values,dimension}=read(tree);
  if(values.length!==3||dimension!==1)throw new Error('点或向量组合需要三个长度分量');
  const body=(vector?'Vector(':'(')+values.join(',')+')';
  if(body.length>4096)throw new Error('点或向量组合过长');
  return {kind:vector?'向量':'点',body};
}
