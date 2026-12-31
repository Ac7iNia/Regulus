import {mathLimits} from '@projective3d/contracts';
import {CoefficientField} from './equations.ts';
import {certifyAlgebraic,normMeter,selectedNorm} from './selected-norm.ts';
import type {Polynomial,Rational as Q} from './polynomial.ts';
import {squareFree} from './research-interval.ts';
import {signAtRoot} from './research-finite.ts';
import {add,compare,decompose,encode,extendedPrefix,negate,one,product,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';

type Root={f:Poly;interval:Interval};
const rational=(t:Q):Root=>({f:[negate(t),one],interval:[t,t]});
const exact=({interval}:Root)=>!compare(...interval);
const expression=({f,interval}:Root)=>'alg('+(f.length>37?extendedPrefix:'')+f.map(encode).join()+ ';'+interval.map(encode).join(';')+';0,1)';

// The eliminant at an algebraic cut includes conjugate fibers. Keep
// only the chosen real embedding, and preserve the sorted root order.
function levels(rows:Poly[],t:Root,spend:ReturnType<typeof normMeter>){
  let f:Poly,field:CoefficientField|undefined,transpose:Poly[]=[];
  if(exact(t)){
    f=trim(rows.map(p=>valueAt(p,t.interval[0])));
    if(!f.length||f.length>mathLimits.extendedIsolatedDegreeLimit+1)throw new Error('代数纤维次数超过预算');
    f=squareFree(f);
  }else{
    field=new CoefficientField([expression(t)]);
    f=selectedNorm(field,rows);
    transpose=Array.from({length:Math.max(...rows.map(p=>p.length))},(_,i)=>trim(rows.map(p=>p[i]??zero)));
  }
  return decompose(f).roots.flatMap(({interval})=>{
    if(field&&!certifyAlgebraic(field,transpose,f,interval,spend))return [];
    return [compare(...interval)?{f,interval}:rational(interval[0])];
  });
}

// Choose one algebraic coordinate as a univariate root, expressing the
// remaining coordinates in a common field. Testing the residue by gcd
// and a sign change at this root avoids confusing nearly equal layers.
function accepts(equations:Polynomial[],roots:Root[],spend:ReturnType<typeof normMeter>){
  const indices=[0,1,2].filter(i=>!exact(roots[i])).sort((i,j)=>roots[j].f.length-roots[i].f.length);
  const axis=indices.shift()??0,root=roots[axis];
  const field=indices.length?new CoefficientField(indices.map(i=>expression(roots[i]))):undefined;
  const p=roots.map((r,i)=>axis===i?[]:exact(r)?trim([r.interval[0]]):field!.read(expression(r)));
  return equations.every(form=>{
    const rows:Poly[]=[];
    for(const {powers,value} of form.values()){
      const d=powers[axis];
      while(rows.length<=d)rows.push([]);
      let term=[value];
      for(let i=0;i<3;i++)if(i!==axis)for(let k=0;k<powers[i];k++){
        spend(term.length*p[i].length);
        term=field?field.mul(term,p[i]):product(term,p[i]);
      }
      rows[d]=add(rows[d],term);
    }
    if(!field)return !signAtRoot(root.f,root.interval,trim(rows.map(row=>row[0]??zero)));
    const coefficients=Array.from({length:Math.max(...rows.map(p=>p.length))},(_,i)=>trim(rows.map(p=>p[i]??zero)));
    return certifyAlgebraic(field,coefficients,root.f,root.interval,spend);
  });
}

export function exactPairs(forms:Polynomial[],a:Poly[],b:Poly[],t:Q,sizes:number[],cut?:{lo:Q;hi:Q;source:Poly}){
  const parameter:Root=cut&&compare(cut.lo,cut.hi)?{f:squareFree(cut.source),interval:[cut.lo,cut.hi]}:rational(t);
  const spend=normMeter();
  const u=levels(a,parameter,spend),v=levels(b,parameter,spend);
  if(u.length!==sizes[0]||v.length!==sizes[1])throw new Error('精确隔离与投影层数不一致');
  return (i:number,j:number)=>accepts(forms,[parameter,u[i],v[j]],spend);
}
