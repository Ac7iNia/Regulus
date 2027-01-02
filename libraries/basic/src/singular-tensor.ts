import {mathLimits} from '@projective3d/contracts';
import {rational} from './singular-polynomial.ts';
import {coefficient,CoefficientField,fraction,parseTerms,plus,times,univariate as u,type Ring,type Rational as Q} from '@projective3d/library';
import {eliminate} from './fano-quotient.ts';

type P=u.Poly;
type Bounds=[bigint,bigint];
const bits=128n,scale=1n<<bits,height=1n<<4096n;
const floor=(a:bigint,b:bigint)=>a/b-(a%b<0n?1n:0n);
function product([a,b]:Bounds,[c,d]:Bounds,precision=bits):Bounds{
  const ends=[a*c,a*d,b*c,b*d];
  return [ends.reduce((x,y)=>x<y?x:y)>>precision,-((-ends.reduce((x,y)=>x>y?x:y))>>precision)];
}
function bounded(p:P){
  if(p.some(([n,d])=>n>=height||n<=-height||d>=height))throw new Error('局部代数张量系数超出预算');
  return p;
}

// The input bracket already isolates a simple real root. Every interior
// dyadic grid point is inside that bracket, even for negative endpoints.
function refineRoot(r:Ring,field:CoefficientField,precision:bigint):Bounds{
  const [[a,b],[c,d]]=field.interval;
  let lo=floor(a<<precision,b),hi=-floor((-c)<<precision,d);
  let denominator=1n;
  for(const [,q] of field.f){
    denominator*=fraction(q,denominator)[0];
    if(denominator>=height)throw new Error('代数张量分母超出预算');
  }
  const f=field.f.map(([n,q])=>n*(denominator/q));
  function evaluate(n:bigint,d:bigint){
    r.spend(f.length);
    let value=f.at(-1)!,power=1n;
    for(let i=f.length-2;i>=0;i--){
      power*=d;
      value=value*n+power*f[i];
    }
    return value;
  }
  const left=evaluate(a,b),unit=1n<<precision;
  if(!left)throw new Error('代数张量隔离区间端点为根');
  while(hi-lo>1n){
    const mid=(lo+hi)>>1n,v=evaluate(mid,unit);
    if(!v)return [mid,mid];
    if((v<0n)===(left<0n))lo=mid;else hi=mid;
  }
  return [lo,hi];
}

// Eliminate the sequence p,p²,... until p (c0+c1 p+...) = 0.
// The tensor is a product of fields, so its first such relation has
// c0 != 0 even if p is a zero divisor. q = -(c1+c2 p+...)/c0 is an
// inverse exactly on the components where p is nonzero. Verify p²q=p
// in the full tensor, independently of the chosen real embedding.
function partialInverse(r:Ring,p:P,mul:(x:P,y:P)=>P){
  // Keep an integer row and clear content once per cancellation. Separate
  // divisions for every rational entry can dominate the local computation
  // even when the power sequence is short.
  const basis=new Map<number,{v:bigint[];combination:bigint[]}>();
  const powers:P[]=[[u.one]];
  for(;;){
    const next=powers.length===1?p:mul(powers.at(-1)!,p);
    let denominator=1n;
    for(const [,d] of next){
      denominator*=fraction(d,denominator)[0];
      if(denominator>=height)throw new Error('局部张量幂序列分母超出预算');
    }
    const v=next.map(([n,d])=>n*(denominator/d));
    const combination=[...Array<bigint>(powers.length-1).fill(0n),denominator];
    while(v.length){
      const row=basis.get(v.length);
      if(!row)break;
      r.spend(v.length+combination.length);
      const [x,y]=fraction(v.at(-1)!,row.v.at(-1)!);
      const cancel=(a:bigint[],b:bigint[])=>{
        for(let i=0;i<a.length;i++)a[i]=a[i]*y-(b[i]??0n)*x;
      };
      cancel(v,row.v);
      cancel(combination,row.combination);
      while(v.length&&!v.at(-1))v.pop();
      let content=combination.at(-1)!;
      for(const entries of [v,combination])for(const n of entries){
        if(content===1n)break;
        content/=fraction(n,content)[1];
      }
      for(const entries of [v,combination])for(let i=0;i<entries.length;i++){
        if(content!==1n)entries[i]/=content;
        if(entries[i]>=height||entries[i]<=-height)throw new Error('局部张量幂序列超出预算');
      }
    }
    if(!v.length){
      if(!combination[0])throw new Error('局部张量线性关系未认证');
      let q:P=[];
      for(let i=1;i<combination.length;i++)if(combination[i]){
        r.spend(q.length+powers[i-1].length);
        q=bounded(u.add(q,u.scale(powers[i-1],fraction(-combination[i],combination[0]))));
      }
      const idempotent=mul(p,q);
      if(u.add(mul(p,idempotent),p.map(u.negate)).length)throw new Error('代数张量求逆未通过回代');
      return {q,idempotent};
    }
    r.spend(next.length+v.length+combination.length);
    basis.set(v.length,{v,combination});
    powers.push(next);
  }
}

