import type {GeometryValue as V,KernelPort} from '@projective3d/contracts';
import {encode} from '@projective3d/library';
import {base,branch,compose,decompose} from './biforms-elimination.ts';
import {Invalid,Limited,div,empty,entries,evaluate,exact,gcd,isZero,matrix,minus,mul,normalized,product,scalar,sub,transpose,
  trim,type Form} from './biforms-field.ts';
import {rootColumns} from './biforms-roots.ts';
import {liftSplit} from './deep-lift.ts';
import {field,matrix as columns,zero,type Row} from './quartics-field.ts';

function clean(p:Form){
  while(p.length&&p.at(-1)!.every(isZero))p.pop();
  return p.map(v=>trim(v.slice()));
}
function primitive(y:Form){
  const content=y.reduce(gcd,[]);
  return normalized(y.map(row=>exact(row,content)));
}

// Primitive pseudo-remainders in Q(i)[x][y]. Homogeneous powers of
// the two missing affine-chart coordinates are recorded separately.
function split(f:Form){
  const x=clean(f.slice());
  const y=clean(transpose(f));
  return {dx:f.length-x.length,dy:f[0].length-y.length,content:y.reduce(gcd,[]),part:primitive(y)};
}
function remainder(a:Form,b:Form){
  while(a.length>=b.length){
    const offset=a.length-b.length,lead=a.at(-1)!;
    a=clean(a.map((p,i)=>{
      const scaled=product(p,b.at(-1)!);
      if(scaled.length>160)throw new Limited('公共分量超出多项式预算');
      return i<offset?scaled:minus(scaled,product(lead,b[i-offset]));
    }));
    if(a.length)a=primitive(a);
  }
  return a;
}
function quotient(a:Form,b:Form){
  const h=a.length-b.length+1,w=a[0].length-b[0].length+1;
  if(h<1||w<1)throw new Limited('分量双次数越界');
  const q=Array.from({length:h},()=>empty(w)),r=a.map(v=>v.slice());
  const k=b.findLastIndex(row=>row.some(c=>!isZero(c))),l=b[k].findLastIndex(c=>!isZero(c));
  for(let i=h-1;i>=0;i--)for(let j=w-1;j>=0;j--){
    const t=div(r[k+i][l+j],b[k][l]);q[i][j]=t;
    if(!isZero(t))b.forEach((row,u)=>row.forEach((z,v)=>r[i+u][j+v]=sub(r[i+u][j+v],mul(t,z))));
  }
  if(!r.every(row=>row.every(isZero)))throw new Limited('公共分量未通过整除回代');
  return normalized(q);
}
export function common(f:Form,g:Form){
  const a=split(f),b=split(g),content=gcd(a.content,b.content);
  let x=a.part,y=b.part;
  // If neither y degree drops, any factor with positive y degree
  // survives specialization. A coprime fibre rules them all out.
  const coprime=[0,1,-1,2,-2].some(i=>{
    const t=scalar(i),u=x.map(p=>evaluate(p,t)),v=y.map(p=>evaluate(p,t));
    return !isZero(u.at(-1)!)&&!isZero(v.at(-1)!)&&gcd(u,v).length===1;
  });
  if(coprime)x=[[scalar(1)]];
  else while(y.length)[x,y]=[y,remainder(x,y)];
  const rows=x.map(row=>product(row,content));
  const w=Math.max(...rows.map(p=>p.length))+Math.min(a.dx,b.dx);
  for(let i=0;i<Math.min(a.dy,b.dy);i++)rows.push([]);
  const divisor=normalized(transpose(rows.map(row=>row.concat(empty(w-row.length)))));
  quotient(f,divisor);quotient(g,divisor);
  return divisor;
}
export const nonconstant=(d:Form)=>d.length>1||d[0].length>1;
export function symmetric(f:Form){
  return f.length===f[0].length&&normalized(transpose(f)).every((r,i)=>r.every((z,j)=>isZero(sub(f[i][j],z))));
}

export function powers(f:Form,n:number){
  if(!Number.isSafeInteger(n)||n<1||n>64)throw new Invalid('轮数应为 1 至 64 的整数');
  if(base(f).length>1||base(transpose(f)).length>1)
    throw new Limited('请先分离整纤维分量再迭代');
  let result=f;
  for(let i=1;i<n;i++)result=compose(f,result);
  return result;
}

// Repeated (m,n) graphs can be beyond quadratic splitting. Recover
// their repeated part first, retaining the multiplicity of each copy.
export function splitRepeated(f:Form):Form[]{
  try{return decompose(f);}
  catch(e){
    if(!(e instanceof Limited))throw e;
    const derivative=(a:Form)=>a.slice(1).map((row,i)=>row.map(c=>mul(c,scalar(i+1))));
    const dx=derivative(f),dy=transpose(derivative(transpose(f)));
    if(dx.flat().every(isZero)||dy.flat().every(isZero))throw e;
    const d=common(common(f,dx),dy);
    if(!nonconstant(d)){
      if(base(f).length!==1||base(transpose(f)).length!==1)throw e;
      const parts=liftSplit(f,quotient);
      return parts.length===1?parts:parts.flatMap(splitRepeated);
    }
    return [...splitRepeated(d),...splitRepeated(quotient(f,d))];
  }
}

