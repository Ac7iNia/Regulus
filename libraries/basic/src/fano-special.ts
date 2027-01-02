import type {Equation,ExactComplexInput as Z,HomogeneousInput} from '@projective3d/contracts';
import {coefficient,fraction,Ring,times,univariate as poly} from '@projective3d/library';
import {decodeFibre,liftResidues} from './fano-lift.ts';
import {residueProjection,residueRoots,restrictProjection,type LengthBound,type Projection} from './fano-residue-quotient.ts';
import {fanoChartLength} from './fano-local.ts';
import {polarResidue} from './fano-polar-residue.ts';
import type {SurfaceLine} from './classic-lines.ts';
import {axes} from './singular-polynomial.ts';

type Polynomial=ReturnType<Ring['scalar']>;
type Chart=(e:Equation,r:Ring,j:number,k:number,l:number,cell:number[])=>Polynomial[];
type Term={powers:number[];c:number};
type Row=Float64Array;
type Field=ReturnType<typeof field>;
function field(p:number){
  const mod=(a:number)=>(a%p+p)%p;
  function inverse(a:number){
    let b=p,u=1,v=0;
    while(b){
      const q=Math.floor(a/b);
      [a,b]=[b,a-b*q];
      [u,v]=[v,u-v*q];
    }
    return mod(u);
  }
  return {p,P:BigInt(p),mod,inverse};
}

// Clear only the common p-adic valuation, avoiding a potentially huge
// least common denominator. The projective surface is unchanged over Q.
function integral(e:Equation,{P}:Field){
  const values=e.terms.map(t=>coefficient(t.coefficient));
  function order(x:bigint){
    let n=0;
    while(x&&x%P===0n){n++;x/=P;}
    return n;
  }
  const k=Math.min(...values.filter(([n])=>n).map(([n,d])=>order(n)-order(d)));
  if(!Number.isFinite(k))return;
  if(!k)return e;
  const q=k>0?fraction(1n,P**BigInt(k)):fraction(P**BigInt(-k));
  return {...e,terms:e.terms.map((t,i)=>({...t,coefficient:poly.encode(times(q,values[i]))}))};
}

function residue(system:Polynomial[],{P,mod,inverse}:Field){
  const rows:Term[][]=[];
  for(const polynomial of system){
    const row:Term[]=[];
    for(const {value:[n,d],powers} of polynomial.values()){
      if(!(d%P))return;
      const c=mod(Number(n%P)*inverse(Number(d%P)));
      if(c)row.push({powers,c});
    }
    if(row.length)rows.push(row);
  }
  return rows;
}

