import type {DisplayVector3,GeometryValue,KernelPort} from '@projective3d/contracts';
import {svdSmall} from './numeric-fit.ts';
import {dual,checkedInverse} from './numeric-polarity.ts';
import {apply,klein,normalize,product,wedge} from './numeric-projective.ts';
import {realEntries,skew,type Matrix,type Row} from './numeric-map-matrix.ts';
import {cross,NumericCheck,uncertain} from './numeric-vector.ts';

export type Family=NonNullable<GeometryValue['previewLineFamily']>;
export function familyData(v:GeometryValue,kernel:KernelPort):Family{
  if(v.previewLineFamily)return v.previewLineFamily;
  const f=v.lineFamily;
  if(!f||f.enumerated||!f.real)return uncertain();
  // Read exact coefficients, never the display basis or sampled members.
  if(f.quadratic)return {constraints:[],quadratic:realEntries(f.quadratic,kernel)};
  return {constraints:realEntries(f.constraints,kernel).map(normalize),basis:realEntries(f.basis,kernel)};
}

// An m-row linear section needs m well separated nonzero singular values.
// Dependence is not resolved by silently dropping a constraint.
export function kernelBasis(rows:Matrix,check:NumericCheck){
  const m=rows.length,svd=svdSmall(rows);
  if(!svd?.converged||m<1||m>5||svd.right.length!==6)return uncertain();
  const {singularValues:s,right}=svd,gap=s[m-1]-s[m];
  if(!(gap>s[0]*check.resolution))return uncertain();
  check.amplify(s[0]/gap);
  // A coordinate plane with a single nonzero coefficient fixes that
  // coordinate structurally. Jacobi rotations can leave roundoff there,
  // which would otherwise turn a line at infinity into a remote line.
  const fixed=rows.filter(row=>row.filter(x=>x!==0).length===1).map(row=>row.findIndex(x=>x!==0));
  const basis=right.slice(m).map(v=>v.map((x,j)=>fixed.includes(j)?0:x));
  for(const v of basis)for(const row of rows)check.measure(product(row,v)/Math.hypot(...row));
  return basis;
}

export function resolvedLine(p:Row,rows:Matrix,check:NumericCheck){
  const l=normalize(p);
  const defects=[klein(l),...rows.map(row=>product(l,row))];
  if(defects.some(x=>!(Math.abs(x)<=16*check.resolution)))return uncertain();
  check.measure(...defects);
  return l;
}

// The binary restriction a*x²+b*x*y+c*y² has two isolated real directions
// only away from the discriminant. Projective pairs keep x=0 and y=0 valid.
export function secants([u,v]:Matrix,rows:Matrix,check:NumericCheck){
  const a=klein(u),b=product(u,dual(v)),c=klein(v);
  const disc=b*b-4*a*c;
  if(!(disc>32*check.resolution*Math.max(Math.abs(a),Math.abs(b),Math.abs(c))))return uncertain();
  const root=Math.sqrt(disc),q=-.5*(b+(b<0?-root:root));
  check.amplify(4/root);
  const lines=[[q,a],[c,q]].map(([x,y])=>resolvedLine(u.map((t,i)=>x*t+y*v[i]),rows,check));
  // Compare sign-independent rank-one projectors so SVD sign flips cannot
  // exchange the two static branches. Never identify either by multiplicity.
  const projector=(l:Row)=>l.flatMap(x=>l.map(y=>x*y/product(l,l)));
  const first=projector(lines[0]),second=projector(lines[1]);
  const delta=first.map((x,i)=>x-second[i]);
  const magnitude=Math.max(...delta.map(Math.abs));
  if(!(magnitude>16*check.resolution))return uncertain();
  const pivot=delta.find(x=>Math.abs(x)>=magnitude/2)!;
  return pivot<0?lines:lines.reverse();
}

export function section(raw:Matrix,check:NumericCheck,axes?:Matrix):Family{
  const constraints=raw.map(normalize),basis=kernelBasis(constraints,check);
  if(basis.length===3){
    // A nondegenerate regulus has invertible restricted Klein form.
    const gram=basis.map(p=>basis.map(q=>product(p,dual(q))));
    checkedInverse(gram,check);
  }
  const members=basis.length===2?secants(basis,constraints,check):
    basis.length===1?[resolvedLine(basis[0],constraints,check)]:undefined;
  return {constraints,basis,members,axes};
}

// Members through x have the form x wedge y. Remove the free multiple
// of x in y using the largest coordinate, then solve in three components.
export function through(x:Row,constraints:Matrix,check:NumericCheck){
  const p=normalize(x),pivot=p.findIndex(t=>Math.abs(t)===1);
  const rows=constraints.map((row):DisplayVector3=>{
    const [x,y,z]=apply(skew(row),p).filter((_,j)=>j!==pivot);
    return [x,y,z];
  });
  let best=0,direction:DisplayVector3|undefined;
  for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++){
    const d=cross(rows[i],rows[j]),s=Math.hypot(...d);
    if(s>best){direction=d;best=s;}
  }
  if(!direction||!(best>8*check.resolution))return uncertain();
  const y=[...direction];
  y.splice(pivot,0,0);
  check.amplify(8/best);
  return resolvedLine(wedge(p,y),constraints,check);
}
