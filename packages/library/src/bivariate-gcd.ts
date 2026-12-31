import {fraction,gcd as bigintGcd,type Polynomial,type Rational as Q} from './polynomial.ts';
import {divide} from './roots.ts';

// Dense ascending integer polynomials: UniZ in Z[v], BiZ in Z[v][u].
type UniZ=bigint[];
type BiZ=UniZ[];

export interface BivariateBudgetLimits {
  readonly meter?:(ops:number,degree:number)=>void;
  readonly maxOps?:number;
  readonly maxInputDegree?:number;
  readonly maxDegree?:number;
  readonly maxTerms?:number;
  readonly maxBits?:number;
}

interface Budget {
  ops:number;
  readonly meter?:BivariateBudgetLimits['meter'];
  readonly maxInputDegree:number;
  readonly maxDegree:number;
  readonly maxTerms:number;
  readonly bitBound:bigint;
}

const DEFAULT_MAX_OPS=500_000;
const DEFAULT_MAX_INPUT_DEGREE=36;
const DEFAULT_MAX_DEGREE=72;
const DEFAULT_MAX_TERMS=2000;
const DEFAULT_MAX_BITS=8192;

const PROBE_POINTS:readonly bigint[]=[
  0n,1n,-1n,2n,-2n,3n,-3n,5n,-5n,7n,-7n,11n,-11n,13n,-13n,17n,-17n,19n,-19n,23n,-23n,
];

export class BivariateBudgetError extends Error {
  constructor(message:string){
    super(message);
    this.name='BivariateBudgetError';
  }
}

function makeBudget(limits?:BivariateBudgetLimits):Budget{
  const maxBits=limits?.maxBits??DEFAULT_MAX_BITS;
  return {
    ops:limits?.maxOps??DEFAULT_MAX_OPS,
    meter:limits?.meter,
    maxInputDegree:limits?.maxInputDegree??DEFAULT_MAX_INPUT_DEGREE,
    maxDegree:limits?.maxDegree??DEFAULT_MAX_DEGREE,
    maxTerms:limits?.maxTerms??DEFAULT_MAX_TERMS,
    bitBound:1n<<BigInt(maxBits),
  };
}

function spend(budget:Budget,cost:number){
  budget.meter?.(cost,0);
  budget.ops-=cost;
  if(budget.ops<0)throw new BivariateBudgetError('二元多项式公因子计算超出步数预算');
}

function checkBits(value:bigint,budget:Budget){
  if(value>=budget.bitBound||value<=-budget.bitBound){
    throw new BivariateBudgetError('二元多项式公因子系数超出位数预算');
  }
}

function checkDeg(degree:number,budget:Budget){
  budget.meter?.(0,degree);
  if(degree>budget.maxDegree)throw new BivariateBudgetError('二元多项式公因子次数超出预算');
}

function uniTrim(a:UniZ):UniZ{
  while(a.length&&a[a.length-1]===0n)a.pop();
  return a;
}

function uniEquals(a:UniZ,b:UniZ):boolean{
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
}

function uniContent(a:UniZ):bigint{
  let g=0n;
  for(const c of a){
    if(!c)continue;
    g=g?bigintGcd(g,c):(c<0n?-c:c);
    if(g===1n)return 1n;
  }
  return g;
}

function uniPrimitive(a:UniZ):UniZ{
  if(!a.length)return [];
  const c=uniContent(a);
  const divisor=a[a.length-1]<0n?-c:c;
  return a.map(x=>x/divisor);
}

function uniLeadingPositive(a:UniZ):UniZ{
  return a.length&&a[a.length-1]<0n?a.map(x=>-x):a.slice();
}

function uniEval(a:UniZ,v:bigint,budget:Budget):bigint{
  spend(budget,a.length+1);
  let acc=0n;
  for(let i=a.length-1;i>=0;i--){
    acc=acc*v+a[i];
    checkBits(acc,budget);
  }
  return acc;
}

