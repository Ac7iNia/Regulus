// Canonical integers only. Never coerce decimal, whitespace or exponential
// syntax with Number(), which does not follow the exact scalar grammar.
export function matrixInteger(s:string){
  const negative=s.charCodeAt(0)===45;
  let i=negative?1:0,x=0;
  if(s.length<=i||s.length>9+i||s.charCodeAt(i)===48&&s.length!==1)return NaN;
  for(;i<s.length;i++){
    const digit=s.charCodeAt(i)-48;
    if(digit<0||digit>9)return NaN;
    x=x*10+digit;
  }
  return x>=134217728?NaN:negative?-x:x;
}

// Canonical wire labels for bounded integer numerators sharing one positive
// denominator. Signed orthogonal factors repeat both signs of the first entry.
// Keep the common pair directly, and intern other values only for this call.
export function matrixQuotients(denominator:bigint,first:number){
  if(denominator<=0n)throw new Error('矩阵分母需要正整数');
  const extra=new Map<number,string>();
  function reduced(x:number){
    if(!Number.isSafeInteger(x))throw new Error('矩阵元素需要精确整数');
    const num=BigInt(x);
    let g=denominator,b=num<0n?-num:num;
    while(b){const r=g%b;g=b;b=r;}
    return String(num/g)+(g===denominator?'':'/'+String(denominator/g));
  }
  const base=Math.abs(first),positive=reduced(base),negative=base?'-'+positive:'0';
  return {
    base,positive,negative,
    get size(){return 3+extra.size;},
    label(x:number){
      if(x===base)return positive;
      if(x===-base)return negative;
      if(x===0)return '0';
      let text=extra.get(x);
      if(text===undefined){text=reduced(x);extra.set(x,text);}
      return text;
    }
  };
}