export function chart(f:Form,index:number):V{
  if(!Number.isInteger(index)||index<1||index>4)throw new Invalid('参数图号应为 1 至 4 的整数');
  const i=index-1;
  const terms=f.flatMap((row,a)=>row.flatMap(([r,c],b)=>{
    if(c[0])throw new Limited('参数图仅支持能归一为实方程的对应');
    if(!r[0])return [];
    const x=i&1?f.length-1-a:a,y=i&2?row.length-1-b:b;
    return [{x,y,coefficient:encode(r)}];
  }));
  const degree=Math.max(...terms.map(t=>t.x+t.y));
  if(!degree)throw new Invalid('当前参数图没有有限分量');
  if(degree>12)throw new Limited('当前参数图总次数超过 12');
  return {kind:'curve',points:[],equations:[
    {degree:1,terms:[{powers:[0,0,1,0],coefficient:'1'}]},
    {degree,terms:terms.map(({x,y,coefficient})=>({powers:[x,y,0,degree-x-y],coefficient}))},
  ],split:{status:'coprime'}};
}

type Field=ReturnType<typeof field>;
type Value=Row[number];
function affine(o:Field,p:V):Row{
  const a=p.matrix?.entries.flat();
  if(!a||a.length!==2||p.matrix?.dimension||a.every(zero))throw new Invalid('齐次参数需要两个不全为零的无量纲分量');
  return zero(a[1])?['1','0']:[o.div(a[0],a[1]),'1'];
}
function specialized(o:Field,f:Form,x:Row):Row{
  const rows=matrix(f).matrix!.entries;
  if(zero(x[1]))return rows.at(-1)!;
  return rows.reduceRight((q,r)=>o.lin(x[0],q,'1',r),rows[0].map(()=>'0') as Row);
}
// Work at a finite root by synthetic division. At infinity the
// multiplicity is exactly the number of trailing zero coefficients.
function order(o:Field,p:Row,y:Row){
  if(p.every(zero))return Infinity;
  if(zero(y[1]))return p.length-1-p.findLastIndex(z=>!zero(z));
  let count=0;
  while(p.length>1){
    const q=p.slice(1);
    for(let i=q.length-2;i>=0;i--)q[i]=o.add(q[i],o.mul(q[i+1],y[0]));
    if(!zero(o.add(p[0],o.mul(q[0],y[0]))))break;
    p=q;count++;
  }
  return count;
}
export function local(f:Form,x0:V,y0:V,kernel:KernelPort){
  const o=field(kernel),x=affine(o,x0),y=affine(o,y0);
  const forward=order(o,specialized(o,f,x),y),back=order(o,specialized(o,transpose(f),y),x);
  if(!forward||!back)throw new Invalid('所选参数对不在对应上');
  return {index:forward,singular:forward>1&&back>1};
}

function repeated(o:Field,p:Row,kernel:KernelPort){
  const candidates:Row[]=[];
  const tidy=(a:Value[])=>{while(a.length&&zero(a.at(-1)!))a.pop();return a;};
  let a=tidy(p.slice());
  if(!a.length)throw new Limited('需要先分离整纤维');
  if(p.length-a.length>=2)candidates.push(['1','0']);
  let b=a.slice(1).map((v,i)=>o.mul(String(i+1),v));
  while(b.length){
    while(a.length>=b.length){
      const scale=o.div(a.at(-1)!,b.at(-1)!);
      a=tidy(o.lin('1',a,o.mul('-1',scale),[...Array(a.length-b.length).fill('0'),...b]).slice());
    }
    [a,b]=[b,a];
  }
  if(a.length===2)candidates.push([o.div(o.mul('-1',a[0]),a[1]),'1']);
  else if(a.length>2){
    // A nonrational coefficient field can still occur in a linear gcd.
    // Higher gcds require the exact root solver's Gaussian-rational input.
    const q=columns([a]);
    for(const root of rootColumns(entries(q)[0],kernel,true))candidates.push(affine(o,root));
  }
  return candidates;
}

export function critical(f:Form,kernel:KernelPort,singular:boolean){
  if(base(f).length>1||base(transpose(f)).length>1)throw new Limited('请先分离整纤维分量再分析分歧');
  const o=field(kernel),pairs:V[]=[],seen=new Set<string>();
  for(const root of rootColumns(branch(f),kernel,true)){
    const x=affine(o,root);
    for(const y of repeated(o,specialized(o,f,x),kernel)){
      const pair=columns(o.mat('Matrix',[[x[0],y[0]],[x[1],y[1]]])),key=JSON.stringify(pair.matrix!.entries);
      if(seen.has(key))continue;
      seen.add(key);
      const info=local(f,root,columns([y]),kernel);
      if(info.index<2)throw new Limited('重纤维参数未通过回代');
      if(singular===info.singular)pairs.push(pair);
    }
  }
  return pairs;
}
