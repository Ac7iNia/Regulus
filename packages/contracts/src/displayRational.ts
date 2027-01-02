// The transcript and its row strings each fit in one quarter of the
// request size in UTF-16 units. The arithmetic meter also covers sparse
// distributions that cannot be predicted from the row count alone.
export const displayRayLimits={degree:256,rows:8192,source:524288,work:4000000} as const;

// A translated power can occupy a narrow band of a much higher
// homogeneous layer. Neither total row count nor coefficient range
// alone detects the cancellation. Use the same rule on receipt.
export function needsRaySource(degree:number,terms:readonly {powers:readonly number[]}[],min:number,max:number){
  if(degree<3||terms.length<3)return false;
  if(terms.length>degree&&(degree>12||max>2**20*min))return true;
  // The normal cubic and quartic display paths use compensated
  // expansion, including their generator and pivot continuations.
  // Mixed layers alone are not a reason to replace those paths.
  if(degree<=4)return false;
  let first=-1,second=-1;
  for(const {powers} of terms){
    const k=powers[3];
    if(k===first||k===second)continue;
    if(first<0)first=k;
    else if(second<0)second=k;
    else return true;
  }
  return false;
}

// Preview only. Both the producer and the reader of a display snapshot
// must round the same rational text in precisely the same way.
export function displayRational(s:string){
  const [n,d='1']=s.split('/');
  let result=Number(n)/Number(d);
  if(!Number.isFinite(Number(n))||!Number.isFinite(Number(d))){
    const digits=n.replace(/^-/,''),sign=n.startsWith('-')?-1:1;
    const a=digits.slice(0,16),b=d.slice(0,16);
    const exponent=(digits.length-a.length)-(d.length-b.length);
    // Balance the scale before the last multiplication. The result
    // may be finite even when 10^exponent alone is 0 or Infinity.
    const tail=Math.max(-308,Math.min(308,exponent));
    result=sign*Number(a)/Number(b)*10**(exponent-tail)*10**tail;
  }
  if(!Number.isFinite(result))throw new Error('参数超出显示数值范围');
  return result;
}
