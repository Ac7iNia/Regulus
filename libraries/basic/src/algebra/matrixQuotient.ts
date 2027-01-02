import {mathLimits,matrixQuotients} from '@projective3d/contracts';
import type {AlgebraValue} from './types.ts';

// Both arguments are exact integers, d > 0. All remainders and the final
// quotients are integral, with no conversion to a floating-point ratio.
export function quotientText(x:number,d:number){
  if(d===1)return String(x);
  let g=Math.abs(x),b=d;
  while(b){const t=g%b;g=b;b=t;}
  return g===d?String(x/g):x/g+'/'+d/g;
}

// This is private data in the content-checked Gram slot. Never store a
// worksheet cell, a row supplied by the caller, or the result object.
export function inverseText(a:Float64Array[],d:bigint){
  const n=a.length,values=new Array<string>(n*n),known=matrixQuotients(d,a[0][0]);
  const labels=new Array<string>(n),row=new Array<string>(n);
  let length=0;
  for(let i=0,k=0;i<n;i++){
    for(let j=0;j<n;j++){
      const real=known.label(a[j][i]);
      length+=real.length;
      row[j]=values[k++]=real;
    }
    labels[i]='['+row.join(',')+']';
  }
  // Same byte charges as encode(), including the zero imaginary part.
  // n >= 32 and every label has <= 25 characters (|x| <= 2^23,
  // d <= 2^52), so both display modes meet the compact display bound.
  if(2+2*n+9*n*n+length>mathLimits.matrixExtendedBytes)
    throw new Error('矩阵结果超出序列化上限');
  if(length>Math.min(mathLimits.matrixExtendedBytes,Math.max(65536,12*n*n*n)))
    throw new Error('矩阵结果超出显示长度上限');
  const display='['+labels.join(',')+']';
  const bytes=512+8*n*n+192*known.size+2*display.length+256*n;
  return {values,display,bytes};
}

export function inverseValue(text:ReturnType<typeof inverseText>,n:number,extended:boolean):AlgebraValue{
  const entries=new Array<AlgebraValue[]>(n),{values,display}=text;
  for(let i=0,k=0;i<n;i++){
    const row=entries[i]=new Array<AlgebraValue>(n);
    for(let j=0;j<n;j++){
      const real=values[k++];
      row[j]=extended?{kind:'scalar',display:real,real,imaginary:'0',matrixMode:'extended'}:
        {kind:'scalar',display:real,real,imaginary:'0'};
    }
  }
  return {kind:'matrix',entries,display,...(extended?{matrixMode:'extended'}:{})};
}
