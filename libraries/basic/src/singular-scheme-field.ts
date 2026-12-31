import type {Equation} from '@projective3d/contracts';
import {certifiedBasis,CoefficientField,intersectIdeals,standardBoxes,Ring,univariate as u,
  withRingBudget,type Polynomial as P} from '@projective3d/library';
import {axes,rational} from './singular-polynomial.ts';
import {admitsProjection,singularLocus,type SingularLayer,type SingularScheme} from './singular-scheme.ts';
import {chartClosure,powerCandidates} from './singular-scheme-closure.ts';

class Restrict{
  readonly factor:u.Poly;
  constructor(factor:u.Poly){this.factor=factor;}
}

// Compute over Q[t]/f with t LAST in lex, homogeneous only in x,y,z,w.
// If all geometric leading coefficients are 1, division by the rational
// basis and the relation f specializes to a Gröbner basis in every fiber:
// leading monomials survive and every S-pair identity specializes. A
// nonconstant leading coefficient separates fibers and requires a retry.
function projected(r:Ring,field:CoefficientField,base:u.Poly,system:Equation[],frame:Equation['frame']):SingularScheme|undefined{
  const shadow=r.fork(r.names.slice(0,4),'grevlex'),coordinates=axes.map(i=>r.variable(i));
  const modulus:P=new Map();
  base.forEach((q,k)=>r.append(modulus,[0,0,0,0,k],q));
  const lift=(e:Equation)=>{
    const p:P=new Map();
    for(const t of e.terms){
      if(t.powers.length!==4||t.powers.reduce((a,b)=>a+b,0)!==e.degree)
        throw new Error('数域奇异分量的生成元必须齐次');
      u.divRem(field.read(t.coefficient),base).r.forEach((q,i)=>r.append(p,[...t.powers,i],q));
    }
    return p;
  };
  function coefficients(p:P){
    const rows=new Map<string,{powers:number[];value:u.Poly}>();
    for(const t of p.values()){
      const powers=t.powers.slice(0,4),i=t.powers[4],key=powers.join();
      const row=rows.get(key)??{powers,value:[] as u.Poly};
      while(row.value.length<=i)row.value.push(u.zero);
      row.value[i]=t.value;
      rows.set(key,row);
    }
    return rows;
  }
  function equation(p:P):Equation{
    const terms=[...coefficients(p).values()].map(({powers,value})=>({powers,coefficient:field.encode(value)}))
      .filter(t=>t.coefficient!=='0');
    const size=(t:typeof terms[number])=>t.powers.reduce((a,b)=>a+b,0);
    if(!terms.length||terms.some(t=>size(t)!==size(terms[0])))throw new Error('数域奇异分量未保持齐次');
    return {degree:size(terms[0]),terms,...(frame&&{frame})};
  }
  const subset=(a:P[],b:P[])=>a.every(p=>!r.divide(p,b).r.size);
  function present(generators:P[],guards=coordinates){
    const info=guards===coordinates?(all:P[])=>describe(all,false):undefined;
    return describe(chartClosure(r,[...generators,modulus],info,guards));
  }
  // Both saturation and intersection contract a certified lex basis.
  // Their contracted rows are already a basis in the original order.
  function describe(all:P[],minimize=true){
    const forms:P[]=[],heads:P[]=[];
    for(const f of all){
      const alpha=r.leading(f).powers,geom=alpha.slice(0,4);
      if(alpha[4]){
        if(geom.every(k=>!k)&&alpha[4]===base.length-1)continue;
        const pivot=coefficients(f).get(geom.join())!.value;
        const gcd=u.common(base,pivot);
        if(gcd.length<=1||gcd.length>=base.length)throw new Error('数域主元无法在指定嵌入分离');
        throw new Restrict(field.zero(gcd)?gcd:u.quotient(base,gcd));
      }
      forms.push(f);
      heads.push(shadow.term(geom));
    }
    // Geometric heads already form a monomial basis. Their box counts
    // give the Hilbert polynomial even in the presence of embedded points.
    const boxes=standardBoxes(shadow,heads),dimension=Math.max(-1,boxes.rank-1);
    const degree=dimension<0?0:Number(boxes.degree);
    if(!Number.isSafeInteger(degree))throw new Error('数域奇异分量次数超过安全整数范围');
    if(minimize&&dimension===1&&forms.length>2){
      // Small generators often have much smaller Jacobian minors than
      // their elimination basis. Keep the latter for membership checks.
      const weight=(p:P)=>r.leading(p).powers.slice(0,4).reduce((a,b)=>a+b,0);
      const sorted=forms.splice(0).sort((a,b)=>weight(a)-weight(b));
      let reducers=[modulus];
      for(const f of sorted){
        if(!r.divide(f,reducers).r.size)continue;
        forms.push(f);
        reducers=certifiedBasis(r,[modulus,...forms]).basis;
      }
    }
    return {all,forms,dimension,degree,constant:boxes.constant};
  }
  const source=system.map(lift),original=present(source);
  if(original.dimension!==1)return;
  function nilpotent(p:P,bound=original.degree){
    let v=r.divide(p,original.all).r;
    for(let power=1;v.size&&power<bound;power*=2)v=r.divide(r.mul(v,v),original.all).r;
    return !v.size;
  }
  const layer:SingularLayer={role:'residual',dimension:1,degree:original.degree,equations:original.forms.map(equation)};
  const scheme:SingularScheme={layers:[layer],divisors:[],quotient:system.map(e=>({...e,...(frame&&{frame})}))};
  type Presentation=ReturnType<typeof present>;
  function sameSupport(a:Presentation,bound=original.degree){
    return subset(original.forms,a.all)&&(a.forms.every(p=>nilpotent(p,bound))||
      present(original.forms,a.forms).dimension===-1);
  }
  // For a generically smooth curve I the finite rank-drop ideal J
  // contains any embedded points. A=I:J^infinity removes these, but
  // may also discard isolated points. Require equal support and prove
  // A is a smooth, connected, unmixed curve before counting anything.
  function embedded(j:Presentation){
    // A proven nilpotent guard has empty principal open in V(I).
    // For saturation only, a monomial and its support have the same
    // open. Keep the original exponent for all scheme computations.
    const guards=j.forms.map(p=>r.divide(p,original.all).r).filter(p=>{
      if(!p.size)return false;
      const h=r.leading(p).powers;
      return h.reduce((a,b)=>a+b,0)>32||!nilpotent(p,2);
    });
    if(!guards.length)return;
    const opens=guards.map(p=>p.size===1?r.term(r.leading(p).powers.map(n=>Number(n>0))):p);
    return correctionLayer(present(original.forms,opens),guards,j.degree);
  }
  function correctionLayer(a:Presentation,guards:P[],pointBound?:number,other?:P[]){
    if(a.dimension!==1||a.degree!==original.degree)return;
    const excess=original.constant-a.constant;
    if(excess<=0n||excess>=BigInt(Number.MAX_SAFE_INTEGER))return;
    if(a.forms.length!==2&&!admitsProjection(r,a.forms,a,modulus))return;
    if(!sameSupport(a,Number(excess)+1)||present(singularLocus(r,a.forms)).dimension!==-1)return;

    // Pure powers suffice for a cofinal sequence of thickenings of
    // V(J). Work modulo I so no Cartesian power of J is materialized.
    let powers=guards;
    const thicken=(rows:P[])=>rows.map(p=>r.divide(r.mul(p,p),original.all).r).filter(p=>p.size);
    for(;powers.length;powers=thicken(powers)){
      const rows=other??original.forms;
      const e=present([...rows,...powers]);
      if(e.dimension!==0||!subset(original.forms,e.all))return;
      // Only the Hilbert polynomial is needed for the overlap.
      // It is unchanged by removing irrelevant torsion.
      const overlap=describe(certifiedBasis(r,[...a.forms,...e.forms,modulus]).basis);
      if(overlap.dimension!==0)return;
      // 0 -> A/(A intersect E) -> R/E -> R/(A+E) -> 0.
      // Check the length against the independently computed Hilbert
      // constants and the reverse inclusion before publishing a split.
      const excessLength=e.degree-overlap.degree;
      if(BigInt(excessLength)!==excess){
        if(other)return;
        continue;
      }
      if(!subset(intersectIdeals(r,a.all,e.all),original.all))return;
      const equations=a.forms.map(equation);
      const residual:SingularLayer={role:'residual',dimension:1,degree:a.degree,equations,
        support:equations,supportDegree:a.degree,smoothSupport:true,multiplicity:1};
      const correction:SingularLayer={role:'correction',dimension:0,degree:e.degree,
        equations:e.forms.map(equation),excessLength};
      return {...scheme,layers:[residual,correction],
        ...((pointBound??overlap.degree)>1&&{warning:'嵌入层已核验, 逐点主分解尚未认证'})};
    }
  }
  for(const {h,v,others} of powerCandidates(r,source,original.all)){
    const split=correctionLayer(present([...others,v]),[h],undefined,others);
    if(split)return split;
  }
  let current=original;
  while(current.dimension===1){
    const next=present(singularLocus(r,current.forms));
    if(next.dimension<1){
      if(current.forms.length!==2&&!admitsProjection(r,current.forms,current,modulus)){
        if(current===original&&next.dimension===0)try{
          const split=embedded(next);
          if(split)return split;
        }catch(error){
          if(error instanceof Restrict)throw error;
          scheme.warning=error instanceof Error?error.message:'数域嵌入层尚未认证';
          return scheme;
        }
        break;
      }
      if(current!==original&&!sameSupport(current))break;
      layer.support=current.forms.map(equation);
      layer.supportDegree=current.degree;
      layer.smoothSupport=next.dimension===-1;
      if((layer.smoothSupport||current.degree===original.degree)&&original.degree%current.degree===0)
        layer.multiplicity=original.degree/current.degree;
      // A smooth connected support and an unmixed thickening prove
      // primariness. Keep weaker conclusions explicitly separate.
      if(!layer.smoothSupport||current!==original&&original.forms.length!==2&&!admitsProjection(r,original.forms,original,modulus))
        scheme.warning='数域分量的主分解尚未完全认证';
      return scheme;
    }
    if(next.dimension!==1||next.degree>=current.degree)break;
    current=next;
  }
  scheme.warning='数域奇异分量的约化支撑尚未认证';
  return scheme;
}

export function fieldScheme(system:Equation[],frame:Equation['frame']){
  const sources=system.flatMap(e=>e.terms.map(t=>t.coefficient));
  if(sources.every(s=>rational.test(s)))return;
  return withRingBudget(()=>{
    const r=new Ring(['x','y','z','w','_t'],'lex');
    const field=new CoefficientField(sources);
    let base=field.f;
    for(;;){
      try{return projected(r,field,base,system,frame);}
      catch(error){
        if(!(error instanceof Restrict))throw error;
        base=error.factor;
      }
    }
  });
}
