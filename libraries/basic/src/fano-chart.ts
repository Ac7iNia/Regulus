import type {Equation,IdealSolution} from '@projective3d/contracts';
import {coefficient,plus,times,Ring,univariate as poly,type Rational as Q} from '@projective3d/library';
import {resolveQuotient} from './fano-quotient.ts';

type Polynomial=ReturnType<Ring['scalar']>;
type Row=Map<number,Q>;
type Rule={lead:number;tail:Row};

export function chartSystem(e:Equation,r:Ring,j:number,k:number,l:number,cell?:number[]){
  // Pivot coordinates x_i=s, x_j=t. Expand just the two moving factors
  // (a*s+b*t)^p (c*s+d*t)^q and shift their t-degrees by the fixed x_j.
  const rows=new Map<number,Polynomial>(),binomials=new Map<number,bigint[]>();
  function binomial(n:number){
    const known=binomials.get(n);
    if(known)return known;
    r.spend(n+1);
    const row=[1n];
    for(let h=1;h<=n;h++)row.push(row[h-1]*BigInt(n-h+1)/BigInt(h));
    binomials.set(n,row);
    return row;
  }
  for(const {powers,coefficient:c} of e.terms){
    const p=powers[k],q=powers[l],value=coefficient(c);
    r.spend((p+1)*(q+1));
    const first=binomial(p),second=binomial(q);
    for(let h=0;h<=p;h++)for(let g=0;g<=q;g++){
      const exponents=[p-h,h,q-g,g];
      // For specialisation only, keep the value and the full first
      // derivative along the Schubert cell. Every discarded term
      // vanishes twice in its fixed zero coordinates.
      if(cell&&exponents.reduce((n,t,i)=>cell.includes(i)?n:n+t,0)>1)continue;
      const degree=powers[j]+h+g;
      let row=rows.get(degree);
      if(!row)rows.set(degree,row=new Map());
      // In a fixed binary coefficient the four exponents recover h,g,
      // the original moving powers and the power of x_j. Hence distinct
      // homogeneous monomials cannot collide. Charge each new term once,
      // keeping the ordinary cancellation path for duplicate raw input.
      const key=exponents.join(),term=times(value,[first[h]*second[g],1n]);
      if(row.has(key))r.append(row,exponents,term);
      else if(term[0]){
        r.spend(1);
        if(row.size>=1200||term[0]>=bound||term[0]<=-(bound>>1n)||term[1]>=bound)
          throw new Error('直线坐标限制超出预算');
        row.set(key,{powers:exponents,value:term});
      }
    }
  }
  return [...rows.values()].filter(p=>p.size);
}

// Four-variable graded reverse lexicographic order. A numerical comparison
// chooses the leading monomial. Adding two codes multiplies monomials.
// Seven bits per exponent, with one guard bit for componentwise division.
const block=2**28;
const variables=[0,7,14,21].map(shift=>block-2**shift);
const code=(powers:number[])=>powers.reduce((m,n,i)=>m+n*variables[i],0);
const exponent=(m:number,i:number)=>(-m>>>(7*i))&127;
const divides=(a:number,b:number)=>!((a-b)&0x08102040);
const bound=1n<<4096n;
const word=1n<<64n;

