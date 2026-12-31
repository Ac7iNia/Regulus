import {boxRadius} from './affine-trace.ts';
import {numeric,type Polynomial,type Rational} from './polynomial.ts';
import {add,compare,decompose,encode,midpoint,negate,one,product,quotient,rootTest,scale,
  trim,valueAt,zero,type Poly} from './roots.ts';
import {ridgeMesh} from './surface-ridge.ts';

type Square={a:number;b:number;c:number;h:Polynomial;d:Polynomial;lead:Rational};
function row(p:Polynomial,i:number){
  const result:Poly=[];
  for(const {powers:[y,z],value} of p.values())if(y===i){
    while(result.length<=z)result.push(zero);
    result[z]=value;
  }
  return trim(result);
}
function jet(p:Poly){
  const coefficients=p.map(q=>{
    const x=numeric(encode(q));
    if(!Number.isFinite(x)||q[0]&&!x)throw new Error('脊线系数超出显示范围');
    return x;
  });
  return (z:number)=>{
    let f=0,d=0;
    for(let j=coefficients.length-1;j>=0;j--){d=d*z+f;f=f*z+coefficients[j];}
    return [f,d];
  };
}

// (x-A(z)-B(z)y)^2 = D(z)(y-q(z))^(2m). The two highest y
// coefficients give a candidate q; compare every remaining coefficient
// in Q[z]. A small nonzero perturbation must not become a singular line.
export function curvedRidge({a,b,c,h,d,lead}:Square,r:number,n:number){
  const order=Math.max(...[...d.values()].map(t=>t.powers[0]));
  if(!(order>=2&&order<=12&&order%2===0))return;
  const D=row(d,order);
  if(D.length<2)return;
  const q=quotient(row(d,order-1),scale(D,[-BigInt(order),1n]));
  const A=row(h,0),B=row(h,1);
  let expected=D;
  for(let i=order;i>0;i--){
    expected=scale(product(expected,q),[-BigInt(i),BigInt(order-i+1)]);
    if(add(expected,row(d,i-1).map(negate)).length)return;
  }
  const radius=boxRadius(r),lo=negate(radius);
  function positive(f:Poly){
    return valueAt(f,lo)[0]>0n&&!rootTest(f)([lo,radius]);
  }
  function inside(f:Poly){
    return positive(add([radius],f))&&positive(add([radius],f.map(negate)));
  }
  if(!inside(q)||!positive(D))return;
  const events=new Set([-r,r]);
  for(const y of [lo,radius]){
    const center=add(A,scale(B,y));
    if(!inside(center))return;
    const span=add([y],q.map(negate));
    let rhs=D;
    for(let j=0;j<order;j++)rhs=product(rhs,span);
    for(const x of [lo,radius]){
      // The clipping plane changes exactly when both |x| and |y|
      // reach r. Keep even contacts as stations on all four patches.
      const offset=add(center,[negate(x)]);
      const wall=add(product(offset,offset),scale(rhs,negate(one)));
      if(!wall.length)return;
      for(const {interval:[l,u]} of decompose(wall).roots){
        if(compare(u,lo)<=0n||compare(l,radius)>=0n)continue;
        if(compare(l,lo)<=0n||compare(u,radius)>=0n)return;
        const z=numeric(encode(midpoint(l,u)));
        if(!(Math.abs(z)<r))return;
        events.add(z);
      }
    }
  }
  const m=order/2,steps=Math.min(144,Math.max(48,2*n,m*n));
  const rows=[...events].sort((x,y)=>x-y);
  if(rows.some((z,i)=>i&&z-rows[i-1]<512*Number.EPSILON*r))return;
  // Split event intervals rather than replacing close clipping knots
  // by the nearest uniform row.
  for(let i=1;i<rows.length;i++){
    const x=rows[i-1],y=rows[i],k=Math.ceil((y-x)*steps/(2*r));
    for(let j=1;j<k;j++)rows.splice(i++,0,x+(y-x)*j/k);
  }
  const base=jet(A),tilt=jet(B),spine=jet(q),gap=jet(D);
  return ridgeMesh({a,b,c,m,sign:lead[0]>0n?1:-1},r,steps,rows,z=>{
    const [x,dx]=base(z),[B,dB]=tilt(z),[q,dq]=spine(z),[value,slope]=gap(z),amp=Math.sqrt(value);
    return {amp,q,dq,B,slope:slope/(2*amp),plane:y=>x+y*B,dz:y=>dx+y*dB};
  });
}
