import {mathLimits,type ConstructionResult,type Equation,type ExactComplexInput as Z,type FamilyMember,type HomogeneousInput as H,type KernelPort,type MatrixValue} from '@projective3d/contracts';
import {coefficient,compute,hasFrameShape,Ring,SelectedComplexField,selectedField,univariate as poly,worldEquation} from '@projective3d/library';
import {modelImage} from './classic-cubics.ts';
import {basis,FormArithmetic,pair,rational,type Complex as ScalarPair} from './singular-polynomial.ts';
import {Linear,zero} from './projective/dynamics-linear.ts';

export interface SurfaceLine {
  u:H;
  v:H;
  multiplicity?:number;
  sourcePlane?:H;
}

type Complex=readonly [poly.Poly,poly.Poly];
type Binary=Map<number,Complex>;
const components=(x:Z)=>typeof x==='string'?[x,'0'] as const:x;
const add=(a:Complex,b:Complex):Complex=>[poly.add(a[0],b[0]),poly.add(a[1],b[1])];
const unit:Complex=[[poly.one],[]];
const one:Binary=new Map([[0,unit]]);

export class LineFrameError extends Error {}
const scalar=(s:unknown)=>typeof s==='string'&&s.length>0&&s.length<=mathLimits.scalar;
export function frameMatrix(kernel:KernelPort,frame:readonly H[]):MatrixValue{
  // Both the 4 by 4 rank test and its exterior square must refer to
  // precisely the same four columns, including after deserialization.
  if(!hasFrameShape(frame))throw new LineFrameError('标架需要四个齐次顶点');
  const columns=frame.map(point=>[...compute(kernel,{protocolVersion:1,op:'affine-real',point}) as string[],'1']);
  return {dimension:0,entries:[0,1,2,3].map(i=>columns.map(c=>c[i]))};
}

export function independentFrame(kernel:KernelPort,e:Equation){
  if(e.frame===undefined)return;
  try{
    const m=frameMatrix(kernel,e.frame).entries;
    if(new Linear(kernel).rank(m)===4)return m;
  }catch(error){
    if(error instanceof Error||!error||typeof error!=='object'||!('status' in error))throw error;
    throw new LineFrameError('标架顶点未通过有限实点和线性无关核验',{cause:error});
  }
  throw new LineFrameError('标架的四个顶点线性相关');
}

export function rationalLineForm(e:Equation){
  if(!e||!Number.isSafeInteger(e.degree)||e.degree<1||!Array.isArray(e.terms)||!e.terms.length)return false;
  const powers=new Set<string>();
  for(const t of e.terms){
    if(!t||!scalar(t.coefficient)||!rational.test(t.coefficient)||/^-?0+(?:\/|$)/.test(t.coefficient)||
      !Array.isArray(t.powers)||t.powers.length!==4)return false;
    let degree=0;
    for(const k of t.powers){
      if(!Number.isSafeInteger(k)||k<0)return false;
      degree+=k;
    }
    const key=t.powers.join();
    if(degree!==e.degree||powers.has(key))return false;
    powers.add(key);
  }
  return true;
}

// Expand in s,t over the chosen real embedding adjoined with i. An algebraic
// root from another embedding cannot witness vanishing in this one.
function verifier(e:Equation,atoms:string[],work:Ring){
  const field=atoms.length?selectedField(atoms):undefined;
  const read=(s:string)=>field?field.read(s):poly.trim([coefficient(s)]);
  const parse=(x:Z):Complex=>{const [a,b]=components(x);return a==='1'&&b==='0'?unit:[read(a),read(b)];};
  const mul=(a:poly.Poly,b:poly.Poly)=>!a.length||!b.length?[]:field?field.mul(a,b):poly.product(a,b);
  const product=([a,b]:Complex,[c,d]:Complex):Complex=>[
    poly.add(mul(a,c),poly.scale(mul(b,d),[-1n,1n])),poly.add(mul(a,d),mul(b,c))];
  function accumulate(row:Binary,j:number,value:Complex){
    const old=row.get(j),z=old?add(old,value):value;
    if(!z[0].length&&!z[1].length)row.delete(j);
    else row.set(j,z);
  }
  function multiply(a:Binary,b:Binary){
    if(a===one)return b;
    if(b===one)return a;
    work.spend(a.size*b.size);
    const row:Binary=new Map();
    for(const [i,x] of a)for(const [j,y] of b)accumulate(row,i+j,x===unit?y:y===unit?x:product(x,y));
    return row;
  }
  // Degrees in t suffice since each row is homogeneous. Cache powers
  // across members sharing the same binary coordinate and field.
  const powers=new Map<string,Map<number,Binary>>();
  function coordinate(u:Z,v:Z){
    const key=JSON.stringify([u,v]);
    let cache=powers.get(key);
    if(!cache){
      const row:Binary=new Map();
      accumulate(row,0,parse(u));accumulate(row,1,parse(v));
      cache=new Map([[0,one],[1,row]]);
      powers.set(key,cache);
    }
    return function power(n:number):Binary{
      const prior=cache!.get(n);
      if(prior)return prior;
      const k=Math.floor(n/2),value=multiply(power(k),power(n-k));
      cache!.set(n,value);
      return value;
    };
  }
  const terms=e.terms.map(({powers,coefficient:c})=>({powers,row:c==='1'?one:new Map([[0,parse(c)]])}));
  return ({u,v}:SurfaceLine)=>{
    const result:Binary=new Map(),x=u.map((z,i)=>coordinate(z,v[i]));
    work.spend(terms.length);
    for(const t of terms){
      let row=t.row;
      for(let i=0;i<4&&row.size;i++)if(t.powers[i])row=multiply(row,x[i](t.powers[i]));
      for(const [j,z] of row)accumulate(result,j,z);
    }
    return [...result.values()].every(z=>z.every(p=>field?field.zero(p):!p.length));
  };
}

