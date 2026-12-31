import type {DisplaySpaceGrid,KernelPort,MatrixValue} from '@projective3d/contracts';
import {coefficient,displayFraction,numeric,plus,times,type Rational} from '@projective3d/library';

export type GridPreview={original:DisplaySpaceGrid;image?:DisplaySpaceGrid;reason?:string};
export type GridTask={gridMatrix:MatrixValue;step:number;revision:number;port:MessagePort};
export type GridReply=GridPreview&{revision:number};
export const gridSteps=[.25,.5,1,2,5];
const rational=/^-?\d+(?:\/\d+)?$/;
const unavailable='无法可靠确定网格在无穷远处的分段';

// The kernel has already normalized this invertible world representative.
// A radical row is evaluated before rounding. In particular, certify the sign
// of W (including a zero by cancellation) before drawing either affine branch.
function transform(world:MatrixValue,kernel:KernelPort){
  const rows=world.entries.map((entries,i)=>{
    const row=entries.map(v=>{
      if(typeof v==='string')return v;
      if(v[1]!=='0')throw new Error('变换不保持实空间, 无法显示像网格');
      return v[0];
    });
    if(row.every(v=>rational.test(v))){
      const coefficients=row.map(coefficient);
      return (p:bigint[])=>coefficients.reduce<Rational>((a,c,j)=>plus(a,times(c,[p[j],1n])),[0n,1n]);
    }
    const cache=new Map<string,Rational>();
    return (p:bigint[])=>{
      const source=row.flatMap((c,j)=>p[j]&&c!=='0'?['('+p[j]+')*('+c+')']:[]).join('+')||'0';
      const known=cache.get(source);
      if(known)return known;
      function real(expr:string){
        const result=kernel.evaluate({protocolVersion:1,op:'real',source:expr});
        if(result.status!=='exact')throw new Error(unavailable);
        return result.value as {exact:string;approximation:number|null};
      }
      const {exact,approximation:x}=real(source);
      if(x===null||!Number.isFinite(x))throw new Error(unavailable);
      if(i===3&&!rational.test(exact)){
        const positive=real('sqrt(('+exact+')^2)-('+exact+')').exact==='0';
        if(!x||(x>0)!==positive)throw new Error(unavailable);
      }
      const value=coefficient(rational.test(exact)?exact:displayFraction(x));
      cache.set(source,value);
      return value;
    };
  });
  const cache=new Map<string,bigint[]>();
  return (point:number[])=>{
    const key=point.join(),known=cache.get(key);
    if(known)return known;
    const p=[...point.map(x=>BigInt(x*4)),4n];
    const image=rows.map(row=>row(p));
    const scale=image.reduce((k,[,d])=>k*d,1n);
    const h=image.map(([n,d])=>n*(scale/d));
    cache.set(key,h);
    return h;
  };
}

// Clip in homogeneous space against |X_i| <= bound * |W|, separately for
// each sign of W. Endpoints may have different positive projective scales.
// No truncation of one side can create a chord across the plane at infinity.
function branch(a:bigint[],b:bigint[],sign:bigint,out:number[]){
  const bound=1024n;
  if(sign*a[3]<=0n&&sign*b[3]<=0n)return;
  let lo:Rational=[0n,1n],hi:Rational=[1n,1n];
  for(let k=0;k<3;k++)for(const s of [-1n,1n]){
    const f=sign*(bound*a[3]+s*a[k]),g=sign*(bound*b[3]+s*b[k]);
    if(f<0n&&g<0n)return;
    if(f<0n&&-f*lo[1]>lo[0]*(g-f))lo=[-f,g-f];
    if(g<0n&&f*hi[1]<hi[0]*(f-g))hi=[f,f-g];
  }
  if(lo[0]*hi[1]>=hi[0]*lo[1])return;
  const xyz=([n,d]:Rational)=>{
    const at=(k:number)=>sign*((d-n)*a[k]+n*b[k]);
    const w=at(3);
    if(w<=0n)throw new Error(unavailable);
    return [0,1,2].map(k=>numeric(at(k)+'/'+w));
  };
  const p=xyz(lo),q=xyz(hi);
  if(p.some((x,i)=>x!==q[i]))out.push(...p,...q);
}

export function projectiveGrid(world:MatrixValue,step:number,kernel:KernelPort):GridPreview{
  type Lines=[number[],number[],number[]];
  const original:Lines=[[],[],[]],image:Lines=[[],[],[]];
  if(!gridSteps.includes(step))throw new Error('网格间距无效');
  for(let axis=0;axis<3;axis++)for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++){
    const p=[i*step,j*step];
    p.splice(axis,0,-2*step);
    const q=[...p];q[axis]=2*step;
    original[axis].push(...p,...q);
  }
  try{
    const point=transform(world,kernel);
    original.forEach((row,axis)=>{
      for(let i=0;i<row.length;i+=6){
        const a=point(row.slice(i,i+3)),b=point(row.slice(i+3,i+6));
        branch(a,b,1n,image[axis]);branch(a,b,-1n,image[axis]);
      }
    });
    return {original,image,reason:image.every(axis=>!axis.length)?'像网格超出显示范围':undefined};
  }catch(e){return {original,reason:e instanceof Error?e.message:unavailable};}
}
