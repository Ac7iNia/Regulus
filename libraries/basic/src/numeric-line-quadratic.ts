import type {GeometryValue,KernelPort,ScalarValue} from '@projective3d/contracts';
import {affineFrame,apply,klein,normalize,pairs,product,wedge} from './numeric-projective.ts';
import {dual,form,matrixNorm} from './numeric-polarity.ts';
import {canonical,normalizedMatrix,pullback,type Matrix,type Row} from './numeric-map-matrix.ts';
import {NumericCheck,uncertain} from './numeric-vector.ts';
import {numberOf} from './quantities.ts';
import type {Family} from './numeric-line-section.ts';

// The Klein equation vanishes on every line. Remove that ambiguity
// before choosing the same sign convention as the exact section solver.
export function quadraticFamily(q:Matrix,check:NumericCheck):Family{
  const t=q[0][5];
  const reduced=q.map((row,i)=>row.map((x,j)=>i+j!==5?x:x-(i===1||i===4?-t:t)));
  const s=matrixNorm(reduced);
  if(!(s>check.resolution*matrixNorm(q)))return uncertain();
  check.amplify(matrixNorm(q)/s);
  const entries=canonical(reduced.flat(),check);
  const quadratic=q.map((_,i)=>entries.slice(6*i,6*i+6));
  quadratic.forEach((row,i)=>row.forEach((x,j)=>check.measure((x-quadratic[j][i])/Math.max(1,Math.abs(x)))));
  return {constraints:[],quadratic};
}

export function quadraticComplex(inputs:readonly GeometryValue[],args:ScalarValue[],kernel:KernelPort,check:NumericCheck){
  if(inputs[0].kind==='sphere'||inputs[0].kind==='quadric'){
    const [a,b]=inputs.map(v=>normalizedMatrix(form(v,kernel,check)));
    // Polarization of the second compound, symmetric without conjugation.
    const q=pairs.map(([i,j])=>pairs.map(([k,l])=>
      a[i][k]*b[j][l]+b[i][k]*a[j][l]-a[i][l]*b[j][k]-b[i][l]*a[j][k]));
    check.amplify(4/matrixNorm(q));
    return quadraticFamily(q,check);
  }
  if(args.length!==1)return uncertain();
  const {inverse}=affineFrame(inputs,kernel,check);
  const compound=pairs.map(([i,j])=>wedge(inverse[i],inverse[j]));
  const q=pairs.map(()=>Array<number>(6).fill(0));
  q[1][4]=q[4][1]=1;
  q[2][3]=q[3][2]=-numberOf(args[0]);
  const world=pullback(q,compound);
  check.amplify(matrixNorm(compound)**2*matrixNorm(q)/matrixNorm(world));
  return quadraticFamily(world,check);
}

// Solve the restriction p + z*v. The two labels are the signs in the
// quadratic formula, including when the leading coefficient is negative.
export function affineSection(p:Row,v:Row,branch:string|undefined,check:NumericCheck,q?:Matrix){
  if(branch!=='1'&&branch!=='2')return uncertain();
  const form=(x:Row)=>q?product(x,apply(q,x)):klein(x);
  const a=form(v),b=q?2*product(p,apply(q,v)):product(p,dual(v)),c=form(p);
  const scale=Math.max(Math.abs(a),Math.abs(b),Math.abs(c));
  const gain=(q?matrixNorm(q):1)*Math.max(Math.hypot(...p),Math.hypot(...v))**2;
  const noise=gain*check.resolution;
  if(!(scale>noise))return uncertain();
  let z:number;
  if(a===0){
    if(branch!=='1'||!(Math.abs(b)>noise))return uncertain();
    z=-c/b;
  }else{
    const disc=b*b-4*a*c;
    if(!(Math.abs(a)>noise&&disc>16*noise*scale))return uncertain();
    const large=-.5*(b+(b<0?-1:1)*Math.sqrt(disc));
    z=(branch==='1')===(b<0)?large/a:c/large;
  }
  const derivative=Math.abs(2*a*z+b);
  const line=normalize(p.map((x,i)=>x+z*v[i]));
  check.amplify(gain*(1+Math.abs(z))/derivative);
  check.measure(form(line)/(q?matrixNorm(q):1),(a*z*z+b*z+c)/(scale*(1+z*z)));
  return line;
}

export function basisMember(f:Family,args:ScalarValue[],check:NumericCheck){
  const basis=f.basis;
  if(!basis||f.quadratic)return uncertain();
  const index=(i:number,min:number,max:number)=>{
    const v=Number(args[i].exact);
    if(!Number.isInteger(v)||v<min||v>max)return uncertain();
    return v;
  };
  if(args.length===3&&basis.length===3){
    const i=index(2,0,1),x=numberOf(args[0]);
    return affineSection(basis[2].map((v,j)=>v+x*basis[i][j]),basis[1-i],args[1].exact,check);
  }
  if(args.length!==6||basis.length<4)return uncertain();
  const [i,j,k]=[0,1,2].map(n=>index(n,1,basis.length)-1);
  if(new Set([i,j,k]).size!==3)return uncertain();
  const h=basis.findIndex((_,n)=>n!==i&&n!==j&&n!==k);
  const x=numberOf(args[3]),y=numberOf(args[4]);
  const p=basis[h].map((v,r)=>v+x*basis[i][r]+y*basis[j][r]);
  return affineSection(p,basis[k],args[5].exact,check);
}