function uniAdd(a:UniZ,b:UniZ,budget:Budget):UniZ{
  const len=Math.max(a.length,b.length);
  spend(budget,len+1);
  const out=Array<bigint>(len);
  for(let i=0;i<len;i++){
    const v=(a[i]??0n)+(b[i]??0n);
    checkBits(v,budget);
    out[i]=v;
  }
  return uniTrim(out);
}

function uniSub(a:UniZ,b:UniZ,budget:Budget):UniZ{
  const len=Math.max(a.length,b.length);
  spend(budget,len+1);
  const out=Array<bigint>(len);
  for(let i=0;i<len;i++){
    const v=(a[i]??0n)-(b[i]??0n);
    checkBits(v,budget);
    out[i]=v;
  }
  return uniTrim(out);
}

function uniMul(a:UniZ,b:UniZ,budget:Budget):UniZ{
  if(!a.length||!b.length)return [];
  const deg=a.length+b.length-2;
  checkDeg(deg,budget);
  spend(budget,a.length*b.length+1);
  const out=Array<bigint>(deg+1).fill(0n);
  for(let i=0;i<a.length;i++){
    const ai=a[i];
    if(!ai)continue;
    for(let j=0;j<b.length;j++){
      const bj=b[j];
      if(!bj)continue;
      const v=out[i+j]+ai*bj;
      checkBits(v,budget);
      out[i+j]=v;
    }
  }
  return uniTrim(out);
}

function uniExactDiv(a:UniZ,b:UniZ,budget:Budget):UniZ|undefined{
  if(!b.length)throw new Error('单变量多项式除零');
  if(!a.length)return [];
  if(a.length<b.length)return undefined;
  const lb=b[b.length-1];
  const r=a.slice();
  const qLen=a.length-b.length+1;
  const q=Array<bigint>(qLen).fill(0n);
  for(let i=qLen-1;i>=0;i--){
    const c=r[i+b.length-1];
    if(!c)continue;
    if(c%lb!==0n)return undefined;
    const qi=c/lb;
    checkBits(qi,budget);
    q[i]=qi;
    spend(budget,b.length);
    for(let j=0;j<b.length;j++){
      const next=r[i+j]-qi*b[j];
      checkBits(next,budget);
      r[i+j]=next;
    }
  }
  for(let j=0;j<b.length-1;j++)if(r[j]!==0n)return undefined;
  return uniTrim(q);
}

// Exact GCD in Z[v], including integer content, with positive leading coeff.
function uniGcd(a:UniZ,b:UniZ,budget:Budget):UniZ{
  if(!a.length)return uniLeadingPositive(b);
  if(!b.length)return uniLeadingPositive(a);
  const ca=uniContent(a),cb=uniContent(b),cg=bigintGcd(ca,cb);
  let p=uniPrimitive(a),q=uniPrimitive(b);
  if(p.length<q.length)[p,q]=[q,p];
  if(q.length===1)return [cg];
  while(q.length>1){
    const r=p.slice();
    const lq=q[q.length-1];
    while(r.length>=q.length){
      const lr=r[r.length-1];
      const g=bigintGcd(lq,lr);
      const mulR=lq/g,mulQ=lr/g;
      const shift=r.length-q.length;
      spend(budget,r.length);
      for(let i=0;i<r.length-1;i++){
        let val=r[i]*mulR;
        if(i>=shift)val-=mulQ*q[i-shift];
        checkBits(val,budget);
        r[i]=val;
      }
      r.pop();
      uniTrim(r);
    }
    if(!r.length)break;
    if(r.length===1)return [cg];
    p=q;
    q=uniPrimitive(r);
  }
  return q.map(x=>{
    const v=x*cg;
    checkBits(v,budget);
    return v;
  });
}

function biTrim(p:BiZ):BiZ{
  for(const row of p)uniTrim(row);
  while(p.length&&!p[p.length-1].length)p.pop();
  return p;
}