// Each new row is either an original equation, a variable times an
// already proved equation or a linear combination. Stop when the
// consequences give a unit, at least n-1 affine relations, or a small
// finite spanning set for the quotient on this Schubert cell.
function linearRelations(r:Ring,rows:Term[][],active:number[],d:number,K:Field):number[][]|Projection|LengthBound|undefined{
  const {mod,inverse}=K;
  const n=active.length;
  const keys=[0],index=new Map([[0,0]]),ends=[1];
  const steps=active.map(j=>16**j);
  const cap=Math.min(11,d+5);
  for(let degree=1;degree<=cap;degree++){
    for(let i=ends[degree-2]??0;i<ends[degree-1];i++)for(const step of steps){
      const k=keys[i]+step;
      if(index.has(k))continue;
      index.set(k,keys.length);
      keys.push(k);
    }
    ends.push(keys.length);
  }
  const shift=steps.map(step=>keys.slice(0,ends[cap-1]).map(k=>index.get(k+step)!));
  const pivots:Row[]=[],degrees:number[][]=ends.map(()=>[]);
  const missing=ends.map((end,j)=>end-(ends[j-1]??0));
  let rank=0,closed=cap+1;
  const sparse:number[][]=[];
  // At most binom(15,4)=1365 columns. Each subtraction contributes
  // <=65536² per entry, so delaying reduction stays exact in binary64.
  function insert(row:Row){
    let work=0;
    for(let h=row.length-1;h>=0;h--){
      const c=mod(row[h]);
      if(!c)continue;
      const pivot=pivots[h];
      if(!pivot){
        const a=inverse(c);
        const base=row.slice(0,h+1);
        const support:number[]=[];
        for(let i=0;i<=h;i++){
          base[i]=mod(mod(base[i])*a);
          if(base[i]&&i<h)support.push(i);
        }
        if(3*support.length<h)sparse[h]=support;
        pivots[h]=base;
        const degree=ends.findIndex(end=>h<end);
        degrees[degree].push(h);
        if(!--missing[degree])closed=Math.min(closed,degree);
        if(h<=n)rank++;
        break;
      }
      const support=sparse[h];
      if(support){
        for(let j=0;j<support.length;j++){
          const i=support[j];
          row[i]-=c*pivot[i];
        }
        work+=support.length;
      }else{
        for(let j=0;j<h;j++)row[j]-=c*pivot[j];
        work+=h;
      }
    }
    r.spend(1+Math.ceil((work+row.length)/512));
  }
  for(const f of rows){
    const row=new Float64Array(ends[d]);
    for(const {powers,c} of f){
      if(axes.some(j=>powers[j]&&!active.includes(j)))continue;
      const code=powers.reduce((s,k,j)=>s+k*16**j,0);
      row[index.get(code)!]=c;
    }
    insert(row);
  }
  // Feed lower-degree consequences back before raising the degree.
  let attempted=Infinity;
  for(let degree=0;degree<cap&&rank<n-1&&!pivots[0];){
    // First process all rows in the closing degree. Their multiples
    // often give a unit or an affine span without any matrix trials.
    if(degree>closed){
      const size=missing.slice(0,closed).reduce((s,x)=>s+x,0);
      if(size<attempted&&size<=12){
        attempted=size;
        const quotient=residueProjection(r,pivots,active,shift,ends[closed-1],K);
        if(quotient)return quotient;
      }
    }
    const h=degrees[degree].pop();
    if(h===undefined){degree++;continue;}
    const row=pivots[h];
    for(const ids of shift){
      const value=new Float64Array(ends[degree+1]);
      const support=sparse[h];
      if(support){
        for(const k of support)value[ids[k]]=row[k];
        value[ids[h]]=1;
      }else for(let k=0;k<=h;k++)value[ids[k]]=row[k];
      insert(value);
    }
    degree=0;
  }
  if(pivots[0])return [];
  if(rank<n-1){
    if(closed<=cap)return residueProjection(r,pivots,active,shift,ends[closed-1],K);
    return;
  }
  const map=axes.map(()=>[0,0]);
  for(let j=0;j<n;j++){
    const row=pivots[j+1],value=map[active[j]];
    if(!row){value[1]=1;continue;}
    value[0]=-row[0];
    for(let h=0;h<j;h++)for(let k=0;k<2;k++)value[k]-=row[h+1]*map[active[h]][k];
    value[0]=mod(value[0]);value[1]=mod(value[1]);
  }
  return map;
}

const trim=(a:number[])=>{while(a.length&&!a.at(-1))a.pop();return a;};
function gcd(a:number[],b:number[],{mod,inverse}:Field){
  while(b.length){
    const x=inverse(b.at(-1)!);
    while(a.length>=b.length){
      const c=mod(a.at(-1)!*x),k=a.length-b.length;
      for(let i=0;i<b.length;i++)a[i+k]=mod(a[i+k]-b[i]*c);
      trim(a);
    }
    [a,b]=[b,a];
  }
  return a;
}

