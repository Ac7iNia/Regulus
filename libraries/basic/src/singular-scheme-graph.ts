import {changeVariables,saturateIdeal,univariate as u,type Polynomial as P,type Ring} from '@projective3d/library';
import {axes} from './singular-polynomial.ts';

type Data={degree:number;constant:bigint};

// Search for a polynomial chart [p(s):q(s):s:1] up to permutation.
// A lex basis only proposes the two coordinates. Verify every original
// generator after substitution, over the original coefficient ring.
function graph(r:Ring,forms:P[],d:number,pivot:number,free:number,modulus?:P){
  const indices=axes.filter(i=>i!==pivot&&i!==free);
  const chart=r.fork(modulus?['a','b','s','t']:['a','b','s'],'lex');
  const map=axes.map(i=>i===pivot?chart.scalar():chart.variable(i===free?2:indices.indexOf(i)));
  if(modulus)map.push(chart.variable(3));
  const transformed=changeVariables(r,modulus?[modulus,...forms]:forms,chart,map);
  const basis=chart.basis(transformed);
  const line=r.fork(modulus?['s','t']:['s'],'lex').sparseBasisRing();
  const coordinates=axes.map(i=>i===pivot?line.scalar():i===free?line.variable(0):new Map() as P);
  for(const [j,i] of indices.entries()){
    const row=basis.find(f=>{
      const h=chart.leading(f).powers;
      return h[j]===1&&h.every((v,k)=>k===j||!v);
    });
    if(!row)return false;
    const tail=chart.sub(chart.variable(j),row);
    for(const {powers,value} of tail.values()){
      if(powers[0]||powers[1]||powers[2]>d)return false;
      line.append(coordinates[i],powers.slice(2),value);
    }
  }
  if(modulus)coordinates.push(line.variable(1));
  const base=modulus?changeVariables(r,[modulus],line,coordinates)[0]:undefined;
  const reduce=(p:P)=>base?line.divide(p,[base]).r:p;
  // At s=infinity the top two coefficient vectors must have rank 2.
  // A nonzero minor verifies both base-point freeness and immersion.
  // A reducible defining polynomial requires a unit minor, so no
  // singular conjugate can stand in for the selected embedding.
  function column(n:number){
    return axes.map(i=>{
      const p:P=new Map();
      for(const {powers,value} of coordinates[i].values())if(powers[0]===n)
        line.append(p,powers.map((k,j)=>j?k:0),value);
      return p;
    });
  }
  const high=column(d),low=column(d-1);
  const scalar=(p:P)=>{
    const row:u.Poly=[];
    for(const {powers,value} of p.values()){
      while(row.length<=powers[1])row.push(u.zero);
      row[powers[1]]=value;
    }
    return row;
  };
  const independent=axes.some(i=>axes.some(j=>{
    if(j>=i)return false;
    const det=reduce(line.sub(line.mul(high[i],low[j]),line.mul(high[j],low[i])));
    return det.size>0&&(!base||u.common(scalar(base),scalar(det)).length===1);
  }));
  if(!independent)return false;
  if(!changeVariables(r,forms,line,coordinates).every(p=>!reduce(p).size))return false;
  // The two graph equations generate the whole ideal on this chart.
  // Homogenization followed by contraction removes spurious components
  // in the chart boundary. Only thickened inputs need this extra step.
  return ()=>{
    const equations=indices.map(i=>{
      const f:P=new Map(),v=coordinates[i];
      const degree=Math.max(1,...[...v.values()].map(t=>t.powers[0]));
      const lead=r.names.map((_,j)=>j===i?1:j===pivot?degree-1:0);
      r.append(f,lead,u.one);
      for(const {powers:[n,k],value} of v.values()){
        const e=r.names.map((_,j)=>j===free?n:j===pivot?degree-n:j===4?k:0);
        r.append(f,e,u.negate(value));
      }
      return f;
    });
    if(modulus)equations.push(modulus);
    return saturateIdeal(r,equations,[r.variable(pivot)])
      .filter(p=>axes.some(i=>r.leading(p).powers[i]));
  };
}

// For the k-th power of the ideal sheaf of a smooth rational space
// curve, the successive quotients are Sym^j N* for 0 <= j < k.
// N* has rank 2 and degree 2-4d, so the j-th quotient has rank j+1
// and degree j(j+1)(2-4d)/2. Riemann-Roch gives the full Hilbert
// polynomial. Use it only to propose d,k, not to infer containment.
function thickness(data:Data){
  for(let k=1;k<=64;k++){
    const multiplicity=k*(k+1)/2,d=data.degree/multiplicity;
    if(d<3)break;
    if(!Number.isSafeInteger(d))continue;
    const constant=BigInt(multiplicity)+(2n-4n*BigInt(d))*BigInt((k-1)*k*(k+1)/6);
    if(constant===data.constant)return {k,d,multiplicity};
  }
}

// The chart explicitly contains s and the only point at infinity is
// immersed. Its closure C is a smooth P^1 of degree d. Vanishing of
// the derivatives of order k-1 implies the same for all smaller orders
// by Euler. Hence the input lies in I_C^k locally, also at infinity.
// Equality of Hilbert polynomials now proves projective scheme equality.
export function smoothProjectiveGraph(r:Ring,forms:P[],data:Data,modulus?:P){
  if(forms.length<3)return;
  const shape=thickness(data);
  if(!shape)return;
  const {k,d,multiplicity}=shape;
  try{
    return r.optional(k===1?180000:50000,()=>{
      let derivatives=forms.filter(p=>p.size);
      if(!derivatives.length||derivatives.some(p=>axes.reduce<number>((a,i)=>a+r.leading(p).powers[i],0)<k))return;
      for(let n=1;n<k;n++){
        const unique=new Map<string,P>();
        for(const p of derivatives)for(const i of axes){
          const derivative=r.derivative(p,i);
          if(derivative.size)unique.set(r.print(derivative),derivative);
        }
        derivatives=[...unique.values()];
      }
      for(const pivot of [3,0,2,1])for(const free of [2,1,0,3])if(free!==pivot){
        const recover=graph(r,derivatives,d,pivot,free,modulus);
        if(recover)return {support:k===1?undefined:recover(),degree:d,multiplicity};
      }
    });
  }catch{
    // An expensive projection leaves the ordinary rank-drop tests intact.
    return;
  }
}