function biEquals(a:BiZ,b:BiZ):boolean{
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(!uniEquals(a[i],b[i]))return false;
  return true;
}

function biIsUnit(p:BiZ):boolean{
  return p.length===1&&p[0].length===1;
}

function biTotalDeg(p:BiZ):number{
  let max=-1;
  for(let i=0;i<p.length;i++){
    if(p[i].length)max=Math.max(max,i+p[i].length-1);
  }
  return max;
}

function biMaxDegV(p:BiZ):number{
  let max=-1;
  for(const row of p){
    if(row.length)max=Math.max(max,row.length-1);
  }
  return max;
}

function checkTerms(p:BiZ,budget:Budget){
  let count=0;
  for(const row of p){
    for(const c of row){
      if(c&&++count>budget.maxTerms){
        throw new BivariateBudgetError('二元多项式公因子项数超出预算');
      }
    }
  }
}

function biContentZ(p:BiZ):bigint{
  let g=0n;
  for(const row of p){
    for(const c of row){
      if(!c)continue;
      g=g?bigintGcd(g,c):(c<0n?-c:c);
      if(g===1n)return 1n;
    }
  }
  return g;
}

function biLeadingSign(p:BiZ):bigint{
  if(!p.length)return 1n;
  const top=p[p.length-1];
  return top[top.length-1]<0n?-1n:1n;
}

function biLeadingPositive(p:BiZ):BiZ{
  if(!p.length)return [];
  return biLeadingSign(p)<0n?p.map(row=>row.map(c=>-c)):p.map(row=>row.slice());
}

function biPrimitiveZ(p:BiZ):BiZ{
  if(!p.length)return [];
  const c=biContentZ(p);
  const divisor=biLeadingSign(p)<0n?-c:c;
  return biTrim(p.map(row=>row.map(x=>x/divisor)));
}

function biSwapVars(p:BiZ):BiZ{
  if(!p.length)return [];
  const degV=biMaxDegV(p);
  const out:BiZ=Array.from({length:degV+1},()=>[]);
  for(let i=0;i<p.length;i++){
    const row=p[i];
    for(let j=0;j<row.length;j++){
      if(!row[j])continue;
      while(out[j].length<=i)out[j].push(0n);
      out[j][i]=row[j];
    }
  }
  return biTrim(out);
}

function biLowU(p:BiZ):number{
  for(let i=0;i<p.length;i++)if(p[i].length)return i;
  return 0;
}

function biLowV(p:BiZ):number{
  let min=Infinity;
  for(const row of p){
    for(let j=0;j<row.length;j++){
      if(row[j]){
        if(j<min)min=j;
        break;
      }
    }
    if(min===0)return 0;
  }
  return min===Infinity?0:min;
}

function biShiftDown(p:BiZ,du:number,dv:number):BiZ{
  if(!du&&!dv)return p;
  return biTrim(p.slice(du).map(row=>row.length?row.slice(dv):[]));
}

function biShiftUp(p:BiZ,du:number,dv:number,budget:Budget):BiZ{
  if(!p.length||(!du&&!dv))return p;
  checkDeg(biTotalDeg(p)+du+dv,budget);
  const out:BiZ=Array.from({length:du},()=>[]);
  for(const row of p){
    if(!row.length){
      out.push([]);
      continue;
    }
    out.push([...Array<bigint>(dv).fill(0n),...row]);
  }
  return biTrim(out);
}

function biMulUni(p:BiZ,c:UniZ,budget:Budget):BiZ{
  if(!p.length||!c.length)return [];
  if(c.length===1&&c[0]===1n)return p.map(row=>row.slice());
  checkDeg(biTotalDeg(p)+c.length-1,budget);
  const out=biTrim(p.map(row=>row.length?uniMul(row,c,budget):[]));
  checkTerms(out,budget);
  return out;
}

