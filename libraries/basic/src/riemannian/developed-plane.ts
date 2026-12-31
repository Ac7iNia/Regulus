import {fraction,times,univariate as U,type Rational} from '@projective3d/library';
import type {completePlane} from './hadamard-plane.ts';

type Poly=Rational[];
const minus=fraction(-1n);
const integral=(p:Poly)=>['0',...p.map((x,i)=>U.encode(U.divide(x,fraction(BigInt(i+1)))))];

// Recover the sole possible square root with s(0)=1, then check its
// polynomial identity. Strict positivity of the determinant excludes zeros.
function positiveSquareRoot(p:Poly){
  if(p.length%2!==1||p[0][0]<=0n)return;
  const normalized=U.scale(p,U.divide(U.one,p[0])),s=[U.one];
  for(let k=1;k<=Math.floor(p.length/2);k++){
    let v=normalized[k];
    for(let j=1;j<k;j++)v=U.difference(v,times(s[j],s[k-j]));
    s.push(U.divide(v,fraction(2n)));
    if(s[k].some(x=>x.toString(2).length>2048))return;
  }
  if(U.add(U.product(s,s),U.scale(normalized,minus)).length)return;
  return s;
}

// E dx² + 2F dx dy + C dy² = K dX² + C dY², where
// X'=s(x)>0 and Y=y+integral(F/C). A positive polynomial has a positive
// minimum, so X maps R onto R. The triangular isometry is a global bijection,
// giving a unique minimizing straight segment between every pair of images.
export function developPlane({axis,polynomial}:NonNullable<ReturnType<typeof completePlane>>){
  if(!polynomial)return;
  try{
    const {e,f,h}=polynomial;
    if(h.length!==1||h[0][0]<=0n)return;
    const slope=U.scale(f,U.divide(U.one,h[0]));
    const d=U.add(e,U.scale(U.product(f,slope),minus));
    const s=positiveSquareRoot(d);
    if(s)return {axis,scales:[U.encode(d[0]),U.encode(h[0])],x:integral(s),shear:integral(slope)};
  }catch{/* Outside the bounded polynomial family. Retain numerical semantics. */}
}
