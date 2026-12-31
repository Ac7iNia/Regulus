import type {ToolSpecification} from '@projective3d/contracts';
import {brent,displayFraction,output} from '@projective3d/library';
import {realEntries} from '../numeric-map-matrix.ts';
import {apply,normalize,product,projectiveValue,wedge} from '../numeric-projective.ts';
import {NumericCheck,uncertain} from '../numeric-vector.ts';
import {field} from '../projective/quartics-field.ts';
import {directions} from './infinity.ts';

// The kernel has already certified the number and multiplicity of real
// directions. Bracket only simple real roots, in the same parameter order
// as the exact tool. Never classify a near-multiple root by a tolerance.
function parameter(w:number[],three:boolean,index:number,resolution:number){
  const [a,b,c,d]=w;
  if(!d)return uncertain(); // [0:1] and the residual quadratic use exact formulas.
  const bound=2+Math.max(Math.abs(a),Math.abs(b),Math.abs(c))/Math.abs(d);
  if(!Number.isFinite(bound))return uncertain();
  const cuts=[-bound,bound];
  if(three){
    const disc=c*c-3*b*d;
    if(!(disc>0))return uncertain();
    const q=-c-(c<0?-1:1)*Math.sqrt(disc);
    cuts.push(q/(3*d),b/q);
    cuts.sort((x,y)=>x-y);
  }
  // Scale the homogeneous residual instead of cubing a large affine t.
  const basis=(x:number)=>{
    const s=1/Math.hypot(1,x),t=x*s;
    return [s*s*s,s*s*t,s*t*t,t*t*t];
  };
  const f=(x:number)=>product(w,basis(x));
  const lo=cuts[index],hi=cuts[index+1];
  // A rounded zero at a turning point cannot identify either adjacent root.
  if(index>0&&Math.abs(f(lo))<=resolution||index+2<cuts.length&&Math.abs(f(hi))<=resolution)return uncertain();
  return brent(f,lo,hi).root;
}

export const numericDirection:NonNullable<ToolSpecification['retryNumeric']>=(definition,[curve],kernel)=>{
  const cubic=curve.cubic,i=Number(definition.parameters.scalars?.[0])-1;
  if(!cubic||!['hyperbola','ellipse'].includes(cubic.affineType??'')||!directions(cubic)[i]?.real)return uncertain();
  const check=new NumericCheck([curve]);
  const rows=[0,4,8,12].map(j=>cubic.entries.slice(j,j+4));
  const w=normalize(realEntries([rows[3]],kernel)[0]);
  const x=parameter(w,cubic.affineType==='hyperbola',i,check.resolution);

  // Recenter BEFORE rounding the matrix. Interpolating through six points
  // can have severe cancellation at a root. The rational center is just
  // a numerical seed, never an exact parameter of the requested point.
  const reverse=Math.abs(x)>1;
  const r=displayFraction(reverse?1/x:x),q='('+r+')';
  const local=field(kernel).product(reverse?rows.map(row=>row.reverse()):rows,[
    ['1','0','0','0'],[r,'1','0','0'],[q+'^2','2*'+q,'1','0'],[q+'^3','3*'+q+'^2','3*'+q,'1']
  ]);
  const m=realEntries(local,kernel);
  const [a,b,c,d]=normalize(m[3]);
  // On [-radius,radius] the derivative must keep its sign and have
  // magnitude at least |b|/2. This isolates the selected simple root.
  const radius=2*Math.abs(a/b);
  if(!(Math.abs(b)>check.resolution&&radius<1&&
    radius*(2*Math.abs(c)+3*radius*Math.abs(d))<Math.abs(b)/2))return uncertain();
  const f=(t:number)=>a+t*(b+t*(c+t*d));
  const t=radius?brent(f,-radius,radius,{tolerance:Math.min(1e-15,radius*1e-12)}).root:0;
  const residual=Math.abs(f(t));
  check.measure(residual);
  const p=apply(m,[1,t,t*t,t*t*t]),v=apply(m,[0,1,2*t,3*t*t]);
  p[3]=0;
  const size=(a:number[])=>Math.max(...a.map(Math.abs));
  const gain=2*(radius+residual/check.resolution)/Math.abs(b);
  const magnitude=(u:number[])=>size(m.map(row=>product(row.map(Math.abs),u.map(Math.abs))));
  const pError=magnitude([1,t,t*t,t*t*t])+gain*size(v);
  if(definition.kind==='point'){
    const value=projectiveValue('point',p,check,pError);
    return check.finish(output(kernel,{...value,multiplicity:1}));
  }
  const vError=magnitude([0,1,2*t,3*t*t])+gain*size(apply(m,[0,0,2,6*t]));
  const line=projectiveValue('line',wedge(p,v),check,2*(size(p)*vError+size(v)*pError),undefined,false);
  return check.finish(output(kernel,line));
};