function liftProjection(r:Ring,projection:Projection,rows:Term[][],full:()=>Polynomial[],K:Field){
  const {monic,map,weights}=restrictProjection(r,projection,rows,K,(a,b)=>gcd(a,b,K));
  const {mod,p,P}=K,n=monic.length-1;
  if(!n)return [];
  const system=full();
  if(n===1){
    const point=map.map(q=>q[0]??0);
    if(!simple(rows,point,K))return;
    const q=lift(point,system,K);
    return q?[q]:liftResidues(r,system,P,[0,1],point.map(x=>[x]));
  }
  // The parameter must recover itself, so no two roots can represent
  // the same point. Distinct cells are already disjoint in the special
  // fibre. Check all roots, including those outside the prime field.
  for(let i=0;i<n;i++)if(mod(weights.reduce((s,w,j)=>s+w*map[j][i],0))!==+(i===1))return;
  const at=(row:number[],x:number)=>row.reduceRight((s,c)=>mod(s*x+c),0);
  if(gcd(monic.slice(),trim(monic.slice(1).map((x,i)=>mod((i+1)*x))),K).length!==1)
    return {points:residueRoots(r,monic,K).map(t=>map.map(q=>at(q,t))),bound:n};
  r.spend(Math.ceil(p*n/128));
  const points:Z[][]=[];
  for(let t=0;t<p&&points.length<n;t++)if(!at(monic,t)){
    const point=map.map(q=>at(q,t));
    if(!simple(rows,point,K))return;
    const value=lift(point,system,K);
    if(!value)break;
    points.push(value);
  }
  if(points.length===n)return points;
  // Even a split residue fibre can be irreducible over Q. Restore the
  // *whole* block on the open chart if direct rational lifting failed.
  return liftResidues(r,system,P,monic,map,weights);
}

// On the certified affine line, the gcd of all restrictions describes
// the entire geometric fibre. A factor without a residue-field root
// cannot be discarded.
function points(r:Ring,rows:Term[][],map:number[][],degree:number,system:Polynomial[],K:Field,
    full:()=>Polynomial[]):Z[][]|LengthBound|undefined{
  const {p,P,mod,inverse}=K;
  const single=(point:number[])=>{
    if(!simple(rows,point,K))return;
    const q=lift(point,system,K);
    return q?[q]:liftResidues(r,full(),P,[0,1],point.map(x=>[x]));
  };
  if(!map.length)return [];
  let common:number[]=[];
  for(const row of rows){
    const equation=Array<number>(degree+1).fill(0);
    for(const {powers,c} of row){
      const t=[c];
      for(const j of axes)for(let h=0;h<powers[j];h++){
        const [a,b]=map[j];
        for(let m=t.length;m>=0;m--)t[m]=mod((t[m]??0)*a+(t[m-1]??0)*b);
      }
      t.forEach((v,j)=>{equation[j]=mod(equation[j]+v);});
    }
    common=gcd(common,trim(equation),K);
    if(common.length===1)return [];
  }
  if(!map.some(a=>a[1]))return single(map.map(a=>a[0]));
  if(!common.length)return;
  // In the open cell, the affine consequences plus a square-free
  // gcd already imply full rank at every geometric point.
  if(common.length>2){
    if(gcd(common.slice(),trim(common.slice(1).map((x,j)=>mod(x*(j+1)))),K).length!==1){
      const roots=residueRoots(r,common,K);
      return {points:roots.map(t=>map.map(([a,b])=>mod(a+b*t))),bound:common.length-1};
    }
    const complete=full();
    const lifted=complete===system?liftFibre(map,common,system,K):undefined;
    if(lifted)return lifted;
    const a=inverse(common.at(-1)!);
    const block=liftResidues(r,complete,P,common.map(x=>mod(x*a)),map);
    if(block)return block;
  }
  const values:number[]=[];
  if(common.length===2)values.push(mod(-common[0]*inverse(common[1])));
  else{
    r.spend(Math.ceil(p*common.length/128));
    for(let t=0;t<p&&values.length<common.length-1;t++){
      let s=0;
      for(let k=common.length-1;k>=0;k--)s=mod(s*t+common[k]);
      if(!s)values.push(t);
    }
  }
  if(values.length!==common.length-1)return;
  const answers:Z[][]=[];
  for(const t of values){
    const point=map.map(([a,b])=>mod(a+b*t));
    const q=single(point);
    if(!q)return;
    answers.push(...q);
  }
  return answers;
}

