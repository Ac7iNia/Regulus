import type {ExactComplexInput as Z,GeometryValue as V,HomogeneousInput as P,KernelPort} from '@projective3d/contracts';
import {coefficient,complexSectionPoint,compute,encode,geometryRequest,univariate as u} from '@projective3d/library';

export type Row=readonly Z[];
export type Matrix=readonly Row[];
export const indices=[0,1,2,3];
export const point=(a:Row):P=>[a[0],a[1],a[2],a[3]];
export const real=(x:Z)=>typeof x==='string'?x:x[1]==='0'?x[0]:undefined;
export const zero=(x:Z)=>real(x)==='0';
export const transpose=(m:Matrix)=>m[0].map((_,j)=>m.map(row=>row[j]));
export const matrix=(entries:Matrix):V=>({kind:'matrix',points:[],matrix:{entries,dimension:0}});
export function requireThat(ok:unknown,reason:string):asserts ok{
  if(!ok)throw new RangeError(reason);
}

// Matrix operations keep complex conjugation out of all pairings and
// delegate field reduction, square roots and field budgets to the kernel.
export function field(kernel:KernelPort){
  const call=(name:string,values:V[],args:Row=[])=>compute(kernel,geometryRequest(name,values,args)) as V;
  const mat=(name:string,...m:Matrix[])=>call(name,m.map(matrix)).matrix!.entries;
  const product=(a:Matrix,b:Matrix)=>mat('MatrixMultiply',a,b);
  const apply=(a:Matrix,x:Row)=>product([x],transpose(a))[0];
  const lin=(s:Z,a:Row,t:Z,b:Row):Row=>a.length>8?
    [...lin(s,a.slice(0,4),t,b.slice(0,4)),...lin(s,a.slice(4),t,b.slice(4))]:
    product([[s,t]],[a,b])[0];
  const add=(x:Z,y:Z)=>lin('1',[x],'1',[y])[0];
  const sub=(x:Z,y:Z)=>lin('1',[x],'-1',[y])[0];
  const mul=(x:Z,y:Z)=>product([[x]],[[y]])[0][0];
  const div=(x:Z,y:Z)=>mul(x,mat('MatrixInverse',[[y]])[0][0]);
  const det=(m:Matrix)=>call('MatrixDet',[matrix(m)]).measure!.value;
  const pair=(a:Row,q:Matrix,b:Row)=>product([a],product(q,transpose([b])))[0][0];
  const sqrt=(x:Z)=>{
    if(zero(x))return '0';
    const r=call('IntersectLineQuadric',[
      {kind:'line',points:[['1','0','0','0'],['0','0','0','1']]},
      {kind:'quadric',points:[],coefficients:[x,'0','0','-1','0','0','0','0','0','0']}
    ],['1']).coordinates!;
    return div(r[3],r[0]);
  };
  function form(row:Row){
    const [a,b,c,d,e,f,g,h,i,j]=row;
    const half=call('MatrixScale',[matrix([[e,f,g,h,i,j]])],['1/2']).matrix!.entries[0];
    const [xy,xz,xw,yz,yw,zw]=half;
    return [[a,xy,xz,xw],[xy,b,yz,yw],[xz,yz,c,zw],[xw,yw,zw,d]];
  }
  // Interpolate det(sA+tB) at [1:0], [1:1], [1:-1], [1:2], [0:1].
  function discriminant(a:Matrix,b:Matrix){
    const value=(t:Z)=>det(mat('MatrixAdd',a,call('MatrixScale',[matrix(b)],[t]).matrix!.entries));
    return product([[det(a),value('1'),value('-1'),value('2'),det(b)]],[
      ['1','-1/2','-1','1/2','0'],['0','1','1/2','-1/2','0'],
      ['0','-1/3','1/2','-1/6','0'],['0','-1/6','0','1/6','0'],['0','2','-1','-2','1']
    ])[0];
  }
  function invariants([a,b,c,d,e]:Row){
    const ae=mul(a,e),bd=mul(b,d),cc=mul(c,c);
    const I=add(add(mul('12',ae),cc),mul('-3',bd));
    const J=sub(mul(c,add(add(mul('72',ae),mul('9',bd)),mul('-2',cc))),
      mul('27',add(mul(a,mul(d,d)),mul(e,mul(b,b)))));
    const cube=mul('4',mul(I,mul(I,I)));
    return {cube,delta:sub(cube,mul(J,J))};
  }
  return {call,mat,apply,product,lin,add,sub,mul,div,det,pair,sqrt,form,discriminant,invariants};
}
export type Field=ReturnType<typeof field>;
export type Root={s:Z;t:Z;m:number};