// A radical over an isolated root only matches the inner alg atom in
// atomsOf. Read both endpoints in one selected tower, preserving the
// embedding and the sign of each radical. Check all d+1 coefficients.
function verifyExtension(e:Equation,{u,v}:SurfaceLine,work:Ring){
  const field=new SelectedComplexField([...u,...v,...e.terms.map(t=>t.coefficient)]);
  type Element=ReturnType<typeof field.read>;
  const empty=field.read('0'),one=field.read('1');
  function product(a:Element[],b:Element[]){
    work.spend(a.length*b.length*field.dimension);
    const out=Array<Element>(a.length+b.length-1).fill(empty);
    for(const [i,x] of a.entries())if(x!==empty)for(const [j,y] of b.entries())if(y!==empty){
      const t=field.mul(x,y);
      out[i+j]=out[i+j]===empty?t:field.add(out[i+j],t);
    }
    return out;
  }
  const read=(z:Z)=>zero(z)?empty:field.read(z);
  const powers=u.map((x,i)=>[[one],[read(x),read(v[i])]]);
  const coefficients=Array<Element>(e.degree+1).fill(empty);
  for(const t of e.terms){
    let row=[field.read(t.coefficient)];
    t.powers.forEach((n,k)=>{
      if(!n)return;
      const table=powers[k];
      while(table.length<=n)table.push(product(table.at(-1)!,table[1]));
      row=product(row,table[n]);
    });
    row.forEach((a,i)=>coefficients[i]=field.add(coefficients[i],a));
  }
  if(coefficients.some(a=>!field.zero(a)))throw new Error('直线代入曲面方程未通过恒零核验');
}

export function certifiedLineFamily(kernel:KernelPort,equation:Equation,lines:readonly SurfaceLine[],space:'world'|'local'='world'):ConstructionResult{
  try{
    const e=space==='world'?worldEquation(equation):equation,work=new Ring(['s','t']);
    if(e.terms.some(t=>t.powers.length!==4||t.powers.some(n=>!Number.isSafeInteger(n)||n<0)||t.powers.reduce((a,b)=>a+b,0)!==e.degree))
      throw new Error('需要齐次曲面方程');
    const fields=new Map<string,ReturnType<typeof verifier>>();
    const atomsOf=(s:string)=>s.match(/\b(?:sqrt|alg)\([^()]*\)/g)??[];
    const fixed=e.terms.flatMap(t=>atomsOf(t.coefficient));
    // When no monomial meets both supports, the restriction has exactly
    // two possible coefficients F(u), F(v). Check each in its own field.
    // Incidence of the two endpoints alone does not suffice otherwise.
    const masks=[...new Set(e.terms.map(t=>t.powers.reduce((m,n,i)=>n?m|(1<<i):m,0)))];
    const support=(p:H)=>p.reduce<number>((m,z,i)=>zero(z)?m:m|(1<<i),0);
    const arithmetic=new FormArithmetic(kernel),form=arithmetic.combine(new Map(),e.terms);
    const checked=new Set<string>();
    function verifyPoint(p:H){
      const key=JSON.stringify(p);
      if(checked.has(key))return;
      work.spend(form.size);
      if(!zero(arithmetic.at(p)(form)))throw new Error('直线代入曲面方程未通过恒零核验');
      checked.add(key);
    }
    // A kernel algebraic tower may contain radical generators inside the
    // alg certificate. Keep that embedding intact. For a cubic the two
    // mixed coefficients are precisely the two directed first polars.
    const partials=e.degree===3?basis.map(h=>arithmetic.derivative(form,h)):[];
    function verifyPolar(u:H,v:H){
      verifyPoint(u);
      const at=arithmetic.at(u);
      let sum:ScalarPair=['0','0'];
      for(let j=0;j<4;j++)if(!zero(v[j])){
        const [x,y]=arithmetic.complexProduct(at(partials[j]),pair(v[j]));
        sum=[arithmetic.add(sum[0],x),arithmetic.add(sum[1],y)];
      }
      if(!zero(sum))throw new Error('直线代入曲面方程未通过恒零核验');
    }
    for(const line of lines){
      const a=support(line.u),b=support(line.v);
      if(!masks.some(m=>(m&a)&&(m&b))){
        verifyPoint(line.u);verifyPoint(line.v);
        continue;
      }
      const entries=[...line.u,...line.v].flatMap(components);
      const atoms=[...new Set([...fixed,...entries.flatMap(atomsOf)])].sort(),key=atoms.join('|');
      if(e.degree<=12&&entries.some(s=>s.includes('sqrt(alg(extended;'))){
        verifyExtension(e,line,work);
        continue;
      }
      if(e.degree===3&&atoms.some(s=>s.startsWith('alg(')&&s.split(';').length>4)){
        verifyPolar(line.u,line.v);verifyPolar(line.v,line.u);
        continue;
      }
      // Nested radicals or a radical and an overlapping algebraic
      // generator may exceed the primitive-element budget together.
      // Keep the kernel's chosen embedding. A binary form of degree d
      // is zero iff it vanishes at d+1 distinct projective parameters.
      if(e.degree<=12&&(entries.some(s=>s.includes('sqrt(sqrt(')||s.includes('sqrt(alg('))||
          atoms.some(s=>s.startsWith('alg('))&&atoms.some(s=>s.startsWith('sqrt(')))){
        verifyPoint(line.u);verifyPoint(line.v);
        for(let i=1;i<e.degree;i++)verifyPoint(line.u.map((z,j)=>{
          const [x,y]=pair(z),[a,b]=pair(line.v[j]);
          return [arithmetic.add(x,arithmetic.mul(String(i),a)),arithmetic.add(y,arithmetic.mul(String(i),b))];
        }) as unknown as H);
        continue;
      }
      let verify=fields.get(key);
      if(!verify)fields.set(key,verify=verifier(e,atoms,work));
      if(!verify(line))throw new Error('直线代入曲面方程未通过恒零核验');
    }
    // A frame is an exact invertible change of coordinates. Verify against
    // the original sparse polynomial before transporting both generators.
    if(space==='local'&&e.frame){
      const image=modelImage(kernel,frameMatrix(kernel,e.frame),'point');
      return enumeratedLineFamily(kernel,lines.map(({u,v,multiplicity})=>({u:image(u),v:image(v),multiplicity})));
    }
    return enumeratedLineFamily(kernel,lines);
  }catch(error){
    return {status:'unsupported',reason:error instanceof Error?error.message:'无法在当前精确数域核验全部直线'};
  }
}

