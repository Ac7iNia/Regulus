import {mathLimits} from '@projective3d/contracts';
import type {SymbolicTerm} from '@projective3d/contracts';
import type {StudyRequest} from '@projective3d/library';
import {coefficient,divide,encode,formalChain,formalExpression,plus,printFormalChain,times,zero,type Rational as Q} from '@projective3d/library';
import {familyRelations,tetraMetric,type Family,type MetricInput} from './metric.ts';
import {reduceMetric} from './reduction.ts';

const one:Q=[1n,1n];
const negative:Q=[-1n,1n];
const pairs=['12','13','14','23','24','34'];
const gramKeys=['11','22','33','12','13','23'];
const letters=['AB','AC','AD','BC','BD','CD'];
const make=(id:string,dimension:number)=>({tree:{op:'symbol' as const,id},dimension});

// Retain the unreduced tree for the numerical instance. In particular,
// two lengths can agree at one instance without agreeing in its family.
export function metricFormula(source:string,family:Family){
  const input=source.replace(/_\{(\w+)\}/g,'_$1').replaceAll('²','^2').replaceAll('³','^3')
    .replaceAll('−','-').replace(/[·×]/g,'*')
    .replace(/\bS_([ABCD1-4])\s*\^\s*2\b/g,'area_$1').replace(/\bV\s*\^\s*2\b/g,'volumeSquare');
  return formalExpression(input,name=>{
    if((name==='k'||name==='k_op')&&family==='isodynamic')return make('k',2);
    if(name==='volumeSquare')return make(name,6);
    if(/^area_[ABCD1-4]$/.test(name))return make('area_'+'ABCD'['ABCD1234'.indexOf(name.at(-1)!)%4],4);
    if(name.startsWith('g_')&&gramKeys.includes(name.slice(2)))return make(name,2);
    const pair=/^[aq]_?(\d\d)$/.exec(name);
    if(pair&&pairs.includes(pair[1]))return make(name[0]+'_'+pair[1],name[0]==='q'?2:1);
    const j=letters.indexOf([...name].sort().join(''));
    if(j>=0)return make('a_'+pairs[j],1);
    throw new Error('未知度量符号 '+name);
  });
}

type Element=Map<number,Q>;
const term=(mask:number,c:Q):Element=>new Map(c[0]?[[mask,c]]:[]);
function integerRoot(n:bigint){
  if(n<0n)return;
  let k=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  while(k*k>n)k=(k+n/k)/2n;
  return k*k===n?k:undefined;
}

// Positive roots of rational edge squares generate a multiquadratic
// field. Build an independent basis in Q*/Q*² by testing all prior
// subset products (at most 64). Then distinct masks are Q-independent.
function radicals(){
  const squares:Q[]=[one];
  let fuel=250000;
  const root=(q:Q)=>{
    if(q[0]<=0n)throw new Error('实四面体需要正棱长');
    for(const [i,s] of squares.entries()){
      const [a,b]=divide(q,s),x=integerRoot(a),y=integerRoot(b);
      if(x&&y)return term(i,[x,y]);
    }
    const k=squares.length;
    if(k>=64)throw new Error('实例根式过多');
    squares.push(...squares.map(v=>times(v,q)));
    return term(k,one);
  };
  function addTo(result:Element,i:number,q:Q){
    if(--fuel<0)throw new Error('实例根式运算超出预算');
    const c=plus(result.get(i)??zero,q);
    if(c.some(v=>v.toString(2).length>4096))throw new Error('实例系数过大');
    if(c[0])result.set(i,c);else result.delete(i);
  }
  function product(a:Element,b:Element){
    const out:Element=new Map();
    for(const [i,x] of a)for(const [j,y] of b)addTo(out,i^j,times(times(x,y),squares[i&j]));
    return out;
  }
  function inverse(a:Element):Element{
    if(!a.size)throw new Error('当前实例的原式无定义, 分母或非正次幂的底数为零');
    const mask=Math.max(...a.keys());
    if(!mask)return term(0,divide(one,a.get(0)!));
    const bit=1<<(31-Math.clz32(mask));
    const conjugate=new Map([...a].map(([i,x])=>[i,i&bit?times(negative,x):x]));
    const norm=product(a,conjugate);
    return product(conjugate,inverse(norm));
  }
  function evaluate(t:SymbolicTerm,values:Map<string,Element>):Element{
    if(t.op==='number')return term(0,coefficient(t.value.exact!));
    if(t.op==='symbol'){
      const v=values.get(t.id);
      if(!v)throw new Error('缺少实例度量 '+t.id);
      return v;
    }
    if(t.op==='binary'){
      const {first,terms}=formalChain(t);
      let a=evaluate(first,values);
      for(const part of terms){
        const b=evaluate(part.b,values);
        if(part.operator==='*')a=product(a,b);
        else if(part.operator==='/')a=product(a,inverse(b));
        else{
          a=new Map(a);
          for(const [i,q] of b)addTo(a,i,part.operator==='-'?times(negative,q):q);
        }
      }
      return a;
    }
    const a=evaluate(t.a,values);
    if(t.op==='power'){
      if(t.exponent===0&&!a.size)throw new Error('当前实例的原式无定义, 出现零的零次幂');
      const base=t.exponent<0?inverse(a):a;
      let result=term(0,one);
      for(let i=0;i<Math.abs(t.exponent);i++)result=product(result,base);
      return result;
    }
    return t.operator==='-'?product(term(0,negative),a):a;
  }
  const print=(a:Element)=>[...a].sort(([i],[j])=>i-j).map(([i,q],j)=>{
    const c=encode(q[0]<0n?times(q,negative):q);
    return (q[0]<0n?'-':j?'+':'')+(i?(c==='1'?'':c+'*')+'sqrt('+encode(squares[i])+')':c);
  }).join('')||'0';
  return {root,product,evaluate,print};
}