// A point in a lower-dimensional cell must be simple in the full
// four-dimensional chart. A transverse slice alone would lose lengths.
function simple(rows:Term[][],point:number[],{mod,inverse}:Field){
  const pivots:number[][]=[];
  for(const row of rows){
    const vector=[0,0,0,0];
    for(const {powers,c} of row)for(const j of axes)if(powers[j]){
      let v=c*powers[j];
      for(const h of axes)for(let k=0;k<powers[h]- +(h===j);k++)v=mod(v*point[h]);
      vector[j]=mod(vector[j]+v);
    }
    for(const j of axes)if(vector[j]){
      const q=vector[j];
      if(!pivots[j]){
        const a=inverse(q);
        pivots[j]=vector.map(v=>mod(a*v));
        break;
      }
      for(let k=j;k<4;k++)vector[k]=mod(vector[k]-q*pivots[j][k]);
    }
  }
  return axes.every(j=>pivots[j]);
}

function reconstruct(value:number,{p,mod}:Field){
  let a=p,b=value,u=0,v=1;
  while(b*b*2>p){
    const k=Math.floor(a/b);
    [a,b]=[b,a-k*b];
    [u,v]=[v,u-k*v];
  }
  if(v*v*2>p||mod(value*v-b)!==0)return;
  return fraction(BigInt(b),BigInt(v));
}

// A rational affine span may contain several conjugate lines even if
// none has rational coordinates. Verify the entire span over Q first,
// then require its monic gcd to specialise to exactly the given etale
// fibre. In particular no root can escape to the boundary at p.
function liftFibre(map:number[][],h:number[],system:Polynomial[],K:Field){
  const {mod,P,inverse}=K;
  const m=map.map(row=>row.map(x=>reconstruct(x,K)));
  if(m.some(row=>row.some(q=>!q)))return;
  const affine=m.map(row=>poly.trim(row.map(q=>q!)));
  const powers=affine.map(x=>[[poly.one],x]);
  let common:poly.Poly=[];
  for(const row of system){
    let sum:poly.Poly=[];
    for(const t of row.values()){
      let c=[t.value];
      for(const j of axes)if(t.powers[j]){
        const a=powers[j];
        while(a.length<=t.powers[j])a.push(poly.product(a.at(-1)!,a[1]));
        c=poly.product(c,a[t.powers[j]]);
      }
      sum=poly.add(sum,c);
    }
    common=poly.common(common,sum);
    if(common.length&&common.length<h.length)return;
  }
  if(common.length!==h.length)return;
  common=poly.scale(common,poly.divide(poly.one,common.at(-1)!));
  const a=inverse(h.at(-1)!);
  if(common.some(([n,d],i)=>!(d%P)||mod(Number(n%P)*inverse(Number(d%P))-a*h[i])))return;
  return decodeFibre(common,affine);
}

// A rational candidate is accepted only after exact substitution in
// the original open chart, including coordinates set to zero mod p.
function lift(point:number[],system:Polynomial[],K:Field){
  const q=point.map(x=>reconstruct(x,K));
  if(q.some(a=>!a))return;
  const coordinates=q.map(a=>a!);
  const powers=coordinates.map(x=>[poly.one,x]);
  for(const row of system){
    let value=poly.zero;
    for(const t of row.values()){
      let c=t.value;
      for(const j of axes){
        const a=powers[j];
        while(a.length<=t.powers[j])a.push(times(a.at(-1)!,a[1]));
        c=times(c,a[t.powers[j]]);
      }
      value=poly.difference(value,c);
    }
    if(value[0])return;
  }
  return coordinates.map(poly.encode);
}

