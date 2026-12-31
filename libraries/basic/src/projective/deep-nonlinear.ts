import {cremonaData} from './cremona.ts';
import {Linear,fail,scalar,tr,unit,zero,type Mat,type V} from './dynamics-linear.ts';
import {InvalidRange,Ranges} from './ranges-math.ts';
import {normalize} from './dynamics-action.ts';

function pair(o:Linear,[a,b]:readonly V[]){
  const m=cremonaData(a,o.kernel),n=cremonaData(b,o.kernel);
  if(m.frame.length!==n.frame.length||
    !m.frame.every((v,i)=>o.proportional([v],[n.frame[i]])))fail('当前群阶分析需要相同的有序标架','unsupported');
  // On the common torus the first inversion followed by the second
  // acts projectively by the diagonal ratios of their weights.
  return m.weights.map((z,i)=>m.weights.map((_,j)=>i===j?o.div(n.weights[i],z):'0'));
}
export function cremonaGroup(o:Linear,v:readonly V[],max:number){
  const product=pair(o,v);
  let a:Mat=unit(product.length);
  for(let n=1;n<=max;n++){
    a=normalize(o,o.mul(product,a));
    if(o.identity(a))return scalar(2*n);
  }
  return fail('在给定轮数内未能认证复合变换的阶','unsupported');
}

export function cremonaAction(o:Linear,[a,b,x]:readonly V[],max:number,period:boolean):V{
  const r=new Ranges(o.kernel),items=[x],maps=[a,b].map(m=>cremonaData(m,o.kernel));
  let y=x;
  try{
    for(let n=1;n<=max;n++){
      for(const {frame,weights} of maps){
        const p=r.coordinates(frame,y.coordinates!);
        if(p.filter(zero).length>1)fail('起点或中间像位于 Cremona 基集');
        const q=weights.map((w,i)=>p.reduce((u,v,j)=>i===j?u:r.mul(u,v),w));
        y=o.point(o.mul(tr(frame),q.map(z=>[z])).flat());
      }
      if(period&&o.proportional([x.coordinates!],[y.coordinates!]))return scalar(n);
      items.push(y);
    }
  }catch(e){
    if(e instanceof InvalidRange)fail(e.reason);
    throw e;
  }
  if(period)fail('在给定轮数内未能认证最小周期','unsupported');
  return {kind:'list',points:[],list:{element:'point',items}};
}
