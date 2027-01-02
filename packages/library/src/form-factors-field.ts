import type {Equation} from '@projective3d/contracts';
import {interpolateForm,layerPolynomials} from './common-surface.ts';
import {extensionSubstitute} from './equations.ts';
import {pack,unpack} from './form-factors-integer.ts';
import type {FormFactors} from './form-factors.ts';
import type {ReductionProof} from './form-factors-proof.ts';
import {oversizedCoefficient} from './ideal.ts';
import type {Rational as Q} from './polynomial.ts';
import {add,divide,negate,one,scale,trim,zero,type Poly} from './roots.ts';
import {positiveRoot,RadicalField,type SelectedField} from './selected-field.ts';

type Form=Map<number,Poly>;
type Work={left:number};
type Piece={form:Form;degree:number;multiplicity:number};
const integer=(k:number):Q=>[BigInt(k),1n];
const subtract=(a:Poly,b:Poly)=>add(a,b.map(negate));
function spend(work:Work,n:number){
  if((work.left-=n)<0)throw new Error('代数系数分层超出预算');
}
function checked(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('代数系数分层超出位长预算');
  return p;
}
function put(f:Form,k:number,p:Poly){
  const x=checked(add(f.get(k)??[],p));
  if(x.length)f.set(k,x);else f.delete(k);
  if(f.size>8192)throw new Error('代数系数分层超出项数预算');
}
function multiply(field:SelectedField,a:Form,b:Form,work:Work){
  const out:Form=new Map();
  for(const [k,x] of a)for(const [j,y] of b){
    spend(work,1+x.length*y.length);
    put(out,k+j,field.mul(x,y));
  }
  return out;
}

// A repeated irreducible rational norm may come from a power or from
// distinct conjugate factors. Recover a monic m-th root from successive
// leading coefficients and accept it only on exact equality.
export function normPower(f:Equation,m:number,field:SelectedField){
  if(m<2||f.degree%m||f.terms.length>256)return;
  const work={left:200000};
  const source:Form=new Map(f.terms.map(t=>[pack(t.powers,f.degree),field.read(t.coefficient)]));
  const lead=Math.max(...source.keys()),v=unpack(lead);
  if(v.some(k=>k%m))return;
  const root:Form=new Map([[lead/m,[one]]]);
  while(root.size<=64){
    let a:Form=new Map([[0,[one]]]),b=root;
    for(let k=m;k;k>>=1){
      if(k&1)a=multiply(field,a,b,work);
      if(k>1)b=multiply(field,b,b,work);
    }
    for(const [key,x] of source)put(a,key,x.map(negate));
    for(const [key,x] of a)if(field.zero(x))a.delete(key);
    if(!a.size)return {degree:f.degree/m,terms:[...root].map(([k,x])=>({powers:unpack(k),coefficient:field.encode(x)}))};
    const top=Math.max(...a.keys());
    const powers=unpack(top).map((k,i)=>k-(m-1)*(v[i]/m));
    if(powers.some(k=>k<0))return;
    const key=pack(powers,f.degree/m);
    if(root.has(key))return;
    root.set(key,scale(a.get(top)!,[-1n,BigInt(m)]));
  }
}

function exactQuotient(f:Form,h:Form,field:SelectedField,work:Work){
  const lead=Math.max(...h.keys()),head=unpack(lead);
  const r=new Map(f),q:Form=new Map();
  while(r.size){
    spend(work,r.size);
    const key=Math.max(...r.keys());
    if(unpack(key).some((k,i)=>k<head[i]))return;
    const c=checked(field.div(r.get(key)!,h.get(lead)!));
    q.set(key-lead,c);
    for(const [j,x] of h){
      spend(work,1+c.length*x.length);
      const k=key-lead+j;
      put(r,k,field.mul(c,x).map(negate));
      if(r.has(k)&&field.zero(r.get(k)!))r.delete(k);
    }
    if(r.has(key))return;
  }
  return q;
}

