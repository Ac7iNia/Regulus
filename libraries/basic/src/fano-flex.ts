import {mathLimits,type Equation,type KernelPort} from '@projective3d/contracts';
import {changeVariables,coefficient,geometryRequest,plus,quadraticPairs,Ring,times,univariate as u,
  type Rational as Q} from '@projective3d/library';
import {axes,pair} from './singular-polynomial.ts';
import {Linear} from './projective/dynamics-linear.ts';
import {pluckerFamily} from './classic-lines.ts';
import {phaseRoots} from './fano-diagonal.ts';
import {baseAlgebra,extend,inverse,sub} from './fano-resolvent.ts';

const {zero,one,divide,negate,difference,encode}=u;
const n=(x:number):Q=>[BigInt(x),1n];
const minors=axes.flatMap(i=>axes.slice(i+1).map(j=>[i,j]));
const unit=(i:number)=>axes.map(j=>i===j?one:zero);
const shift=(v:Q[],x:Q[],a:Q)=>v.map((q,i)=>plus(q,times(x[i],a)));
const dot=(v:Q[],x:Q[])=>v.reduce((s,q,i)=>plus(s,times(q,x[i])),zero);

// An Eckardt point is the common kernel of X wedge P, simultaneously
// for all three lines of the rational cubic orbit. Only accept a
// unique rational solution, using coefficient comparison in Q[T]/f.
function centre(kernel:KernelPort,rows:u.Poly[]){
  const equations:string[][]=[];
  for(const h of axes)for(let k=0;k<3;k++){
    const row=axes.map(i=>{
      if(i===h)return '0';
      const m=minors.findIndex(([a,b])=>a!==i&&b!==i&&a!==h&&b!==h);
      const q=rows[m][k]??zero;
      return encode((i-Number(i>h))%2?negate(q):q);
    });
    if(row.some(x=>x!=='0'))equations.push(row);
  }
  const o=new Linear(kernel);
  if(!equations.length||o.rank(equations)!==3)return;
  return o.basis(equations).map(row=>coefficient(pair(row[0])[0]));
}

// Put the tangent plane at z=0. Its binary cubic must have a split
// Hessian to give rational x,w axes. Complete the square in y, then
// translate x,w to remove the two quadratic terms of the affine cubic.
function model(kernel:KernelPort,e:Equation,r:Ring,rows:u.Poly[]){
  const Y=centre(kernel,rows);
  if(!Y)return;
  const f=r.scalar(zero);
  for(const t of e.terms)r.append(f,t.powers.slice(),coefficient(t.coefficient));
  const apply=(a:Q[][])=>changeVariables(r,[f],r,axes.map(i=>{
    const p=r.scalar(zero);
    for(const j of axes)r.append(p,unit(j).map(q=>Number(q[0])),a[j][i]);
    return p;
  }))[0];
  const gradient=axes.map(j=>{
    let q=zero;
    for(const {powers,value} of r.derivative(f,j).values()){
      let w=value;
      for(const i of axes)for(let k=0;k<powers[i];k++)w=times(w,Y[i]);
      q=plus(q,w);
    }
    return q;
  });
  const i=Y.findIndex(q=>q[0]),j=gradient.findIndex((q,h)=>q[0]&&h!==i);
  if(i<0||j<0||dot(gradient,Y)[0])return;
  const Z=unit(j);
  const [U,V]=axes.filter(k=>k!==i&&k!==j).map(k=>shift(unit(k),Z,negate(divide(gradient[k],gradient[j]))));
  let p=apply([U,Y,Z,V]);
  const get=(x:number,y:number,z:number)=>p.get([x,y,z,3-x-y-z].join())?.value??zero;
  const a=get(3,0,0),b=get(2,0,0),c=get(1,0,0),d=get(0,0,0);
  const h=u.trim([difference(times(n(3),times(a,c)),times(b,b)),
    difference(times(n(9),times(a,d)),times(b,c)),difference(times(n(3),times(b,d)),times(c,c))]);
  if(h.length<2)return;
  const columns=u.rationalRoots(h).map(t=>shift(U,V,t));
  if(h.length===2)columns.push(V);
  if(columns.length!==2)return;
  p=apply([columns[0],Y,Z,columns[1]]);
  const q=times(n(-2),get(0,2,1));
  if(!q[0])return;
  const A=shift(columns[0],Y,divide(get(1,1,1),q)),B=shift(columns[1],Y,divide(get(0,1,1),q));
  const C=shift(Z,Y,divide(get(0,1,2),q));
  p=apply([A,Y,C,B]);
  if(!get(3,0,0)[0]||!get(0,0,0)[0])return;
  const D=shift(shift(C,A,divide(get(2,0,1),times(n(-3),get(3,0,0)))),B,
    divide(get(0,0,1),times(n(-3),get(0,0,0))));
  let base=[A,Y,D,B];
  p=apply(base);
  if(get(0,0,2)[0]){
    base=[B,Y,D,A];
    p=apply(base);
  }
  const allowed=new Set(['0,2,1,0','3,0,0,0','1,0,2,0','0,0,3,0','0,0,0,3']);
  if([...p.keys()].some(k=>!allowed.has(k)))return;
  const scale=get(0,2,1),lambda=divide(negate(get(3,0,0)),scale);
  const mu=divide(negate(get(1,0,2)),scale),nu=divide(negate(get(0,0,3)),scale);
  const cube=divide(negate(get(3,0,0)),get(0,0,0));
  if(!lambda[0]||!mu[0]||!cube[0])return;
  return {base,lambda,mu,nu,cube};
}