// Choose a separating coordinate on a completely split residue block,
// then interpolate its original chart coordinates. The lift must still
// verify every equation over Q, even when the block splits modulo p.
function interpolatePoints(points:number[][],{mod,inverse}:Field):Projection|undefined{
  const n=points.length;
  if(n<2||n>12)return;
  for(const t of [1,2,-3,5,7,11,13]){
    const weights=axes.map(i=>t**i),values=points.map(point=>mod(point.reduce((s,c,j)=>s+c*weights[j],0)));
    if(new Set(values).size!==n)continue;
    const product=(omit:number)=>values.reduce((p,x,i)=>i===omit?p:
      [...p,0].map((v,j)=>mod((p[j-1]??0)-v*x)),[1]);
    const monic=product(-1),map=axes.map(()=>Array<number>(n).fill(0));
    for(const [i,x] of values.entries()){
      const a=product(i),scale=inverse(a.reduceRight((s,c)=>mod(s*x+c),0));
      for(const j of axes){
        const w=mod(scale*points[i][j]);
        for(let k=0;k<n;k++)map[j][k]=mod(map[j][k]+w*a[k]);
      }
    }
    return {weights,map,monic};
  }
}

function projectedLines(r:Ring,model:Equation,chart:Chart,K:Field):SurfaceLine[]|undefined{
  const candidates=polarResidue(r,model,K,(a,b)=>gcd(a,b,K));
  if(!candidates)return;
  const {mod,inverse}=K;
  const lines:SurfaceLine[]=[];
  const pending=new Set(candidates);
  for(const i of axes)for(const j of axes)if(i<j&&pending.size){
    const [k,l]=axes.filter(h=>h!==i&&h!==j);
    const block=new Map<string,number[]>();
    for(const candidate of pending){
      const {u,v}=candidate;
      const minor=(a:number,b:number)=>mod(u[a]*v[b]-u[b]*v[a]);
      const det=minor(i,j);
      if(!det)continue;
      pending.delete(candidate);
      const scale=inverse(det),point=[minor(k,j),minor(i,k),minor(l,j),minor(i,l)].map(x=>mod(scale*x));
      block.set(point.join(),point);
    }
    if(!block.size)continue;
    const system=chart(model,r,j,k,l,[0,1,2,3]),rows=residue(system,K);
    if(!rows)return;
    const points:number[][]=[];
    for(const point of block.values()){
      // A line can have the first four polars zero without being
      // contained. Keep the entire restriction, not just that jet.
      r.spend(system.reduce((s,f)=>s+f.size,0));
      const powers=point.map(x=>{
        const p=[1];
        for(let i=0;i<model.degree;i++)p.push(mod(p[i]*x));
        return p;
      });
      if(rows.some(row=>mod(row.reduce((s,t)=>s+t.powers.reduce((v,n,i)=>mod(v*powers[i][n]),t.c),0))))continue;
      if(!simple(rows,point,K))return;
      points.push(point);
    }
    if(!points.length)continue;
    const direct=points.map(p=>lift(p,system,K));
    let answers:Z[][]|undefined;
    if(direct.every(q=>q!==undefined))answers=direct;
    else if(points.length===1)answers=liftResidues(r,system,K.P,[0,1],points[0].map(x=>[x]));
    else{
      const projection=interpolatePoints(points,K);
      if(projection)answers=liftResidues(r,system,K.P,projection.monic,projection.map,projection.weights,true);
    }
    if(!answers)return;
    for(const [a,b,c,d] of answers){
      const u:[Z,Z,Z,Z]=['0','0','0','0'],v:[Z,Z,Z,Z]=['0','0','0','0'];
      u[i]='1';v[j]='1';u[k]=a;v[k]=b;u[l]=c;v[l]=d;
      lines.push({u,v,multiplicity:1});
    }
  }
  if(!pending.size)return lines;
}