function biMul(a:BiZ,b:BiZ,budget:Budget):BiZ{
  if(!a.length||!b.length)return [];
  checkDeg(biTotalDeg(a)+biTotalDeg(b),budget);
  const out:BiZ=Array.from({length:a.length+b.length-1},()=>[]);
  for(let i=0;i<a.length;i++){
    if(!a[i].length)continue;
    for(let j=0;j<b.length;j++){
      if(!b[j].length)continue;
      const prod=uniMul(a[i],b[j],budget);
      out[i+j]=out[i+j].length?uniAdd(out[i+j],prod,budget):prod;
    }
  }
  const trimmed=biTrim(out);
  checkTerms(trimmed,budget);
  return trimmed;
}

function biExactDiv(a:BiZ,b:BiZ,budget:Budget):BiZ|undefined{
  if(!b.length)throw new Error('二元多项式除零');
  if(!a.length)return [];
  if(a.length<b.length||biMaxDegV(a)<biMaxDegV(b)||biTotalDeg(a)<biTotalDeg(b))return undefined;
  const degB=b.length-1;
  const lb=b[degB];
  const r:BiZ=a.map(row=>row.slice());
  const qLen=a.length-b.length+1;
  const q:BiZ=Array.from({length:qLen},()=>[]);
  for(let i=qLen-1;i>=0;i--){
    const cur=r[i+degB];
    if(!cur.length)continue;
    const qi=uniExactDiv(cur,lb,budget);
    if(!qi)return undefined;
    q[i]=qi;
    for(let j=0;j<=degB;j++){
      if(!b[j].length)continue;
      r[i+j]=uniSub(r[i+j],uniMul(qi,b[j],budget),budget);
    }
  }
  for(let j=0;j<degB;j++)if(r[j].length)return undefined;
  const trimmed=biTrim(q);
  checkTerms(trimmed,budget);
  return trimmed;
}

function biContentU(p:BiZ,budget:Budget):UniZ{
  const rows=p.filter(row=>row.length>0).sort((a,b)=>a.length-b.length);
  if(!rows.length)return [];
  let g=uniLeadingPositive(rows[0]);
  for(let i=1;i<rows.length;i++){
    if(g.length===1&&g[0]===1n)return g;
    g=uniGcd(g,rows[i],budget);
  }
  return g;
}

function biPrimitiveU(p:BiZ,budget:Budget):{content:UniZ;pp:BiZ}{
  if(!p.length)return {content:[],pp:[]};
  const content=biContentU(p,budget);
  if(content.length===1&&content[0]===1n){
    return {content,pp:p.map(row=>row.slice())};
  }
  const pp=biTrim(p.map(row=>{
    if(!row.length)return [];
    const q=uniExactDiv(row,content,budget);
    if(!q)throw new Error('二元多项式内容整除校验失败');
    return q;
  }));
  return {content,pp};
}

function biEvalV(p:BiZ,v0:bigint,budget:Budget):UniZ{
  const out=Array<bigint>(p.length);
  for(let i=0;i<p.length;i++){
    out[i]=p[i].length?uniEval(p[i],v0,budget):0n;
  }
  return uniTrim(out);
}

// Specialization coprimality proof: if lc_u(A)(v0) != 0 and lc_u(B)(v0) != 0
// and gcd(A(u,v0), B(u,v0)) = 1 in Z[u], then deg_u(gcd(A,B)) = 0 is certified.
function provenCoprimeInU(ppA:BiZ,ppB:BiZ,budget:Budget):boolean{
  const lcA=ppA[ppA.length-1],lcB=ppB[ppB.length-1];
  let tested=0;
  for(const v0 of PROBE_POINTS){
    if(uniEval(lcA,v0,budget)===0n||uniEval(lcB,v0,budget)===0n)continue;
    const pa=biEvalV(ppA,v0,budget);
    const pb=biEvalV(ppB,v0,budget);
    const d=uniGcd(pa,pb,budget);
    if(d.length===1)return true;
    if(++tested>=3)break;
  }
  return false;
}

