import type {Ray} from 'three/webgpu';

// A ray parameter of a displayed plane or quadric is (n+k*sqrt(rad))/d
// with d positive. All values refer only to the input display doubles.
export interface Parameter {n:bigint;d:bigint;k?:bigint;rad?:bigint}
export interface Depth {
  t:number;
  error:number;
  value(ray:Ray):Parameter;
}
const sign=(x:bigint)=>x<0n?-1:x>0n?1:0;
function radicalSign(a:bigint,b:bigint,u:bigint){
  if(!b||!u)return sign(a);
  if(!a||sign(a)===sign(b))return sign(b);
  return sign(a)*sign(a*a-b*b*u);
}
export function compareParameters(x:Parameter,y:Parameter){
  // Sign of a+b*sqrt(u)+c*sqrt(v). Squaring only opposite-signed
  // terms avoids introducing an extraneous equality.
  const a=x.n*y.d-y.n*x.d,b=(x.k??0n)*y.d,c=-(y.k??0n)*x.d;
  const u=x.rad??0n,v=y.rad??0n;
  const s=radicalSign(a,b,u);
  if(!c||!v)return s;
  if(!s||s===sign(c))return sign(c);
  return s*radicalSign(a*a+b*b*u-c*c*v,2n*a*b,u);
}