// If the input has content over a proper subfield, projecting its
// coefficients to one rational basis coordinate can reveal that content.
// Leading slices in each variable do the same for factors omitting it.
// These are proposals only. Divide in K and verify the whole product.
function contentPieces(f:Form,d:number,field:SelectedField,work:Work):Piece[]|undefined{
  if(d<=2)return [{form:f,degree:d,multiplicity:1}];
  if(d>32||f.size>256)return;
  function* proposals(){
    for(let i=0;i<4;i++){
      const terms=[...f].map(([k,x])=>({k,x,n:unpack(k)[i]}));
      const m=Math.max(...terms.map(t=>t.n));
      if(m)yield new Map(terms.filter(t=>t.n===m).map(t=>[t.k,t.x]));
    }
    for(let i=0;i<field.dimension;i++){
      const h:Form=new Map();
      for(const [k,x] of f)if(x[i]?.[0])h.set(k,[x[i]]);
      yield h;
    }
  }
  for(const proposal of proposals()){
    if(proposal.size<2)continue;
    const powers=[...proposal.keys()].map(unpack);
    const min=[0,1,2,3].map(i=>Math.min(...powers.map(p=>p[i])));
    const m=min.reduce((s,k)=>s+k,0);
    if(!m)continue;
    const shift=pack(min,m),h:Form=new Map([...proposal].map(([k,x])=>[k-shift,x]));
    const q=exactQuotient(f,h,field,work);
    if(!q)continue;
    const a=contentPieces(h,d-m,field,work),b=a&&contentPieces(q,m,field,work);
    if(a&&b)return a.concat(b);
  }
}

// A square (x+y sqrt(d))^2=a+b sqrt(d) satisfies
// (x^2-d y^2)^2=a^2-d b^2. Descend one quadratic extension at a time.
// In the b=0 case the root may still be a multiple of sqrt(d).
function squareRoot(field:SelectedField,value:Poly,work:Work){
  function root(v:Poly,n:number):Poly|undefined{
    spend(work,1+n*n);
    if(!v.length)return [];
    if(n===1){
      if(v.length>1||v[0][0]<0n)return;
      const q=positiveRoot(v[0]);
      return q&&[q];
    }
    const half=n/2,unit=[...Array<Q>(half).fill(zero),one];
    const d=field.mul(unit,unit)[0];
    const a=trim(v.slice(0,half)),b=v.slice(half);
    if(!b.length){
      const x=root(a,half);
      if(x)return x;
      const y=root(scale(a,divide(one,d)),half);
      return y&&field.mul(unit,y);
    }
    const norm=subtract(field.mul(a,a),scale(field.mul(b,b),d));
    const t=root(norm,half);
    if(!t)return;
    for(const delta of [t,t.map(negate)]){
      const x=root(scale(add(a,delta),[1n,2n]),half);
      if(!x?.length)continue;
      const y=field.div(b,scale(x,integer(2)));
      return add(x,field.mul(unit,y));
    }
  }
  const x=root(value,field instanceof RadicalField?field.dimension:1);
  if(x&&field.zero(subtract(field.mul(x,x),value)))return x;
}

// For q(X)=X^t A X and a=q(v)!=0, a*q=(v^t A X)^2-X^t D X.
// Rank(D)>=2 excludes any pair of linear factors, even over C. In
// rank one the remaining test is a scalar square in the requested field.
function quadrics(field:SelectedField,f:Form,work:Work):Form[]|undefined{
  const a=Array.from({length:4},()=>Array.from({length:4},():Poly=>[]));
  for(const [key,q] of f){
    const [i,j]=unpack(key).flatMap((k,l)=>Array<number>(k).fill(l));
    a[i][j]=a[j][i]=i===j?q:scale(q,[1n,2n]);
  }
  let h=a.findIndex((row,i)=>!field.zero(row[i]));
  let linear:Poly[],value:Poly;
  if(h>=0){linear=a[h];value=linear[h];}
  else{
    h=a.findIndex(row=>row.some(x=>!field.zero(x)));
    const j=a[h].findIndex(x=>!field.zero(x));
    linear=a[h].map((x,i)=>add(x,a[j][i]));
    value=add(linear[h],linear[j]);
  }
  const mul=(u:Poly,v:Poly)=>{
    spend(work,1+u.length*v.length);
    return checked(field.mul(u,v));
  };
  const d=a.map((row,i)=>row.map((x,j)=>subtract(mul(linear[i],linear[j]),mul(value,x))));
  const k=d.findIndex((row,i)=>!field.zero(row[i]));
  const line=(row:Poly[]):Form=>new Map(row.flatMap((x,i)=>field.zero(x)?[]:
    [[pack(row.map((_,j)=>Number(i===j)),1),x] as const]));
  if(k<0)return d.some(row=>row.some(x=>!field.zero(x)))?[f]:[line(linear),line(linear)];
  for(let i=0;i<4;i++)for(let j=0;j<=i;j++)
    if(!field.zero(subtract(mul(d[k][k],d[i][j]),mul(d[i][k],d[k][j]))))return [f];
  if(field.sign(d[k][k])<0n)return [f];
  const root=squareRoot(field,d[k][k],work);
  if(!root)return;
  const second=d[k].map(x=>checked(field.div(x,root)));
  return [line(linear.map((x,i)=>add(x,second[i]))),line(linear.map((x,i)=>subtract(x,second[i])))];
}