function biGcdPrimitiveInU(a:BiZ,b:BiZ,budget:Budget):BiZ{
  let p=a,q=b;
  if(p.length<q.length)[p,q]=[q,p];
  if(biMaxDegV(q)<=biMaxDegV(p)&&biTotalDeg(q)<=biTotalDeg(p)&&biExactDiv(p,q,budget)){
    return biLeadingPositive(q);
  }
  if(provenCoprimeInU(p,q,budget))return [[1n]];
  while(q.length>1){
    let r:BiZ=p.map(row=>row.slice());
    const lb=q[q.length-1];
    while(r.length>=q.length){
      const lr=r[r.length-1];
      const g=uniGcd(lb,lr,budget);
      const mulR=uniExactDiv(lb,g,budget);
      const mulQ=uniExactDiv(lr,g,budget);
      if(!mulR||!mulQ)throw new Error('伪除法首项整除校验失败');
      const shift=r.length-q.length;
      const nextR:BiZ=Array.from({length:r.length-1},()=>[]);
      for(let i=0;i<r.length-1;i++){
        let term=r[i].length?uniMul(mulR,r[i],budget):[];
        const qj=i>=shift?q[i-shift]:undefined;
        if(qj&&qj.length){
          const sub=uniMul(mulQ,qj,budget);
          term=term.length?uniSub(term,sub,budget):sub.map(x=>-x);
        }
        nextR[i]=term;
      }
      r=biTrim(nextR);
      checkTerms(r,budget);
      if(r.length)checkDeg(biTotalDeg(r),budget);
    }
    if(!r.length)return biLeadingPositive(q);
    if(r.length===1)return [[1n]];
    p=q;
    q=biLeadingPositive(biPrimitiveU(r,budget).pp);
  }
  return [[1n]];
}

function biGcdInU(a:BiZ,b:BiZ,budget:Budget):BiZ{
  const degA=biTotalDeg(a),degB=biTotalDeg(b);
  const [small,large]=degA<=degB?[a,b]:[b,a];
  if(small.length<=large.length&&biMaxDegV(small)<=biMaxDegV(large)&&biExactDiv(large,small,budget)){
    return biLeadingPositive(small);
  }
  const {content:cA,pp:ppA}=biPrimitiveU(a,budget);
  const {content:cB,pp:ppB}=biPrimitiveU(b,budget);
  const cG=uniPrimitive(uniGcd(cA,cB,budget));
  if(ppA.length===1||ppB.length===1)return [cG];
  const gPP=biGcdPrimitiveInU(ppA,ppB,budget);
  return biLeadingPositive(biMulUni(gPP,cG,budget));
}

function biGcdCore(a:BiZ,b:BiZ,budget:Budget):BiZ{
  if(!a.length)return biPrimitiveZ(b);
  if(!b.length)return biPrimitiveZ(a);
  const pa=biPrimitiveZ(a),pb=biPrimitiveZ(b);
  if(biIsUnit(pa)||biIsUnit(pb))return [[1n]];
  const minU=Math.min(biLowU(pa),biLowU(pb));
  const minV=Math.min(biLowV(pa),biLowV(pb));
  if(minU>0||minV>0){
    const core=biGcdCore(biShiftDown(pa,minU,minV),biShiftDown(pb,minU,minV),budget);
    return biLeadingPositive(biShiftUp(core,minU,minV,budget));
  }
  if(pa.length===1&&pb.length===1){
    return [uniPrimitive(uniGcd(pa[0],pb[0],budget))];
  }
  const degVA=biMaxDegV(pa),degVB=biMaxDegV(pb);
  if(degVA===0&&degVB===0){
    const ua=pa.map(row=>row[0]??0n);
    const ub=pb.map(row=>row[0]??0n);
    const ug=uniPrimitive(uniGcd(ua,ub,budget));
    return ug.map(c=>c?[c]:[]);
  }
  const degUA=pa.length-1,degUB=pb.length-1;
  // Choose the variable with smaller minimum degree as the main variable,
  // unless one input is already univariate in v (so biContentU finishes in one step).
  const swap=degUA>0&&degUB>0&&(degVA===0||degVB===0||Math.min(degVA,degVB)<Math.min(degUA,degUB));
  const candidate=swap
    ?biLeadingPositive(biSwapVars(biGcdInU(biSwapVars(pa),biSwapVars(pb),budget)))
    :biGcdInU(pa,pb,budget);
  const g=biPrimitiveZ(candidate);
  if(!biIsUnit(g)){
    const qa=biExactDiv(pa,g,budget),qb=biExactDiv(pb,g,budget);
    if(!qa||!qb||!biEquals(biMul(qa,g,budget),pa)||!biEquals(biMul(qb,g,budget),pb)){
      throw new Error('二元公因子整除乘回校验失败');
    }
  }
  return g;
}

