import {displayRational,displayRayLimits,needsRaySource,type DisplayMap,type DisplayVector3} from '@projective3d/contracts';
import {integers,primitive,quotient} from './publicationPlanes.ts';

type Terms=NonNullable<DisplayMap['polynomial']>;
const abs=(x:bigint)=>x<0n?-x:x;
const max=(a:bigint,b:bigint)=>a>b?a:b;
const limit=1n<<4096n;
// A direction close to a coordinate plane can use a few more bits
// than the usual binary64 mantissa. Charge in 16 Ki-bit blocks of
// coordinate products, with the same bound for isolation and replay.
export function rayWidth(degree:number,values:readonly bigint[]){
  const size=values.map(abs).reduce(max);
  const blocks=Math.max(1,Math.ceil(degree*size.toString(2).length/16384));
  return blocks<=4?{size,blocks}:undefined;
}
export type RayError={bits:number;scale:bigint};
type Field={degree:number;coefficients:readonly bigint[];error?:RayError};
type Revision={field:Field;source:string;values:string[];rounded:number[];powers:Uint16Array};
const revisions=new WeakMap<Terms,Revision>();

// A transferred array may be edited in place. Compare all ordered
// values and both independent exponent vectors with a private copy.
function matches(terms:Terms,old:Revision){
  if(terms.length!==old.values.length)return false;
  for(let i=0;i<terms.length;i++){
    const t=terms[i],r=t?.rational;
    if(!r||t.c!==old.rounded[i]||r.value!==old.values[i]||r.source!==(i?undefined:old.source)||
       r.errorBits!==(i?undefined:old.field.error?.bits)||
       !Array.isArray(t.powers)||t.powers.length!==4||!Array.isArray(r.powers)||r.powers.length!==4)return false;
    for(let j=0;j<4;j++)if(t.powers[j]!==old.powers[4*i+j]||r.powers[j]!==old.powers[4*i+j])return false;
  }
  return true;
}

// An older snapshot can strip every optional field. Recognize the same
// conditioned homogeneous support even when every double is below 2^53.
export function missingRaySource(terms:Terms){
  if(terms.length<3||terms[0]?.powers?.length!==4)return false;
  const [i,j,k,l]=terms[0].powers,degree=i+j+k+l;
  if(degree<3)return false;
  let min=Infinity,max=0;
  for(const {powers:p,c} of terms){
    if(p.length!==4||p[0]+p[1]+p[2]+p[3]!==degree)return false;
    if(c)min=Math.min(min,Math.abs(c));
    max=Math.max(max,Math.abs(c));
  }
  return needsRaySource(degree,terms,min,max);
}

// Never mix an exact tail with rounded rows. Check the complete support
// even after a structured clone has lost the immutable display wrappers.
export function rayIntegers(terms:Terms){
  const old=revisions.get(terms);
  if(old&&matches(terms,old))return old.field;
  if(!terms.length||terms.length>displayRayLimits.rows||!Array.isArray(terms[0]?.powers)||terms[0].powers.length!==4||
    !terms[0].powers.every(Number.isSafeInteger))return;
  const degree=terms[0].powers.reduce((a,b)=>a+b,0);
  if(!(degree>=3&&degree<=displayRayLimits.degree))return;
  const source=terms[0].rational?.source;
  if(typeof source!=='string'||source.length>displayRayLimits.source)return;
  const bits=terms[0].rational?.errorBits;
  if(bits!==undefined&&(!Number.isSafeInteger(bits)||bits<128+2*degree||bits>4096))return;
  const header=bits?'~'+bits+'|':'';
  if(!source.startsWith(header))return;
  let scale=1n,offset=header.length;
  const rows:bigint[][]=[];
  const values:string[]=[],rounded:number[]=[],powers=new Uint16Array(4*terms.length);
  for(const term of terms){
    if(!term)return;
    const {c,powers:p,rational:r}=term;
    if(!r||rows.length&&(r.source!==undefined||r.errorBits!==undefined)||
      !Array.isArray(p)||p.length!==4||!Array.isArray(r.powers)||r.powers.length!==4||
      !p.every((x,i)=>Number.isSafeInteger(x)&&x>=0&&x===r.powers[i])||
      p[0]+p[1]+p[2]+p[3]!==degree||typeof r.value!=='string'||
      r.value.length>2470||
      !/^-?\d+(?:\/[1-9]\d*)?$/.test(r.value))return;
    const row=p.join()+':'+r.value+'|';
    if(!source.startsWith(row,offset))return;
    offset+=row.length;
    const [n,d='1']=r.value.split('/');
    try{if(!Number.isFinite(c)||displayRational(r.value)!==c)return;}catch{return;}
    const a=BigInt(n),b=BigInt(d);
    if(abs(a)>=limit||b>=limit)return;
    powers.set(p,4*values.length);
    values.push(r.value);rounded.push(c);
    let x=scale,y=b;
    while(y)[x,y]=[y,x%y];
    scale=scale/x*b;
    if(scale>=limit)return;
    rows.push([a,b]);
  }
  if(offset!==source.length)return;
  const coefficients=rows.map(([a,b])=>a*(scale/b));
  if(coefficients.some(x=>abs(x)>=limit))return;
  const error=bits&&Object.freeze({bits,scale:scale*BigInt(terms.length)});
  const field=Object.freeze({degree,coefficients:Object.freeze(coefficients),...error&&{error}});
  revisions.set(terms,{field,source,values,rounded,powers});
  return field;
}

// Re-evaluate the actual binary64 point, not a rounded univariate
// coefficient vector. A common positive scale preserves all signs.
export function rayResidual(terms:Terms,data:NonNullable<ReturnType<typeof rayIntegers>>,p:DisplayVector3,d:DisplayVector3){
  const {degree,coefficients}=data;
  const coords=primitive(integers([...p,1])),width=rayWidth(degree,coords);
  if(!width)return;
  const {size}=width;
  const powers=coords.map(x=>{
    const a=[1n];
    for(let i=0;i<degree;i++)a.push(a[i]*x);
    return a;
  });
  const [x,y,z,w]=powers;
  let value=0n,a=0n,b=0n,c=0n;
  for(const [index,{powers:[i,j,k,l]}] of terms.entries()){
    const s=coefficients[index]*w[l];
    value+=s*x[i]*y[j]*z[k];
    if(i)a+=BigInt(i)*s*x[i-1]*y[j]*z[k];
    if(j)b+=BigInt(j)*s*x[i]*y[j-1]*z[k];
    if(k)c+=BigInt(k)*s*x[i]*y[j]*z[k-1];
  }
  const scale=max(abs(a),max(abs(b),abs(c)));
  if((abs(value)<<34n)>scale*size)return;
  if(data.error){
    // Bound both the value and the gradient of the selected polynomial
    // at this actual display point, using the same common denominator.
    const delta=data.error.scale*size**BigInt(degree),bits=BigInt(data.error.bits);
    if((((abs(value)<<bits)+delta)<<34n)+BigInt(degree)*delta>(scale*size<<bits))return;
  }
  const [u,v,t]=integers([...d]),slope=a*u+b*v+c*t;
  const normal:[number,number,number]=scale?[quotient(a,scale),quotient(b,scale),quotient(c,scale)]:[0,0,0];
  return {normal,sign:slope<0n?-1:slope>0n?1:0};
}
