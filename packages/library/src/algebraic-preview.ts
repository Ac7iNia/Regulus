import {displayRayLimits,mathLimits,type Equation} from '@projective3d/contracts';
import {inverseFrame} from './coordinate-frame.ts';
import {CoefficientField,hasAlgebraicFrame,inverseAlgebraicFrame,selectedField} from './equations.ts';
import {equationRevision} from './equation-revision.ts';
import {integerPullback,unpack,weights} from './form-factors-integer.ts';
import {oversizedCoefficient} from './ideal.ts';
import {liftAffine,liftTerms,weightRows} from './homogenize.ts';
import {coefficient,fraction,gcd,plus,times,type Rational as Q} from './polynomial.ts';
import {checkOrderedFrame,compressShear,distinctRows} from './frame-conditioned.ts';
import {add,certificateParts,encode,extendedPrefix,integerRoot,one,scale,zero,type Poly} from './roots.ts';
import {powerBounds,rational,type SelectedField} from './selected-field.ts';

type Row={powers:readonly number[];values:Poly};
type Chart={world:Equation;errorBits:number;gridSign?:(x:number,y:number,z:number)=>number;exactWorld?:()=>Equation};
const charts=new WeakMap<ReturnType<typeof equationRevision>,Chart>();
const abs=(n:bigint)=>n<0n?-n:n;
const budget='代数系数换基超出显示预算';

// A large denominator in one rational column can overflow the common
// integer scale before the opposite weights have cancelled. Perform
// that cancellation over Q, then compose the exact rows with the frame.
function pullColumn(input:Equation,matrix:Q[][],work:{left:number;maxTerms:number}){
  try{return integerPullback(input,matrix,work);}
  catch(error){
    if(work.left<=64||input.degree<=12||input.terms.length<=input.degree)throw error;
    const local={...work},basis=compressShear(input,local,true);
    if(!basis)throw error;
    work.left=local.left-64;
    const rows=basis.rows.map(row=>[0,1,2,3].map(j=>
      row.reduce((s,q,i)=>plus(s,times(q,matrix[i][j])),zero)));
    if(rows.some(row=>row.some(oversizedCoefficient)))throw new Error(budget);
    return integerPullback(basis.equation,rows,work);
  }
}

// Change rational coordinates on each independent coefficient column.
// In particular B^(-d) in 1+B^(-d) must survive a substitution by B*Y.
// The selected field and the original equation are never rewritten.
function columns(e:Equation,field:SelectedField,rows:Row[],matrix?:Q[][]){
  if(!matrix)return rows;
  const out=new Map<string,Row>(),work={left:400000,maxTerms:displayRayLimits.rows};
  for(let j=0;j<field.dimension;j++){
    const terms=rows.flatMap(({powers,values})=>values[j]?.[0]?[{powers,coefficient:encode(values[j])}]:[]);
    if(!terms.length)continue;
    const part=pullColumn({degree:e.degree,terms},matrix,work);
    for(const {powers,coefficient:c} of part.terms){
      const key=powers.join();
      let row=out.get(key);
      if(!row){
        if(out.size>=displayRayLimits.rows||(out.size+1)*field.dimension>262144)throw new Error(budget);
        out.set(key,row={powers,values:[]});
      }
      while(row.values.length<j)row.values.push(zero);
      row.values.push(coefficient(c));
    }
  }
  return [...out.values()];
}