// Only for lines already certified by a surface restriction or by the
// complete Schläfli incidence relation. Do not infer membership from samples.
export function enumeratedLineFamily(kernel:KernelPort,lines:readonly SurfaceLine[],schlafliHub?:number):ConstructionResult{
  try{
    const members=lines.map(line=>{
      const {u,v,sourcePlane,multiplicity=1}=line;
      const {plucker}=compute(kernel,{protocolVersion:1,op:'line',line:[u,v],normalize:true}) as Pick<FamilyMember,'plucker'>;
      if(sourcePlane&&![u,v].every(point=>compute(kernel,{protocolVersion:1,op:'incident',plane:sourcePlane,point})))
        throw new Error('直线与来源平面不关联');
      return {plucker,multiplicity,sourcePlane};
    });
    return pluckerFamily(kernel,members,schlafliHub);
  }catch(error){
    return {status:'unsupported',reason:error instanceof Error?error.message:'无法在当前精确数域核验全部直线'};
  }
}

// The callers fix one nonzero real minor before testing realness. A graph
// already has such a pivot, even when it is not the first nonzero minor.
export function pluckerFamily(kernel:KernelPort,lines:readonly Omit<FamilyMember,'real'>[],schlafliHub?:number):ConstructionResult{
  try{
    const seen=new Set<string>();
    const members=lines.map(({plucker,multiplicity,sourcePlane,preview:prepared}):FamilyMember=>{
      const key=JSON.stringify(plucker);
      if(seen.has(key))throw new Error('出现重合直线, 无法确定独立分支');
      seen.add(key);
      const real=plucker.every(z=>components(z)[1]==='0');
      const preview=real?prepared??plucker.map(z=>{
        const s=components(z)[0];
        if(/^-?\d+(?:\/\d+)?$/.test(s)){
          const [n,d]=coefficient(s);
          return Number(n)/Number(d);
        }
        const r=kernel.evaluate({protocolVersion:1,op:'real',source:s});
        return r.status==='exact'?(r.value as {approximation:number}).approximation:NaN;
      }):undefined;
      return {plucker,real,multiplicity,sourcePlane,preview:preview?.every(Number.isFinite)?preview:undefined};
    });
    return {status:'valid',display:[],value:{kind:'lineFamily',points:[],lineFamily:{
      type:members.length?'finite':'empty',enumerated:true,dimension:members.length?0:-1,rank:0,real:members.every(m=>m.real),degenerate:members.some(m=>m.multiplicity>1),
      basis:[],constraints:[],axes:[],members,...schlafliHub!==undefined&&{schlafliHub}
    }}};
  }catch(error){
    return {status:'unsupported',reason:error instanceof Error?error.message:'无法在当前精确数域核验全部直线'};
  }
}
