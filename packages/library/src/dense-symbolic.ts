import {mathLimits,type SymbolicTerm as T} from '@projective3d/contracts';
import {fraction,gcd,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import type {PolynomialMatrix} from './polynomial-matrix.ts';
import {common,encode,quotient,trim,type Poly} from './roots.ts';
import {squareFree} from './rank-diagonal.ts';
import {MatrixSnapshot,matrixSlotBytes,scalarStorage} from './matrix-snapshot.ts';
import {simplex} from './dense-simplex.ts';
import {cancelRowScales} from './rank-reduction.ts';
import {splitContent} from './dense-content.ts';
import {densePencil} from './dense-pencil.ts';

const literal=(exact:string,dimension=0):T=>({op:'number',value:{exact,dimension,approximation:null}});
const op=(operator:string,a:T,b:T):T=>({op:'binary',operator,a,b});
function combine(operator:'+'|'*',list:T[]):T{
  if(!list.length)return literal(operator==='*'?'1':'0');
  while(list.length>1){
    const next:T[]=[];
    for(let i=0;i<list.length;i+=2)next.push(i+1<list.length?op(operator,list[i],list[i+1]):list[i]);
    list=next;
  }
  return list[0];
}
function power(a:T,k:number):T{
  if(k<=12)return k===1?a:{op:'power',a,exponent:k};
  const h=power(a,k>>1),q=op('*',h,h);
  return k%2?op('*',q,a):q;
}

function exact(a:bigint,b:bigint){
  const q=a/b;
  if(q*b!==a)throw new Error('符号矩阵整除校验失败');
  return q;
}

// Integer divided differences of an integer polynomial are integers
// even for nonconsecutive sample nodes. Convert the Newton basis back
// with Horner's rule. Singular samples are legal for determinants.
function interpolate(nodes:bigint[],values:bigint[]):Poly{
  const n=nodes.length;
  for(let i=1;i<n;i++)for(let j=n-1;j>=i;j--)
    values[j]=exact(values[j]-values[j-1],nodes[j]-nodes[j-i]);
  const out=[values[n-1]];
  for(let i=n-2;i>=0;i--){
    out.push(out.at(-1)!);
    for(let j=out.length-2;j>0;j--)out[j]=out[j-1]-nodes[i]*out[j];
    out[0]=values[i]-nodes[i]*out[0];
  }
  return trim(out.map((v):Q=>[v,1n]));
}

// Bareiss on [A | B]. On a regular sample the right half at the end
// equals adj(A)B up to the same row permutation sign as the last pivot.
function sample(rows:bigint[][],n:number,inverse:boolean){
  let d=1n,sign=1n;
  for(let k=0;k<n;k++){
    const r=rows.findIndex((row,i)=>i>=k&&row[k]!==0n);
    if(r<0)return;
    if(r!==k){[rows[k],rows[r]]=[rows[r],rows[k]];sign=-sign;}
    const pivot=rows[k],h=pivot[k];
    for(let i=inverse?0:k+1;i<n;i++)if(i!==k){
      const row=rows[i],f=row[k];
      if(!f&&h===d)continue;
      for(let j=k+1;j<row.length;j++){
        if(!row[j]&&(!f||!pivot[j]))continue;
        row[j]=exact(h*row[j]-f*pivot[j],d);
      }
    }
    d=h;
  }
  return {det:sign*d,adj:inverse?rows.flatMap(row=>row.slice(n).map(x=>sign*x)):[]};
}

const degree=(t:number[])=>t.reduce((a,b)=>a+b,0);
// The sum of row maxima bounds every exponent in every Cramer minor.
// A mixed-radix encoding is injective on this box. For homogeneous rows
// and diagonal right sides one exponent follows from total degree.
function prepare({ids,rows,n,rhs}:PolynomialMatrix){
  const limits=ids.map(()=>0),degrees:number[]=[],rhsDegrees:number[]=[];
  const scales:bigint[]=[];
  let bits=0,homogeneous=ids.length>1;
  for(const [i,row] of rows.entries()){
    let d=1n,degreeA=-1,degreeB=0;
    const maxima=ids.map(()=>0);
    for(const [j,[p,im]] of row){
      if(im.size||j>=n&&j!==n+i)return;
      for(const {powers,value:[,q]} of p.values()){
        d=d/gcd(d,q)*q;
        if(d>1n<<1024n)return;
        powers.forEach((k,j)=>{maxima[j]=Math.max(maxima[j],k);});
        const total=degree(powers);
        if(j<n){
          if(degreeA>=0&&degreeA!==total)homogeneous=false;
          degreeA=Math.max(degreeA,total);
        }else degreeB=Math.max(degreeB,total);
      }
      if(j>=n&&p.size!==1)homogeneous=false;
    }
    if(degreeA<0)return;
    degrees.push(degreeA);rhsDegrees.push(degreeB);scales.push(d);
    maxima.forEach((k,j)=>{limits[j]+=k;});
  }
  const total=degrees.reduce((a,b)=>a+b,0),skip=homogeneous?limits.indexOf(Math.max(...limits)):-1;
  let size=1;
  const strides=limits.map((k,i)=>{
    if(i===skip)return 0;
    const step=size;size*=k+1;
    return step;
  });
  const maxDegree=rhs?Math.max(total,...rhsDegrees.map((v,j)=>total+v-degrees[j])):total;
  const grid=size>129&&ids.length>1?simplex(limits,skip,maxDegree):undefined;
  if(grid)size=grid.points.length;
  if(!grid&&size>129||size*n*n*(rhs?2*n:n)>45_000_000||homogeneous&&(total>512||
    rhs&&rhsDegrees.some((v,j)=>total+v-degrees[j]>512)))return;
  const monomials:number[][]=[],indices=new Map<string,number>();
  function index(powers:number[]){
    if(!grid)return powers.reduce((s,v,j)=>s+strides[j]*v,0);
    const key=powers.join();
    if(!indices.has(key))indices.set(key,monomials.push(powers)-1);
    return indices.get(key)!;
  }
  let termCount=0;
  const matrix=rows.map((row,i)=>{
    let max=1;
    const cells=Array.from({length:n+rhs},(_,j)=>{
      const p=row.get(j)?.[0];
      if(!p)return [];
      termCount+=p.size;
      const terms=[...p.values()].map(({powers,value:[a,b]})=>{
        const k=index(powers),c=a*(scales[i]/b);
        max=Math.max(max,c.toString(2).length+Math.ceil(Math.log2(p.size)));
        return {k,c};
      });
      return terms;
    });
    bits+=max;
    return cells;
  });
  // Include the power of the largest evaluation point and Hadamard's
  // bound on all integer minors, before allocating any sample matrices.
  bits+=(grid?.bits??(size-1)*Math.ceil(Math.log2(2*size)))+n*Math.ceil(Math.log2(n)/2);
  if(bits>4096||size*n*rhs*(24+Math.ceil(bits/8))>4*mathLimits.matrixExtendedBytes)return;
  let scale=1n;
  for(const d of scales){
    scale*=d;
    if(scale>=1n<<4096n)return;
  }
  function decode(k:number,column:number){
    const powers=grid?.points[k].slice()??strides.map((v,j)=>v?Math.floor(k/v)%(limits[j]+1):0);
    if(skip>=0){
      powers[skip]=total+(column<0?0:rhsDegrees[column]-degrees[column])-degree(powers);
      if(powers[skip]<0)throw new Error('齐次行列式的次数核验失败');
    }
    return powers;
  }
  function read(powers:bigint[]){
    return sample(matrix.map(row=>row.map(cell=>cell.reduce((x,{k,c})=>x+c*powers[k],0n))),n,!!rhs);
  }
  function multivariate(x:bigint[]){
    return read(monomials.map(p=>p.reduce((y,e,i)=>e?y*x[i]**BigInt(e):y,1n)));
  }
  function evaluate(t:bigint){
    const powers=[1n];
    for(let i=1;i<size;i++)powers.push(powers[i-1]*t);
    return read(powers);
  }
  // Only integer evaluation data is reusable. Keep the symbol table,
  // decoding exponents, original pole set and unit exponents out of it.
  function sampleKey(){
    if(grid||size*n*rhs*80>matrixSlotBytes)return;
    const parts=[[size,n,rhs].join(',')+'|'];
    let length=parts[0].length;
    for(const row of matrix){
      let line='';
      for(const cell of row){
        for(const {k,c} of cell)line+=k+':'+c+',';
        line+=';';
      }
      length+=line.length;
      if(length>matrixSlotBytes/4)return;
      parts.push(line);
    }
    // A concatenated string may retain one heap node per append. Keep
    // only a dedicated buffer of ASCII digits, signs and separators.
    const key=new Uint8Array(length);
    let offset=0;
    for(const part of parts)for(let i=0;i<part.length;i++){
      const code=part.charCodeAt(i);
      if(code>127)return;
      key[offset++]=code;
    }
    return key;
  }
  const weight=Math.ceil(bits/2048);
  const cost=(n*n*(rhs?2*n:n)+(grid?termCount+monomials.length*ids.length:0))*weight;
  const transform=(grid?.work??0)*(1+n*rhs)*weight;
  return {size,decode,evaluate,scale,sampleKey,grid,multivariate,cost,transform};
}

type Samples={nodes:bigint[];values:bigint[];columns:bigint[][];count:number};
const samples=new MatrixSnapshot<Uint8Array,Samples>((a,b)=>{
  if(a.length!==b.length)return false;
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
  return true;
});
function sampleStorage(key:Uint8Array,data:Samples){
  let bytes=2*key.buffer.byteLength+1024;
  for(const row of [data.nodes,data.values,...data.columns]){
    bytes+=128;
    for(const x of row)bytes+=8+scalarStorage(x);
    if(bytes>matrixSlotBytes)break;
  }
  return bytes;
}

// Explicit large square operations only. The reconstruction uses det(A)
// and adj(A)B, never interpolation of rational inverse entries. Use an
// unisolvent lower set if a univariate encoding would be too large.
export function denseSymbolic(matrix:PolynomialMatrix,dimension:number){
  const {n,m,rhs,ids,poles}=matrix;
  if(!matrix.large||m!==n||n<9||rhs&&rhs!==n)return;
  const {rows:cleared,rowFactors}=cancelRowScales(matrix);
  const symbols:T[]=ids.map(id=>({op:'symbol',id}));
  let remaining:number=mathLimits.matrixExtendedBytes;
  function term(powers:number[],value:Q){
    const text=encode(value);
    remaining-=text.length+16*powers.filter(Boolean).length;
    if(remaining<0||value.some(v=>v.toString(2).length>4096))throw new Error('符号矩阵系数或结果长度超出预算');
    const list=powers.flatMap((k,j)=>k?[power(symbols[j],k)]:[]);
    if(value[0]!==value[1]||!list.length)list.unshift(literal(text));
    return combine('*',list);
  }
  const original=(p:P)=>combine('+',[...p.values()].map(t=>term(t.powers,t.value)));
  const source=poles.map(p=>power(original(p),0));
  function guarded(t:T,tests:T[]){
    return tests.length?op('*',combine('*',tests.slice()),t):t;
  }
  function determinantResult(t:T,unit:number){
    const factors=rowFactors.flat().map(original);
    if(factors.length)t=op('/',t,combine('*',factors));
    if(unit)t=op('*',literal('1',unit),t);
    return [guarded(t,source),guarded(literal('0',unit),source)] as const;
  }
  const pencil=densePencil({...matrix,rows:cleared},sample);
  if(pencil){
    const {u,v,characteristic,denominator,numerator}=pencil;
    const x=original(u),y=original(v),unit=(z:T)=>z.op==='number'&&z.value.exact==='1';
    function basis(d:number){
      return Array.from({length:d+1},(_,i)=>{
        const list:T[]=[];
        if(i<d&&!unit(x))list.push(power(x,d-i));
        if(i&&!unit(y))list.push(power(y,i));
        return combine('*',list);
      });
    }
    function form(p:Poly,terms=basis(p.length-1)){
      return combine('+',p.flatMap((q,i)=>{
        if(!q[0])return [];
        remaining-=24;
        const a=term([],q);
        return [unit(a)?terms[i]:unit(terms[i])?a:op('*',a,terms[i])];
      }));
    }
    const determinant=(unit:number)=>determinantResult(form(characteristic),unit);
    const answer:(readonly [T,T])[][]=[];
    if(rhs){
      const den=form(denominator),terms=basis(denominator.length-2);
      const tests=[...source,power(den,0)],zero=guarded(literal('0',-dimension),tests);
      const right=cleared.map((row,i)=>original(row.get(n+i)?.[0]??new Map()));
      for(let i=0;i<n;i++)answer.push(Array.from({length:n},(_,j)=>{
        let t=op('/',form(numerator(i,j),terms),den);
        if(!unit(right[j]))t=op('*',t,right[j]);
        if(dimension)t=op('*',literal('1',-dimension),t);
        return [guarded(t,source),zero] as const;
      }));
    }
    return {singular:false as const,determinant,answer};
  }
  const {rows,left,right}=splitContent(cleared,matrix);
  const data=prepare({...matrix,rows});
  if(!data)return;
  const {size,decode,evaluate,scale,cost,transform}=data;
  const key=data.sampleKey(),hit=key?samples.get(key):undefined;
  const nodes:bigint[]=hit?.nodes??[],values:bigint[]=hit?.values.slice()??[],columns:bigint[][]=hit?.columns??[];
  const budget=mathLimits.matrixExtendedWorkLimit;
  const check=(k:number)=>{
    if(k*cost+transform>budget)throw new Error('符号行列式取值消元超出预算');
  };
  if(data.grid){
    const result=data.grid.solve(!!rhs,data.multivariate,check);
    if(!result)return;
    if(result.singular)return result;
    for(const [d,...rest] of result.values){
      values.push(d);
      if(rhs)columns.push(rest);
    }
  }else if(hit)check(hit.count);
  else{
    let count=0,singular=0;
    for(let k=0;nodes.length<size;k++){
      check(++count);
      const t=BigInt(k%2?(k+1)/2:-k/2),result=evaluate(t);
      if(!result&&rhs){
        if(++singular===size)return {singular:true as const};
        continue;
      }
      nodes.push(t);values.push(result?.det??0n);
      if(result&&rhs)columns.push(result.adj);
    }
    if(key){
      const entry={nodes,values:values.slice(),columns,count};
      samples.save(key,entry,sampleStorage(key,entry));
    }
  }
  const coefficients=(v:bigint[])=>data.grid?trim(v.map((x):Q=>[x,1n])):interpolate(nodes,v);
  const det=coefficients(values);
  function expression(p:Poly,col=-1,scale=1n){
    return combine('+',p.flatMap(([a,b],i)=>a?[term(decode(i,col),fraction(a,b*scale))]:[]));
  }
  const factors=new Map<string,T>();
  function factor(p:P){
    const key=matrix.ring.print(p);
    if(!factors.has(key))factors.set(key,original(p));
    return factors.get(key)!;
  }
  const rowTerms=Array.from({length:n},(_,i)=>left.has(i)?factor(left.get(i)!):undefined);
  const columnTerms=Array.from({length:n},(_,i)=>right.has(i)?factor(right.get(i)!):undefined);
  function determinant(unit:number){
    let t=expression(det,-1,scale);
    if(left.size||right.size)t=op('*',t,combine('*',[...rowTerms,...columnTerms].filter((x):x is T=>!!x)));
    return determinantResult(t,unit);
  }
  const answer:(readonly [T,T])[][]=[];
  if(rhs){
    const univariate=ids.length===1;
    let divisor=univariate?det:[] as Poly;
    const seen=new Map<string,Poly>();
    const entries=Array.from({length:n*rhs},(_,index)=>{
      const v=columns.map(c=>c[index]),key=v.join();
      const hit=seen.get(key);
      if(hit)return hit;
      const p=coefficients(v);
      if(univariate&&divisor.length>1&&p.length)divisor=common(divisor,p);
      seen.set(key,p);
      return p;
    });
    const reduced=(p:Poly)=>divisor.length>1?quotient(p,divisor):p;
    const denominator=expression(reduced(det));
    const tests=[...source,power(expression(univariate?squareFree(det):det),0),...[...factors.values()].map(t=>power(t,0))];
    const zero=guarded(literal('0',-dimension),tests),cache=new Map<Poly,T>();
    function component(p:Poly,i:number,j:number){
      if(!p.length)return zero;
      if(univariate&&cache.has(p))return cache.get(p)!;
      let t=op('/',expression(reduced(p),j),denominator);
      // The diagonal RHS commutes with R. Recover C^-1 M^-1 B R^-1.
      if(columnTerms[i])t=op('/',t,columnTerms[i]!);
      if(rowTerms[j])t=op('/',t,rowTerms[j]!);
      if(dimension)t=op('*',literal('1',-dimension),t);
      const result=guarded(t,tests);
      if(univariate)cache.set(p,result);
      return result;
    }
    for(let i=0;i<n;i++)answer.push(Array.from({length:n},(_,j)=>[component(entries[i*n+j],i,j),zero] as const));
  }
  return {singular:false as const,determinant,answer};
}