function specialize(model:ReturnType<typeof tetraMetric>,tree:SymbolicTerm){
  const field=radicals(),values=new Map<string,Element>();
  for(const [i,pair] of pairs.entries()){
    const q=coefficient(model.edges[i]);
    values.set('a_'+pair,field.root(q));
    values.set('q_'+pair,term(0,q));
    values.set('g_'+gramKeys[i],term(0,coefficient(model.gram[i])));
  }
  model.areaSquares.forEach((s,i)=>values.set('area_'+'ABCD'[i],term(0,coefficient(s))));
  values.set('volumeSquare',term(0,coefficient(model.volumeSquare)));
  if(model.kSquare)values.set('k',field.product(values.get('a_12')!,values.get('a_34')!));
  return field.print(field.evaluate(tree,values));
}

// Re-express the left side before family reduction. The right side is
// checked as an ordinary, editable claim by the research solver.
function propositionText(tree:SymbolicTerm):string{
  const q=(i:number)=>'a_'+pairs[i]+'^2';
  const dot=(i:number,j:number,k:number)=>'(('+q(i)+'+'+q(j)+'-'+q(k)+')/2)';
  const u=dot(0,1,3),v=dot(0,2,4),w=dot(1,2,5);
  function print(t:SymbolicTerm):string{
    if(t.op==='number')return '('+t.value.exact+')';
    if(t.op==='power')return '('+print(t.a)+')^'+t.exponent;
    if(t.op==='unary')return t.operator+'('+print(t.a)+')';
    if(t.op==='binary')return printFormalChain(t,print);
    const id=t.id;
    if(id==='volumeSquare')return '(('+[q(0),q(1),q(2)].join('*')+'+2*'+[u,v,w].join('*')+
      '-'+q(0)+'*'+w+'^2-'+q(1)+'*'+v+'^2-'+q(2)+'*'+u+'^2)/36)';
    if(id.startsWith('area_')){
      const [i,j,k]=[[3,4,5],[1,2,5],[0,2,4],[0,1,3]]['ABCD'.indexOf(id.at(-1)!)];
      return '(('+q(i)+'*'+q(j)+'-'+dot(i,j,k)+'^2)/4)';
    }
    if(id.startsWith('g_'))return [q(0),q(1),q(2),u,v,w][gramKeys.indexOf(id.slice(2))];
    return id.startsWith('q_')?q(pairs.indexOf(id.slice(2))):id;
  }
  return print(tree);
}
type MetricClaims={formal?:StudyRequest;example?:StudyRequest;transferError?:string};
function claims(family:Family,tree:SymbolicTerm,result:ReturnType<typeof reduceMetric>,model?:ReturnType<typeof tetraMetric>):MetricClaims{
  const lhs=propositionText(tree),target=lhs+'='+result.text;
  const names=pairs.map(pair=>'a_'+pair);
  if(family==='isodynamic')names.push('k');
  const variables=names.join(',');
  const assumptions=family==='general'?[]:familyRelations(family).source.split('\n');
  const guards=result.conditions.map(s=>s.replaceAll('≠','!='));
  const rows=[...new Set([...assumptions,...guards])];
  if(lhs.length>mathLimits.researchTarget||result.text.length>mathLimits.researchTarget||
    target.length>mathLimits.researchTarget||rows.length>16||rows.some(s=>s.length>mathLimits.researchTarget))
    return {transferError:'命题超出研究输入长度, 请分段化简'};
  const formal:StudyRequest={mode:'verify',source:rows.join('\n'),target,variables};
  if(!model)return {formal};
  // Exact positive roots specify just the current Euclidean instance.
  // No squared equation alone selects the correct sign of a length.
  const squares=[...model.edges];
  if(family==='isodynamic')squares.push(model.kSquare!);
  const source=names.flatMap((name,i)=>[name+'^2='+squares[i],name+'>0']).join('\n');
  return {formal,example:{mode:'verify',domain:'real',source,target,variables}};
}

export function studyMetric(family:Family,source:string,values:readonly string[],mode:MetricInput){
  const result=reduceMetric(family,source);
  const {tree,dimension}=metricFormula(source,family);
  if(dimension!==result.dimension)throw new Error('度量量纲校验失败');
  let instance:string|undefined,instanceError:string|undefined,model:ReturnType<typeof tetraMetric>|undefined;
  try{
    model=tetraMetric(values,mode,family);
    instance=specialize(model,tree);
  }catch(e){instanceError=(e as Error).message;}
  return {...result,instance,instanceError,...claims(family,tree,result,model)};
}
