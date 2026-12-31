import {Limited,O,Z,div,empty,evaluate,exact,factors,fiber,gcd,isZero,minus,mul,neg,normalized,
  parameter,product,scalar,sqrt,sub,sum,transpose,trim,type Form,type Pair,type Poly} from './biforms-field.ts';

// Specialization preserves the *declared* degrees in the intermediate
// coordinate. In particular, simultaneous loss of the leading terms is
// an intersection at infinity, with the corresponding determinant zero.
function resultant(a:Poly,b:Poly){
  const m=a.length-1,n=b.length-1,d=m+n;
  const rows=Array.from({length:d},(_,i)=>{
    const p=i<n?a:b,offset=i<n?i:i-n;
    return empty(d).map((_,j)=>p[j-offset]??Z);
  });
  let det=O;
  for(let j=0;j<d;j++){
    const k=rows.findIndex((r,i)=>i>=j&&!isZero(r[j]));
    if(k<0)return Z;
    if(k!==j){[rows[j],rows[k]]=[rows[k],rows[j]];det=neg(det);}
    det=mul(det,rows[j][j]);
    for(let i=j+1;i<d;i++)if(!isZero(rows[i][j])){
      const scale=div(rows[i][j],rows[j][j]);
      for(let l=j+1;l<d;l++)rows[i][l]=sub(rows[i][l],mul(scale,rows[j][l]));
    }
  }
  return det;
}

// Newton interpolation at 0,...,d. The bound follows from homogeneity
// of the determinant in each family of coefficients, not from a fit.
function interpolate(data:Poly){
  const row=data.slice(),p=empty(row.length);
  let basis=[O];
  for(let i=0;i<row.length;i++){
    basis.forEach((c,j)=>p[j]=sum(p[j],mul(c,row[0])));
    for(let j=0;j<row.length-i-1;j++)row[j]=sub(row[j+1],row[j]);
    if(i+1<row.length)basis=product(basis,[scalar(-i),O]).map(t=>div(t,scalar(i+1)));
  }
  return p;
}
export function compose(outer:Form,inner:Form){
  const m=(inner.length-1)*(outer.length-1),n=(inner[0].length-1)*(outer[0].length-1);
  const size=inner[0].length+outer.length-2;
  if(m>16||n>16||(m+1)*(n+1)*size**3>160000)throw new Limited('复合对应超出消元预算');
  const columns=transpose(inner);
  const left=empty(m+1).map((_,i)=>columns.map(p=>evaluate(p,scalar(i))));
  const right=empty(n+1).map((_,j)=>outer.map(p=>evaluate(p,scalar(j))));
  const values=left.map(a=>interpolate(right.map(b=>resultant(a,b))));
  return normalized(transpose(transpose(values).map(interpolate)),'中间参数有公共分量, 结式恒为零');
}

// Common factors of all column coefficients define entire fibres.
// Remove the affine gcd AND the common power of the homogenizer.
function primitive(f:Form){
  const rows=transpose(f);
  const degree=Math.max(...rows.map(p=>trim(p.slice()).length))-1;
  const divisor=rows.reduce(gcd,[]);
  const d=degree-divisor.length+1;
  const part=transpose(rows.map(p=>{
    const q=exact(p,divisor);
    return q.concat(empty(d+1-q.length));
  }));
  return {part,content:divisor.concat(empty(f.length-1-degree))};
}
export function base(f:Form){return primitive(f).content;}

// The two homogeneous partials have a common projective zero exactly
// at a multiple fibre root, even at [1:0]. Base fibres are separate.
export function branch(f:Form){
  const {part}=primitive(f),n=part[0].length-1,d=2*(n-1)*(part.length-1);
  if(n===1)return [O];
  if(d>16||(d+1)*(2*n-2)**3>160000)throw new Limited('分歧计算超出结式预算');
  const cols=transpose(part);
  const values=empty(d+1).map((_,i)=>{
    const p=cols.map(q=>evaluate(q,scalar(i)));
    return resultant(p.slice(1).map((a,j)=>mul(a,scalar(j+1))),
      p.slice(0,-1).map((a,j)=>mul(a,scalar(n-j))));
  });
  return normalized([interpolate(values)],'一般纤维已有重根, 分歧式恒为零')[0];
}

