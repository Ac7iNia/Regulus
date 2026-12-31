import type {Equation,HomogeneousInput} from '@projective3d/contracts';
import {formPolynomial,pullback} from './common-surface.ts';
import {Ring,oversizedCoefficient} from './ideal.ts';
import {times,plus,type Rational as Q} from './polynomial.ts';
import {difference,divide,encode,negate,one,zero} from './roots.ts';

const axis=(i:number)=>[0,1,2,3].map(j=>j===i?one:zero);
const row=(q:Q[]):HomogeneousInput=>[encode(q[0]),encode(q[1]),encode(q[2]),encode(q[3])];

// A ternary form comes from a pencil of linear forms exactly when its
// three partial derivatives are dependent over the coefficient field.
// Use the kernel direction to shear the vertex to a coordinate point.
// Finally compare every coefficient after the inverse substitution.
export function pencilBasis(e:Equation){
  const axes=[0,1,2,3].filter(i=>e.terms.some(t=>t.powers[i]));
  if(axes.length===2){
    const [i,j]=axes;
    return {i,terms:e.terms,first:row(axis(i)),second:row(axis(j)),direct:true,j};
  }
  if(axes.length!==3)return;
  const form=formPolynomial(e),ring=new Ring([...'xyzw']);
  const gradient=axes.map(i=>ring.derivative(form,i));
  let pivot:Q[]|undefined,vertex:Q[]|undefined;
  const keys=new Set(gradient.flatMap(g=>[...g.keys()]));
  for(const key of keys){
    const a=gradient.map(p=>p.get(key)?.value??zero);
    if(!pivot){pivot=a;continue;}
    if(!vertex){
      const b=pivot;
      const normal=[0,1,2].map(l=>{
        const i=(l+1)%3,j=(l+2)%3;
        return difference(times(a[i],b[j]),times(a[j],b[i]));
      });
      if(normal.some(q=>q[0]))vertex=normal;
    }else if(a.reduce((s,c,i)=>plus(s,times(c,vertex![i])),zero)[0])return;
  }
  if(!vertex)return;
  const last=vertex.findLastIndex(x=>x[0]!==0n),k=axes[last];
  const [i,j]=axes.filter(t=>t!==k);
  const rows=[0,1,2,3].map(axis);
  for(const t of [i,j]){
    rows[t][k]=negate(divide(vertex[axes.indexOf(t)],vertex[last]));
    if(oversizedCoefficient(rows[t][k]))throw new Error('截线换基系数超出预算');
  }
  const terms=e.terms.filter(t=>!t.powers[k]);
  if(!terms.length)return;
  const check=pullback({degree:e.degree,terms},rows);
  if(ring.sub(formPolynomial(check),form).size)throw new Error('二元截线换基校验失败');
  return {i,j,terms,first:row(rows[i]),second:row(rows[j]),direct:false};
}
