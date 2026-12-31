import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {dual,projectiveInput} from './numeric-polarity.ts';
import {kernelBasis,type Family} from './numeric-line-section.ts';
import {normalize,product,wedge} from './numeric-projective.ts';
import {NumericCheck,uncertain} from './numeric-vector.ts';
import type {Matrix,Row} from './numeric-map-matrix.ts';

export const spanTools=new Set(['LineStar','LineField','LineFieldTriangle','LinePencil','LinePencilTriangle','PencilLines']);

// For a prescribed projective subspace on the Klein quadric every linear
// combination must be a line. Verify all pairings, not just the generators.
export function linearSpan(raw:Matrix,check:NumericCheck):Family{
  const basis=raw.map(normalize);
  if(basis.length!==2&&basis.length!==3)return uncertain();
  for(const l of basis)for(const m of basis){
    const residual=product(dual(l),m);
    if(!(Math.abs(residual)<=16*check.resolution))return uncertain();
    check.measure(residual);
  }
  return {basis,constraints:kernelBasis(basis,check),linearSpan:true};
}

// Wedge with a basis of the quotient by the point. For a pencil, restrict
// that quotient to the incident plane before forming its two generators.
function generators(p:Row,plane:Row|undefined,check:NumericCheck){
  const pivot=p.findIndex(x=>Math.abs(x)===1);
  const free=[0,1,2,3].filter(i=>i!==pivot);
  let j=-1;
  if(plane){
    const residual=product(p,plane);
    if(!(Math.abs(residual)<=8*check.resolution))return uncertain();
    check.measure(residual);
    j=free.reduce((a,b)=>Math.abs(plane[a])>=Math.abs(plane[b])?a:b);
    if(!(Math.abs(plane[j])>check.resolution))return uncertain();
    check.amplify(4/Math.abs(plane[j]));
  }
  return free.filter(i=>i!==j).map(i=>{
    const q=[0,0,0,0];
    q[i]=1;
    if(plane)q[j]=-plane[i]/plane[j];
    return wedge(p,q);
  });
}

export function spanFamily(name:string,objects:readonly GeometryValue[],kernel:KernelPort,check:NumericCheck){
  const [p,q]=objects.map(v=>normalize(projectiveInput(v.kind==='triangle'?{...v,kind:'plane'}:v,kernel,check)));
  if(name==='PencilLines')return linearSpan([p,q],check);
  const basis=generators(p,q,check);
  return linearSpan(name.startsWith('LineField')?basis.map(dual):basis,check);
}
