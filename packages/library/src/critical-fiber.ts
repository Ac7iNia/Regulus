import {numeric,times,type Rational as Q} from './polynomial.ts';
import {add,compare,decompose,encode,one,product,quotient,scale,valueAt,zero,type Poly} from './roots.ts';

const real=(x:Q)=>{
  const n=numeric(encode(x));
  if(!Number.isFinite(n)||x[0]&&!n)throw new Error('临界纤维超出精度');
  return n;
};

// Evaluate Q(c+h)-Q(c) after an exact Taylor shift. Evaluating
// Q(c+h) first can erase a very small oval around a stationary value.
function shift(q:Poly,c:Q){
  let row:Poly=[];
  for(let i=q.length-1;i>=0;i--)row=add(product(row,[c,one]),[q[i]]);
  row[0]=zero;
  const a=row.map(real);
  return (x:number)=>{
    let v=0;
    for(let k=a.length-1;k>0;k--)v=(v+a[k])*x;
    return v;
  };
}

// On a monotone interval there is exactly one root when the endpoint
// signs differ. Invert from the endpoint with smaller residual. The
// bracket expands only on an unbounded interval.
function inverse(f:(x:number)=>number,target:number,direction:number,width:number){
  if(!target||!Number.isFinite(target))throw new Error('临界层间距超出精度');
  let l=0,h=Number.isFinite(width)?width:1;
  const before=(x:number)=>f(direction*x)/target<1;
  if(!Number.isFinite(width)){
    for(let j=0;before(h);j++){
      if(j>=60)throw new Error('临界纤维无界');
      h*=2;
    }
  }
  for(let j=0;j<112;j++){
    const m=(l+h)*.5;
    if(m===l||m===h)break;
    if(before(m))l=m;else h=m;
  }
  const x=direction*(l+h)*.5;
  if(!(Math.abs(f(x)-target)<=1e-11*Math.abs(target)))throw new Error('临界纤维回代失败');
  return x;
}

// For A(t) Q(s) + B(t), the real critical levels are independent
// of t. Rational stationary points give exact univariate events even
// if their parameter preimages are irrational. Refuse the chart if
// any real critical point is missing from this representation.
export function criticalPencil<Cut>(rows:Poly[],prepare:(p:Poly)=>(t:Q,cut?:Cut)=>number){
  const lead=rows.at(-1)!,constant=rows[0],A=prepare(lead),B=prepare(constant);
  const q=rows.map((p,i)=>{
    if(!i||!p.length)return zero;
    const a=quotient(p,lead);
    if(a.length!==1)throw new Error('高次纤维非定形');
    return a[0];
  });
  const derivative=q.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
  const critical=decompose(derivative).roots.map(({interval:[x,y],multiplicity})=>{
    if(compare(x,y))throw new Error('高次临界层非有理');
    const event=add(constant,scale(lead,valueAt(q,x)));
    if(!event.length)throw new Error('高次纤维含未分离重支');
    return {s:real(x),event,gap:prepare(event),delta:shift(q,x),order:multiplicity+1};
  });
  if(critical.some(({s},k)=>k&&!(s>critical[k-1].s)))throw new Error('临界层重叠');
  const origin=shift(q,zero);
  const events=[lead,...critical.map(c=>c.event)];
  function fiber(t:Q,cut?:Cut){
    const roots:number[]=[],links:number[][]=[];
    const a=A(t,cut);
    let order=2;
    if(!a){
      if(!B(t,cut))throw new Error('高次纤维未分离');
      return {roots,links,order};
    }
    if(!critical.length){
      // The monic polynomial has no stationary point and is increasing.
      const target=-B(t,cut)/a;
      roots.push(target?inverse(origin,target,Math.sign(target),Infinity):0);
      links.push([0]);
      return {roots,links,order};
    }
    const gaps=critical.map(c=>c.gap(t,cut));
    for(let k=0;k<=critical.length;k++){
      const l=critical[k-1],r=critical[k];
      const u=l?gaps[k-1]:Math.sign(a)*(q.length%2?1:-1)*Infinity;
      const v=r?gaps[k]:Math.sign(a)*Infinity;
      if(l&&!u){
        // One index at a critical root, with both incident monotone
        // intervals recorded. Never join roots by nearest distance.
        roots.push(l.s);links.push([k-1,k]);
        order=Math.max(order,l.order);
      }
      if(!u||!v||Math.sign(u)===Math.sign(v))continue;
      const left=Math.abs(u)<=Math.abs(v),p=left?l:r;
      const h=inverse(p.delta,-(left?u:v)/a,left?1:-1,l&&r?r.s-l.s:Infinity);
      roots.push(p.s+h);links.push([k]);
    }
    return {roots,links,order};
  }
  return {events,fiber};
}
