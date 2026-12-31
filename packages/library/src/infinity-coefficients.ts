import type {CoefficientField} from './equations.ts';
import type {Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {negate,one,zero,type Poly} from './roots.ts';
import type {RadicalField} from './selected-field.ts';

// Adjoin the coefficient coordinates to the full affine chart. Their
// square-free equations give reduced fibres. Each complex local algebra
// above the chosen embedding therefore has its original length. Other
// embeddings must remain distinguishable until the pointwise test.
export function coefficientModel(field:CoefficientField|RadicalField){
  const moduli:Poly[]=[],selected:string[]=[];
  const primitive='f' in field;
  if(primitive){
    moduli.push(field.f);
    selected.push(field.encode([zero,one]));
  }else for(let bit=1;bit<field.dimension;bit*=2){
    const generator=[...Array(bit).fill(zero),one];
    const square=field.mul(generator,generator);
    if(square.length!==1||square[0][0]<=0n)throw new Error('多二次基元的平方未通过检查');
    moduli.push([negate(square[0]),zero,one]);
    selected.push(field.encode(generator));
  }
  function equations(r:Ring){
    return moduli.map((f,i)=>{
      const row:P=new Map();
      f.forEach((q,k)=>r.append(row,r.names.map((_,j)=>j===3+i?k:0),q));
      return row;
    });
  }
  function append(r:Ring,p:P,powers:number[],s:string){
    field.read(s).forEach((q,k)=>{
      if(q[0])r.append(p,[...powers,...moduli.map((_,i)=>primitive?k:(k>>i)&1)],q);
    });
  }
  return {names:moduli.map((_,i)=>'_field'+i),equations,append,selected};
}
