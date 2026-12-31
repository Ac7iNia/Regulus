import {matrix,tr,unit,zero,type Linear,type Mat,type Row,type V,type Z} from './dynamics-linear.ts';
import {point,requireThat,singularRoots} from './quartics-field.ts';
import {squareRoots} from './dynamics-central.ts';
import type {HomogeneousInput} from '@projective3d/contracts';

// The Klein form doubles p12 p34 - p13 p24 + p14 p23. K is its own inverse.
const six=[0,1,2,3,4,5];
export const klein=six.map(i=>six.map(j=>i+j!==5?'0':i===1||i===4?'-1':'1'));
export function discriminant(o:Linear,q:Mat):Row{
  // Ascending powers of t in det(Q - t K), with leading coefficient det(K) = -1.
  const vandermonde=[-3,-2,-1,0,1,2,3].map(t=>[...six,6].map(i=>String(t**i)));
  const values=vandermonde.map(r=>[o.call('MatrixDet',[matrix(o.sub(q,o.scale(klein,r[1])))]).measure!.value]);
  const d=o.solve(vandermonde,values).flat();
  if(!zero(o.add([[d[6]]],[['1']])[0][0]))throw Error('判别六次式首项核验失败');
  return d;
}

// Rank of the trace form on 1,D,...,D^5 is the number of distinct
// eigenvalues, even if their splitting field is outside the root budget.
export function simple(o:Linear,q:Mat){
  const d=o.mul(klein,q),traces:Z[]=['6'];
  let power=d;
  for(let i=1;i<=10;i++){
    traces.push(o.trace(power));
    if(i<10)power=o.mul(power,d);
  }
  return o.rank(six.map(i=>traces.slice(i,i+6)))===6;
}

function singular(o:Linear,q:Mat){
  const roots=singularRoots(discriminant(o,q));
  if(roots.reduce((n,r)=>n+r.m,0)!==6)throw Error('未能分离判别式全部根');
  return roots.map(({t,m})=>{
    const member=o.sub(q,o.scale(klein,t));
    if(o.rank(member)===6)throw Error('奇异成员参数未通过回代');
    return {t,m,member};
  });
}
export function spectralData(o:Linear,q:Mat,name:string):V{
  const roots=singular(o,q);
  if(name==='SingularMembers'){
    const items=roots.map(({member,m})=>({...matrix(member),multiplicity:m}));
    return {kind:'list',points:[],list:{element:'matrix',items}};
  }
  if(name==='Eigenvalues')return matrix(roots.map(({t,m})=>[t,String(m)]));
  if(name==='KleinFrame')return matrix(frame(o,roots).basis);
  // The nullity increase from k-1 to k counts blocks of length at least k.
  const d=o.mul(klein,q);
  return matrix(roots.map(({t,m})=>{
    const part=o.sub(d,unit(6,t)),blocks:number[]=[];
    let power=part,rank=6;
    for(let k=1;k<=m;k++){
      const next=o.rank(power);
      for(let i=0;i<rank-next;i++)blocks[i]=k;
      rank=next;
      if(rank===6-m)break;
      if(k<m)power=o.mul(power,part);
    }
    if(rank!==6-m)throw Error('特征空间的维数与代数重数不符');
    return [t,...six.map(i=>String(blocks[i]??0))];
  }));
}

function frame(o:Linear,roots:ReturnType<typeof singular>){
  requireThat(roots.length===6,'此构造需要判别式有六个互异根');
  const basis=tr(roots.map(({member})=>o.basis(member).flat()));
  const gram=o.mul(tr(basis),o.mul(klein,basis));
  if(gram.some((r,i)=>r.some((x,j)=>zero(x)===(i===j))))throw Error('特征标架未通过正交核验');
  return {basis,norms:gram.map((r,i)=>r[i])};
}

const parity=(i:number)=>((i&1)+(i>>1&1)+(i>>2&1)+(i>>3&1)+(i>>4&1))%2;
const masks=Array.from({length:32},(_,i)=>i);
const even=masks.filter(i=>!parity(i));
const odd=masks.filter(parity);
function dualLine(o:Linear,v:Row){return o.mul([v],klein)[0];}
function skew(o:Linear,[a,b,c,d,e,f]:Row){
  const m=[['0',a,b,c],['0','0',d,e],['0','0','0',f],['0','0','0','0']];
  return o.sub(m,tr(m));
}

// The common point, or the common plane, of two independent decomposable
// bivectors. Using annihilators here avoids affine chart choices.
export function carrier(o:Linear,p:Row,r:Row,plane:boolean){
  const m=[p,r].flatMap(v=>skew(o,plane?v:dualLine(o,v)));
  const b=o.basis(m);
  if(b[0].length!==1)return undefined;
  return point(b.flat());
}

// For D=KQ and distinct eigenvalues t_i, choose w_i^2=1/(K_ii f'(t_i))
// in an eigenbasis. The Lagrange identities sum(t_i^j / f'(t_i)) = 0
// for j<5 imply that <w,Dw,D^2w> is K-isotropic with Q of rank one.
// The 32 sign choices modulo global sign split into the two rulings of K.
// One gives the 16 stars, the other the 16 plane fields.
export function nodes(o:Linear,q:Mat){
  const roots=singular(o,q),{basis,norms}=frame(o,roots);
  const weights=roots.map(({t},i)=>roots.reduce<Z>((p,r,j)=>i===j?p:
    o.dot([p],[o.sub([[t]],[[r.t]])[0][0]]),norms[i]));
  const w=weights.map(a=>squareRoots(o,o.div(weights[0],a))[0]);
  const d=o.mul(klein,q);
  function generators(mask:number){
    const coords=w.map((a,i)=>mask>>i&1?o.scale([[a]],'-1')[0][0]:a);
    const p=o.mul([coords],tr(basis))[0],r=o.mul([p],tr(d))[0];
    // w and Dw span the radical of the restriction. D²w distinguishes
    // the star from the plane field through that same pencil of lines.
    const s=o.mul([r],tr(d))[0];
    return [p,r,s];
  }
  function star(mask:number){
    const [p,r,s]=generators(mask);
    const x=carrier(o,p,r,false);
    return x&&o.mul(skew(o,dualLine(o,s)),x.map(z=>[z])).flat().every(zero)?x:undefined;
  }
  const first=star(0);
  return (first?even:odd).map(mask=>{
    const x=mask===0?first:star(mask);
    if(!x)throw Error('特征点星核验失败');
    return x;
  });
}

// The two sign classes enumerate dual configurations. Adjacent masks
// (one or five sign changes) give exactly the six nodes of each trope.
export function complexTropes(o:Linear,points:readonly HomogeneousInput[]){
  requireThat(points.length===16,'Kummer 结点不完整');
  // In either parity the i-th mask differs from the i-th even mask
  // by a fixed flip of the low bit. Thus the incidence order is stable.
  return odd.map(mask=>{
    const incident=even.map(n=>{
      const d=n^mask;
      return d===31||(d&(d-1))===0;
    });
    const basis=o.basis(points.filter((_,i)=>incident[i]));
    if(basis[0].length!==1)throw Error('六点未确定唯一双切平面');
    const h=point(basis.flat());
    if(o.mul(points.slice(0,8),tr([h])).concat(o.mul(points.slice(8),tr([h]))).some(([a],i)=>zero(a)!==incident[i]))
      throw Error('双切平面未通过点面关联核验');
    return h;
  });
}
