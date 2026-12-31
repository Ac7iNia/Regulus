/** Parse decimal words without materializing an intermediate float.
 * The numerator and denominator may individually exceed binary64. */
export function decimalParts(text:string){
  if(text.length>1024)throw new RangeError('十进制常量过长');
  const m=/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if(!m||!m[2]&&!m[3])throw new RangeError('无效十进制常量');
  const fraction=m[3]??'',e=Number(m[4]??0)-fraction.length;
  if(Math.abs(e)>2048)throw new RangeError('十进制指数超出范围');
  const digits=BigInt(m[1]+m[2]+fraction);
  return {p:digits*10n**BigInt(Math.max(0,e)),q:10n**BigInt(Math.max(0,-e))};
}

// Round to nearest, ties to even, then subtract that exact dyadic word.
// Computing the binade by integer comparison also works just below 2^k,
// where log2 can round up. The smallest spacing is the subnormal unit.
function nearest(p:bigint,q:bigint){
  if(!p)return {word:0,p,q};
  const n=p<0n?-p:p;
  let e=n.toString(2).length-q.toString(2).length;
  if(e>=0?n<(q<<BigInt(e)):(n<<BigInt(-e))<q)--e;
  const shift=Math.max(-1074,e-52);
  const a=n<<BigInt(Math.max(-shift,0)),b=q<<BigInt(Math.max(shift,0));
  let m=a/b;
  const twice=2n*(a-m*b);
  if(twice>b||twice===b&&m%2n)++m;
  const sign=p<0n?-1n:1n,word=Number(sign*m)*2**shift;
  if(!Number.isFinite(word))throw new RangeError('数值超出有限范围');
  return {word,p:sign*(a-m*b),q:q<<BigInt(Math.max(-shift,0))};
}

export function rationalWords(p:bigint,q:bigint,extended:boolean){
  if(q<=0n)throw new RangeError('有理数分母必须为正');
  const hi=nearest(p,q);
  return {hi:hi.word,lo:extended?nearest(hi.p,hi.q).word:0};
}