function graded(ring:Ring,rows:Polynomial[]){
  const rules:Rule[]=[],pairs:{i:number;j:number;multiple:number}[]=[];
  const resolved=new Set<number>();
  function accumulate(target:Row,row:Row,scale:Q,shift=0){
    if(!scale[0])return;
    ring.spend(1+row.size);
    for(const [m,value] of row){
      const k=m+shift;
      if(k>63*block)throw new Error('直线坐标消元次数超出预算');
      const old=target.get(k),q=times(value,scale),v=old?plus(old,q):q;
      if(v[0]>=bound||v[0]<=-bound||v[1]>=bound)throw new Error('直线坐标精确系数超出预算');
      if(v[0]>=word||v[0]<=-word||v[1]>=word){
        const bits=v[0].toString(2).length+v[1].toString(2).length;
        ring.spend(Math.ceil(bits/32)**2);
      }
      if(v[0])target.set(k,v);else target.delete(k);
    }
  }
  function reduce(p:Row){
    const rest:Row=new Map();
    while(p.size){
      ring.spend(1+Math.ceil(p.size/8));
      let m=0;
      for(const k of p.keys())if(k>m)m=k;
      const q=p.get(m)!;
      p.delete(m);
      const rule=rules.find(b=>divides(b.lead,m));
      if(rule)accumulate(p,rule.tail,q,m-rule.lead);
      else rest.set(m,q);
    }
    return rest;
  }
  const pair=(i:number,j:number)=>Math.min(i,j)*128+Math.max(i,j);
  function insert(row:Row){
    const rest=reduce(row);
    if(!rest.size)return false;
    const lead=rest.keys().next().value!;
    if(!lead)return true;
    const q=poly.divide([-1n,1n],rest.get(lead)!);
    rest.delete(lead);
    const tail:Row=new Map();
    accumulate(tail,rest,q);
    const j=rules.length;
    if(j>=128)throw new Error('直线坐标标准基超出预算');
    rules.forEach(({lead:a},i)=>{
      const multiple=code(variables.map((_,k)=>Math.max(exponent(a,k),exponent(lead,k))));
      if(multiple>63*block)throw new Error('直线坐标消元次数超出预算');
      if(multiple===a+lead)resolved.add(pair(i,j));
      else pairs.push({i,j,multiple});
    });
    rules.push({lead,tail});
    return false;
  }
  for(const row of rows){
    if(insert(new Map([...row.values()].map(t=>[code(t.powers),t.value]))))return;
  }
  while(pairs.length){
    // Buchberger's chain criterion uses only pairs already resolved,
    // never a pending pair with the same least common multiple.
    ring.spend(1+Math.ceil(pairs.length/32));
    let index=0;
    for(let i=1;i<pairs.length;i++)if(pairs[i].multiple<pairs[index].multiple)index=i;
    const [{i,j,multiple}]=pairs.splice(index,1);
    if(!rules.some(({lead},k)=>divides(lead,multiple)&&resolved.has(pair(i,k))&&resolved.has(pair(j,k)))){
      const row:Row=new Map(),a=rules[i],b=rules[j];
      accumulate(row,a.tail,poly.one,multiple-a.lead);
      accumulate(row,b.tail,[-1n,1n],multiple-b.lead);
      if(insert(row))return;
    }
    resolved.add(pair(i,j));
  }
  return {rules,reduce};
}

// The leading ideal has the same Krull dimension. Its zero set is a
// union of coordinate subspaces: keep the largest subset of variables
// containing no whole support of a leading monomial.
export function fanoChartDimension(ring:Ring,rows:Polynomial[]){
  const reduced=graded(ring,rows);
  if(!reduced)return -1;
  const supports=reduced.rules.map(({lead})=>variables.reduce((m,_,j)=>exponent(lead,j)?m|(1<<j):m,0));
  let dimension=0;
  for(let axes=1;axes<16;axes++)if(supports.every(s=>(s&axes)!==s)){
    dimension=Math.max(dimension,variables.filter((_,j)=>axes&(1<<j)).length);
  }
  return dimension;
}

// A finite cubic Fano scheme has total length 27. In higher degree
// require each product of two standard monomials to fit the packed
// exponents. Only this open chart needs a quotient, not a lex basis.
export function solveFanoChart(ring:Ring,rows:Polynomial[],degree:number,wholeScheme=true):IdealSolution{
  if(degree>63)throw new Error('直线坐标片消元次数超出预算');
  const reduced=graded(ring,rows);
  const empty={basis:[],roots:[]};
  if(!reduced)return {...empty,status:'empty'};
  const {rules,reduce}=reduced;
  if(variables.some(x=>!rules.some(({lead})=>lead%x===0)))return {...empty,status:'component'};
  const monomials=[0],index=new Map([[0,0]]);
  for(const m of monomials)for(const x of variables){
    const n=m+x;
    if(index.has(n)||rules.some(({lead})=>divides(lead,n)))continue;
    if(wholeScheme&&degree===3&&monomials.length===27)throw new Error('三次直线坐标片长度超出 27');
    if(n>=32*block)throw new Error('直线商代数乘积次数超出预算');
    if(monomials.length>=36)throw new Error('直线商代数的迹配对超出预算');
    index.set(n,monomials.length);
    monomials.push(n);
  }
  const normal=new Map<number,Row>();
  function product(m:number){
    const cached=normal.get(m);
    if(cached)return cached;
    const result:Row=new Map();
    for(const [k,q] of reduce(new Map([[m,poly.one]])))result.set(index.get(k)!,q);
    normal.set(m,result);
    return result;
  }
  return resolveQuotient(ring,monomials,variables,product);
}