function isConstantPoly(p:Polynomial):boolean{
  let hasConst=false;
  for(const {powers:[i,j],value} of p.values()){
    if(!value[0])continue;
    if(i>0||j>0)return false;
    hasConst=true;
  }
  return hasConst;
}

function toBiZ(p:Polynomial,budget:Budget):{poly:BiZ;scale:Q}{
  const entries:{i:number;j:number;value:Q}[]=[];
  let maxU=0;
  for(const {powers,value} of p.values()){
    if(!value[0])continue;
    if(powers.length!==2||powers[0]<0||powers[1]<0)throw new Error('仅支持双变量非负整数次多项式');
    const [i,j]=powers;
    budget.meter?.(0,i+j);
    if(i+j>budget.maxInputDegree)throw new BivariateBudgetError('二元多项式输入次数超出预算');
    checkBits(value[0],budget);
    checkBits(value[1],budget);
    if(i>maxU)maxU=i;
    entries.push({i,j,value});
  }
  if(!entries.length)return {poly:[],scale:[0n,1n]};
  if(entries.length>budget.maxTerms)throw new BivariateBudgetError('二元多项式输入项数超出预算');
  spend(budget,entries.length);
  let lcmDen=1n;
  for(const {value:[,d]} of entries){
    lcmDen=(lcmDen/bigintGcd(lcmDen,d))*d;
    checkBits(lcmDen,budget);
  }
  const poly:BiZ=Array.from({length:maxU+1},()=>[]);
  for(const {i,j,value:[n,d]} of entries){
    const c=n*(lcmDen/d);
    checkBits(c,budget);
    const row=poly[i];
    while(row.length<=j)row.push(0n);
    row[j]+=c;
    checkBits(row[j],budget);
  }
  biTrim(poly);
  if(!poly.length)return {poly:[],scale:[0n,1n]};
  const content=biContentZ(poly);
  const sign=biLeadingSign(poly);
  const divisor=sign<0n?-content:content;
  const prim=biTrim(poly.map(row=>row.map(x=>x/divisor)));
  return {poly:prim,scale:fraction(sign*content,lcmDen)};
}

function fromBiZ(p:BiZ,scale:Q=[1n,1n]):Polynomial{
  const out:Polynomial=new Map();
  if(!scale[0])return out;
  for(let i=0;i<p.length;i++){
    const row=p[i];
    for(let j=0;j<row.length;j++){
      const c=row[j];
      if(!c)continue;
      const value=scale[0]===1n&&scale[1]===1n?[c,1n] as const:fraction(c*scale[0],scale[1]);
      if(value[0])out.set(`${i},${j}`,{powers:[i,j],value});
    }
  }
  return out;
}

