import {endomorphism} from './plane-action.ts';
import {Linear,fail,matrix,scalar,tr,unit,world,zero,type Mat,type V,type Z} from './dynamics-linear.ts';

export function coordinates(o:Linear,x:V){
  if(x.kind!=='lineFamily')return o.coordinates(x.kind==='segment'?{...x,kind:'line'}:x);
  const f=x.lineFamily;
  if(!f||f.type==='quadratic'||f.constraints.length!==1)fail('需要一个线性线丛');
  const a=unit().map(r=>r.map(():Z=>'0'));
  let k=0;
  for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)a[i][j]=f.constraints[0][k++];
  return o.sub(a,tr(a));
}

function action(o:Linear,h:V,kind:V['kind'],a:Mat,dual?:Mat){
  const m=kind==='point'||kind==='line'||kind==='segment'?world(h):dual??tr(h.projectiveMap!.inverse.entries);
  const left=o.mul(m,a);
  return a[0].length===1?left:o.mul(left,tr(m));
}

export function invariant(o:Linear,h:V,x:V){
  const a=coordinates(o,x);
  return o.proportional(action(o,h,x.kind,a),a);
}

export function fixed(o:Linear,h:V,x:V){
  if(x.kind==='point')return invariant(o,h,x);
  const m=world(h);
  if(x.kind==='lineFamily'){
    // Each point lies on at least a pencil of member lines, so fixing
    // every member fixes their intersections throughout projective space.
    coordinates(o,x);
    return o.identity(m);
  }
  let b:Mat;
  if(x.kind==='plane')b=o.basis([x.coordinates!]);
  else if(x.kind==='line'||x.kind==='segment')b=tr(x.points.slice(0,2));
  else {
    const q=coordinates(o,x);
    // A non-double quadric spans P^3 and cannot lie in the disjoint
    // projective eigenspaces of a nonscalar matrix. A double plane can.
    if(o.rank(q)!==1)return o.identity(m);
    b=o.basis(q);
  }
  return o.proportional(o.mul(m,b),b);
}

export function power(o:Linear,h:V,n:number){
  if(!Number.isSafeInteger(n)||Math.abs(n)>128)fail('迭代次数超过当前计算范围 -128 至 128','unsupported');
  let m=n<0?h.projectiveMap!.inverse.entries:world(h),p:Mat=unit();
  for(let i=Math.abs(n);i;i>>=1){
    if(i&1)p=o.mul(m,p);
    if(i>1)m=o.mul(m,m);
  }
  const result=o.map(p);
  return h.plane?{...result,plane:h.plane}:result;
}

export function iterate(o:Linear,h:V,x:V,n:number){
  const kind=x.kind==='segment'?'line':x.kind;
  const p=power(o,h,n);
  if(kind==='lineFamily')return o.call('Klein:ComplexMatrix',[],action(o,p,kind,coordinates(o,x)).flat());
  const y=o.call('Transform'+kind[0].toUpperCase()+kind.slice(1),[matrix(world(p)),x]);
  return y.kind==='line'?{...y,extent:'line' as const}:y;
}

export const orbitLimit=64;
const unresolved=()=>fail('计算到 '+orbitLimit+' 项仍未确认闭合','unsupported');
export function order(o:Linear,h:V){
  const action=endomorphism(o,h);
  let m=action;
  for(let i=1;i<=orbitLimit;i++){
    if(o.identity(m))return scalar(i);
    if(i<orbitLimit)m=o.mul(action,m);
  }
  return unresolved();
}

export function normalize(o:Linear,a:Mat){
  const pivot=a.flat().find(z=>!zero(z))??fail('齐次向量不能全为零');
  return o.scale(a,o.div('1',pivot));
}
const rational=(v:Mat)=>v.flat().every(z=>(typeof z==='string'?[z]:z).every(c=>/^-?\d+(\/\d+)?$/.test(c)));

