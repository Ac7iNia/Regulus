import type {NumericMode} from '@projective3d/contracts';
import {dd,JetProgram,type JetInstruction,type JetOrder} from '@projective3d/library';
import {compile,type Expr} from '../expressions.ts';

// Use the parser's bounded cache as the owner. No camera, active frame or
// variable names in other documents participate in chart resolution.
type Entry={program:JetProgram,view?:JetProgram};
const cache=new WeakMap<readonly Expr[],Map<string,Entry>>();
function expose(entry:Entry):JetProgram{
  const {program,view}=entry;
  if(program.results.length!==1)return program;
  // A scalar ODE reference can replace its local register array. Reuse
  // the same view until that happens, keeping the canonical tape isolated.
  if(view&&view.registers===program.registers)return view;
  const fields=Object.getOwnPropertyDescriptors(program);
  fields.registers.writable=true;
  const copy:JetProgram=Object.create(JetProgram.prototype,fields);
  entry.view=Object.preventExtensions(copy);
  return copy;
}
export function chartProgram(expressions:readonly string[],dimension:2|3,order:JetOrder,mode:NumericMode){
  const {trees}=compile('MetricChart'+dimension,expressions);
  let variants=cache.get(trees);
  if(!variants)cache.set(trees,variants=new Map());
  const key=dimension+'/'+order+'/'+mode,hit=variants.get(key);
  if(hit)return expose(hit);
  const code:JetInstruction[]=[],ids=new Map<Expr,number>();
  for(const root of trees){
    const stack:[Expr,boolean][]=[[root,false]];
    while(stack.length){
      const [node,emit]=stack.pop()!;
      if(ids.has(node))continue;
      if(!emit&&(node.op==='binary'||node.op==='unary'||node.op==='power')){
        stack.push([node,true],[node.a,false]);
        if(node.op==='binary')stack.push([node.b,false]);
        continue;
      }
      ids.set(node,code.length);
      switch(node.op){
        case 'local':code.push(node);break;
        case 'literal':{
          const token=node.text==='pi'?'3.141592653589793238462643383279502884':node.text==='e'?'2.718281828459045235360287471352662498':node.text;
          code.push({op:'constant',value:dd(token),literal:node.text});break;
        }
        case 'unary':case 'power':code.push({...node,a:ids.get(node.a)!});break;
        case 'binary':code.push({...node,a:ids.get(node.a)!,b:ids.get(node.b)!});break;
        default:throw new Error('坐标图含未绑定的对象');
      }
    }
  }
  const program=new JetProgram(code,trees.map(t=>ids.get(t)!),dimension,order,mode);
  // Shared by pointwise jets, the geodesic compiler and exact domain checks.
  // Freeze only the lowered tape's own data. Workspaces remain per caller.
  program.registers.forEach(Object.freeze);
  Object.freeze(program.registers);
  Object.freeze(program.results);
  const {basis}=program;
  basis.products.forEach(Object.freeze);
  Object.freeze(basis.products);
  Object.freeze(basis.degree);
  Object.freeze(basis.factorial);
  Object.freeze(basis);
  Object.freeze(program);
  const entry={program};
  variants.set(key,entry);
  return expose(entry);
}
