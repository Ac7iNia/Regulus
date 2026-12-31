import type {ConstructionDefinition,GeometryValue,KernelPort} from '@projective3d/contracts';
import {familyData} from './numeric-line-section.ts';
import {formMatrix,pullback,readMatrix,skew,type Matrix} from './numeric-map-matrix.ts';
import {dual,form,matrixNorm,projectiveInput} from './numeric-polarity.ts';
import {apply,normalize,pointCoordinates,product,quadraticForm,transpose} from './numeric-projective.ts';
import {NumericCheck,uncertain} from './numeric-vector.ts';

export const reciprocalFields=/^(?:(?:IsoconjugatePlane|PivotQuartic|ComplexQuartic)(?:Points|Map)?|SymmetricQuartic(?:Sphere|Matrix)?(?:Frame)?)$/;
export const reciprocalPencils=new Set(['HessianQuartic','ProductQuartic','HessianQuarticFrame','ProductQuarticFrame']);
const complement=([x,y,z,w]:number[])=>[y*z*w,x*z*w,x*y*w,x*y*z];

// The source map must retain its exact ordered frame and fixed point.
// A display patch of a conjugation is insufficient for this reconstruction.
export function expandInvolution(inputs:readonly GeometryValue[]){
  const v=inputs[0];
  if(v.kind!=='isoconjugation')return inputs;
  if(!v.isoconjugation||v.approximate)return uncertain();
  const {frame,fixedPoint}=v.isoconjugation;
  const host:GeometryValue={kind:'tetrahedron',points:frame};
  const fixed:GeometryValue={kind:'point',points:[fixedPoint],coordinates:fixedPoint};
  return [host,fixed,...inputs.slice(1)];
}