// Intern only products of coordinate powers actually used by this
// computation. A vector index is local to the tensor. Index zero is 1,
// but no other index implies anything about the selected embedding.
export function coordinateTensor(r:Ring,sources:string[]){
  const fields:CoefficientField[]=[],keys=new Map<string,number>();
  const residues=new Map<string,{axis:number;p:P}>();
  let size=1;
  const atom=/\b(?:alg|sqrt)\([^()]*\)/g;
  const expressions=[...new Set(sources)].filter(s=>!rational.test(s));
  const atoms=new Set<string>();
  for(const s of expressions){
    if(s.length>mathLimits.scalar||/[A-Z]/.test(s))return;
    const names=s.match(atom);
    if(!names)return;
    for(const name of names)atoms.add(name);
  }
  for(const s of atoms){
    const field=new CoefficientField([s]),p=field.read(s);
    if(!u.compare(...field.interval)){
      residues.set(s,{axis:-1,p:u.trim([u.valueAt(p,field.interval[0])])});
      continue;
    }
    const k=field.f.map(u.encode).join()+';'+field.interval.map(u.encode).join();
    if(!keys.has(k)){
      if(fields.length>=32)return;
      keys.set(k,fields.length);
      fields.push(field);
      size*=field.dimension;
    }
    residues.set(s,{axis:keys.get(k)!,p});
  }
  if(fields.length<2||size<=18)return;
  const roots=fields.map(field=>{
    const [[a,b],[c,d]]=field.interval;
    return [floor(a*scale,b),-floor(-c*scale,d)] as Bounds;
  });
  const ids=new Map<string,number>(),powers:number[][]=[],bounds:Bounds[]=[];
  const constant=Array<number>(fields.length).fill(0);
  function index(exponents:number[]){
    const key=exponents.join(),known=ids.get(key);
    if(known!==undefined)return known;
    r.spend(fields.length+exponents.reduce((s,n)=>s+n,0));
    let interval:Bounds=[scale,scale];
    for(const [i,n] of exponents.entries())for(let j=0;j<n;j++)interval=product(interval,roots[i]);
    const id=powers.length;
    ids.set(key,id);
    powers.push(exponents);
    bounds.push(interval);
    return id;
  }
  index(constant);
  function lift(axis:number,p:P){
    if(axis<0||p.length<=1)return p;
    const result:P=[];
    for(const [i,c] of p.entries())if(c[0]){
      const e=constant.slice();
      e[axis]=i;
      const j=index(e);
      while(result.length<=j)result.push(u.zero);
      result[j]=c;
    }
    return result;
  }
  const inputs=new Map([...residues].map(([s,{axis,p}])=>[s,lift(axis,p)]));
  const products=new Map<string,[number,Q][]>();
  const reductions=fields.map(()=>new Map<number,P>());
  function monomial(x:number,y:number){
    const key=Math.min(x,y)+','+Math.max(x,y);
    const known=products.get(key);
    if(known)return known;
    const e=powers[x].map((n,i)=>n+powers[y][i]);
    let terms:[number[],Q][]=[[e,u.one]];
    for(const [i,field] of fields.entries()){
      const n=e[i];
      if(n<field.dimension)continue;
      let reduced=reductions[i].get(n);
      if(!reduced){
        r.spend((n+1)*(n-field.dimension+1));
        reduced=u.divRem([...Array<Q>(n).fill(u.zero),u.one],field.f).r;
        reductions[i].set(n,reduced);
      }
      r.spend(1+terms.length*reduced.length);
      const next:[number[],Q][]=[];
      for(const [v,q] of terms)for(const [j,c] of reduced.entries())if(c[0]){
        const w=v.slice();
        w[i]=j;
        next.push([w,times(c,q)]);
      }
      terms=next;
    }
    const result=terms.map(([v,c]):[number,Q]=>[index(v),c]);
    products.set(key,result);
    return result;
  }
  function mul(p:P,q:P){
    if(!p.length||!q.length)return [];
    if(p.length===1||q.length===1)return bounded(p.length===1?u.scale(q,p[0]):u.scale(p,q[0]));
    r.spend(p.length+q.length);
    const result:P=[],right=q.flatMap(([n],j)=>n?[j]:[]);
    for(let i=0;i<p.length;i++)if(p[i][0])for(const j of right){
      const value=times(p[i],q[j]),terms=monomial(i,j);
      r.spend(1+terms.length);
      for(const [k,c] of terms){
        while(result.length<=k)result.push(u.zero);
        result[k]=plus(result[k],times(value,c));
      }
    }
    r.spend(result.length);
    return bounded(u.trim(result));
  }
  const precision=384n;
  const refined:Bounds[]=[],refinedRoots:Bounds[]=[];
  function precise(i:number){
    if(refined[i])return refined[i];
    let v:Bounds=[1n<<precision,1n<<precision];
    for(const [j,n] of powers[i].entries())if(n){
      const root=refinedRoots[j]??=refineRoot(r,fields[j],precision);
      r.spend(n);
      for(let k=0;k<n;k++)v=product(v,root,precision);
    }
    return refined[i]=v;
  }
  function enclose(p:P,refine=false){
    let low=0n,high=0n;
    r.spend(p.length);
    for(const [i,[n,d]] of p.entries())if(n){
      const [a,b]=refine?precise(i):bounds[i];
      low+=floor(n*(n<0n?b:a),d);
      high-=floor(-n*(n<0n?a:b),d);
    }
    return {low,high};
  }
  const inverses=new Map<string,ReturnType<typeof partialInverse>>();
  // For a small active tensor Bareiss elimination avoids the high
  // coefficient growth of a relation between consecutive powers.
  function smallInverse(p:P){
    const active=fields.flatMap((_,j)=>p.some((c,i)=>c[0]&&powers[i][j])?[j]:[]);
    if(active.reduce((n,j)=>n*fields[j].dimension,1)>40)return;
    let indices=[0];
    for(const j of active)indices=indices.flatMap(i=>Array.from({length:fields[j].dimension},(_,k)=>{
      const e=powers[i].slice();
      e[j]=k;
      return index(e);
    }));
    r.spend(indices.length**2);
    const columns=indices.map(i=>mul(p,[...Array<Q>(i).fill(u.zero),u.one]));
    const rows=indices.map(i=>[...columns.map(col=>col[i]??u.zero),i?u.zero:u.one]);
    if(eliminate(r,rows,true).rank!==indices.length)return;
    const result=Array<Q>(powers.length).fill(u.zero);
    rows.forEach((row,i)=>result[indices[i]]=row.at(-1)!);
    const q=u.trim(result),idempotent=mul(p,q);
    if(idempotent.length!==1||u.compare(idempotent[0],u.one))throw new Error('代数张量求逆未通过回代');
    return {q,idempotent};
  }
  function invert(p:P){
    const key=p.map(u.encode).join(),known=inverses.get(key);
    if(known)return known;
    const result=smallInverse(p)??partialInverse(r,p,mul);
    if(inverses.size<256)inverses.set(key,result);
    return result;
  }
  // When the interval straddles zero, restrict the compositum to
  // factors actually present. Other coordinates can have huge degree.
  const joins=new Map<string,{field:CoefficientField;maps:P[]}>();
  function selectedSign(p:P){
    const active=fields.flatMap((_,j)=>p.some((c,i)=>c[0]&&powers[i][j])?[j]:[]);
    if(!active.length)return p[0][0];
    const key=active.join();
    let joined=joins.get(key);
    if(!joined){
      const names=active.map(i=>'alg(extended;'+fields[i].f.map(u.encode).join(',')+';'+fields[i].interval.map(u.encode).join(';')+';0,1)');
      const field=new CoefficientField(names);
      joined={field,maps:names.map(s=>field.read(s))};
      joins.set(key,joined);
    }
    let sum:P=[];
    for(const [i,c] of p.entries())if(c[0]){
      let v:P=[c];
      for(const [j,h] of joined.maps.entries())for(let n=powers[i][active[j]];n;n--){
        r.spend(v.length*h.length);
        v=joined.field.mul(v,h);
      }
      sum=u.add(sum,v);
    }
    return joined.field.sign(sum);
  }
  function sign(p:P){
    if(!p.length)return 0n;
    const {low,high}=enclose(p);
    if(low>0n||high<0n)return low>0n?1n:-1n;
    if(size<=mathLimits.extendedJoinedDegreeLimit)return selectedSign(p);
    const narrow=enclose(p,true);
    if(narrow.low>0n||narrow.high<0n)return narrow.low>0n?1n:-1n;
    // pq evaluates to 0 or 1, so excluding 1 proves p = 0. Do not
    // mistake a nonzero tensor vector for a nonzero selected value.
    const support=enclose(invert(p).idempotent,true);
    if(support.high<1n<<precision||support.low>1n<<precision)return 0n;
    return selectedSign(p);
  }
  function inverse(p:P){
    if(!sign(p))throw new Error('所选代数张量主元为零');
    if(p.length===1)return [u.divide(u.one,p[0])];
    if(p.filter(([n])=>n).length===1){
      const i=p.length-1;
      let q:P=[u.divide(u.one,p[i])];
      for(const [j,n] of powers[i].entries())if(n){
        const inv=fields[j].div([u.one],[...Array<Q>(n).fill(u.zero),u.one]);
        q=mul(q,lift(j,inv));
      }
      const check=mul(p,q);
      if(check.length===1&&!u.compare(check[0],u.one))return q;
    }
    return invert(p).q;
  }
  // Parse every atom only once. Repeated occurrences, including a
  // product shared by several coordinates, use the very same powers.
  for(const s of expressions)if(!inputs.has(s)){
    const names=[...new Set(s.match(atom)!)];
    if(names.length>26)return;
    const symbols=names.map((_,i)=>String.fromCharCode(65+i));
    const source=s.replace(atom,t=>symbols[names.indexOf(t)]);
    r.spend(source.length);
    let sum:P=[];
    for(const t of parseTerms(source,symbols)){
      let value:P=[coefficient(t.coefficient)];
      for(const [i,name] of names.entries())for(let n=t.powers[i];n;n--)value=mul(value,inputs.get(name)!);
      sum=bounded(u.add(sum,value));
    }
    inputs.set(s,sum);
  }
  return {mul,sign,read:(s:string)=>inputs.get(s)!,zero:(p:P)=>!sign(p),div:(p:P,q:P)=>mul(p,inverse(q))};
}
