import {dd,ddAdd,ddMul,ddSub,type DD} from '../numeric/dd.ts';

type Sample={value:number;derivative:number;velocity:number;negative:(s:number)=>number|undefined};
export class JacobiResolutionError extends RangeError {}
const half=dd(.5),middle=(a:DD,b:DD)=>ddMul(half,ddAdd(a,b));

/** Independent of Cayley samples and candidate roots. Each accepted
 * segment is either root-free or has a proved monotone crossing count.
 * Refine with the same sign or inertia function on its subsegments. */
export function census<S extends Sample>(from:DD,to:DD,width:number,
  read:(a:DD,b?:DD)=>S,
  crossings:((span:S,a:S,b:S)=>{shift:number;total:number}|undefined)|undefined,
  record:(a:DD,b:DD,count:number)=>void){
  const base=(t:DD)=>!t.hi&&!t.lo;
  function pivot(a:DD,b:DD,rank:(s:S)=>number|undefined){
    const m=middle(a,b);
    for(const t of [m,middle(a,m),middle(m,b)]){
      if(ddSub(t,a).hi<=0||ddSub(b,t).hi<=0)continue;
      const value=rank(read(t));
      if(value!==undefined)return {t,value};
    }
    throw new JacobiResolutionError('共轭区间无法证明内部切分点正则');
  }
  function refine(a:DD,b:DD,l:number,r:number,rank:(s:S)=>number|undefined){
    const target=Math.min(width,ddSub(b,a).hi/32);
    for(let k=0;k<128&&ddSub(b,a).hi>target;k++){
      const {t,value}=pivot(a,b,rank);
      if(value===l)a=t;
      else if(value===r)b=t;
      else if(l>value&&value>r){
        refine(a,t,l,value,rank);refine(t,b,value,r,rank);
        return;
      }else throw new RangeError('共轭根数与区间单调性不符');
    }
    if(ddSub(b,a).hi>target)throw new JacobiResolutionError('共轭区间无法细化');
    record(a,b,l-r);
  }
  function visit(a:DD,b:DD,depth:number){
    if(depth>64)throw new RangeError('共轭区间无法完成覆盖');
    let span:S|undefined;
    try{span=read(a,b);}catch(e){if(!(e instanceof RangeError))throw e;}
    if(span){
      if(span.value||base(a)&&span.velocity)return;
      if(!base(a)){
        const left=read(a),right=read(b);
        const tally=crossings?.(span,left,right);
        if(tally){
          if(tally.total)refine(a,b,left.negative(tally.shift)!,right.negative(tally.shift)!,s=>s.negative(tally.shift));
          return;
        }
        if(span.derivative&&left.value&&right.value){
          if(left.value!==right.value)refine(a,b,1,0,s=>s.value?Number(s.value===left.value):undefined);
          return;
        }
      }
    }
    // Never partition on an unproved singular endpoint. In particular a
    // zero exactly at a subdivision point must not be discarded twice.
    const {t}=pivot(a,b,s=>s.value||undefined);
    visit(a,t,depth+1);visit(t,b,depth+1);
  }
  if(!base(from)&&!read(from).value||!base(to)&&!read(to).value)
    throw new JacobiResolutionError('共轭区间端点无法与零点分离');
  if(ddSub(to,from).hi>0)visit(from,to,0);
}