// A materialized lift can contain hundreds of different coordinate
// maps of ONE isolated root. Verify the defining polynomial and interval
// once in the same selected field as the frame, then evaluate each
// bounded map at that generator. Distinct intervals stay distinct.
function projections(terms:Equation['terms']){
  const maps=new Map<string,{root:string;map:Q[]}>();
  const sources=terms.map(({coefficient:s})=>{
    if(!/^alg\([^()]+\)$/.test(s))return s;
    if(s.length>mathLimits.scalar)throw new Error(budget);
    const parts=certificateParts(s),map=parts[3]?.split(',');
    const limit=s.startsWith('alg('+extendedPrefix)?mathLimits.extendedIsolatedDegreeLimit:36;
    if(parts.length!==4||!map||map.length>limit+1||!map.every(t=>rational.test(t)&&t.length<5000))throw new Error(budget);
    const root=s.slice(0,s.lastIndexOf(';')+1)+'0,1)';
    maps.set(s,{root,map:map.map(coefficient)});
    return root;
  });
  return {sources,read(field:SelectedField){
    if(field.dimension*terms.length>262144)throw new Error(budget);
    let work=2_000_000;
    return terms.map(({powers,coefficient:c})=>{
      const item=maps.get(c);
      if(!item)return {powers,values:field.read(c)};
      const x=field.read(item.root);
      let values:Poly=[];
      for(let i=item.map.length-1;i>=0;i--){
        if((work-=1+x.length*values.length)<0)throw new Error(budget);
        values=add(field.mul(values,x),[item.map[i]]);
        if(values.some(oversizedCoefficient))throw new Error(budget);
      }
      return {powers,values};
    });
  }};
}

// With algebraic vertices the matrix itself belongs to the selected
// field. Share equal prefixes by Horner substitution before approximating
// any coordinate. Packed exponents are carry-free through degree 256.
function selectedColumns(field:SelectedField,rows:Row[],inverse:Poly[][]):Row[]{
  const matrix=inverse.map(row=>row.flatMap((v,i)=>field.zero(v)?[]:[{v,key:weights[i]}]));
  type Layer=Map<number,Poly>;
  let left=400000;
  function accumulate(out:Layer,k:number,p:Poly){
    if((left-=1+p.length)<0)throw new Error(budget);
    const value=add(out.get(k)??[],p);
    if(!value.length){out.delete(k);return;}
    if(value.some(oversizedCoefficient))throw new Error(budget);
    out.set(k,value);
    if(out.size>displayRayLimits.rows||out.size*field.dimension>262144)throw new Error(budget);
  }
  function visit(rows:Row[],axis:number):Layer{
    let out:Layer=new Map();
    if(axis===4){
      for(const row of rows)accumulate(out,0,row.values);
      return out;
    }
    const parts=new Map<number,Row[]>();
    for(const row of rows){
      const k=row.powers[axis],part=parts.get(k);
      if(part)part.push(row);else parts.set(k,[row]);
    }
    let prev=0;
    const exponents=[...parts.keys()].sort((a,b)=>b-a);
    if(!parts.has(0))exponents.push(0);
    for(const k of exponents){
      for(let i=prev;i>k;i--){
        const next:Layer=new Map();
        for(const [p,a] of out)for(const {v,key} of matrix[axis]){
          if((left-=a.length*v.length)<0)throw new Error(budget);
          accumulate(next,p+key,field.mul(a,v));
        }
        out=next;
      }
      const part=parts.get(k);
      if(part)for(const [p,a] of visit(part,axis+1))accumulate(out,p,a);
      prev=k;
    }
    return out;
  }
  return Array.from(visit(rows,0),([key,values])=>({powers:unpack(key),values}));
}

function bounds(field:SelectedField,bits:bigint){
  if(field instanceof CoefficientField)return powerBounds(field.f,field.interval,bits);
  // In the multiquadratic basis every non-constant basis element is
  // the positive square root of its (rational) square.
  const unit=1n<<bits;
  const out:[bigint,bigint][]=[[unit,unit]];
  for(let i=1;i<field.dimension;i++){
    const v=[...Array<Q>(i).fill(zero),one],square=field.mul(v,v);
    if(square.length!==1||square[0][0]<=0n)throw new Error(budget);
    const [n,d]=square[0],lo=integerRoot((n<<(2n*bits))/d);
    out.push([lo,lo+1n]);
  }
  return out;
}