function squareRoot(p:Poly){
  const offset=p.findIndex(c=>!isZero(c));
  if(offset<0)return empty((p.length+1)/2);
  if(offset%2)return;
  const first=sqrt(p[offset]);
  if(!first)return;
  const q=[first];
  for(let i=1;2*i+offset<p.length;i++){
    let c=p[offset+i];
    for(let j=1;j<i;j++)c=sub(c,mul(q[j],q[i-j]));
    q.push(div(c,mul(scalar(2),first)));
  }
  const root=empty(offset/2).concat(q);
  if(minus(product(root,root),p).every(isZero))return root;
}
function multiply(a:Form,b:Form){
  const out=Array.from({length:a.length+b.length-1},()=>empty(a[0].length+b[0].length-1));
  a.forEach((p,i)=>b.forEach((q,j)=>product(p,q).forEach((c,k)=>out[i+j][k]=sum(out[i+j][k],c))));
  return out;
}
// Once horizontal and vertical factors have been removed, a (1,1)
// component must be the graph of a projectivity. Try every distinct
// triple above 0, infinity and 1. Never use the ordering of the roots
// to identify a branch. Full homogeneous division verifies each trial.
function graph(f:Form){
  const det=([a,b]:Pair,[c,d]:Pair)=>sub(mul(a,d),mul(b,c));
  function targets(x:Pair){
    const result:Pair[]=[];
    for(const p of factors(fiber(f,x)))if(p.length===2){
      const y=parameter([neg(p[0]),p[1]]);
      if(result.every(v=>!isZero(det(v,y))))result.push(y);
    }
    return result;
  }
  const zero=targets([Z,O]),infinity=targets([O,Z]),unit=targets([O,O]);
  let trials=0;
  for(const a of zero)for(const b of infinity)for(const c of unit){
    if(isZero(det(a,b))||isZero(det(a,c))||isZero(det(b,c)))continue;
    if(++trials>128)throw new Limited('投影分量候选超出预算');
    const scale=div(det(c,a),det(b,c));
    const g=[[neg(a[0]),a[1]],[neg(mul(b[0],scale)),mul(b[1],scale)]];
    const r=f.map(p=>p.slice()),pivot=isZero(g[1][1])?0:1;
    const q=Array.from({length:f.length-1},()=>empty(f[0].length-1));
    for(let i=q.length-1;i>=0;i--)for(let j=q[i].length-1;j>=0;j--){
      const coefficient=div(r[i+1][j+pivot],g[1][pivot]);
      q[i][j]=coefficient;
      for(let s=0;s<2;s++)for(let t=0;t<2;t++)
        r[i+s][j+t]=sub(r[i+s][j+t],mul(coefficient,g[s][t]));
    }
    if(r.every(p=>p.every(isZero)))return {g,q};
  }
}
function finiteParts(f:Form):Form[]{
  if(f.length===1||f[0].length===1)return [];
  if(f.length===2||f[0].length===2)return [f];
  if(f[0].length!==3){
    if(f.length===3)return finiteParts(transpose(f)).map(transpose);
    const split=graph(f);
    if(split)return [split.g,...finiteParts(split.q)];
    throw new Limited('剩余分量的两个方向都超过二次, 尚不能验证完整分解');
  }
  const [a,b,c]=transpose(f),disc=minus(product(b,b),product(a,c).map(x=>mul(scalar(4),x)));
  const root=squareRoot(disc);
  if(!root)return [f];
  return [root,root.map(neg)].map(r=>primitive(transpose([minus(b,r),c.map(x=>mul(scalar(2),x))])).part);
}
export function decompose(f:Form){
  const source=primitive(f),target=primitive(transpose(source.part));
  const pieces=[
    ...factors(source.content).map(p=>p.map(x=>[x])),
    ...factors(target.content).map(p=>[p]),
    ...finiteParts(transpose(target.part)),
  ].map(p=>normalized(p));
  const recovered=normalized(pieces.reduce(multiply,[[O]]));
  const a=normalized(f);
  if(a.length!==recovered.length||a[0].length!==recovered[0].length||
    a.some((row,i)=>row.some((x,j)=>!isZero(sub(x,recovered[i][j])))))
    throw new Limited('对应分量乘积未通过原式回代');
  return pieces;
}
