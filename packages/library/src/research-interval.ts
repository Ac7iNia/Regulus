import {Ring,univariate} from './ideal.ts';
import {coefficient,fraction,plus,times,type Rational as Q,type Polynomial as P} from './polynomial.ts';
import {common,compare,difference,encode,midpoint,one,product,quotient,rootTest,signChartCuts,valueAt,zero,
  type Interval,type Poly} from './roots.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {relationText,signText,type Evidence} from './research-proof.ts';

export function squareFree(p:Poly){
  if(p.length<=1)return [one];
  const derivative=p.slice(1).map((c,i)=>times(c,[BigInt(i+1),1n]));
  return quotient(p,common(p,derivative));
}

// Alternate open intervals and their boundary points. Adjacent cells
// merge only through a boundary point that satisfies the same predicate.
export function intervalUnion(names:string[],valid:boolean[]){
  const parts:{first:number;last:number;text:string}[]=[],used=new Set<number>();
  function boundary(i:number){
    if(i<0)return '-∞';
    if(i>=names.length)return '+∞';
    if(names[i].startsWith('α'))used.add(i);
    return names[i];
  }
  for(let i=0;i<valid.length;i++)if(valid[i]){
    const first=i;
    while(valid[i+1])i++;
    const lo=boundary(Math.floor((first-1)/2)),hi=boundary(Math.floor(i/2));
    const text=first===i&&i%2?'{'+lo+'}':(first%2?'[':'(')+lo+', '+hi+(i%2?']':')');
    parts.push({first,last:i,text});
  }
  return {text:parts.map(p=>p.text).join(' ∪ ')||'∅',used,parts};
}

// Isolate the union of all roots once. Thus any two roots that coincide
// (even across different constraints) define just one boundary point.
export function signCells(r:Ring,expressions:P[]){
  if(r.names.length!==1)throw new Error('区间分析需要一个变量');
  const name=r.names[0],polys=expressions.map(p=>univariate(p,0));
  if(expressions.length>80||polys.some(p=>p.length>37))throw new Error('单变量符号表超出预算');
  let cut:Poly=[one];
  const tests=polys.map(p=>{
    const f=squareFree(p);
    if(f.length>1){
      cut=product(cut,quotient(f,common(cut,f)));
      if(cut.some(q=>q.some(v=>v.toString(2).length>4096)))throw new Error('边界系数过大');
    }
    return rootTest(f);
  });
  const {intervals:roots,rationals}=signChartCuts(cut);
  const at=(q:Q)=>polys.map(p=>valueAt(p,q)[0]);
  // A non-point isolating interval has endpoints outside the root set.
  // When the test polynomial does not vanish at this root, its sign is
  // constant all the way to the left endpoint.
  const atRoot=(I:Interval)=>polys.map((p,j)=>tests[j](I)?0n:valueAt(p,I[0])[0]);
  const names=roots.map(([a,b],i)=>compare(a,b)===0n?encode(a):'α_'+(i+1));
  const cells:{sample?:Q;label:string;signs:bigint[]}[]=[];
  function push(label:string,signs:bigint[],sample?:Q){
    cells.push({label,sample,signs});
  }
  for(let i=0;i<=roots.length;i++){
    const a=roots[i-1]?.[1],b=roots[i]?.[0];
    const x=a&&b?midpoint(a,b):a?plus(a,one):b?difference(b,one):zero;
    if(roots.length&&valueAt(cut,x)[0]===0n)throw new Error('未能分开相邻实根');
    push('('+(names[i-1]??'-∞')+', '+(names[i]??'+∞')+')',at(x),x);
    if(i<roots.length){
      const [lo,hi]=roots[i];
      push(names[i],atRoot(roots[i]),compare(lo,hi)===0n?lo:undefined);
    }
  }
  const definitions:string[]=[];
  if(names.some(s=>s.startsWith('α'))){
    const polynomial=cut.reduce((p,c,i)=>r.sum(p,r.term([i],c)),new Map() as P);
    definitions.push(r.print(polynomial).replace(new RegExp('\\b'+name+'\\b','g'),'α')+' = 0');
    for(const [i,s] of names.entries())if(s.startsWith('α'))
      definitions.push(s+' ∈ ('+roots[i].map(encode).join(', ')+')');
  }
  return {cells,roots,names,definitions,cut,polys,rationals};
}

