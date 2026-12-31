import {coefficient,numeric,times,type Polynomial,type PolynomialTerm} from './polynomial.ts';
import {add,decompose,difference,divRem,encode,midpoint,negate,one,product,trim,zero,type Poly} from './roots.ts';
import {bivariateExactQuotient,bivariateGcd} from './bivariate-gcd.ts';
import {parameterGuard} from './parameter-bounds.ts';

type Terms=readonly PolynomialTerm[];

// The generic fiber is common to all cross products
// P_i(t) W(s) - P_i(s) W(t). A ratio A/B of two coefficient rows of the
// gcd gives a candidate parameter even if no single coordinate generates
// the image. Verify its full level-set polynomial by exact division in
// every coordinate before using it, including tetrahedral weights.
function rationalCover(rows:readonly Terms[],lo:number,hi:number){
  const dense=rows.map(r=>{
    const p:Poly=Array(13).fill(zero);
    for(const t of r){
      if(t.powers[0]>12||t.coefficient.length>96)throw new Error('覆弧次数或系数超出预算');
      p[t.powers[0]]=coefficient(t.coefficient);
    }
    return trim(p);
  });
  const w=dense.length>3?dense.at(-1)!:[one];
  if(w.length===1&&dense.some(p=>p.length===2))return;
  function levels(a:Poly,b:Poly){
    const result:Polynomial=new Map(),n=Math.max(a.length,b.length);
    for(let i=0;i<n;i++)for(let j=0;j<n;j++){
      const value=difference(times(a[i]??zero,b[j]??zero),times(a[j]??zero,b[i]??zero));
      if(value[0])result.set(i+','+j,{powers:[i,j],value});
    }
    return result;
  }
  const equations=dense.map(p=>levels(p,w)).filter(p=>p.size);
  if(!equations.length)return;
  let common=equations[0];
  const degree=(p:Polynomial)=>Math.max(...[...p.values()].map(t=>t.powers[0]));
  for(const q of equations.slice(1)){
    if(degree(common)<2)return;
    common=bivariateGcd(common,q);
  }
  const d=degree(common);
  if(d<2)return;
  const rowsOfG=Array.from({length:d+1},():Poly=>Array(d+1).fill(zero));
  for(const {powers:[i,j],value} of common.values())rowsOfG[i][j]=value;
  const choices=rowsOfG.map(trim).filter(r=>r.length).sort((a,b)=>a.length-b.length);
  const clear=(row:Poly)=>parameterGuard(row.flatMap((x,i)=>x[0]?[{coefficient:encode(x),powers:[i,0]}]:[]))([lo],[hi]);
  let b=choices.find(clear);
  // The generators span a pencil. Although each coefficient row can
  // have a pole in this window, a different affine chart may be regular.
  // Still require the original level polynomial in every coordinate.
  if(!b)for(const row of choices.slice(1,7)){
    b=[add(row,choices[0]),add(row,choices[0].map(negate))].find(clear);
    if(b)break;
  }
  if(!b)return;
  const a=choices.find(row=>row!==b&&degree(levels(row,b!))===d);
  if(!a)return;
  const relation=levels(a,b);
  if(equations.some(q=>!bivariateExactQuotient(q,relation)))return;
  const diff=(p:Poly)=>p.slice(1).map((x,i)=>times(x,[BigInt(i+1),1n]));
  const derivative=add(product(diff(a),b),product(a,diff(b)).map(negate));
  const turns=decompose(derivative).roots.filter(r=>r.multiplicity%2)
    .map(({interval:[a,b]})=>numeric(encode(midpoint(a,b))));
  const evaluate=(p:Poly)=>{
    const c=p.map(x=>numeric(encode(x)));
    return (t:number)=>c.reduceRight((s,k)=>s*t+k,0);
  };
  const x=evaluate(a),y=evaluate(b);
  return {turns,at:(t:number)=>x(t)/y(t)};
}

