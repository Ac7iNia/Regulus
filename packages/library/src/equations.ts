import {mathLimits} from '@projective3d/contracts';
import type {ConstructionResult,DisplayVector3,Equation,ExactComplexInput,GeometryValue,HomogeneousInput,ParameterTerm,RootCertificate,Section,SurfaceSection} from '@projective3d/contracts';
import {coefficient,constructionLimits,multiply,parseBudgetedTerms,parseTerms,plus,times,type PolynomialLimits,type Rational as Q,type Polynomial as P,numeric} from './polynomial.ts';
import {add,common,compare,decompose,difference,divide,divRem,encode,isolatedCoordinates,midpoint,negate,one,product,quotient,rootTest,scale,trim,valueAt,zero,type Interval,type Poly} from './roots.ts';
import {frameMatrix,inverseFrame,normalized,rationalScalar} from './coordinate-frame.ts';
import {worldConversions} from './equation-revision.ts';
import {fitsLift,homogenize,layerSize,liftAffine,liftTerms,materializedLift,measureLift,rememberAlgebraicLift,restoreOrder,sparseOrder,visitLift,weightAxes,weightRows} from './homogenize.ts';
import {pullback} from './common-surface.ts';
import {Ring,independent,oversizedCoefficient,univariate} from './ideal.ts';
import {signAtRoot} from './research-finite.ts';
import {squareFree} from './research-interval.ts';
import {algebraicQuotient,residueProduct} from './selected-quotient.ts';
import {certificateParts,extendedPrefix,extensionProduct,selectedInterval} from './roots.ts';
import {extendedSign,joinedGenerators} from './selected-join.ts';
import {selectedFactor} from './selected-factor.ts';
import {onePowerFamily,selectedValues} from './selected-value.ts';
import {intersectionCertificate} from './selected-basis.ts';
import {encodeSelected} from './selected-content.ts';
import {sectionPreview} from './surface-preview.ts';
import {atom,boundedSign,powerBounds,rational,RadicalField,SelectedField} from './selected-field.ts';
import {selectedRestriction} from './selected-restriction.ts';
import {certifyAlgebraic,normMeter,selectedNorm} from './selected-norm.ts';
export {certifyAlgebraic};