function dyadic(point:number[]){
  let exponent=0;
  for(const x of point)if(x)exponent=Math.max(exponent,53-Math.floor(Math.log2(Math.abs(x))));
  if(exponent>1023||!point.every(Number.isFinite))throw new Error(budget);
  const h=2**exponent;
  return point.map(x=>BigInt(x*h));
}

// A very small residual cannot distinguish a double sheet from an
// everywhere positive valley. Evaluate uncertain *lattice signs* in the
// selected field before the grid splitter creates any crossing edges.
function gridSign(rows:Row[],field:SelectedField,degree:number){
  return (x:number,y:number,z:number)=>{
    const point=dyadic([x,y,z,1]);
    if(point.some(v=>abs(v).toString(2).length*degree>65536))throw new Error(budget);
    const powers=point.map(()=>[1n]);
    let value:Poly=[];
    for(const row of rows){
      let weight=1n;
      for(let k=0;k<4;k++){
        const n=row.powers[k];
        weight*=powers[k][n]??=point[k]**BigInt(n);
      }
      if(weight)value=add(value,scale(row.values,[weight,1n]));
    }
    const sign=field.sign(value);
    return sign<0n?-1:sign>0n?1:0;
  };
}

// Apply one Q-linear approximation to the WHOLE polynomial. Independent
// rounding of the expanded terms destroys exact cancellations even when
// the individual coefficients are accurate to the last binary64 bit.
function approximate(field:SelectedField,rows:Row[],degree:number):Chart{
  // A common small scalar must not turn an ordinary crossing into an
  // unresolved contact. Keep the original coefficient scale and refine
  // its absolute enclosure by the corresponding number of binary places.
  let peak=-Infinity;
  for(const {values} of rows)for(const [n,d] of values)if(n)
    peak=Math.max(peak,abs(n).toString(2).length-d.toString(2).length);
  const errorBits=128+2*degree+Math.max(0,-peak);
  if(errorBits>4096)throw new Error(budget);
  for(let bits=256n;bits<=4096n;bits*=2n){
    const box=bounds(field,bits),den=2n<<bits;
    const midpoint=box.map(([l,h])=>fraction(l+h,den));
    const terms:{powers:readonly number[];coefficient:string}[]=[];
    let enough=true;
    for(const {powers,values} of rows){
      let value=values[0]??zero,width=0n;
      for(let j=1;j<values.length;j++)if(values[j][0]){
        const [a,b]=values[j];
        value=plus(value,times(values[j],midpoint[j]));
        width+=(abs(a)*(box[j][1]-box[j][0])+b-1n)/b;
      }
      if((width<<BigInt(errorBits))>den||((width*value[1])<<64n)>=abs(value[0])*den){
        if(field.zero(values))continue;
        enough=false;break;
      }
      terms.push(Object.freeze({powers:Object.freeze(powers.slice()),coefficient:encode(value)}));
    }
    if(enough&&terms.length){
      // Reuse this verified embedding to reduce repeated components.
      // Re-parsing all coordinate maps of the original lift can exhaust
      // the atom count even for a single quadratic generator.
      const exactWorld=degree<=12&&rows.length<=128?()=>({degree,terms:rows.flatMap(({powers,values})=>
        field.zero(values)?[]:[{powers:powers.slice(),coefficient:field.encode(values)}])}):undefined;
      return Object.freeze({errorBits,gridSign:gridSign(rows,field,degree),exactWorld,
        world:Object.freeze({degree,terms:Object.freeze(terms)})});
    }
  }
  throw new Error(budget);
}