// Certify the identity P_i(t)=Q_i(s(t)) over Q, including W. This is a
// sufficient test, not an inference from two matching projected chords.
// This cheaper sufficient condition avoids most bivariate gcds.
function commonParameter(rows:readonly Terms[]){
  const degree=rows.map(row=>row.reduce((m,t)=>Math.max(m,t.powers[0]),0));
  const d=Math.min(...degree.filter(Boolean));
  if(d<2||d>6||degree.some(k=>k>12||k%d)||rows.some(r=>r.some(t=>t.coefficient.length>96)))return;
  const dense=rows.map((r,i)=>{
    const p:Poly=Array(degree[i]+1).fill(zero);
    for(const t of r)p[t.powers[0]]=coefficient(t.coefficient);
    return trim(p);
  });
  const s=dense[degree.indexOf(d)];
  if(s.length!==d+1)return;
  for(let p of dense)while(p.length>1){
    const {q,r}=divRem(p,s);
    if(r.length>1)return;
    p=q;
  }
  const derivative=s.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
  const turns=decompose(derivative).roots.filter(r=>r.multiplicity%2)
    .map(({interval:[a,b]})=>numeric(midpoint(a,b).join('/')));
  const coefficients=s.map(c=>numeric(c.join('/')));
  const at=(t:number)=>coefficients.reduceRight((x,c)=>x*t+c,0);
  return {turns,at};
}

// Align monotone preimages of each displayed subarc. Keep the original
// t values and source indices, inserting knots only within an existing
// accepted segment. The packed stroke pass can then omit exact duplicates.
export function alignCover(rows:readonly Terms[],parameters:number[],vertices:number[],indices:number[],
  append:(t:number)=>boolean,flat:(a:number,b:number,u:number,v:number,depth:number)=>boolean){
  if(parameters.length>4096||!indices.length)return;
  const lo=parameters[indices[0]],hi=parameters[indices.at(-1)!];
  let cover;
  try{cover=commonParameter(rows)??rationalCover(rows,lo,hi);}catch{return;}
  if(!cover)return;
  const {turns,at}=cover;
  if(!turns.some(t=>lo<t&&t<hi))return;
  const count=parameters.length;
  function refine(){
    // A cancelled base factor leaves gaps in the source. Never bridge
    // them, even when another preimage covers the entire missing arc.
    const path:number[]=[];
    for(let i=0;i<indices.length;i+=2){
      const a=indices[i],b=indices[i+1];
      path.push(a);
      for(const t of turns)if(parameters[a]<t&&t<parameters[b]){
        if(!append(t))return;
        path.push(parameters.length-1,parameters.length-1);
      }
      path.push(b);
    }
    const source=new Map<number,number>();
    for(const k of path)source.set(at(parameters[k]),k);
    const events=[...source.keys()].sort((a,b)=>a-b);
    if(!events.every(Number.isFinite))return;
    const rank=new Map(events.map((s,i)=>[s,i]));
    const result:number[]=[];
    for(let i=1;i<path.length;i+=2){
      let a=path[i-1];
      const b=path[i],l=rank.get(at(parameters[a]))!,r=rank.get(at(parameters[b]))!;
      const direction=Math.sign(r-l);
      if(!direction){result.push(a,b);continue;}
      for(let j=l+direction;j!==r;j+=direction){
        if(parameters.length>=16383)return;
        const target=events[j],id=source.get(target)!;
        let left=parameters[a],right=parameters[b];
        for(let k=0;k<64;k++){
          const t=(left+right)/2;
          if(t===left||t===right)break;
          const value=at(t);
          if(!Number.isFinite(value))return;
          if(direction*(value-target)<0)left=t;else right=t;
        }
        const t=Math.abs(at(left)-target)<Math.abs(at(right)-target)?left:right;
        if(!(parameters[a]<t&&t<parameters[b])){
          // Two nearby events can invert to the same binary endpoint.
          // This cell has no extra representable knot to insert there.
          const end=t===parameters[a]?a:b;
          for(let k=0;k<3;k++){
            if(Math.fround(vertices[3*end+k])!==Math.fround(vertices[3*id+k]))return;
          }
          continue;
        }
        if(!append(t))return;
        const m=parameters.length-1;
        // Never transfer a position if the inverse solve or evaluation
        // lost precision. The bound is solely a preview accuracy guard.
        for(let k=0;k<3;k++){
          const x=vertices[3*id+k];
          if(Math.abs(vertices[3*m+k]-x)>128*Number.EPSILON*Math.max(1,Math.abs(x)))return;
          vertices[3*m+k]=x;
        }
        result.push(a,m);
        a=m;
      }
      result.push(a,b);
    }
    for(let i=0;i<result.length;i+=2){
      const a=result[i],b=result[i+1];
      if(!flat(3*a,3*b,parameters[a],parameters[b],0))return;
    }
    return result;
  }
  const next=refine();
  if(next)return next;
  parameters.length=count;
  vertices.length=count*3;
}