// Specialize on parallel lines, using a pure leading axis if available.
// Yun's square-free layers have much smaller degrees than the input for
// high powers. Recover a large simple residual by exact division instead
// of interpolating it from a grid quadratic in its degree.
function layers(e:Equation,source:Form,field:SelectedField,work:Work){
  const d=e.degree,n=field.dimension;
  // A simple leading coefficient keeps every normalization on the grid
  // cheap, especially after an oblique change of coordinates.
  const pivot=e.terms.filter(t=>t.powers.includes(d))
    .sort((a,b)=>a.coefficient.length-b.coefficient.length)[0]?.powers.indexOf(d);
  const axes=[0,1,2,3].filter(i=>i!==(pivot??3)).concat(pivot??3);
  const omitX=e.terms.every(t=>!t.powers[axes[0]]);
  const omitY=e.terms.every(t=>!t.powers[axes[1]]);
  const omitZ=e.terms.every(t=>!t.powers[axes[2]]);
  const f={degree:d,terms:e.terms.map(t=>({...t,powers:axes.map(i=>t.powers[i])}))};
  const {monic,gcd,quotient}=layerPolynomials(field,work);
  function sample(s:number,u:number,v:Q[]){
    spend(work,(d+1)**2*n*n+f.terms.length*n*(d+1));
    const p=extensionSubstitute(field,f,[[integer(s),v[0]],[integer(u),v[1]],[one,v[2]],[zero,one]]);
    if(p.length!==d+1)return;
    const normalized=monic(p);
    const derivative=normalized.slice(1).map((x,k)=>checked(scale(x,integer(k+1))));
    let g=gcd(normalized,derivative),w=quotient(normalized,g);
    const result=new Map<number,Poly[]>();
    for(let m=1;w.length>1;m++){
      const y=gcd(w,g),layer=quotient(w,y);
      if(layer.length>1)result.set(m,layer.map(checked));
      g=quotient(g,y);w=y;
    }
    return result;
  }
  attempts:for(const [s,u] of [[1,2],[-3,5],[5,-7]]){
    const v=pivot===undefined?[integer(s),integer(u),integer(3),one]:[zero,zero,zero,one];
    const first=sample(s,u,v);
    if(!first)continue;
    if(first.get(1)?.length===d+1)return;
    const residual=first.get(1);
    const recover=residual&&residual.length>3;
    const lift=[...first].filter(([m])=>m!==1||!recover);
    const size=Math.max(...lift.map(([,p])=>p.length-1));
    // For a pure pivot a higher homogeneous layer H(X,Y,T) missing
    // Z is determined by H(X,u,T), since u is nonzero. Interpolate
    // H(X,u*Z,T) on Z=1 and restore Y below. Leave low layers on the
    // original grid so a collision cannot change their fallback order.
    const fixedY=pivot!==undefined&&omitZ&&!omitX&&!omitY&&(recover||size>2);
    const grid:Map<number,Poly[]>[][]=[];
    for(let i=0;i<=size;i++){
      grid.push([]);
      for(let j=0;j<=size-i;j++){
        // Keep the original axes: swapping the grid offsets can introduce
        // collisions and change the order of factors via the norm fallback.
        // Reuse only identical specializations along an absent coordinate.
        const row=i&&omitX?grid[0][j]:j&&(omitY||fixedY)?grid[i][0]:i||j?sample(s+i,u+j,v):first;
        if(!row||row.size!==first.size)continue attempts;
        for(const [m,q] of first)if(row.get(m)?.length!==q.length)continue attempts;
        grid[i].push(row);
      }
    }
    const out:{form:Form;degree:number;multiplicity:number}[]=[];
    for(const [m,q] of lift){
      const degree=q.length-1,form:Form=new Map();
      for(let k=0;k<n;k++){
        const table=grid.slice(0,degree+1).map((row,i)=>row.slice(0,degree+1-i).map(
          p=>p.get(m)!.map(x=>x[k]??zero)));
        if(!table.some(row=>row.some(p=>p.some(x=>x[0]))))continue;
        for(const term of interpolateForm(table,v,s,u,work).values()){
          let {powers,value}=term;
          if(fixedY){
            if(powers[1])continue attempts;
            value=divide(value,[BigInt(u)**BigInt(powers[2]),1n]);
            powers=[powers[0],powers[2],0,powers[3]];
          }
          const key=pack(axes.map((_,i)=>powers[axes.indexOf(i)]),degree);
          const x=form.get(key)??[];
          while(x.length<=k)x.push(zero);
          x[k]=value;form.set(key,x);
        }
      }
      for(const [key,x] of form)if(field.zero(x))form.delete(key);
      if(!form.size)continue attempts;
      out.push({form,degree,multiplicity:m});
    }
    if(recover){
      let rest=source;
      for(const {form,multiplicity} of out)for(let k=0;k<multiplicity;k++){
        const next=exactQuotient(rest,form,field,work);
        if(!next?.size)continue attempts;
        rest=next;
      }
      out.unshift({form:rest,degree:residual.length-1,multiplicity:1});
    }
    return out;
  }
}