// Positive words in invertible generators give the full group once
// finite closure is certified. A point orbit can close even sooner.
export function orbit(o:Linear,generators:readonly V[],x?:V,count=false):V{
  const operators=x?[]:generators.map(g=>endomorphism(o,g));
  const first=x?normalize(o,coordinates(o,x)):o.canonical(unit(operators[0].length)),items=[first];
  const keys=new Set([JSON.stringify(first)]);
  const extension:Mat[]=rational(first)?[]:[first];
  for(const a of items)for(const [i,h] of generators.entries()){
    const b=normalize(o,x?action(o,h,x.kind,a):o.mul(operators[i],a)),key=JSON.stringify(b);
    if(keys.has(key))continue;
    // Rational coordinates have a unique encoding. In an extension field,
    // compare exactly even if the normalized representatives serialize differently.
    const simple=rational(b);
    const candidates=generators.length===1?[first]:simple?extension:items;
    if((!simple||extension.length)&&candidates.some(t=>o.sub(t,b).flat().every(zero)))continue;
    if(items.length>=orbitLimit)return unresolved();
    if(!simple)extension.push(b);
    keys.add(key);items.push(b);
  }
  if(count||!x)return scalar(items.length);
  const element=x.kind==='point'?'point':'matrix';
  return {kind:'list',points:[],list:{element,items:items.map(a=>element==='point'?o.point(a.flat()):matrix(a))}};
}

// The kernel admits at most 8 rows and columns. Reduce the ten symmetric
// coefficients in two exact row blocks; return a list of 4x4 forms.
function symmetricKernel(o:Linear,a:Mat){
  const rows=a.map(r=>[r.slice(0,8),r.slice(8)]),pivots:number[]=[];
  const entry=(i:number,j:number)=>rows[i][j>>3][j%8];
  for(let j=0;j<10;j++){
    const k=pivots.length,i=rows.findIndex((_,i)=>i>=k&&!zero(entry(i,j)));
    if(i<0)continue;
    [rows[i],rows[k]]=[rows[k],rows[i]];
    const s=o.div('1',entry(k,j));
    rows[k]=rows[k].map(r=>o.scale([r],s)[0].slice());
    for(let i=0;i<10;i++)if(i!==k&&!zero(entry(i,j))){
      const factor=entry(i,j);
      rows[i]=rows[i].map((r,b)=>o.sub([r],o.scale([rows[k][b]],factor))[0].slice());
    }
    pivots.push(j);
  }
  return a.flatMap((_,j)=>{
    if(pivots.includes(j))return [];
    const v:Z[]=Array(10).fill('0');
    v[j]='1';
    pivots.forEach((k,i)=>{v[k]=o.scale([[entry(i,j)]],'-1')[0][0];});
    return [v];
  });
}

export function induced(o:Linear,h:V,kind:V['kind']){
  // The stored inverse has its own independent projective normalization.
  // Eigenvalue selection requires the actual inverse of the world representative.
  const dual=kind==='point'||kind==='line'||kind==='segment'?undefined:tr(o.inv(world(h)));
  if(kind==='point'||kind==='plane')return {operator:kind==='point'?world(h):dual!};
  const symmetric=kind==='quadric'||kind==='sphere',pairs:[number,number][]=[];
  for(let i=0;i<4;i++)for(let j=symmetric?i:i+1;j<4;j++)pairs.push([i,j]);
  function unpack(v:readonly Z[]){
    const m=unit().map(r=>r.map(():Z=>'0'));
    pairs.forEach(([i,j],k)=>{m[i][j]=v[k];m[j][i]=symmetric?v[k]:zero(v[k])?'0':'-1';});
    return m;
  }
  const columns=unit(pairs.length).map(v=>{
    const b=action(o,h,kind,unpack(v),dual);
    return pairs.map(([i,j])=>b[i][j]);
  });
  return {operator:tr(columns),unpack:symmetric?unpack:undefined};
}

export function invariantSpace(o:Linear,h:V,x:V,s:Z):V{
  if(x.kind==='lineFamily')coordinates(o,x);
  const {operator,unpack}=induced(o,h,x.kind);
  if(!unpack)return o.nullspace(o.sub(operator,unit(operator.length,s)));
  // Only the diagonal changes, and the full 10x10 form exceeds the kernel's size limit.
  const a=operator.map((row,i)=>row.map((v,j)=>i===j?o.sub([[v]],[[s]])[0][0]:v));
  return {kind:'list',points:[],list:{element:'matrix',items:symmetricKernel(o,a).map(v=>matrix(unpack(v)))}};
}
