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
