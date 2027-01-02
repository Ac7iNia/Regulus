import type {GeometryValue as V} from '@projective3d/contracts';
import {indices,matrix,real,requireThat,zero,type Row} from './quartics-field.ts';
import type {Pencil} from './quartics-pencil.ts';
import {hypercontact,residual,tangent} from './quartic-contact.ts';
import {onCurve} from './quartics-geometry.ts';
import {makePoint,nullSpace} from './quartic-polarity.ts';

// R(a,b,c) is the fourth point in a plane divisor H, counting contact.
// The public three-point plane requires distinct points. Here we also
// need the flat limits along the smooth curve when two or three coincide.
function fourth(p:Pencil,a:Row,b:Row,c:Row):Row{
  const same=(x:Row,y:Row)=>nullSpace(p,[x,y]).length===3;
  if(!same(a,b)){
    if(same(a,c))return fourth(p,a,a,b);
    if(same(b,c))return fourth(p,b,b,a);
    return residual(p,a,b,c).coordinates!;
  }
  const {k}=p;
  const y=tangent(p,a,false).points.find(v=>!same(v,a))!;
  const double=(x:Row[number])=>k.mul('2',x);
  let out:Row;
  if(!same(a,c)){
    onCurve(p,c);
    // In coordinates a,y,c the conic equations are linear in Y²,XZ,YZ.
    const [u,v,w]=nullSpace(p,[p.a,p.b].map(q=>[k.pair(y,q,y),double(k.pair(a,q,c)),double(k.pair(y,q,c))]))[0];
    out=zero(w)?a:k.lin('1',k.lin(k.mul(u,v),a,k.mul(u,w),y),k.mul(w,w),c);
  }else{
    // On the osculating plane the tangent member factors as Z(2bY+dZ).
    const q=k.form(p.through(y).coefficients!);
    const z=nullSpace(p,[k.apply(q,a)]).find(v=>nullSpace(p,[a,y,v]).length===1)!;
    const t=double(k.pair(y,q,z));
    if(zero(t))return a;
    const v=k.lin(k.mul('-1',k.pair(z,q,z)),y,t,z);
    const other=[p.a,p.b].find(r=>!zero(k.pair(a,r,v)));
    requireThat(other,'密切截面没有唯一的剩余交点');
    out=k.lin(k.mul('-1',k.pair(v,other,v)),a,double(k.pair(a,other,v)),v);
  }
  onCurve(p,out);
  return makePoint(p,out).coordinates!;
}

export function group(p:Pencil,o:Row){
  p.smooth();
  onCurve(p,o);
  const sum=(x:Row,y:Row)=>fourth(p,fourth(p,x,y,o),o,o);
  const negate=(x:Row)=>fourth(p,fourth(p,o,o,o),o,x);
  function multiple(x:Row,z:Row[number]){
    onCurve(p,x);
    const raw=real(z)??'';
    requireThat(/^-?\d+$/.test(raw),'倍数必须为整数');
    let n=Number(raw);
    requireThat(Number.isSafeInteger(n),'倍数超出安全整数范围');
    if(n<0){x=negate(x);n=-n;}
    let y=o;
    while(n){
      if(n%2)y=sum(x,y);
      n=Math.floor(n/2);
      if(n)x=sum(x,x);
    }
    return y;
  }
  function torsion(z:Row[number]):V{
    const n=real(z);
    let points:Row[];
    if(n==='1')points=[o];
    else if(n==='2'){
      // The even sign changes modulo the central scalar are translations.
      const {h}=p.frame(),local=p.k.apply(p.k.mat('MatrixInverse',h),o);
      points=[0,3,5,9].map(mask=>p.k.apply(h,local.map((x,i)=>mask&(1<<i)?p.k.mul('-1',x):x)));
    }else if(n==='4'){
      // Hypercontacts form the translate 4P ~ H. Subtract one of them.
      const anchors=Array.from({length:16},(_,i)=>hypercontact(p,i,false).coordinates!);
      const offset=negate(anchors[0]);
      points=anchors.map(x=>sum(x,offset));
    }else throw new Error('当前支持 1, 2, 4 阶挠子群');
    const items=points.map(x=>{onCurve(p,x);return makePoint(p,x);});
    return {kind:'list',points:[],list:{element:'point',items}};
  }
  return {sum,negate,multiple,torsion};
}

// Every projective automorphism permutes the four singular vertices.
// In the common frame it is monomial. A permutation lifts precisely when
// the four coefficient columns on P¹ admit the same projectivity. Normalize
// the first multiplier to 1 and enumerate the eight remaining sign choices.
export function automorphisms(p:Pencil):V{
  const {h,brackets:d}=p.frame(),{k}=p;
  const inverse=k.mat('MatrixInverse',h),items:V[]=[];
  function visit(s:number[]){
    if(s.length<4){
      for(const i of indices)if(!s.includes(i))visit([...s,i]);
      return;
    }
    const ratio=(i:number,j:number)=>k.div(k.mul(d[i][j],d[s[0]][s[1]]),k.mul(d[0][1],d[s[i]][s[j]]));
    const r=['1',k.div(ratio(2,1),ratio(0,2)),ratio(2,1),ratio(3,1)];
    if(!zero(k.sub(r[3],k.mul(r[1],ratio(0,3)))))return;
    const roots=r.map(k.sqrt);
    requireThat(roots.every((x,i)=>zero(k.sub(k.mul(x,x),r[i]))),'自同构比例未通过平方校验');
    for(let mask=0;mask<8;mask++){
      const m=indices.map(i=>indices.map(j=>s[j]!==i?'0':(mask*2)&(1<<j)?k.mul('-1',roots[j]):roots[j]));
      items.push(matrix(k.product(k.product(h,m),inverse)));
    }
  }
  visit([]);
  requireThat([32,64,96].includes(items.length),'未能认证完整的射影自同构群');
  return {kind:'list',points:[],list:{element:'matrix',items}};
}
