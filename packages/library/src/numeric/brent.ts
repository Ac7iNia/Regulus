import {dd,ScalarPool,type DD} from './dd.ts';

export interface BrentOptions {
  readonly tolerance?:number;
  readonly residualTolerance?:number;
  readonly maxIterations?:number;
}
export interface BrentResult<T> {root:T;residual:number;iterations:number}

/** Brent-Dekker with safeguarded inverse quadratic interpolation. Same-sign
 * endpoints cannot certify even-multiplicity interior roots. A small interval
 * by itself cannot certify a zero across a jump or pole. */
function bracket<T>(f:(x:T)=>T,left:T,right:T,options:BrentOptions,
  load:(x:T)=>DD,read:(s:ScalarPool,i:number)=>T,extended:boolean):BrentResult<T> {
  const {tolerance=extended?1e-29:1e-14,residualTolerance=tolerance*8,maxIterations=256}=options;
  if (!(tolerance>0&&residualTolerance>=0&&Number.isFinite(tolerance+residualTolerance)&&
    Number.isSafeInteger(maxIterations)&&maxIterations>0)) throw new RangeError('求根预算或容差无效');
  const pool=new ScalarPool(18,extended?'dd':'f64'),h=pool.hi;
  const a=0,b=1,c=2,fa=3,fb=4,fc=5,d=6,e=7,m=8,p=9,q=10,r=11,s=12,u=13,v=14,w=15,one=16;
  pool.load(a,load(left));pool.load(b,load(right));pool.set(one,1);
  pool.load(fa,load(f(left)));pool.load(fb,load(f(right)));
  if (!h[fa]) return {root:left,residual:0,iterations:0};
  if (Math.sign(h[fa])===Math.sign(h[fb])) throw new RangeError('区间两端须异号');
  pool.copy(c,a);pool.copy(fc,fa);pool.sub(d,b,a);pool.copy(e,d);
  for (let k=0;k<=maxIterations;++k) {
    if (Math.sign(h[fb])===Math.sign(h[fc])) {
      pool.copy(c,a);pool.copy(fc,fa);pool.sub(d,b,a);pool.copy(e,d);
    }
    if (Math.abs(h[fc])<Math.abs(h[fb])) {
      pool.copy(a,b);pool.copy(b,c);pool.copy(c,a);
      pool.copy(fa,fb);pool.copy(fb,fc);pool.copy(fc,fa);
    }
    const tol=tolerance*Math.max(1,Math.abs(h[b]));
    pool.sub(m,c,b);pool.scale(m,m,0.5);
    if (!h[fb]||Math.abs(h[m])<=tol) {
      if (Math.abs(h[fb])>residualTolerance) throw new RangeError('零点残差未达标');
      return {root:read(pool,b),residual:Math.abs(h[fb]),iterations:k};
    }
    if (k===maxIterations) break;
    let accepted=false;
    if (Math.abs(h[e])>=tol&&Math.abs(h[fa])>Math.abs(h[fb])) {
      pool.div(s,fb,fa);pool.sub(u,a,c);
      if (!h[u]) {
        pool.mul(p,m,s);pool.scale(p,p,2);pool.sub(q,one,s);
      } else {
        pool.div(q,fa,fc);pool.div(r,fb,fc);
        pool.sub(u,q,r);pool.mul(u,u,q);pool.mul(u,u,m);pool.scale(u,u,2);
        pool.sub(v,b,a);pool.sub(w,r,one);pool.mul(v,v,w);
        pool.sub(u,u,v);pool.mul(p,s,u);
        pool.sub(q,q,one);pool.mul(q,q,w);pool.sub(w,s,one);pool.mul(q,q,w);
      }
      if (h[p]>0) pool.neg(q,q);
      else pool.neg(p,p);
      if (2*h[p]<Math.min(3*h[m]*h[q]-Math.abs(tol*h[q]),Math.abs(h[e]*h[q]))) {
        pool.copy(e,d);pool.div(d,p,q);accepted=true;
      }
    }
    if (!accepted) { pool.copy(d,m);pool.copy(e,m); }
    pool.copy(a,b);pool.copy(fa,fb);
    if (Math.abs(h[d])<=tol) pool.set(d,Math.sign(h[m])*tol);
    pool.add(b,b,d);pool.load(fb,load(f(read(pool,b))));
  }
  throw new RangeError('求根超出迭代预算');
}

export function brent(f:(x:number)=>number,a:number,b:number,options:BrentOptions={}) {
  return bracket(f,a,b,options,x=>dd(x),(pool,i)=>pool.hi[i],false);
}
export function brentDD(f:(x:DD)=>DD,a:DD,b:DD,options:BrentOptions={}) {
  return bracket(f,a,b,options,x=>x,(pool,i)=>pool.read(i),true);
}