// Distinct isolating intervals of one reducible layer would otherwise create
// separate algebraic extensions, even when all four parameters are rational.
// Refine only inside the original interval. Failure to find a fraction keeps
// the old embedding, including its exact endpoints and branch identity.
function rationalParameter(f:u.Poly,layer:u.Poly,[lo,hi]:u.Interval){
  if(layer.length<=2)return; // The linear coordinate map is already constant.
  // Clearing the monic polynomial's denominators bounds the denominator of
  // a rational root. Cap the search at 256 bits even for much larger layers.
  const cap=1n<<256n;
  let bound=1n;
  for(const c of layer){
    bound*=u.divide(c,layer.at(-1)!)[1];
    if(bound>=cap){bound=cap;break;}
  }
  // Keep a single denominator. Each bisection doubles it and leaves b-a
  // unchanged, avoiding repeated rational reductions in the Sturm tests.
  let a=lo[0]*hi[1],b=hi[0]*lo[1],d=lo[1]*hi[1];
  const target=2n*bound*bound*(b-a);
  if(d<target){
    const contains=u.rootTest(layer);
    for(let step=0;d<target;step++){
      if(step>=512)return;
      if(contains([[a,d],[a+b,2n*d]])){b+=a;a*=2n;}
      else{a+=b;b*=2n;}
      d*=2n;
    }
  }
  // Every eligible rational is now a convergent of the exact midpoint.
  // A convergent is accepted only by substitution in the original determinant.
  const mid=a+b;
  let x=mid<0n?-mid:mid,y=2n*d,p=0n,q=1n,r=1n,s=0n;
  while(y){
    const k=x/y;
    [x,y]=[y,x%y];[p,r]=[r,p+k*r];[q,s]=[s,q+k*s];
    if(s>bound)break;
    const t=[mid<0n?-r:r,s] as const;
    if(u.compare([a,d],t)>=0n||u.compare(t,[b,d])>0n)continue;
    // Budget the unreduced Horner products before touching the original
    // coefficients, which may contain a large common rational scale.
    const bits=(v:bigint)=>v.toString(2).length;
    const cost=f.reduce((n,[v,w])=>n+bits(v)+bits(w)+1,0)+(f.length-1)*Math.max(bits(r),bits(s));
    if(cost<=16384&&u.valueAt(f,t)[0]===0n)return encode(t);
  }
}

// Isolate square-free layers first. Nonreal conjugates share an embedding.
// [0:1] is an actual parameter, with the missing leading degree as order.
export function singularRoots(row:Row):Root[]{
  const f=u.trim(row.map(z=>{
    const x=real(z);
    if(!x||!/^[-+]?\d+(?:\/\d+)?$/.test(x))throw new Error('奇异成员分离需要有理判别式系数');
    return coefficient(x);
  }));
  requireThat(f.length,'判别式恒为零, 束中每个成员都奇异');
  const {roots,factors}=u.decompose(f),lift=u.isolatedCoordinates(factors,[[u.zero,u.one]]);
  const result:Root[]=roots.map(({interval,multiplicity:m})=>{
    const [l,h]=interval;
    const t=u.compare(l,h)===0n?encode(l):
      rationalParameter(f,factors.find(x=>x.multiplicity===m)!.coefficients.map(coefficient),interval)
      ??lift(m,encode(l),encode(h))?.[0];
    if(!t)throw new Error('奇异成员参数超出精确数域');
    return {s:'1',t,m};
  });
  const source:V={kind:'pointSet',points:[],section:{domain:'parameter',coefficients:f.map(encode),
    complexMap:[['1'],['0','1'],[],[]],factors,infinityMultiplicity:0,excludedBaseDegree:0,contained:false,roots:[]}};
  for(let i=1;i<=factors.reduce((n,x)=>n+x.nonReal,0);i++){
    const r=complexSectionPoint(source,i);
    if(!r)throw new Error('非实奇异成员超出精确数域');
    result.push({s:'1',t:r.parameter,m:r.multiplicity});
  }
  if(f.length<row.length)result.push({s:'0',t:'1',m:row.length-f.length});
  return result;
}
