import {Ring,constant,leading} from './ideal.ts';
import {times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {divide,encode,negate,one,zero} from './roots.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {checkedPoint} from './research-affine.ts';
import {evaluatePolynomial} from './solutions.ts';
import {combination,type Evidence} from './research-proof.ts';

// A small exact search for a feasible input. In particular, coordinate
// directions often realize geometric hypotheses. Missing a point proves nothing.
export function sparseWitness(r:Ring,rows:Constraint[]){
  const n=r.names.length;
  if(n<2||rows.reduce((s,c)=>s+c.p.size,0)>160)return;
  const x=r.names.map(()=>zero);
  const test=()=>rows.every(c=>accepts(c.op,evaluatePolynomial(c.p,x)[0]))?checkedPoint(r,rows,x.slice()):undefined;
  let found=test();
  if(found)return found;
  for(let i=0;i<n;i++)for(const a of [one,negate(one)]){
    x[i]=a;found=test();if(found)return found;
    for(let j=i+1;j<n;j++)for(const b of [one,negate(one)]){
      x[j]=b;found=test();if(found)return found;x[j]=zero;
    }
    x[i]=zero;
  }
  // Three independent entries suffice for a nonzero direction, a
  // perpendicular displacement and a distinct comparison parameter.
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j+1;k<n;k++){
    x[i]=x[j]=x[k]=one;
    found=test();if(found)return found;
    x[i]=x[j]=x[k]=zero;
  }
}

type Square={c:Q;base:P};
// Complete a square at the leading monomial using only cross terms
// whose partner square is present. This is a sufficient test. A failed
// choice of Gram coefficients has no bearing on the sign of the polynomial.
function squares(r:Ring,p:P){
  const result:Square[]=[];
  while(p.size){
    const {powers,value:c}=leading(p);
    if(result.length>=24||c[0]<0n||powers.some(k=>k%2))return;
    const half=powers.map(k=>k/2);
    let base=r.term(half);
    for(const t of p.values()){
      if(t.powers===powers)continue;
      const partner=t.powers.map((e,i)=>e-half[i]);
      if(partner.some(e=>e<0)||!p.has(partner.map(k=>2*k).join()))continue;
      base=r.sum(base,r.term(partner,divide(t.value,times([2n,1n],c))));
    }
    result.push({c,base});
    p=r.sub(p,r.scale(r.mul(base,base),c));
  }
  return result;
}

// If every square vanishes then every polynomial combination of its
// bases vanishes. Exhibit such a combination equal to a known nonzero
// product. This also works when no particular coordinate is nonzero.
function strictEvidence(r:Ring,parts:Square[],guards:P[]){
  if(!parts.length)return;
  const bases=parts.map(s=>s.base);
  const nonzero=bases.find(p=>constant(p)||guards.some(g=>!r.sub(r.monic(g),r.monic(p)).size));
  if(nonzero)return [r.print(nonzero)+' ≠ 0'];
  const candidates=guards.filter(p=>!constant(p)&&p.size<=24).sort((a,b)=>a.size-b.size).slice(0,8);
  const wrap=(p:P)=>'('+r.print(p)+')';
  function prove(factors:P[]){
    const product=factors.reduce((p,g)=>r.mul(p,g));
    if(!product.size||product.size>96)return;
    const {q,r:remainder}=r.divide(product,bases);
    if(remainder.size)return;
    const rebuilt=q.reduce((p,c,i)=>r.sum(p,r.mul(c,bases[i])),r.scalar(zero));
    if(r.sub(product,rebuilt).size)return;
    const terms=q.flatMap((c,i)=>c.size?[wrap(c)+'*'+wrap(bases[i])]:[]);
    const identity=factors.map(wrap).join('*')+' = '+terms.join('+');
    if(identity.length>1600)return;
    return [...factors.map(p=>r.print(p)+' ≠ 0'),identity,'左侧非零, 各平方项不能同时为零'];
  }
  for(const g of candidates){
    const evidence=prove([g]);if(evidence)return evidence;
  }
  for(let i=0;i<candidates.length;i++)for(let j=i+1;j<candidates.length;j++){
    const evidence=prove([candidates[i],candidates[j]]);if(evidence)return evidence;
  }
}

export function realCertificate(original:Ring,rows:Constraint[],goal:Constraint):Evidence|undefined{
  if(original.names.length===1||goal.op==='!='||goal.p.size>96)return;
  const r=new Ring(original.names);
  const eqs=rows.filter(c=>c.op==='='&&c.p.size).map(c=>c.p);
  const guards=rows.filter(c=>['!=','>','<'].includes(c.op)&&c.p.size).map(c=>c.p);
  if(eqs.reduce((n,p)=>n+p.size,0)>160)return;
  const equality=goal.op==='=',strict=goal.op==='>'||goal.op==='<';
  const sign=goal.op.startsWith('<')?negate(one):one;
  try{
    const target=r.scale(goal.p,sign);
    let factors:P[]|undefined,parts:Square[]|undefined;
    if(equality){
      factors=combination(r,eqs,target);
      parts=[];
    }else{
      const reduced=r.divide(target,eqs);
      factors=reduced.q;parts=squares(r,reduced.r);
      if(!parts){parts=squares(r,target);factors=eqs.map(()=>new Map());}
    }
    if(!parts||!factors)return;
    const positive=strict&&strictEvidence(r,parts,guards);
    if(strict&&!positive)return;
    const wrap=(p:P)=>'('+r.print(p)+')';
    const terms:string[]=[],lines:string[]=[];
    let rebuilt=r.scalar(zero);
    for(const [i,q] of factors.entries())if(q.size){
      rebuilt=r.sum(rebuilt,r.mul(q,eqs[i]));
      terms.push(wrap(q)+'*'+wrap(eqs[i]));
      lines.push(r.print(eqs[i])+' = 0');
    }
    for(const {base,c} of parts){
      if(c[0]<=0n||!base.size)return;
      rebuilt=r.sum(rebuilt,r.scale(r.mul(base,base),c));
      terms.push((encode(c)==='1'?'':encode(c)+'*')+wrap(base)+'^2');
    }
    if(r.sub(target,rebuilt).size)return;
    const identity=r.print(target)+' = '+(terms.join('+')||'0');
    if(identity.length>3200)return;
    if(positive)lines.push(...positive);
    if(parts.length&&!strict)lines.push('取等当且仅当以下各式同时成立',...parts.map(s=>r.print(s.base)+' = 0'));
    return {title:parts.length?'已乘回核对的平方和':'已乘回核对的恒等式',lines:[identity,...lines,
      parts.length?strict?'各平方项非负, 至少一项严格为正':'实数的平方非负':'前提等式使右侧为零']};
  }catch{/* A certificate is optional and has its own arithmetic budget. */}
}