// The Fano scheme is closed in the projective Grassmannian. Every
// geometric line in characteristic zero therefore specialises at p.
// A full-rank Jacobian in the open chart gives a unique lift over any
// extension of the local field. Account for every geometric residue
// point on the six disjoint cells, or abandon the certificate.
export function specialLines(e:Equation,chart:Chart){
  if(!Number.isInteger(e.degree)||e.degree<4||e.degree>12||e.terms.length>1200||
    e.terms.some(t=>t.powers.length!==4||t.powers.some(n=>!Number.isInteger(n)||n<0)||
      t.powers.reduce((s,n)=>s+n,0)!==e.degree||t.coefficient.length>1200))return;
  const r=new Ring(['a','b','c','d']);
  function attempt(K:Field,order:ReadonlyArray<typeof axes[number]>=axes):SurfaceLine[]|undefined{
    const model=integral(e,K);
    if(!model)return;
    // A denominator in the change of coordinates can collapse the
    // reduction onto a plane or cone. Do not build an elimination for it.
    const support=model.terms.filter(t=>coefficient(t.coefficient)[0]%K.P);
    if(axes.some(i=>support.every(t=>t.powers[i])||support.every(t=>!t.powers[i])))return;
    const lines:SurfaceLine[]=[];
    for(const [first,i] of order.entries())for(const [second,j] of order.entries())if(first<second){
      const [k,l]=order.filter(t=>t!==i&&t!==j);
      const active=axes.filter(h=>order.indexOf(h<2?k:l)>(h%2?second:first));
      const system=chart(model,r,j,k,l,active),rows=residue(system,K);
      if(!rows)return;
      const map=linearRelations(r,rows,active,e.degree,K);
      if(!map)return;
      let complete=active.length===4?system:undefined;
      const full=()=>complete??=chart(model,r,j,k,l,[0,1,2,3]);
      const candidates=Array.isArray(map)?points(r,rows,map,e.degree,system,K,full):
        'bound' in map?map:liftProjection(r,map,rows,full,K);
      // A closed cell can cut off tangent directions. Retry once with
      // this pivot first, recomputing the entire disjoint cover before
      // using any lengths. Never carry lines across two different covers.
      if(order===axes&&active.length!==4&&!Array.isArray(candidates))
        return attempt(K,[i,j,k,l]);
      if(!candidates)return;
      const answers:{point:Z[];multiplicity:number}[]=[];
      if(Array.isArray(candidates)){
        for(const point of candidates)answers.push({point,multiplicity:1});
      }
      else{
        // A finite projective special fibre makes the Fano scheme
        // finite over the local base. After completion it splits into
        // local factors over the residue points. Nakayama bounds each
        // generic length by its special length. Equality here exhausts
        // the *whole open cell*. Never apply this to a closed slice.
        if(active.length!==4)return;
        let total=0;
        const seen=new Set<string>();
        const cost=system.reduce((s,row)=>s+row.size,1);
        for(const candidate of candidates.points){
          const key=candidate.join();
          if(seen.has(key))continue;
          seen.add(key);
          r.spend(cost);
          const point=lift(candidate,system,K);
          if(!point)continue;
          const multiplicity=fanoChartLength(r,e,{i,j,k,l,point:point.map(coefficient)});
          total+=multiplicity;
          answers.push({point,multiplicity});
        }
        if(total!==candidates.bound)return;
      }
      for(const {point:answer,multiplicity} of answers){
        function vector(x:Z,y:Z,z:Z,w:Z):HomogeneousInput{
          const v:[Z,Z,Z,Z]=['0','0','0','0'];
          v[i]=x;v[j]=y;v[k]=z;v[l]=w;
          return v;
        }
        const [a,b,c,d]=answer;
        lines.push({u:vector('1','0',a,c),v:vector('0','1',b,d),multiplicity});
      }
    }
    return lines;
  }
  try{
    if(e.degree>=8){
      const K=field(65521),model=integral(e,K);
      if(model){
        const result=r.optional(250000,()=>projectedLines(r,model,chart,K));
        if(result)return result;
      }
      if(e.degree>9)return;
    }
    return r.optional(250000,()=>attempt(field(65537))??attempt(field(65521)));
  }
  catch(error){
    if(!(error instanceof Error)||!error.message.includes('预算'))throw error;
  }
}
