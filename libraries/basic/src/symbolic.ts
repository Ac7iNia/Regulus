import type {ConstructionDefinition,GeometryValue,ScalarValue,SymbolicTerm as Term} from '@projective3d/contracts';
import {readBinary,type Expr} from './expressions.ts';
import {DomainError,quantities} from './quantities.ts';

type Calculation=ReturnType<typeof quantities>;
type Formula=NonNullable<GeometryValue['symbolic']>;

export function scalarFrame(d:ConstructionDefinition,inputs:readonly GeometryValue[]){
  const frames=new Set(inputs.map((v,i)=>v.kind==='tetrahedron'?d.inputs[i]:v.scalarFrame).filter(Boolean));
  if(frames.size>1)throw new DomainError('同一表达式的特征量请使用同一个四面体标架');
  return [...frames][0];
}

// Fold only fully bound subtrees. In particular a/a keeps its domain at a=0.
// Memoization keeps references such as f+f shared through substitutions.
export function symbolicValue(q:Calculation,refs:readonly GeometryValue[],expr:Expr,objects:readonly GeometryValue[],targetId?:string):ScalarValue|Formula{
  const number=(value:ScalarValue):Term=>({op:'number',value});
  function fold(t:Term):Term{
    if(t.op==='number'||t.op==='symbol'||t.a.op!=='number')return t;
    if(t.op==='power')return number(q.power(t.a.value,t.exponent));
    if(t.op==='unary')return number(q.unary(t.operator,t.a.value));
    return t.b.op==='number'?number(q.binary(t.operator,t.a.value,t.b.value)):t;
  }
  function bind(e:Expr):Term{
    if(e.op==='binary')return readBinary(e,bind,(operator,a,b)=>fold({op:'binary',operator,a,b}));
    if(e.op==='unary'||e.op==='power')return fold({...e,a:bind(e.a)});
    if(e.op==='input'&&refs[e.index].symbolic)return refs[e.index].symbolic!.tree;
    return number(q.evalNode(e));
  }
  function walk(tree:Term,target?:string,replacement?:Term){
    const memo=new Map<Term,Term>(),ids=new Set<string>();
    function visit(t:Term,depth:number):Term{
      if(depth>256||memo.size>=4096)throw new DomainError('符号表达式过长, 请分步代入');
      const cached=memo.get(t);
      if(cached)return cached;
      let result=t;
      if(t.op==='symbol'){
        ids.add(t.id);
        if(t.id===target&&replacement)result=replacement;
      }else if(t.op!=='number'){
        const a=visit(t.a,depth+1);
        if(t.op==='binary'){
          const b=visit(t.b,depth+1);
          result=fold({...t,a,b});
        }else result=fold({...t,a});
      }
      memo.set(t,result);
      return result;
    }
    return {tree:visit(tree,0),ids:[...ids]};
  }
  let tree=bind(expr);
  if(objects.length){
    const source=objects[0].symbolic,target=objects[1].symbolic?.tree;
    if(target?.op!=='symbol'||target.id!==targetId)throw new DomainError('第二个参数须为自由符号');
    if(!source?.ids.includes(target.id))throw new DomainError('表达式中没有这个自由符号');
    if(walk(tree).ids.includes(target.id))throw new DomainError('代入值中仍含有待替换的符号');
    tree=walk(source.tree,target.id,tree).tree;
  }
  const result=walk(tree);
  return result.tree.op==='number'?result.tree.value:result;
}

export function asFormula(tree:Term){
  const seen=new Set<Term>(),ids=new Set<string>();
  function collect(t:Term,depth:number){
    if(depth>256||seen.size>4096)throw new Error('符号表达式过大');
    if(seen.has(t))return;
    seen.add(t);
    if(t.op==='symbol')ids.add(t.id);
    else if(t.op!=='number'){
      collect(t.a,depth+1);
      if(t.op==='binary')collect(t.b,depth+1);
    }
  }
  collect(tree,0);
  return {tree,ids:[...ids]};
}