// Specialization can introduce accidental collisions. Nothing is
// accepted until the complete product, including the original scalar,
// agrees coefficient by coefficient in the selected real embedding.
export function fieldLayers(e:Equation,field:SelectedField,
  prove:(e:Equation)=>ReductionProof|FormFactors['factors']|undefined):FormFactors|undefined{
  const work={left:500000};
  if(e.degree<1||e.terms.length*field.dimension>8192)return;
  const source:Form=new Map();
  for(const t of e.terms)put(source,pack(t.powers,e.degree),field.read(t.coefficient));
  for(const [key,x] of source)if(field.zero(x))source.delete(key);
  if(!source.size)return;
  const dense=e.degree>2&&source.size>e.degree*5;
  const pieces=dense?layers(e,source,field,work)??contentPieces(source,e.degree,field,work):
    contentPieces(source,e.degree,field,work)??layers(e,source,field,work);
  if(!pieces)return;
  const scalar=source.get(Math.max(...source.keys()))!;
  let product:Form=new Map([[0,[one]]]);
  const factors:FormFactors['factors']=[];
  const known:Form[]=[];
  for(const {form,degree,multiplicity:m} of pieces){
    const parts=degree===2?quadrics(field,form,work):[form];
    if(!parts)return;
    for(const part of parts){
      const lead=part.get(Math.max(...part.keys()))!;
      const monic=[...part].sort(([i],[j])=>j-i).map(([k,x])=>{
        const y=checked(field.div(x,lead));
        if(!field.zero(subtract(x,field.mul(y,lead))))throw new Error('代数因子首一化回验失败');
        return [k,y] as const;
      });
      const old=known.findIndex(p=>p.size===part.size&&monic.every(([k,x])=>
        p.has(k)&&field.zero(subtract(x,p.get(k)!))));
      if(old>=0)factors[old].multiplicity+=m;
      else{
        const equation={degree:degree/parts.length,terms:monic.map(([k,x])=>({powers:unpack(k),coefficient:field.encode(x)}))};
        if(degree>2){
          const proof=prove(equation);
          // A rational layer can split further over the input field.
          // Reprocess each proper divisor in K, including quadratics.
          if(Array.isArray(proof)){
            for(const {equation:h,multiplicity} of proof){
              if(h.degree>=degree)return;
              const form:Form=new Map();
              for(const t of h.terms)put(form,pack(t.powers,h.degree),field.read(t.coefficient));
              pieces.push({form,degree:h.degree,multiplicity:m*multiplicity});
            }
            continue;
          }
          if(!proof?.absolute)return;
          factors.push({equation,multiplicity:m,proof});
        }else factors.push({equation,multiplicity:m});
        known.push(new Map(monic));
      }
      for(let i=0;i<m;i++)product=multiply(field,part,product,work);
    }
  }
  // Verify before scaling each factor to be monic. A single scalar
  // division avoids repeated products of dense algebraic inverses.
  const leading=product.get(Math.max(...source.keys()));
  if(!leading||field.zero(leading))return;
  const ratio=checked(field.div(leading,scalar));
  for(const [key,x] of source)put(product,key,field.mul(ratio,x).map(negate));
  if([...product.values()].some(x=>!field.zero(x)))return;
  return {scalar:field.encode(scalar),factors,complete:true};
}
