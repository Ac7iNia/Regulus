import type {ExactComplexInput as Z} from '@projective3d/contracts';
import {coefficient,encode,restrictPath,univariate as u} from '@projective3d/library';
import {real,singularRoots,zero,type Field,type Root,type Row} from './quartics-field.ts';

const rational=(s:Z)=>/^[-+]?\d+(?:\/\d+)?$/.test(real(s)??'');

// Extract one root of a cubic. For real algebraic coefficients use
// the section engine's norm with a checked embedding. Gaussian rational
// coefficients give a sextic over Q. Filter its roots in the original
// cubic, since its conjugate factor is only an elimination device.
function cubic(k:Field,f:Row){
  if(f.every(z=>real(z)!==undefined)){
    const e={degree:3,terms:f.map((z,i)=>({coefficient:real(z)!,powers:[i,0,0,3-i]}))};
    const r=restrictPath([[u.zero,u.one],[],[],[u.one]],e,1).section.roots[0];
    if(r?.coordinates)return k.div(r.coordinates[0],r.coordinates[3]);
  }else if(f.every(z=>typeof z==='string'?rational(z):z.every(rational))){
    const a=f.map(z=>coefficient(typeof z==='string'?z:z[0]));
    const b=f.map(z=>coefficient(typeof z==='string'?'0':z[1]));
    const norm=u.add(u.product(a,a),u.product(b,b));
    for(const {t} of singularRoots(norm.map(encode))){
      if(zero(f.reduceRight<Z>((s,c)=>k.add(k.mul(s,t),c),'0')))return t;
    }
  }
  throw new Error('三次预解式超出当前精确数域');
}

// Compute x²+b x+c by exact quadratic extension. For quartics use
// (x²+a x/2+h)² - (U x+V)². The cubic in h forces 4U²V²=(a h-c)².
function solve(k:Field,f:Row):Z[]{
  const {add,sub,mul,div,sqrt}=k;
  const neg=(x:Z)=>mul('-1',x),sq=(x:Z)=>mul(x,x),half=(x:Z)=>mul('1/2',x);
  function pair(b:Z,c:Z){
    const u=neg(half(b)),v=sqrt(sub(sq(u),c));
    return [add(u,v),sub(u,v)];
  }
  if(f.length<2)return [];
  if(f.length===2)return [neg(f[0])];
  if(f.length===3)return pair(f[1],f[0]);
  if(f.length===4){
    const h=cubic(k,f),b=add(f[2],h);
    return [h,...pair(b,add(f[1],mul(b,h)))];
  }
  const [d,c,b,a]=f,r=half(a),s=sub(sq(r),b);
  const h=cubic(k,[sub(neg(mul(d,s)),sq(half(c))),sub(mul(r,c),mul('2',d)),neg(b),'2']);
  const u=sqrt(add(mul('2',h),s));
  const v=zero(u)?sqrt(sub(sq(h),d)):div(sub(mul(r,h),half(c)),u);
  return [...pair(add(r,u),add(h,v)),...pair(sub(r,u),sub(h,v))];
}

export function pencilRoots(k:Field,row:Row,a:Row,b:Row){
  if(row.every(rational))return singularRoots(row);
  const f=row.slice();
  while(f.length&&zero(f.at(-1)!))f.pop();
  if(!f.length)throw new RangeError('判别式恒为零, 束中每个成员都奇异');
  const infinity=row.length-f.length;
  let residual=f.map(c=>k.div(c,f.at(-1)!));
  if(residual.every(rational))return singularRoots([...residual,...Array<string>(infinity).fill('0')]);
  const result:Root[]=[];
  // Synthetic division is also the acceptance check. Only a zero
  // remainder counts, including for every copy of a repeated root.
  function extract(t:Z){
    if(residual.length===1)return false;
    const q=residual.slice(1);
    for(let j=q.length-2;j>=0;j--)q[j]=k.add(q[j],k.mul(q[j+1],t));
    if(!zero(k.add(residual[0],k.mul(q[0],t))))return false;
    residual=q;
    const known=result.find(r=>zero(k.sub(r.t,t)));
    if(known)known.m++;else result.push({s:'1',t,m:1});
    return true;
  }
  // For diagonal and block pencils this avoids joining otherwise
  // unrelated extension fields just to rediscover an input coefficient.
  for(let i=0;i<b.length&&residual.length>3;i++)if(!zero(b[i])){
    const t=k.div(k.mul('-1',a[i]),b[i]);
    while(extract(t)){ /* consume full multiplicity */ }
  }
  for(const t of solve(k,residual))if(!extract(t))throw new Error('判别式的代数根未通过精确回代');
  if(residual.length!==1)throw new Error('未能分离所有奇异成员');
  const roots=[...result.filter(r=>real(r.t)!==undefined),...result.filter(r=>real(r.t)===undefined)];
  if(infinity)roots.push({s:'0',t:'1',m:infinity});
  return roots;
}