// Prefer small rational representatives strictly inside each component.
// Isolating endpoints are bounds only. A singleton requires an exact
// rational-root test, and a failed test must not imply irrationality.
type Rationality={kind:'rational';value:string}|{kind:'irrational'|'unresolved'};
export type RealSample={range:string;endpoints?:({side:'left'|'right';name:string}&Rationality)[]}&Rationality;
function smallRational(lo:Q|undefined,hi:Q|undefined){
  if((!lo||lo[0]<0n)&&(!hi||hi[0]>0n))return zero;
  for(let d=1n;d<=64n;d++){
    const q=lo&&lo[0]>=0n?fraction(lo[0]*d/lo[1]+1n,d):fraction(hi![0]*d/hi![1]-1n,d);
    if((!lo||compare(lo,q)<0n)&&(!hi||compare(q,hi)<0n))return q;
  }
}
function examples(data:ReturnType<typeof signCells>,parts:ReturnType<typeof intervalUnion>['parts'],rows:Constraint[]){
  let rational:Q[]|null|undefined;
  const {cells,roots,rationals,polys}=data;
  function checked(q:Q):Rationality{
    if(!rows.every(({op},j)=>accepts(op,valueAt(polys[j],q)[0])))throw new Error('区间实例精确回代失败');
    return {kind:'rational',value:encode(q)};
  }
  function endpoint(index:number):Rationality{
    const q=cells[index].sample;
    if(q)return checked(q);
    if(rational===undefined){
      try{rational=rationals();}catch{rational=null;}
    }
    const [lo,hi]=roots[(index-1)/2];
    const exact=rational?.find(x=>compare(lo,x)<0n&&compare(x,hi)<0n);
    return exact?checked(exact):{kind:rational?'irrational':'unresolved'};
  }
  return parts.map(({first,last,text:range}):RealSample=>{
    if(first===last&&first%2)return {range,...endpoint(first)};
    const i=first+first%2,j=last-last%2;
    const q=smallRational(roots[i/2-1]?.[1],roots[j/2]?.[0])??cells[i].sample;
    if(!q)throw new Error('缺少内部有理实例');
    const endpoints:NonNullable<RealSample['endpoints']>=[];
    if(first%2)endpoints.push({side:'left',name:cells[first].label,...endpoint(first)});
    if(last%2)endpoints.push({side:'right',name:cells[last].label,...endpoint(last)});
    return {range,...checked(q),...(endpoints.length?{endpoints}:{})};
  });
}
export function intervals(r:Ring,rows:Constraint[],collect=false){
  const name=r.names[0];
  const data=signCells(r,rows.map(row=>row.p));
  const {cells:all,roots,names,definitions}=data;
  const cells=all.map(c=>({...c,valid:rows.every(({op},i)=>accepts(op,c.signs[i]))}));
  const {text,used,parts}=intervalUnion(names,cells.map(c=>c.valid));
  const lines=[name+' ∈ '+text];
  const chart:Evidence|undefined=rows.length&&rows.length<=20?{title:'判号表',
    lines:[...rows.map(({p,op},i)=>'P_'+(i+1)+' = '+r.print(p)+', P_'+(i+1)+' '+relationText[op]+' 0'),...definitions],
    table:{headers:[name,...rows.map((_,i)=>'P_'+(i+1)),'成立'],
      rows:cells.map(c=>[c.label,...c.signs.map(signText),c.valid?'是':'否'])}}:undefined;
  if(text==='∅')return {kind:'excluded' as const,lines,witness:[] as string[],sample:undefined,chart};
  const samples=collect?examples(data,parts,rows):undefined;
  const recovered=samples?.find(s=>s.kind==='rational');
  const sample=cells.find(c=>c.valid&&c.sample)?.sample??(recovered?coefficient(recovered.value):undefined);
  const first=cells.findIndex(c=>c.valid);
  const witness=sample?[name+' = '+encode(sample)]:[name+' = '+names[(first-1)/2]];
  if(used.size){
    const equation=definitions[0];
    lines.push(equation);
    if(!sample)witness.push(equation);
    for(const i of used){
      const text=names[i]+' ∈ ('+roots[i].map(encode).join(', ')+')';
      lines.push(text);
      if(!sample&&i===(first-1)/2)witness.push(text);
    }
  }
  let isolation:string[]|undefined;
  if(!sample&&data.cut.length<=35){
    // This is an isolated valid cell. Any nonzero row polynomial
    // vanishing there has just this root inside the combined isolator.
    const candidates=rows.flatMap(({p},i)=>p.size&&!cells[first].signs[i]&&data.polys[i].length<=13?[r.print(p)]:[]);
    const eq=candidates.sort((a,b)=>a.length-b.length)[0];
    const j=(first-1)/2,[a,b]=roots[j];
    const lo=encode(smallRational(roots[j-1]?.[1],a)??a);
    const hi=encode(smallRational(b,roots[j+1]?.[0])??b);
    if(eq&&eq.length<=480&&lo.length<=120&&hi.length<=120)isolation=[eq+'=0',name+'>'+lo,name+'<'+hi];
  }
  return {kind:'example' as const,lines,witness,sample,chart,signs:sample?undefined:cells[first].signs,samples,isolation};
}
