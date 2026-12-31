import type {ConstructionDefinition as Definition,ExactComplexInput,GeometryValue} from '@projective3d/contracts';
import {formulaText,splitArguments} from '@projective3d/basic';
import {coefficient,complexLiteral,difference,divide,encode,plus,sameLibrary,times,type Rational} from '@projective3d/library';
import {descriptor} from './toolkit.ts';
import {editExpressions} from './propertyExpressions.ts';

const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
export const pluckerLabels=['p₁₂','p₁₃','p₁₄','p₂₃','p₂₄','p₃₄'];
type Complex=readonly [Rational,Rational];
const subtract=([a,b]:Complex,[c,d]:Complex):Complex=>[difference(a,c),difference(b,d)];
const multiply=([a,b]:Complex,[c,d]:Complex):Complex=>[difference(times(a,c),times(b,d)),plus(times(a,d),times(b,c))];
const isZero=([a,b]:Complex)=>!a[0]&&!b[0];
function rationals(items:readonly ExactComplexInput[]){
  const numbers:Complex[]=[];
  for(const z of items){
    const [re,im]=typeof z==='string'?[z,'0']:z;
    if(![re,im].every(x=>/^-?\d+(?:\/[1-9]\d*)?$/.test(x)))return;
    numbers.push([coefficient(re),coefficient(im)]);
  }
  return numbers;
}

// Some constructors return the kernel's six components. Two-point lines,
// rays and segments keep just the ordered basis required by Point(l,t).
export function worldPlucker(v:GeometryValue&{plucker?:readonly ExactComplexInput[]}){
  if(v.approximate||!['line','segment'].includes(v.kind))return;
  if(v.plucker?.length===6)return v.plucker;
  if(v.points.length!==2)return;
  const values=rationals(v.points.flat());
  if(!values)return;
  const wedge=pairs.map(([i,j])=>subtract(multiply(values[i],values[j+4]),multiply(values[j],values[i+4])));
  const pivot=wedge.find(z=>!isZero(z));
  if(!pivot)return;
  const [a,b]=pivot,scale=plus(times(a,a),times(b,b));
  return wedge.map(([x,y])=>{
    const re=divide(plus(times(x,a),times(y,b)),scale);
    const im=divide(difference(times(y,a),times(x,b)),scale);
    return [encode(re),encode(im)] as const;
  });
}

export function lineFields(d:Definition){
  if(d.kind!=='line')return;
  const tool=descriptor(d.tool.name);
  if(!tool?.library||!sameLibrary(d.tool,tool.library))return;
  if(tool.command==='PluckerLine'||tool.command==='BaryLine')return pluckerLabels;
  if(tool.command==='TriangleLine')return ['u','v','w'];
}

export function editLine(d:Definition,raw:string[],definitions:readonly Definition[]){
  const labels=lineFields(d);
  if(!labels||raw.length!==labels.length)throw new Error('只能编辑原定义的直线分量');
  const count=descriptor(d.tool.name)!.inputs.length;
  const scalars=raw.map(x=>formulaText(x));
  if(scalars.some(s=>splitArguments(s).length!==1))throw new Error('每格请输入一个分量');
  if(d.parameters.expressions){
    const next=editExpressions(d,scalars,definitions);
    if(next.inputs.length!==d.inputs.length||next.inputs.some((id,i)=>id!==d.inputs[i]||
        (next.parameters.inputMembers?.[i]??null)!==(d.parameters.inputMembers?.[i]??null)))
      throw new Error('修改依赖请使用 := 重定义');
    return {...d,parameters:{...next.parameters,extent:d.parameters.extent}};
  }
  if(!d.parameters.scalars||d.inputs.length!==count||
    scalars.some(s=>/[^-\d+*/().,;^\s]/.test(s.replace(/\b(?:Complex|sqrt|alg)\s*\(/gi,'('))))
    throw new Error('分量只接受常数, 引入依赖请使用 := 重定义');
  // Reject simple rational mistakes before applying. All definitions,
  // including radicals, are checked by the existing kernel construction.
  const v=rationals(scalars.map(complexLiteral));
  if(v?.every(isZero))throw new Error('直线分量不能全为 0');
  if(v?.length===6&&!isZero(subtract(subtract(multiply(v[1],v[4]),multiply(v[0],v[5])),multiply(v[2],v[3]))))
    throw new Error('须满足 p₁₂p₃₄ - p₁₃p₂₄ + p₁₄p₂₃ = 0');
  return {...d,parameters:{...d.parameters,scalars}};
}