// This world polynomial belongs only to sampling and ray restriction.
// Its coefficients have absolute errors <= 2^-errorBits. An edited
// frame or an edited ordered term list always selects a new revision.
export function algebraicChart(input:Equation):Chart{
  checkOrderedFrame(input);
  const key=equationRevision(input,liftTerms(input)),hit=charts.get(key);
  if(hit)return hit;
  if(!Number.isSafeInteger(input.degree)||input.degree<3||input.degree>displayRayLimits.degree)throw new Error(budget);
  const affine=input.frame&&liftTerms(input);
  const terms=affine?liftAffine(input.degree,affine,[0,1,2]).terms:input.terms;
  if(terms.length>displayRayLimits.rows||!distinctRows({degree:input.degree,terms}))throw new Error(budget);
  const {sources,read}=projections(terms);
  let chart:Chart;
  if(input.frame&&hasAlgebraicFrame(input)){
    const {field,inverse}=inverseAlgebraicFrame(input.frame,sources);
    if(affine)inverse[3]=[[],[],[],[one]];
    chart=approximate(field,selectedColumns(field,read(field),inverse),input.degree);
  }else{
    const matrix=input.frame&&(affine?weightRows(input.frame):inverseFrame(input.frame));
    const field=selectedField(sources);
    chart=approximate(field,columns(input,field,read(field),matrix),input.degree);
  }
  charts.set(key,chart);
  return chart;
}

function integers(values:Q[]){
  let den=1n;
  for(const [,d] of values){
    den=den/gcd(den,d)*d;
    if(den>=1n<<4096n)throw new Error(budget);
  }
  return {den,data:values.map(([n,d])=>n*(den/d))};
}

// Re-evaluate the final binary64 vertices over Q. A changed basis is
// used only after exact substitution, and its common denominator is
// retained in the comparison with the selected coefficient enclosure.
export function checkChartVertices(chart:Chart,shear:ReturnType<typeof compressShear>,v:ArrayLike<number>){
  const {world,errorBits}=chart,{degree,terms}=shear?.equation??world;
  const coeff=integers(terms.map(t=>coefficient(t.coefficient)));
  const matrix=shear&&integers(shear.rows.flat());
  const limit=1n<<BigInt(errorBits),d=BigInt(degree);
  const uncertainty=errorBits?BigInt(world.terms.length)*coeff.den:0n;
  if(v.length*terms.length>3*displayRayLimits.work)throw new Error(budget);
  for(let i=0;i<v.length;i+=3){
    const p=[v[i],v[i+1],v[i+2],1];
    const point=dyadic(p);
    const u=matrix?point.map((_,j)=>point.reduce((s,x,k)=>s+x*matrix.data[4*j+k],0n)):point;
    const scale=point[3]*(matrix?.den??1n);
    const max=point.map(abs).reduce((a,b)=>a>b?a:b)*(matrix?.den??1n);
    if(degree*Math.max(...u.map(x=>abs(x).toString(2).length),max.toString(2).length)>65536)throw new Error(budget);
    let value=0n;
    const powers=u.map(()=>[1n]);
    for(let j=0;j<terms.length;j++){
      let a=coeff.data[j];
      for(let k=0;k<4;k++){
        const n=terms[j].powers[k];
        a*=powers[k][n]??=u[k]**BigInt(n);
      }
      value+=a;
    }
    const error=uncertainty*max**d,required=(abs(value)*limit+error)<<30n;
    if(required<=coeff.den*scale**d*limit)continue;
    // Outside the unit cube the gradient of a high power can exceed
    // 10^20. Compare in world distance too, including derivative error.
    const grad=[0n,0n,0n,0n];
    for(let j=0;j<terms.length;j++){
      const p=terms[j].powers;
      for(let k=0;k<4;k++)if(p[k]){
        let a=coeff.data[j]*BigInt(p[k]);
        for(let h=0;h<4;h++){
          const n=p[h]-Number(h===k);
          a*=powers[h][n]??=u[h]**BigInt(n);
        }
        grad[k]+=a;
      }
    }
    const worldGrad=[0,1,2].map(j=>matrix?
      grad.reduce((s,x,k)=>s+x*matrix.data[4*k+j],0n):grad[j]);
    const slope=worldGrad.map(abs).reduce((a,b)=>a>b?a:b);
    if(required+d*error>slope*(max/(matrix?.den??1n))*limit)
      throw new Error('曲面顶点回代误差过大');
  }
}
