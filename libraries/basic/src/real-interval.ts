export type Range=readonly [number,number];
export type Sample=(u:Range,v:Range,w?:Range)=>Range;
// Keep the public invalid-range convention for both cases. The preview
// program distinguishes proven empty from undecided by reference.
export const empty:Range=[NaN,NaN];
export const gap:Range=[NaN,NaN];
export const valid=([l,r]:Range)=>Number.isFinite(l)&&Number.isFinite(r);
export const spansZero=([l,r]:Range)=>l<=0&&r>=0;
export const union=(a:number,b:number):Range=>[Math.min(a,b),Math.max(a,b)];
function trig(fn:string,l:number,r:number):Range{
  const has=(angle:number,period:number)=>Math.ceil((l-angle)/period)<=Math.floor((r-angle)/period);
  if(fn==='tan')return has(Math.PI/2,Math.PI)?gap:[Math.tan(l),Math.tan(r)];
  const f=fn==='cos'?Math.cos:Math.sin,peak=fn==='cos'?0:Math.PI/2;
  if(l===r)return [f(l),f(l)];
  return [has(peak+Math.PI,2*Math.PI)?-1:Math.min(f(l),f(r)),has(peak,2*Math.PI)?1:Math.max(f(l),f(r))];
}
export function unary(operator:string,arg:Range):Range{
  if(arg===empty)return empty;
  const [l,r]=arg;
  if(!Number.isFinite(l)||!Number.isFinite(r))return gap;
  switch(operator){
    case '+':return [l,r];
    case '-':return [-r,-l];
    case 'sqrt':return r<0?empty:l<0?gap:[Math.sqrt(l),Math.sqrt(r)];
    case 'log':case 'ln':return r<=0?empty:l<=0?gap:[Math.log(l),Math.log(r)];
    case 'exp':return [Math.exp(l),Math.exp(r)];
    case 'abs':return [l<=0&&r>=0?0:Math.min(Math.abs(l),Math.abs(r)),Math.max(-l,r)];
    case 'cosh':return [spansZero([l,r])?1:Math.cosh(Math.min(Math.abs(l),Math.abs(r))),Math.cosh(Math.max(Math.abs(l),Math.abs(r)))];
    case 'sinh':case 'tanh':case 'asin':case 'acos':case 'atan':case 'asinh':case 'acosh':case 'atanh':{
      if((operator==='asin'||operator==='acos')&&(l>1||r< -1)||
         operator==='acosh'&&r<1||operator==='atanh'&&(l>=1||r<= -1))return empty;
      const a=Math[operator](l),b=Math[operator](r);
      return Number.isFinite(a)&&Number.isFinite(b)?union(a,b):gap;
    }
    default:return trig(operator,l,r);
  }
}
export function binary(op:string,x:Range,y:Range):Range{
  if(x===empty||y===empty)return empty;
  const [a,b]=x;
  let [c,d]=y;
  if(op==='+')return [a+c,b+d];
  if(op==='-')return [a-d,b-c];
  if(op==='/'){
    if(c===0&&d===0)return empty;
    if(c<=0&&d>=0)return gap;
    [c,d]=[1/d,1/c];
  }
  return [Math.min(a*c,a*d,b*c,b*d),Math.max(a*c,a*d,b*c,b*d)];
}
