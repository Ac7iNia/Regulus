import type {Equation} from '@projective3d/contracts';
import {displayPosition} from './affine-trace.ts';
import {inverseFrame} from './coordinate-frame.ts';
import {oversizedCoefficient} from './ideal.ts';
import {rationalWords} from './numeric/binary-source.ts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {compare,difference,negate,one,zero} from './roots.ts';
import {binaryWindowCoordinate} from './window-extrema.ts';

const abs=(q:Q)=>q[0]<0n?negate(q):q;
const precision='实支撑超出显示精度';
function checked(q:Q){
  if(oversizedCoefficient(q))throw new Error(precision);
  return q;
}

function coordinates(e:Equation,actual:Q[]){
  actual.push(one);
  return e.frame?inverseFrame(e.frame).map(row=>checked(row.reduce((s,a,i)=>plus(s,times(a,actual[i])),zero))):actual;
}
function substitute(e:Equation,x:Q[],units?:Q[]){
  let total=zero,work=100000;
  let unit=units?.map(abs).reduce((a,b)=>compare(a,b)<0n?a:b);
  for(const {powers,coefficient:c} of e.terms){
    if(c.length>2470)throw new Error(precision);
    let value=checked(coefficient(c));
    if(!units&&value[0]&&(!unit||compare(abs(value),unit)<0n))unit=abs(value);
    if(powers.some((k,i)=>k&&!x[i][0]))continue;
    for(let i=0;i<powers.length;i++)if(compare(x[i],one)){
      if((work-=powers[i])<0)throw new Error(precision);
      for(let j=0;j<powers[i];j++)value=checked(times(value,x[i]));
    }
    total=checked(plus(total,value));
  }
  if(!unit||compare(abs(total),times(unit,[1n,1n<<36n]))>0n)throw new Error(precision);
}

// An exact point in Q need not remain a zero after conversion to a
// display vector. Substitute those actual bits, including the fourth
// weight of a tetrahedral chart, before claiming coverage.
export function checkedPoint(e:Equation,origin:Q[],units?:Q[]){
  const point=displayPosition(origin);
  if(origin.some((q,i)=>q[0]&&!point[i]))throw new Error(precision);
  const actual=point.map(binaryWindowCoordinate);
  if(origin.some((q,i)=>compare(q,actual[i])))substitute(e,coordinates(e,actual),units);
  return point;
}

// All terms of a coordinate support have the same sign. Each affine
// coordinate attains its largest magnitude at one of the endpoints,
// so evaluation at the coordinate-wise maxima bounds the whole segment.
export function checkSegment(e:Equation,v:number[]){
  const a=coordinates(e,v.slice(0,3).map(binaryWindowCoordinate)).map(abs);
  const b=coordinates(e,v.slice(3,6).map(binaryWindowCoordinate)).map(abs);
  substitute(e,a.map((q,i)=>compare(q,b[i])>0n?q:b[i]));
}

// Use the unscaled pullback of the recovered linear form. Normalizing
// its world coefficients here would hide an ill-conditioned frame.
export function checkLinearSupport(e:Equation,vertices:readonly number[]){
  const row=[zero,zero,zero,zero];
  for(const t of e.terms)row[t.powers.indexOf(1)]=coefficient(t.coefficient);
  const [a,b,c,d]=row.map(([n,q])=>rationalWords(n,q,false).hi);
  for(let i=0;i<vertices.length;i+=3){
    const x=a*vertices[i],y=b*vertices[i+1],z=c*vertices[i+2];
    const size=Math.abs(x)+Math.abs(y)+Math.abs(z)+Math.abs(d);
    if(Math.abs(x+y+z+d)+32*Number.EPSILON*size<2**-36)continue;
    let total=row[3];
    for(let j=0;j<3;j++)total=checked(plus(total,times(row[j],binaryWindowCoordinate(vertices[i+j]))));
    if(compare(abs(total),[1n,1n<<36n])>0n)throw new Error(precision);
  }
}

// A tiny error in u-v can be magnified by d*max(|u|,|v|)^(d-1).
// Use the bound when both weights are small, otherwise compare the
// original odd powers exactly after cancelling their common multiplier.
export function checkOddSupport(e:Equation,add:boolean,vertices:number[]){
  const rows=e.frame?inverseFrame(e.frame):undefined;
  const [i,j]=e.terms.map(t=>t.powers.indexOf(e.degree)),d=BigInt(e.degree);
  const tolerance:Q=[1n,100000000n];
  function power([a,b]:Q):Q{
    if(Math.max(a.toString(2).length,b.toString(2).length)*e.degree>4096)throw new Error(precision);
    return [a**d,b**d];
  }
  for(let k=0;k<vertices.length;k+=3){
    if(!rows&&i<3&&j<3&&vertices[k+i]===(add?-1:1)*vertices[k+j])continue;
    const v=[...vertices.slice(k,k+3).map(binaryWindowCoordinate),one];
    const weight=(axis:number)=>rows?checked(rows[axis].reduce((s,a,i)=>plus(s,times(a,v[i])),zero)):v[axis];
    const x=weight(i),y=add?negate(weight(j)):weight(j);
    if(!compare(x,y))continue;
    if(compare(abs(x),one)<=0n&&compare(abs(y),one)<=0n&&
      compare(times(abs(difference(x,y)),[d,1n]),tolerance)<=0n)continue;
    if(compare(abs(difference(power(x),power(y))),tolerance)>0n)throw new Error(precision);
  }
}