function commonBaseFactorBiZ(world:readonly Polynomial[],budget:Budget):BiZ|undefined{
  const nonZero=world.filter(p=>p.size>0);
  if(!nonZero.length)return undefined;
  if(nonZero.some(isConstantPoly))return undefined;
  const list=nonZero.map(p=>toBiZ(p,budget).poly).filter(p=>p.length>0);
  if(!list.length)return undefined;
  if(list.some(biIsUnit))return undefined;
  const ordered=[...list].sort((a,b)=>biTotalDeg(a)-biTotalDeg(b)||biTermCount(a)-biTermCount(b));
  let g=ordered[0];
  for(let i=1;i<ordered.length;i++){
    if(biIsUnit(g))return undefined;
    if(!biExactDiv(ordered[i],g,budget)){
      g=biGcdCore(g,ordered[i],budget);
    }
  }
  if(biIsUnit(g))return undefined;
  // Exact division and multiply-back certification against every nonzero component.
  for(const component of list){
    const q=biExactDiv(component,g,budget);
    if(!q||!biEquals(biMul(q,g,budget),component)){
      throw new Error('四分量公共基点因子整除乘回校验失败');
    }
  }
  return g;
}

function biTermCount(p:BiZ):number{
  let count=0;
  for(const row of p)for(const c of row)if(c)count++;
  return count;
}

export function bivariateGcd(a:Polynomial,b:Polynomial,limits?:BivariateBudgetLimits):Polynomial{
  const budget=makeBudget(limits);
  const {poly:pa}=toBiZ(a,budget);
  const {poly:pb}=toBiZ(b,budget);
  return fromBiZ(biGcdCore(pa,pb,budget));
}

export function bivariateExactQuotient(a:Polynomial,b:Polynomial,limits?:BivariateBudgetLimits):Polynomial|undefined{
  const budget=makeBudget(limits);
  const {poly:pa,scale:sa}=toBiZ(a,budget);
  const {poly:pb,scale:sb}=toBiZ(b,budget);
  if(!pb.length)throw new Error('二元多项式除零');
  if(!pa.length)return new Map();
  const q=biExactDiv(pa,pb,budget);
  if(!q)return undefined;
  if(!biEquals(biMul(q,pb,budget),pa)){
    throw new Error('二元多项式商乘回校验失败');
  }
  return fromBiZ(q,divide(sa,sb));
}

export function commonBaseFactor(world:readonly Polynomial[],limits?:BivariateBudgetLimits):Polynomial|undefined{
  const budget=makeBudget(limits);
  const g=commonBaseFactorBiZ(world,budget);
  return g?fromBiZ(g):undefined;
}

// Saturate the pullback polynomial f with respect to the exact common factor g
// of world[0..3]: remove all irreducible factors of g dividing f, verifying
// every exact division by multiplying back.
export function saturateBaseFactor(f:Polynomial,world:readonly Polynomial[],limits?:BivariateBudgetLimits):Polynomial{
  if(!f.size||isConstantPoly(f))return f;
  const budget=makeBudget(limits);
  const g=commonBaseFactorBiZ(world,budget);
  if(!g)return f;
  let cur=toBiZ(f,budget).poly;
  if(!cur.length||biIsUnit(cur))return f;
  // Fast pass: divide repeatedly by g itself (covers g^deg(E) | f directly).
  while(!biIsUnit(cur)){
    const q=biExactDiv(cur,g,budget);
    if(!q)break;
    if(!biEquals(biMul(q,g,budget),cur)){
      throw new Error('基点公因子饱和乘回校验失败');
    }
    cur=biPrimitiveZ(q);
  }
  // Full saturation pass: remove any remaining factor shared with g.
  let h=g;
  while(!biIsUnit(cur)&&!biIsUnit(h)){
    const d=biGcdCore(cur,h,budget);
    if(biIsUnit(d))break;
    let divided=false;
    while(!biIsUnit(cur)){
      const q=biExactDiv(cur,d,budget);
      if(!q)break;
      if(!biEquals(biMul(q,d,budget),cur)){
        throw new Error('基点公因子饱和乘回校验失败');
      }
      cur=biPrimitiveZ(q);
      divided=true;
    }
    if(!divided)throw new Error('基点公因子饱和整除校验失败');
    h=d;
  }
  return fromBiZ(cur);
}