type C=readonly [string,string];
const scalar=(x:string):C=>[x,'0'];
const minus=(x:string)=>x==='0'?x:'-('+x+')';
const mul=(a:string,b:string)=>a==='0'||b==='0'?'0':a==='1'?b:b==='1'?a:'('+a+')*('+b+')';
const add=(a:string,b:string)=>a==='0'?b:b==='0'?a:'('+a+')+('+b+')';
const prod=([a,b]:C,[c,d]:C):C=>[add(mul(a,c),minus(mul(b,d))),add(mul(a,d),mul(b,c))];
const sum=([a,b]:C,[c,d]:C):C=>[add(a,c),add(b,d)];
const neg=([a,b]:C):C=>[minus(a),minus(b)];
const root=(s:string)=>'sqrt('+s+')';
const O=scalar('0'),I=scalar('1');

// For t=x+i*y in the nonreal pair let h=x² and v=x²+y².
// Factoring the quartic as (T²-2xT+v)(T²+2xT+w) gives
// v+w=4h+2a, x(v-w)=2b, vw=-a²/3. Thus h is a cubic root
// and x has the sign of b. Keep the quadratic step explicit:
// repeatedly extracting square roots over the sextic sum field
// can otherwise dominate every Plücker read near a multiple root.
function conjugatePair(r:Ring,a:Q,b:Q,lambda:Q,f:u.Poly){
  const g=[divide(times(b,b),n(-4)),divide(times(a,a),n(3)),a,one];
  const {roots,factors}=u.decompose(g);
  if(roots.length!==1||factors.length!==1||roots[0].multiplicity!==1)return;
  const {interval}=roots[0],k=baseAlgebra(g),h=k.x;
  if(u.selectedSign(g,interval,h)<=0n)return;
  const B=extend(k,[h,[]]),x=u.scale(B.x,b[0]>0n?one:n(-1));
  const diff=u.scale(B.mul(inverse(r,k,h),x),b);
  const v=u.add(u.add(u.scale(h,n(2)),[a]),diff),q=sub(v,h);
  const w=sub(v,u.scale(diff,n(2)));
  if(sub(B.mul(v,w),[f[0]]).length||sub(u.scale(B.mul(x,sub(v,w)),n(2)),[f[1]]).length||
    sub(sub(u.add(v,w),u.scale(B.mul(x,x),n(4))),[f[2]]).length)return;
  // ratio=t/2+a/(6t)=(t-conj(t)*w/a)/2.
  const ratio=u.scale(w,divide(one,a));
  const entries=[h,x,q,u.scale(B.mul(x,sub([one],ratio)),[1n,2n]),
    u.scale(u.add([one],ratio),[1n,2n]),u.add(u.scale(v,n(3)),[a])];
  const maps=entries.flatMap(p=>[u.trim(p.slice(0,3)),u.trim(p.slice(3))]);
  const [lo,hi]=interval;
  const values=u.compare(lo,hi)?u.isolatedCoordinates(factors,maps)(1,encode(lo),encode(hi)):
    maps.map(p=>encode(u.valueAt(p,lo)));
  if(!values)return;
  const data=values.map(s=>s.replace(/^alg\(/,'alg(extended;'));
  const X=root(data[0]);
  const [,xx,yy,kr,ki,norm]=entries.map((_,i)=>add(data[2*i],mul(data[2*i+1],X)));
  return [minus(root(yy)),root(yy)].map(y=>({t:[xx,y] as C,k:[kr,mul(ki,y)] as C,
    x:mul(encode(times(n(3),lambda)),xx),y:mul(encode(times(n(3),lambda)),y),norm}));
}

// A finite flex (t,y) has m²=3 lambda t and 2my=3 lambda t²+mu.
// Eliminating y,m gives the division quartic. The intercept is another
// polynomial in t times m, so all radicals keep the same embedding.
function flexes(r:Ring,lambda:Q,mu:Q,nu:Q,split:boolean){
  const a=divide(mu,lambda),b=divide(nu,lambda),f=[divide(times(a,a),n(-3)),times(n(4),b),times(n(2),a),zero,one];
  const {roots,factors}=u.decompose(f);
  if(roots.length!==2||factors.length!==1||factors[0].multiplicity!==1)return;
  const m2=[zero,times(n(3),lambda)],inv=u.scale(f.slice(1),divide(n(-1),f[0]));
  const ratio=u.add([zero,[1n,2n]],u.scale(inv,divide(a,n(6))));
  const equivalent=(p:u.Poly,q:u.Poly)=>!u.divRem(u.add(p,q.map(negate)),f).r.length;
  const my=u.product(m2,ratio);
  if(!equivalent(u.product(my,ratio),[nu,mu,zero,lambda])||
    !equivalent(u.scale(my,n(2)),[mu,zero,times(n(3),lambda)]))return;
  const maps=[[zero,one],ratio,m2],read=u.isolatedCoordinates(factors,maps);
  const points:{t:C;y:C;m:C}[]=[];
  function insert(t:C,k:C,m:C){
    points.push({t,y:prod(k,m),m},{t,y:prod(k,neg(m)),m:neg(m)});
  }
  for(const {interval} of roots){
    const [lo,hi]=interval;
    const values=u.compare(lo,hi)?read(1,encode(lo),encode(hi)):maps.map(p=>encode(u.valueAt(p,lo)));
    if(!values)return;
    const [t,k,m]=values.map(x=>x.replace(/^alg\(/,'alg(extended;'));
    insert(scalar(t),scalar(k),u.selectedSign(f,interval,m2)>0n?scalar(root(m)):['0',root(minus(m))]);
  }
  const others=split?conjugatePair(r,a,b,lambda,f):
    quadraticPairs(f,factors[0],maps,{mode:'extended',ring:r}).map(({coordinates})=>{
      const [t,k,[x,y]]=coordinates.map(pair);
      const v=add(mul(t[0],t[0]),mul(t[1],t[1]));
      return {t,k,x,y,norm:add(mul('3',v),encode(a))};
    });
  if(others?.length!==2)return;
  // Write t=x0+i*y0, v=t*conj(t). The other quadratic has
  // constant -a²/(3v), hence 12v*y0²=(3v+a)². The sign of
  // 3v+a agrees with 4a³+27b². Indeed v>a since 4x0²=v-a²/(3v)-2a,
  // and 16v³(4a³+27b²)=(3v+a)³(v-a)³ by 4b=2x0*(v+a²/(3v)).
  // Reuse the sqrt(3) of the cubic phases instead of adjoining
  // independent square roots for both components and the norm.
  const disc=plus(times(n(4),times(times(a,a),a)),times(n(27),times(b,b)));
  if(!disc[0])return;
  for(const {t,k,x,y,norm:factor} of others){
    const sign=(disc[0]<0n)!==t[1].startsWith('-')?-1:1;
    const scale=times(lambda[0]<0n?negate(lambda):lambda,[BigInt(sign),2n]);
    const norm=mul(encode(scale),mul('sqrt(3)',factor))+'/('+t[1]+')';
    const real=root(mul('1/2',add(norm,x)));
    insert(t,k,[real,'('+y+')/(2*('+real+'))']);
  }
  return points;
}

export function flexFamily(kernel:KernelPort,e:Equation,work:Ring,rows:u.Poly[],frame?:Q[][]){
  const r=work.fork(['x','y','z','w']),data=model(kernel,e,r,rows);
  if(!data)return;
  const {base,cube,lambda,mu,nu}=data;
  const world=frame?base.map(v=>frame.map(row=>dot(row,v))):base;
  const exterior=minors.map(([i,j])=>minors.map(([a,b])=>
    encode(difference(times(world[a][i],world[b][j]),times(world[a][j],world[b][i])))));
  const phases=phaseRoots(kernel,3)(cube).map(pair);
  function assemble(split:boolean){
    const points=flexes(r,lambda,mu,nu,split);
    if(points?.length!==8)return;
    const members:{plucker:C[];multiplicity:number}[]=[];
    let bytes=2;
    function line(p:C[]){
      const plucker=exterior.map(row=>row.reduce((s,c,i)=>sum(s,prod(scalar(c),p[i])),O));
      const m={plucker,multiplicity:1},size=JSON.stringify(m).length;
      work.spend(36+Math.ceil(size/64));
      bytes+=size+Number(members.length>0);
      if(bytes>mathLimits.requestBytes||plucker.flat().some(s=>s.length>mathLimits.scalar))return false;
      members.push(m);
      return true;
    }
    for(const q of phases){
      if(!line([neg(I),O,O,O,q,O]))return;
      for(const {t,y,m} of points){
        // (t,y,1,0) wedge (1,m,0,q). On this tangent the remaining
        // equation is w³=cube*(x-tz)³.
        if(!line([sum(prod(t,m),neg(y)),neg(I),prod(t,q),neg(m),prod(y,q),q]))return;
      }
    }
    return members;
  }
  // The explicit square root can take more bytes in a dense frame.
  // Preserve the former compact pair map on overflow, on the same meter.
  const members=(nu[0]?assemble(true):undefined)??assemble(false);
  // The nonzero constant minor of each graph fixes its scale. Recover
  // t,m and q from the other minors, proving distinctness, also after
  // the invertible world change. Smoothness follows from the nonzero
  // discriminant and cube, so these 27 simple lines exhaust the surface.
  if(members?.length!==27)return;
  const real=(p:typeof members[number])=>p.plucker.every(z=>z[1]==='0');
  members.sort((a,b)=>Number(real(b))-Number(real(a)));
  for(const m of members)if(kernel.evaluate(geometryRequest('PluckerLine',[],m.plucker)).status!=='exact')return;
  return pluckerFamily(kernel,members);
}