function scalar(x:ExactComplexInput){
  const [s,imaginary]=typeof x==='string'?[x,'0']:x;
  if(imaginary!=='0'||!rational.test(s)&&!/(?:sqrt|alg)\(/.test(s))throw new Error('高次求交当前要求有理实系数或支持的实代数数');
  return s;
}
export const hasAlgebraicFrame=(e:Equation)=>!!e.frame?.some(point=>point.some(x=>!rational.test(typeof x==='string'?x:x[0])));
export const isAlgebraicEquation=(e:Equation)=>hasAlgebraicFrame(e)||(liftTerms(e)??e.terms).some(t=>!rational.test(t.coefficient));

type Generator={f:Poly;interval:Interval};
type VerifiedField=Generator&{atoms:Map<string,Poly>;bounds?:ReturnType<typeof powerBounds>};
const verifiedFields=new Map<string,VerifiedField>();
const clonePoly=(p:Poly)=>p.map(([n,d]):Q=>[n,d]);
function copyField({f,interval,atoms}:VerifiedField){
  return {f:clonePoly(f),interval:[[...interval[0]],[...interval[1]]] as Interval,
    atoms:new Map([...atoms].map(([s,p])=>[s,clonePoly(p)]))};
}
// All coefficients of one conjugate use the same defining polynomial
// and open interval. Keep that proof separate from the coordinate map.
// Neither the caller's arrays nor reduced coordinates enter the cache.
type VerifiedRoot=Generator&{original:Poly};
const verifiedRoots=new Map<string,VerifiedRoot>();
function cloneRoot({original,f,interval}:VerifiedRoot):VerifiedRoot{
  const copy=clonePoly(f);
  return {original:original===f?copy:clonePoly(original),f:copy,
    interval:[[...interval[0]],[...interval[1]]]};
}
function generator(source:string){
  const sqrt=source.startsWith('sqrt(');
  const extended=source.startsWith('alg('+extendedPrefix);
  const limit=extended?mathLimits.extendedIsolatedDegreeLimit:36;
  const parts=sqrt?source.slice(5,-1).split(';'):certificateParts(source);
  if(parts.length!==(sqrt?1:4)||source.length>mathLimits.scalar)throw new Error('代数根表达式无效');
  const [polynomial,lo,hi,map]=parts;
  if(!sqrt&&(polynomial.split(',').length>limit+1||map.split(',').length>limit+1))throw new Error('系数代数根证书次数超出 '+limit+' 次预算');
  const read=(s:string)=>{
    if(!rational.test(s))throw new Error('代数根需要有理数系数与隔离区间');
    const v=coefficient(s);
    if(extended&&v.some(x=>x>=1n<<8192n||x<=-(1n<<8192n)))throw new Error('代数根系数位长超过预算');
    return v;
  };
  if(!sqrt&&!map)throw new Error('系数的代数根隔离区间无效');
  const prefix=sqrt?'':source.slice(0,source.lastIndexOf(';')+1);
  const key=prefix.length<=8192?prefix:'';
  const known=key&&verifiedRoots.get(key);
  const {original,f,interval}=known?cloneRoot(known):isolateGenerator(polynomial,lo,hi,sqrt,extended,limit,read);
  const coordinates=sqrt?[zero,one]:trim(map.split(',').map(read));
  const residue=divRem(coordinates,original).r;
  const overBudget=(v:Poly)=>v.some(q=>q.some(x=>x>=1n<<8192n||x<=-(1n<<8192n)));
  if(extended&&overBudget(residue))throw new Error('代数根系数位长超过预算');
  const value=f.length<original.length?divRem(residue,f).r:residue;
  if(extended&&value!==residue&&overBudget(value))
    throw new Error('代数根系数位长超过预算');
  if(key&&!known){
    if(verifiedRoots.size>=16)verifiedRoots.delete(verifiedRoots.keys().next().value!);
    verifiedRoots.set(key,cloneRoot({original,f,interval}));
  }
  return {f,interval,residue:value};
}

function isolateGenerator(polynomial:string,lo:string,hi:string,sqrt:boolean,extended:boolean,limit:number,
  read:(s:string)=>Q):VerifiedRoot{
  const modulus=sqrt?[negate(read(polynomial)),zero,one]:trim(polynomial.split(',').map(read));
  if(modulus.length<2||modulus.length>limit+1)throw new Error('系数单个代数根次数须为 1 至 '+limit);
  if(extended){
    const original=scale(modulus,divide(one,modulus.at(-1)!));
    const interval=selectedInterval(original,read(lo),read(hi));
    const f=selectedFactor(original,interval);
    return {original,f,interval};
  }
  if(sqrt&&modulus[0][0]>0n)throw new Error('根式系数不是实数');
  const f=squareFree(modulus);
  if(!sqrt){
    if(f.length!==modulus.length)throw new Error('代数根证书的定义多项式含重根');
    const l=read(lo),h=read(hi);
    if(compare(l,h)>=0n||!valueAt(f,l)[0]||!valueAt(f,h)[0])throw new Error('代数根隔离区间无效或端点为根');
  }
  const intervals=decompose(f).roots.map(r=>r.interval);
  const selected=sqrt?intervals.slice(-1):intervals.filter(i=>
    signAtRoot(f,i,[negate(read(lo)),one])>0n&&signAtRoot(f,i,[negate(read(hi)),one])<0n);
  if(selected.length!==1)throw new Error('系数的代数根隔离区间无效');
  return {original:f,f,interval:selected[0]};
}

// Work in Q[a] at ONE specified real root. The polynomial defining a
// generator may be reducible. Every zero test must select its embedding.
export class CoefficientField extends SelectedField{
  readonly f:Poly;
  readonly interval:Interval;
  readonly extended:boolean;
  private bounds?:ReturnType<typeof powerBounds>;
  #verified?:VerifiedField;
  private initialBounds(){
    if(this.bounds)return this.bounds;
    const v=this.#verified;
    if(!v)return this.bounds=powerBounds(this.f,this.interval);
    const bounds=v.bounds??=powerBounds(v.f,v.interval);
    return this.bounds=bounds.map(([l,h])=>[l,h] as const);
  }
  get dimension(){return this.f.length-1;}
  /** Prove Q(left) intersect Q(right) and Q(left,right) for two elements
   * already represented in this field. All polynomial maps are ascending. */
  intersectionCertificate(left:string,right:string){
    return intersectionCertificate(this.f,this.interval,this.read(left),this.read(right));
  }
  constructor(expressions:readonly string[]){
    super();
    this.extended=expressions.some(s=>s.includes('alg('+extendedPrefix));
    // Key by all source text, including root intervals and coordinate
    // maps. Store a private snapshot only after every embedding succeeds.
    const key=this.extended&&expressions.length<=20&&expressions.reduce((n,s)=>n+s.length,0)<=32768?
      JSON.stringify([...expressions]):undefined;
    const verified=key&&verifiedFields.get(key);
    if(verified){
      const field=copyField(verified);
      this.f=field.f;
      this.interval=field.interval;
      this.atoms=field.atoms;
      this.#verified=verified;
      return;
    }
    const generators:Generator[]=[],indices=new Map<string,number>();
    const atoms=new Map<string,{index:number;residue:Poly}>();
    let dimension=1;
    for(const expression of expressions)for(const [source] of expression.matchAll(atom)){
      if(atoms.has(source))continue;
      if(atoms.size>=20)throw new Error('代数系数数量超过预算');
      const {f,interval,residue}=generator(source);
      const key=f.map(encode).join()+':'+interval.map(encode).join();
      if(!indices.has(key)){
        dimension*=f.length-1;
        if(indices.size&&!this.extended&&(indices.size>=5||dimension>18))
          throw new Error('一般系数合域扩张超过 18 次消元预算');
        indices.set(key,generators.length);generators.push({f,interval});
      }
      atoms.set(source,{index:indices.get(key)!,residue});
    }
    if(!generators.length)throw new Error('缺少可识别的代数系数');
    if(generators.length>5&&(![...atoms.keys()].every(s=>s.startsWith('alg('+extendedPrefix))||
      !onePowerFamily(generators)))
      throw new Error('一般系数合域扩张超过 18 次消元预算');
    const join=(fields:Generator[])=>fields.length===1?{...fields[0],maps:[[zero,one]]}:
      this.extended?joinedGenerators(fields):primitiveElement(fields);
    let primitive:ReturnType<typeof join>|undefined;
    if(this.extended&&generators.some(g=>g.f.length>=5)){
      const fields=generators.slice(),coordinates=new Map<{residue:Poly},Poly>();
      generators.forEach((g,i)=>{
        const group=[...atoms].filter(([,a])=>a.index===i);
        if(group.some(([s])=>!s.startsWith('alg('+extendedPrefix)))return;
        const compact=selectedValues(g,group.map(([,a])=>a.residue));
        if(!compact)return;
        fields[i]={f:compact.f,interval:compact.interval};
        group.forEach(([,a],j)=>coordinates.set(a,compact.maps[j]));
      });
      if(coordinates.size)try{
        primitive=join(fields);
        for(const [a,p] of coordinates)a.residue=p;
      }catch{/* The original charts may still admit a certified join. */}
    }
    primitive??=join(generators);
    this.f=primitive.f;this.interval=primitive.interval;
    for(const [source,{index,residue}] of atoms){
      const v=generators.length===1?residue:
        residue.length===2&&!residue[0][0]&&!compare(residue[1],one)?primitive.maps[index]:
        residue.reduceRight<Poly>((p,q)=>add(this.mul(p,primitive.maps[index]),[q]),[]);
      this.atoms.set(source,v);
    }
    if(key&&this.atoms.size<=5&&[...this.atoms.values()].every(p=>
      p.every(([x,d])=>x>-(1n<<2048n)&&x<1n<<2048n&&d<1n<<2048n))){
      if(verifiedFields.size>=8)verifiedFields.delete(verifiedFields.keys().next().value!);
      this.#verified=copyField({f:this.f,interval:this.interval,atoms:this.atoms});
      verifiedFields.set(key,this.#verified);
    }
  }
  mul(a:Poly,b:Poly){
    if(this.extended)return residueProduct(this.f,a,b);
    if(a.length+b.length<=38)return divRem(product(a,b),this.f).r;
    // Reduce at every Horner step, never manufacture a degree-70
    // polynomial for two residues of one isolated degree-36 root.
    return b.reduceRight<Poly>((p,c)=>add(divRem(trim([zero,...p]),this.f).r,scale(a,c)),[]);
  }
  div(a:Poly,b:Poly){
    if(b.length===1)return scale(a,divide(one,b[0]));
    if(this.f.length<=19)return algebraicQuotient(this.f,this.interval,a,b).residue;
    return this.mul(a,algebraicQuotient(this.f,this.interval,[one],b).residue);
  }
  sign(p:Poly){
    if(p.length<2)return p[0]?.[0]??0n;
    if(p.length>=this.f.length)p=divRem(p,this.f).r;
    const bounds=this.initialBounds();
    return boundedSign(p,bounds)??(this.extended?extendedSign:signAtRoot)(this.f,this.interval,p);
  }
  zero(p:Poly){
    if(p.length<2)return !p[0]?.[0];
    if(this.extended&&p.length<this.f.length&&boundedSign(p,this.initialBounds()))return false;
    return rootTest(common(this.f,p))(this.interval);
  }
  encode(p:Poly){
    if(this.zero(p))return '0';
    if(p.length===1)return encode(p[0]);
    if(compare(...this.interval)===0n)return encode(valueAt(p,this.interval[0]));
    const s=encodeSelected('alg('+(this.extended?extendedPrefix:'')+this.f.map(encode).join(',')+';'+this.interval.map(encode).join(';')+';',p,this.extended);
    if(s.length>mathLimits.scalar)throw new Error('代数系数编码过长');
    return s;
  }
  protected enclosures(_p:Poly,bits:bigint){
    return bits===128n?this.initialBounds():powerBounds(this.f,this.interval,bits);
  }
}

// Avoid a primitive element and its conjugates when several independent
// radicals can instead be kept in the selected positive embedding.
export function selectedField(expressions:readonly string[],limits?:Partial<PolynomialLimits>){
  const sources=new Set<string>();
  const bits=limits?.maxCoefficientBits??8192;
  if(!Number.isSafeInteger(bits)||bits<1)throw new Error('系数位长预算无效');
  const bound=1n<<BigInt(Math.min(bits,8192));
  for(const s of expressions)for(const [key] of s.matchAll(atom)){
    if(sources.has(key))continue;
    sources.add(key);
    if(sources.size>20)throw new Error('代数系数数量超过预算');
    for(const [part] of key.matchAll(/\d+/g))if(BigInt(part)>=bound)throw new Error('代数根系数位长超过预算');
  }
  return sources.size>=3&&[...sources].every(s=>s.startsWith('sqrt('))?new RadicalField(sources):new CoefficientField(expressions);
}

function primitiveElement(generators:Generator[]){
  const n=generators.length,r=new Ring([...generators.map((_,i)=>'a'+i),'t']);
  const equations=generators.map(({f},i)=>f.reduce((p,q,k)=>
    r.sum(p,r.term(r.names.map((_,j)=>i===j?k:0),q)),new Map() as P));
  for(const weight of [1,2,-2]){
    let relation=r.variable(n);
    for(let i=0;i<n;i++)relation=r.sub(relation,r.scale(r.variable(i),[BigInt(weight)**BigInt(i),1n]));
    const basis=r.basis([...equations,relation]);
    const shape=basis.find(p=>independent(p,n));
    const residues=generators.map((_,i)=>r.divide(r.variable(i),basis).r);
    if(!shape||residues.some(p=>!independent(p,n)))continue;
    const f=univariate(shape,n),maps=residues.map(p=>univariate(p,n));
    const roots=decompose(f).roots.filter(({interval:I})=>generators.every(({interval:[l,h]},i)=>{
      const sign=(b:Q)=>signAtRoot(f,I,add(maps[i],[negate(b)]));
      return sign(l)>=0n&&sign(h)<=0n;
    }));
    if(roots.length===1)return {f,maps,interval:roots[0].interval};
  }
  throw new Error('无法认证代数系数的共同实嵌入');
}

export function previewEquation(e:Equation):Equation{
  if(hasAlgebraicFrame(e))e=algebraicWorld(e);
  if(!isAlgebraicEquation(e))return e;
  const field=selectedField(e.terms.map(t=>t.coefficient));
  return {...e,terms:e.terms.map(t=>({...t,coefficient:field.display(field.read(t.coefficient))}))};
}

// Algebraic vertices and the corresponding face coefficients must share
// one embedding. Normalize each finite column by its own world W before
// exact Gauss-Jordan elimination. Never use a preview vertex as a frame.
export function inverseAlgebraicFrame(frame:readonly HomogeneousInput[],coefficients:readonly string[]){
  if(frame.length!==4)throw new Error('标架需要四个有限实点');
  const columns=frame.map(v=>v.map(scalar));
  const field=selectedField([...columns.flat(),...coefficients]);
  const normalized=columns.map(v=>{
    const w=field.read(v[3]);
    if(field.zero(w))throw new Error('标架需要四个有限实点');
    return v.map(x=>field.div(field.read(x),w));
  });
  const matrix=normalized.map((_,i)=>[...normalized.map(v=>v[i]),...normalized.map((_,j)=>i===j?[one]:[])]);
  for(let i=0;i<4;i++){
    const pivot=matrix.findIndex((row,j)=>j>=i&&!field.zero(row[i]));
    if(pivot<0)throw new Error('标架四点共面');
    [matrix[i],matrix[pivot]]=[matrix[pivot],matrix[i]];
    matrix[i]=matrix[i].map(c=>field.div(c,matrix[i][i]));
    for(let j=0;j<4;j++)if(j!==i)matrix[j]=matrix[j].map((c,k)=>add(c,field.mul(matrix[j][i],matrix[i][k]).map(negate)));
  }
  return {field,inverse:matrix.map(row=>row.slice(4))};
}
const worldCache=worldConversions();
export function algebraicWorld(e:Equation):Equation{
  return worldCache(e,liftTerms(e),()=>expandWorld(e));
}
function expandWorld(e:Equation,active?:number[]):Equation{
  if(!e.frame)throw new Error('标架需要四个有限实点');
  const {field,inverse}=inverseAlgebraicFrame(e.frame,e.terms.map(t=>t.coefficient));
  const matrix=active?[...active.map(i=>inverse[i]),[[],[],[],[one]]]:inverse;
  // Four geometric variables only. Multiplication in the actual selected
  // field works for either a single generator or independent radicals.
  const r=new Ring([...'xyzw']);
  const rows=matrix.map(row=>row.flatMap((c,i)=>field.zero(c)?[]:[{i,c}]));
  type Terms=Map<string,{powers:number[];value:Poly}>;
  function accumulate(out:Terms,powers:number[],p:Poly){
    const key=powers.join(),value=add(out.get(key)?.value??[],p);
    if(!value.length){out.delete(key);return;}
    if(value.some(oversizedCoefficient))throw new Error('换基系数位长超出预算');
    out.set(key,{powers,value});
    if(out.size>1200)throw new Error('换基项数超出预算');
  }
  const terms:Terms=new Map();
  for(const t of e.terms){
    let part:Terms=new Map();
    accumulate(part,[0,0,0,0],field.read(t.coefficient));
    for(const [axis,n] of t.powers.entries())for(let k=0;k<n;k++){
      const next:Terms=new Map();
      r.spend(1+part.size*rows[axis].length*field.dimension);
      for(const term of part.values())for(const {i,c} of rows[axis]){
        const powers=term.powers.slice();
        powers[i]++;
        accumulate(next,powers,field.mul(term.value,c));
      }
      part=next;
    }
    for(const {powers,value} of part.values())accumulate(terms,powers,value);
  }
  const equation:Equation={degree:e.degree,terms:[...terms.values()].filter(t=>!field.zero(t.value))
    .map(({powers,value})=>({powers,coefficient:field.encode(value)}))};
  if(!equation.terms.length)throw new Error('标架变换后方程恒零');
  return equation;
}

// A rational polynomial change of coordinates acts independently on
// each coefficient of the generator. Combine like terms before testing
// degree, and never discard a leading layer on a numerical estimate.
type ExpansionBudget={degree:number;terms:number;remaining:number;bound:bigint};
export function expandAlgebraic(r:Ring,field:SelectedField,input:readonly {powers:readonly number[];value:Poly}[],map:P[],budget?:ExpansionBudget){
  function mul(a:P,b:P){
    if(!budget)return r.mul(a,b);
    const work=a.size*b.size;
    if((budget.remaining-=work)<0)throw new Error('代数齐次化乘积超出预算');
    r.spend(work);
    const p=multiply(a,b,budget.degree);
    if(p.size>budget.terms)throw new Error('代数齐次化超出项数预算');
    return p;
  }
  const powers=map.map(p=>[r.scalar(),p]);
  const result=new Map<string,{powers:number[];value:Poly}>();
  for(const term of input){
    let monomial=r.scalar();
    for(const [i,k] of term.powers.entries())if(k){
      const list=powers[i];
      while(list.length<=k)list.push(mul(list.at(-1)!,list[1]));
      monomial=mul(monomial,list[k]);
    }
    for(const [key,{powers,value}] of monomial){
      const prev=result.get(key)?.value??[];
      const next=add(prev,scale(term.value,value));
      if(budget){
        if(!prev.length&&!result.has(key)&&result.size>=budget.terms)throw new Error('代数齐次化超出项数预算');
        if(next.some(([x,y])=>x>=budget.bound||x<=-budget.bound||y>=budget.bound))throw new Error('代数齐次化系数位长超出预算');
      }
      result.set(key,{powers,value:next});
    }
  }
  return [...result.values()].filter(t=>!field.zero(t.value));
}

function fromWeightChart(degree:number,affine:Equation['terms'],frame:readonly HomogeneousInput[]):Equation{
  const sourceChart={frame,affine},active=weightAxes(affine),local=liftAffine(degree,affine,active);
  const world=isAlgebraicEquation({...local,frame})?expandWorld({...local,frame},active):
    pullback(local,weightRows(frame,active),{left:400000,maxTerms:constructionLimits.maxTerms});
  if(world.degree!==degree||world.terms.length>constructionLimits.maxTerms)
    throw new Error('重心换基超出项数预算');
  return {...world,sourceChart};
}

function compactAlgebraic(r:Ring,field:SelectedField,terms:readonly {powers:number[];value:Poly}[],
    degree:number,padding:number,frame:readonly HomogeneousInput[],input:string,
    budget?:ExpansionBudget,limits?:Partial<PolynomialLimits>):Equation|undefined{
  if(!fitsLift(terms,degree,padding,Infinity,budget?.terms??1200))return;
  // Debit exactly the original powers table and its monomial products.
  // x,y,z each have one term, while h^k has C(k+3,3). A private Ring
  // also charges for checking each product and its result.
  const cost=(work:number,size:number)=>budget?work:work+size+2;
  let work=0;
  for(const j of [0,1,2]){
    const powers=terms.map(t=>t.powers[j]);
    work+=cost(1,1)*(Math.max(0,Math.max(...powers)-1)+powers.filter(Boolean).length);
  }
  for(let k=2;k<=padding;k++)work+=cost(4*layerSize(k-1),layerSize(k));
  for(const {powers} of terms){
    const k=degree-powers.reduce((a,b)=>a+b,0);
    if(k)work+=cost(layerSize(k),layerSize(k));
  }
  if(!Number.isSafeInteger(work)||budget&&work>budget.remaining)return;
  // Field encoding may itself exceed a limit. A failure on an affine
  // coefficient need not imply failure of the fully combined result.
  let affine:Equation['terms'];
  try{affine=terms.map(({powers,value})=>({powers,coefficient:field.encode(value)}));}
  catch{return;}
  for(let k=0;k<terms.length+5;k++)r.scalar();
  r.spend(work);
  if(budget)budget.remaining-=work;
  const combine=(prev:Poly|undefined,i:number,n:bigint)=>{
    const next=add(prev??[],scale(terms[i].value,[n,1n]));
    if(budget&&next.some(([x,y])=>x>=budget.bound||x<=-budget.bound||y>=budget.bound))
      throw new Error('代数齐次化系数位长超出预算');
    return next;
  };
  const size=measureLift<Poly>(terms,degree,padding,combine,p=>{
    if(field.zero(p))return false;
    field.encode(p);
    return true;
  });
  function expand(){
    const rows=new Map<string,{powers:number[];value:Poly}>();
    visitLift(terms,degree,(powers,i,n)=>{
      const key=powers.join();
      rows.set(key,{powers,value:combine(rows.get(key)?.value,i,n)});
    });
    return [...rows.values()].filter(t=>!field.zero(t.value))
      .map(({powers,value})=>({powers,coefficient:field.encode(value)}));
  }
  let ordered:Equation['terms']|undefined;
  const e:Equation={degree,frame,get terms(){return ordered??=materializedLift(e,expand());}};
  rememberAlgebraicLift(e,affine,size,{input,limits:limits&&{...limits}});
  return e;
}

function parseAlgebraic(source:string,input:string,frame?:readonly HomogeneousInput[],limits?:Partial<PolynomialLimits>):Equation{
  const field=selectedField([source],limits);
  const r=new Ring([...'xyzw']);
  let terms=field.parse(source,r.names,limits);
  const degreeOf=(t:typeof terms[number])=>t.powers.reduce((a,b)=>a+b,0);
  let degree=Math.max(0,...terms.map(degreeOf));
  if(terms.some(t=>degreeOf(t)!==degree)){
    if(!frame){
      // At w=1, first merge equal affine powers, then restore w sparsely.
      const affine=new Map<string,typeof terms[number]>();
      for(const t of terms){
        const powers=[...t.powers.slice(0,3),0],key=powers.join();
        affine.set(key,{powers,value:add(affine.get(key)?.value??[],t.value)});
      }
      terms=[...affine.values()].filter(t=>!field.zero(t.value));
      degree=Math.max(0,...terms.map(degreeOf));
      for(const t of terms)t.powers[3]=degree-degreeOf(t);
    }else{
      // High sparse inputs opt into expansion with a separate shared
      // work meter. Keep the default Ring limit for elimination callers.
      const budget=limits?{degree,terms:limits.maxTerms??constructionLimits.maxTerms,
        remaining:limits.maxProducts??constructionLimits.maxProducts,
        bound:1n<<BigInt(Math.min(8192,limits.maxCoefficientBits??8192))}:undefined;
      const variables=r.names.map((_,i)=>r.variable(i));
      const sum=variables.slice(0,3).reduce((p,q)=>r.sum(p,q));
      const order=sparseOrder(terms);
      if(order)terms=terms.map(t=>({...t,powers:order.map(i=>t.powers[i])}));
      terms=expandAlgebraic(r,field,terms,[...variables.slice(0,3),r.sub(r.scalar(),sum)],budget);
      degree=Math.max(0,...terms.map(degreeOf));
      if(!degree)throw new Error('方程须为非恒定多项式');
      const padding=degree-Math.min(...terms.map(degreeOf));
      if(order||(padding+1)*(padding+2)*(padding+3)>6*constructionLimits.maxTerms)
        return fromWeightChart(degree,terms.map(({powers,value})=>({
          powers:order?restoreOrder(powers,order):powers,coefficient:field.encode(value),
        })),frame);
      const h=r.sum(sum,variables[3]);
      const compact=compactAlgebraic(r,field,terms,degree,padding,frame,input,budget,limits);
      if(compact)return compact;
      terms=expandAlgebraic(r,field,terms.map(t=>({...t,powers:[...t.powers,degree-degreeOf(t)]})),[...variables,h],budget);
    }
  }
  if(!degree)throw new Error('方程须为非恒定多项式');
  return {degree,frame,terms:terms.map(({powers,value})=>({powers,coefficient:field.encode(value)}))};
}

export function equationSource(input:string,frame?:readonly HomogeneousInput[]){
  // Protect exact scalar encodings from the coordinate alias parser and
  // implicit multiplication. Algebraic atoms are restored before parsing.
  const atoms:string[]=[];
  if(input.includes('#')||input.length>mathLimits.expanded)throw new Error('方程含不支持的字符或超过长度限制');
  input=input.replace(atom,s=>{atoms.push(s);return '('+(atoms.length-1)+'#)';});
  // Retain the legacy barycentric aliases only in a tetrahedral frame.
  if(frame){
    if(/[xyzwXYZW]/.test(input)&&/[abcdλ]|l_?[1-4]/.test(input))throw new Error('同一方程请统一使用 x,y,z,w 或 a,b,c,d');
    input=input.replace(/(?:λ|l)_?([1-4])/g,(_,i)=>'abcd'[Number(i)-1])
      .replace(/[abcd]/g,c=>'xyzw'['abcd'.indexOf(c)]);
  }
  const parts=input.replace(/[XYZW]/g,c=>c.toLowerCase()).split('=');
  if(parts.length>2||parts.some(p=>!p.trim()))throw new Error('每个隐式方程只能有一个等号且两边不能为空');
  const source=parts.length===1?parts[0]:'('+parts[0]+')-('+parts[1]+')';
  const expanded=source.replace(/([0-9a-zA-Z)])(?=[a-zA-Z(])/g,'$1*');
  return {source:expanded.replace(/\((\d+)#\)/g,(_,n)=>atoms[Number(n)]),algebraic:!!atoms.length};
}
export function parseEquation(input:string,frame?:readonly HomogeneousInput[],limits?:Partial<PolynomialLimits>):Equation{
  const {source,algebraic}=equationSource(input,frame);
  if(algebraic)return parseAlgebraic(source,input,frame,limits);
  const terms=limits?parseBudgetedTerms(source,[...'xyzw'],limits):parseTerms(source,[...'xyzw']);
  const result=homogenize(terms,frame?'tetrahedron':'world',
    frame?(degree,affine)=>fromWeightChart(degree,affine,frame):undefined);
  return 'sourceChart' in result?result:Object.assign(result,{frame});
}
function apply(m:Q[][],p:Poly[]){
  return m.map(row=>row.reduce<Poly>((s,x,i)=>add(s,scale(p[i],x)),[]));
}
// Existing conic and differential chart builders use this as a probe
// for Q-coefficients. Only exact intersection callers opt in to lifting
// a raw plane or a raw quadric to its extension field.
export function equationOf(v:GeometryValue):Equation;
export function equationOf(v:GeometryValue,algebraic:true):Equation;
export function equationOf(v:GeometryValue,algebraic=false):Equation{
  if(v.equations?.length===1)return v.equations[0];
  const weighted=v.isogonalSurface??v.quartic;
  if(weighted){
    const terms=weighted.terms.map(({powers,coefficient:c})=>({powers,coefficient:scalar(c)}));
    return {frame:weighted.frame,degree:terms[0].powers.reduce((a,b)=>a+b,0),terms};
  }
  if(v.kind!=='plane'&&v.kind!=='sphere'&&v.kind!=='quadric')throw new Error('此作法需要隐式曲面, 平面, 球或二次曲面');
  const linear=v.kind==='plane';
  const terms=(linear?v.coordinates!:v.coefficients!).map((x,i)=>{
    const powers=[0,0,0,0];
    if(i<4)powers[i]=linear?1:2;
    else for(const j of [[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]][i-4])powers[j]++;
    return {coefficient:algebraic===true?scalar(x):encode(rationalScalar(x)),powers};
  }).filter(t=>t.coefficient!=='0');
  return {degree:linear?1:2,terms};
}
// Only compare coefficients in the same basis. Different bases do not
// establish independence and a common component may still be present.
export function proportional(a:Equation,b:Equation){
  if(a.degree!==b.degree||a.terms.length!==b.terms.length||JSON.stringify(a.frame)!==JSON.stringify(b.frame))return false;
  const terms=new Map(b.terms.map(t=>[t.powers.join(),coefficient(t.coefficient)]));
  const first=terms.get(a.terms[0].powers.join());
  if(!first)return false;
  const ratio=divide(first,coefficient(a.terms[0].coefficient));
  return a.terms.every(t=>{
    const other=terms.get(t.powers.join());
    return other&&compare(other,times(coefficient(t.coefficient),ratio))===0n;
  });
}
export function field(e:Equation){
  if(isAlgebraicEquation(e))e=previewEquation(e);
  const m=e.frame?inverseFrame(e.frame).map(row=>row.map(x=>numeric(encode(x)))):null;
  const terms=e.terms.map(t=>({c:numeric(t.coefficient),p:t.powers}));
  return (x:number,y:number,z:number)=>{
    const a=m?m.map(r=>r[0]*x+r[1]*y+r[2]*z+r[3]):[x,y,z,1];
    let value=0;
    for(const t of terms){
      let v=t.c;
      for(let j=0;j<4;j++)if(t.p[j])v*=a[j]**t.p[j];
      value+=v;
    }
    return value;
  };
}
export function path(a:GeometryValue):Poly[]{
  if(a.kind==='line'||a.kind==='segment'){
    let [p,q]=a.points.map(normalized);
    if(!p[3][0]&&q[3][0])[p,q]=[q,p];
    return p.map((x,i)=>trim([x,q[3][0]?difference(q[i],x):q[i]]));
  }
  const map=a.parameterMap;
  if(!map||map.variables.length!==1)throw new Error('此作法需要一条多项式参数曲线');
  const polys=map.polynomials.map(poly=>{
    const p=Array<Q>(Math.max(0,...poly.map(t=>t.powers[0]+1))).fill(zero);
    for(const t of poly)p[t.powers[0]]=coefficient(t.coefficient);
    return trim(p);
  });
  if(!map.homogeneous)polys.push([one]);
  return map.frame?apply(frameMatrix(map.frame),polys):polys;
}
// Restrict a sparse homogeneous form without allocating a table indexed by
// its degree. Share the powers across all terms and both coefficient domains.
function pathPowers(e:Equation,world:Poly[]){
  const local=e.frame?apply(inverseFrame(e.frame),world):world;
  let work=8_000_000;
  function mul(a:Poly,b:Poly){
    if(!a.length||!b.length)return [];
    if(a.length+b.length-2>mathLimits.extendedIsolatedDegreeLimit||(work-=a.length*b.length)<0)
      throw new Error('限制多项式次数或计算量超出预算');
    const result=extensionProduct(a,b);
    if(result.some(v=>v.some(n=>n>=pathBound||n<=-pathBound)))throw new Error('限制多项式系数超出预算');
    return result;
  }
  const get=local.map(p=>{
    const cache=new Map<number,Poly>([[0,[one]],[1,p]]);
    function power(k:number):Poly{
      const known=cache.get(k);
      if(known)return known;
      if(!Number.isSafeInteger(k)||k<0)throw new Error('多项式幂次无效');
      const half=power(Math.floor(k/2)),square=mul(half,half);
      const value=k%2?mul(square,p):square;
      if(cache.size<512)cache.set(k,value);
      return value;
    }
    return power;
  });
  return (powers:readonly number[],initial:Poly)=>{
    if(powers.some((k,i)=>k&&!local[i].length))return [];
    let term=initial;
    powers.forEach((k,i)=>{if(k)term=mul(term,get[i](k));});
    return term;
  };
}
const pathBound=1n<<8192n;

// In a normalized frame h is exactly the world W row. Restrict in
// x,y,z,h before lifting, but retain the unreduced world path for base
// points, ideal points and multiplicity at the parameter pole.
function restrictionChart(e:Equation){
  const affine=liftTerms(e);
  if(!affine||!e.frame)return;
  const rows=weightRows(e.frame);
  return {form:liftAffine(e.degree,affine,[0,1,2]),local:(world:Poly[])=>apply(rows,world)};
}
export function substitute(e:Equation,world:Poly[]){
  const chart=restrictionChart(e);
  if(chart)return substitute(chart.form,chart.local(world));
  const restrict=pathPowers(e,world);
  let f:Poly=[];
  for(const t of e.terms){
    f=add(f,restrict(t.powers,[coefficient(t.coefficient)]));
  }
  return f;
}
function position(coords:Q[]):[number,number,number]|undefined{
  if(!coords[3][0])return;
  try{
    const v=coords.slice(0,3).map(x=>numeric(encode(divide(x,coords[3]))));
    if(v.every(x=>Math.abs(x)<1e8))return v as [number,number,number];
  }catch{ /* an unrenderable coordinate does not invalidate a section root */ }
}
function coordinates(v:Q[]){return v.map(encode) as unknown as HomogeneousInput;}

// One square-free factor per multiplicity. Strip certified rational roots;
// if a real quadratic remains, reduce the path modulo that polynomial
// and lift both roots into the quadratic tower, in increasing order.
function liftQuadratic(section:Section,map:Poly[]){
  for(const factor of section.factors){
    if(factor.nonReal)continue;
    const candidates=section.roots.filter(r=>r.multiplicity===factor.multiplicity&&r.interval[0]!=='∞');
    const remaining=candidates.filter(r=>!r.coordinates);
    if(remaining.length!==2)continue;
    let poly=factor.coefficients.map(coefficient);
    for(const r of candidates){
      if(r.coordinates)poly=quotient(poly,[negate(coefficient(r.interval[0])),one]);
    }
    if(poly.length!==3)continue;
    // (t-center)^2 = square, including non-monic and negative leading terms.
    const [c,b,a]=poly,center=divide(negate(b),times([2n,1n],a));
    const square=difference(times(center,center),divide(c,a));
    if(square[0]<=0n)continue;
    const reduced=map.map(p=>divRem(p,poly).r);
    remaining.forEach((r,i)=>{
      const vector=reduced.map(([u=zero,v=zero])=>{
        const value=encode(plus(u,times(center,v)));
        return v[0]?value+'+('+encode(i?v:negate(v))+')*sqrt('+encode(square)+')':value;
      });
      if(vector.every(x=>x.length<=mathLimits.scalar))r.coordinates=vector as unknown as HomogeneousInput;
    });
  }
}
export function restrict(a:GeometryValue,b:GeometryValue){
  return restrictPath(path(a),equationOf(b,true),a.kind!=='curve'||a.isogonalCurve?.degree===1?1:a.cubic?3:0,a.extent);
}

export function restrictPath(map:Poly[],e:Equation,degree:0|1|3,extent?:GeometryValue['extent']){
  if(hasAlgebraicFrame(e))e=algebraicWorld(e);
  if(isAlgebraicEquation(e))return algebraicRestriction(map,e,degree,extent);
  return rationalRestriction(map,e,degree,extent,substitute(e,map));
}
function rationalRestriction(map:Poly[],e:Equation,degree:0|1|3,extent:GeometryValue['extent'],f:Poly){
  const sectionDisplay:(DisplayVector3|null)[]=[],line=degree===1;
  const contained=!f.length;
  // The intrinsic domain of a rational normal cubic is P¹, with no base
  // points. Its parameter pole may be a finite world point (the fifth input).
  if(degree&&!contained&&!Number.isSafeInteger(degree*e.degree))throw new Error('无穷远交重数超出安全整数范围');
  const infinityMultiplicity=degree&&!contained?degree*e.degree-(f.length-1):0;
  const before=f.length;
  if(!line&&!contained){
    const base=map.reduce(common);
    if(base.length>1){
      // Saturate by the base locus. Never fill a hole by cancellation.
      let g=common(f,base);
      while(g.length>1){f=quotient(f,g);g=common(f,base);}
    }
  }
  const {factors,roots}=decompose(f);
  const idealAt=rootTest(common(f,map[3]));
  const output:RootCertificate[]=roots.map(({interval,multiplicity})=>{
    const [lo,hi]=interval,exact=compare(lo,hi)===0n,ideal=idealAt(interval);
    const inside=extent!=='segment'&&extent!=='ray'||compare(lo,zero)>=0n&&(extent!=='segment'||compare(hi,one)<=0n);
    const t=midpoint(lo,hi),p=map.map(poly=>valueAt(poly,t));
    sectionDisplay.push(ideal?null:position(p)??null);
    return {interval:[encode(lo),encode(hi)],multiplicity,ideal,admissible:inside,coordinates:exact?coordinates(p):undefined};
  });
  if(infinityMultiplicity){
    const v=map.map(p=>p[degree]??zero);
    sectionDisplay.push(position(v)??null);
    output.push({interval:['∞','∞'],multiplicity:infinityMultiplicity,ideal:!v[3][0],admissible:extent!=='segment'&&extent!=='ray',coordinates:coordinates(v)});
  }
  const section:Section={
    ...(factors.some(f=>f.nonReal)?{complexMap:map.map(p=>p.map(encode)),realPathOnly:extent==='segment'||extent==='ray'}:{}),
    domain:line?'line':'parameter',coefficients:f.map(encode),contained,infinityMultiplicity,excludedBaseDegree:before-f.length,factors,roots:output};
  liftQuadratic(section,map);
  const remaining=output.filter(r=>!r.coordinates&&r.interval[0]!==r.interval[1]);
  if(remaining.length){
    const lift=isolatedCoordinates(factors,map);
    for(const r of remaining)r.coordinates=lift(r.multiplicity,...r.interval) as HomogeneousInput|undefined;
  }
  return {section,sectionDisplay};
}

// Univariate arithmetic in the chosen real embedding. Leading coefficients
// that vanish only at this embedding still lower the degree of the section.
export function extensionPolynomials(field:SelectedField){
  const trim=(p:Poly[])=>{
    while(p.length&&field.zero(p.at(-1)!))p.pop();
    return p;
  };
  function div(a:Poly[],b:Poly[]){
    if(!b.length)throw new Error('代数系数多项式除零');
    const q=Array.from({length:Math.max(0,a.length-b.length+1)},():Poly=>[]);
    const r=a.slice();
    while(r.length>=b.length){
      const i=r.length-b.length;
      const c=q[i]=field.div(r.at(-1)!,b.at(-1)!);
      for(let j=0;j<b.length;j++)r[i+j]=add(r[i+j],field.mul(c,b[j]).map(negate));
      trim(r);
    }
    return {q,r};
  }
  function gcd(a:Poly[],b:Poly[]){
    while(b.length)[a,b]=[b,div(a,b).r];
    return a.map(x=>field.div(x,a.at(-1)!));
  }
  function quotient(a:Poly[],b:Poly[]){
    const {q,r}=div(a,b);
    if(r.length)throw new Error('代数多项式整除校验失败');
    return q;
  }
  return {trim,div,gcd,quotient};
}

export function extensionSubstitute(field:SelectedField,e:Equation,world:Poly[]){
  const restrict=pathPowers(e,world);
  const result:Poly[]=[];
  for(const term of e.terms){
    const m=restrict(term.powers,[one]);
    const c=field.read(term.coefficient);
    while(result.length<m.length)result.push([]);
    m.forEach((q,i)=>result[i]=add(result[i],scale(c,q)));
  }
  return extensionPolynomials(field).trim(result);
}

function transpose(f:Poly[]){
  return Array.from({length:Math.max(...f.map(p=>p.length))},(_,i)=>trim(f.map(p=>p[i]??zero)));
}
function algebraicRestriction(map:Poly[],e:Equation,degree:0|1|3,extent?:GeometryValue['extent'],requirePrimitive=false){
  const chart=restrictionChart(e),form=chart?.form??e;
  const sources=form.terms.map(t=>t.coefficient);
  const field=requirePrimitive||e.degree===1?new CoefficientField(sources):selectedField(sources);
  const {gcd,quotient}=extensionPolynomials(field);
  const evaluate=(world:Poly[])=>extensionSubstitute(field,form,chart?.local(world)??world);
  const original=evaluate(map);
  // A path can annihilate every irrational coefficient exactly. Applying
  // the extension norm then only raises the same rational factor to a
  // power, which would also inflate the elimination work unnecessarily.
  if(original.length>3&&original.every(q=>q.length<=1))
    return rationalRestriction(map,e,degree,extent,original.map(q=>q[0]??zero));
  const coefficients=(f:Poly[])=>f.map(q=>field.encode(q));
  const sectionDisplay:(DisplayVector3|null)[]=[];
  if(degree&&original.length&&!Number.isSafeInteger(degree*e.degree))throw new Error('无穷远交重数超出安全整数范围');
  const section:Section={domain:degree===1?'line':'parameter',coefficients:coefficients(original),contained:!original.length,
    ...(extent==='segment'||extent==='ray'?{realPathOnly:true}:{}),
    infinityMultiplicity:original.length&&degree?degree*e.degree-(original.length-1):0,excludedBaseDegree:0,roots:[],factors:[]};
  if(!original.length)return {section,sectionDisplay};
  let f=original;
  if(degree!==1){
    const base=map.reduce(common).map(x=>trim([x]));
    for(let g=gcd(f,base);g.length>1;g=gcd(f,base))f=quotient(f,g);
    section.excludedBaseDegree=original.length-f.length;
    section.coefficients=coefficients(f);
  }
  if(f.length===2||f.length===3){
    const ts=selectedRestriction(field,f,original,map,section,extent);
    for(const [i,t] of ts.entries())sectionDisplay.push(section.roots[i].ideal?null:position(map.map(p=>valueAt(p,t)))??null);
  }else if(f.length>3){
    if(field instanceof RadicalField)return algebraicRestriction(map,e,degree,extent,true);
    const derivative=f.slice(1).map((p,i)=>scale(p,[BigInt(i+1),1n]));
    let repeated=gcd(f,derivative),distinct=quotient(f,repeated);
    const polynomial=selectedNorm(field,distinct),spend=normMeter();
    const {roots,factors}=decompose(polynomial);
    const lift=isolatedCoordinates(factors,map);
    const idealAt=rootTest(common(polynomial,map[3]));
    const layers:{rows:Poly[];factor:Section['factors'][number]}[]=[];
    for(let multiplicity=1;distinct.length>1;multiplicity++){
      const next=gcd(distinct,repeated),part=quotient(distinct,next);
      if(part.length>1){
        const factor={coefficients:coefficients(part),multiplicity,nonReal:part.length-1};
        section.factors.push(factor);
        layers.push({rows:transpose(part),factor});
      }
      distinct=next;repeated=quotient(repeated,next);
    }
    const rows=transpose(original);
    for(const {interval} of roots){
      if(!certifyAlgebraic(field,rows,polynomial,interval,spend))continue;
      const layer=layers.length===1?layers[0]:
        layers.find(l=>certifyAlgebraic(field,l.rows,polynomial,interval,spend));
      if(!layer||--layer.factor.nonReal<0)throw new Error('原方程重数核验失败');
      const [lo,hi]=interval,t=midpoint(lo,hi),p=map.map(poly=>valueAt(poly,t));
      const ideal=idealAt(interval),admissible=extent!=='segment'&&extent!=='ray'||compare(lo,zero)>=0n&&(extent!=='segment'||compare(hi,one)<=0n);
      const exact=compare(lo,hi)===0n?coordinates(p):lift(1,encode(lo),encode(hi)) as HomogeneousInput|undefined;
      if(!exact)throw new Error('实根坐标超过精确编码预算');
      sectionDisplay.push(ideal?null:position(p)??null);
      section.roots.push({interval:[encode(lo),encode(hi)],multiplicity:layer.factor.multiplicity,ideal,admissible,coordinates:exact});
    }
  }
  if(section.infinityMultiplicity){
    const v=map.map(p=>p[degree]??zero);
    if(!v.some(q=>q[0])||evaluate(v.map(x=>[x])).length)throw new Error('无穷远参数回代失败');
    sectionDisplay.push(position(v)??null);
    section.roots.push({interval:['∞','∞'],multiplicity:section.infinityMultiplicity,ideal:!v[3][0],
      admissible:extent!=='segment'&&extent!=='ray',coordinates:coordinates(v)});
  }
  return {section,sectionDisplay};
}

export function algebraicSurfaceSection(map:NonNullable<GeometryValue['parameterMap']>,e:Equation):ConstructionResult{
  try{
    if(hasAlgebraicFrame(e))e=algebraicWorld(e);
    if(map.variables.length!==2)throw new Error('求交需要双参数曲面');
    const field=new CoefficientField(e.terms.map(t=>t.coefficient));
    const r=new Ring(['u','v']);
    const polys=map.polynomials.map(terms=>{
      const p:P=new Map();
      for(const t of terms)r.append(p,[...t.powers],coefficient(t.coefficient));
      return p;
    });
    if(!map.homogeneous)polys.push(r.scalar());
    const apply=(matrix:Q[][],input:P[])=>matrix.map(row=>row.reduce((p,q,i)=>r.sum(p,r.scale(input[i],q)),new Map() as P));
    const world=map.frame?apply(frameMatrix(map.frame),polys):polys;
    const local=e.frame?apply(inverseFrame(e.frame),world):world;
    const terms=expandAlgebraic(r,field,e.terms.map(t=>({powers:t.powers,value:field.read(t.coefficient)})),local);
    if(terms.some(t=>t.powers[0]+t.powers[1]>36))throw new Error('参数域次数超过 36');
    const encodeTerms=(display:boolean)=>terms.map(({powers:[u,v],value}):ParameterTerm=>({
      powers:[u,v],coefficient:display?field.display(value):field.encode(value)
    }));
    // Keep all four unreduced world coordinates. Without a real-locus
    // proof over the coefficient extension never assert isolation or fill
    // a common zero of the four map coordinates.
    const section:SurfaceSection={
      world:world.map(p=>[...p.values()].map(({powers:[u,v],value})=>({powers:[u,v],coefficient:encode(value)}))),
      polynomial:encodeTerms(false),realPlotRanges:map.realPlotRanges,contained:!terms.length,
      realParameters:terms.length===1&&terms[0].powers.every(k=>!k)?'empty':'unknown'
    };
    const value:GeometryValue={kind:'curve',points:[],surfaceSection:section};
    const hidden=(displayReason:string):ConstructionResult=>({status:'valid',value,display:null,displayReason});
    if(section.contained)return hidden('整个有定义的参数像都满足方程');
    if(section.realParameters==='empty')return hidden('参数域方程为非零常数, 无解');
    if(!world[3].size)return hidden('映射没有有限像点');
    try{
      const sampledMap=sectionPreview({...section,polynomial:encodeTerms(true)});
      return {status:'valid',value,display:[],sampledMap};
    }catch(error){return hidden(error instanceof Error?error.message:String(error));}
  }catch(error){return {status:'unsupported',reason:error instanceof Error?error.message:String(error)};}
}