export function reciprocalField(d:ConstructionDefinition,inverse:Matrix,toWorld:Matrix,inputs:readonly GeometryValue[],targetIndex:number,
  level:number,kernel:KernelPort,check:NumericCheck){
  const name=d.tool.name;
  const [fixed,target]=inputs,pencil=reciprocalPencils.has(name);
  function anchor(gain:number){
    for(let i=0;i<targetIndex;i++)check.amplify(gain,i);
  }
  function fullSupport(v:number[],gain:number,plane=false){
    const m=Math.min(...v.map(Math.abs));
    if(!(m>gain*check.resolution))return uncertain();
    if(plane&&target)check.amplify(2*gain/m,targetIndex);
    anchor(2*gain/m);
    return pencil?v.map(x=>x/v[0]):normalize(v);
  }
  // The exact pencil uses the first nonzero barycentric coefficient as 1.
  // Every coordinate must be reliably nonzero before using that convention.
  const q=pointCoordinates(fixed,kernel);
  const p=fullSupport(apply(inverse,q),matrixNorm(inverse)*Math.hypot(...q)).map(t=>t*t);
  const conjugate=(x:number[])=>complement(x).map((t,i)=>t*p[i]);
  let b:Matrix,targetGain=1,frameGain=1;
  const alternating=name.startsWith('PivotQuartic')||name.startsWith('ComplexQuartic');
  if(pencil||name.startsWith('IsoconjugatePlane')){
    const a=target?projectiveInput(target,kernel,check):[0,0,0,1];
    const rows=transpose(toWorld);
    const c=fullSupport(apply(rows,a),matrixNorm(rows)*Math.hypot(...a),true);
    if(!pencil){
      // No uncertain cancellation of a coordinate factor is allowed.
      const w=normalize(c.map((x,i)=>x*p[i]));
      const x=[1,.5,-.25,.125],y=conjugate(x);
      const factor=w[0]/(c[0]*p[0]);
      check.measure(product(w,complement(x))-factor*product(c,y));
      return (x:number[])=>product(w,complement(x));
    }
    b=c.map(x=>c.map(y=>x*y));
    targetGain=4*Math.max(...c.map(Math.abs))**2;
  }else if(target.kind==='matrix'){
    // The matrix itself is an exact input. Do not silently symmetrize a
    // numerically close but algebraically asymmetric pair of entries.
    const rows=target.matrix?.entries;
    if(target.approximate||!rows||rows.length!==4||rows.some(r=>r.length!==4))return uncertain();
    const entry=(i:number,j:number)=>{
      const x=rows[i][j];
      return typeof x==='string'?x:x[0];
    };
    if(rows.some((r,i)=>r.some((_,j)=>entry(i,j)!==entry(j,i))))return uncertain();
    b=formMatrix(readMatrix(target,kernel),false,check);
  }else{
    let matrix:Matrix;
    if(alternating){
      const rows=target.kind==='lineFamily'?familyData(target,kernel).constraints:[dual(projectiveInput(target,kernel,check))];
      if(rows.length!==1||rows[0].length!==6)return uncertain();
      matrix=skew(normalize(rows[0]));
    }else matrix=formMatrix(form(target,kernel,check),false,check);
    b=pullback(matrix,toWorld);
    const chart=target.previewFrame;
    if(target.kind==='quadric'&&chart?.kind==='tetrahedron'&&chart.ids.length===1&&chart.ids[0]===d.inputs[0]&&
        chart.components.length===10&&chart.toWorld?.length===4&&chart.toWorld.every((r,i)=>r.length===4&&r.every((x,j)=>x===toWorld[i][j]))){
      // The same ordered frame occurs on both sides of the pullback.
      // Verify the original barycentric matrix before cancelling H^-1 H.
      const original=quadraticForm(chart.components),a=b.flat(),c=original.flat();
      const ratio=product(a,c)/product(c,c);
      check.measure(...a.map((x,i)=>x/ratio-c[i]));
      b=original;
    }else{
      const norm=matrixNorm(transpose(toWorld));
      frameGain=2*matrixNorm(matrix)*norm*norm;
      targetGain=norm*norm*(target.kind==='sphere'?4:1);
    }
  }
  // X^T B Y - t prod(X) with Y_i=p_i prod_{j!=i} X_j. Diagonal
  // contributions coincide, so inspect the combined coefficient before
  // normalizing. This also rejects an unresolved zero polynomial.
  const t=pencil?level:0;
  const k=b.reduce((s,row,i)=>s+row[i]*p[i],-t);
  const terms=b.flatMap((row,i)=>row.flatMap((a,j)=>i===j?[]:[a*p[j]]));
  const scale=Math.max(Math.abs(k),...terms.map(Math.abs));
  const gain=(alternating?Math.max(...p):p.reduce((s,x)=>s+x,0))/scale;
  if(!(scale>0&&gain*check.resolution<1))return uncertain();
  // The trace adds all four diagonal errors. In the alternating case
  // those coefficients are identically zero. Keep the target and the
  // frame separate so a sensitive fixed point does not magnify every slot.
  if(target)check.amplify(gain*targetGain,targetIndex);
  anchor(gain*(frameGain+2*matrixNorm(b)*matrixNorm(inverse)*Math.hypot(...q)));
  if(pencil)check.amplify(Math.max(1,Math.abs(t))/scale);
  const field=(x:number[])=>{
    const y=conjugate(x);
    return (product(x,apply(b,y))-t*x[0]*x[1]*x[2]*x[3])/scale;
  };
  // Reapplying the involution fixes the normalized field up to the
  // indicated weight and the symmetry sign. This is a numerical residual,
  // not an assertion about singularities or the number of contained lines.
  for(const x of [[1,.5,-.25,.75],[.25,1,.75,-.5]]){
    const y=conjugate(x),factor=(alternating?-1:1)*productOf(p)*productOf(x)**2;
    const predicted=factor*field(x);
    check.measure((field(y)-predicted)/Math.max(1,Math.abs(predicted),Math.abs(factor)));
  }
  return field;
}

const productOf=(x:number[])=>x.reduce((a,b)=>a*b,1);
