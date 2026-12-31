import type {Equation} from '@projective3d/contracts';
import {coefficient,plus,times,type Rational as Q} from './polynomial.ts';
import {add,common,compare,decompose,divide,encode,negate,one,product,trim,zero,type Poly} from './roots.ts';

// M is symmetric, so the coefficient of x_i*x_j is 2*M_ij for i != j.
function matrix(e:Equation){
  const m=Array.from({length:4},()=>Array<Q>(4).fill(zero));
  for(const t of e.terms){
    const i=t.powers.findIndex(Boolean),j=t.powers.findLastIndex(Boolean);
    const c=coefficient(t.coefficient);
    m[i][j]=m[j][i]=i===j?c:times(c,[1n,2n]);
  }
  return m;
}

// In the pencil F+tG a double plane must annihilate every 2x2 minor.
// One linear constraint is enough to nominate a candidate. Verify *all*
// coefficients before using it, even if only one minor was needed.
function candidates(a:Q[][],b:Q[][]):Q[]{
  const m=a.map((row,i)=>row.map((v,j)=>trim([v,b[i][j]])));
  let gcd:Poly=[];
  for(let i=0;i<4;i++)for(let j=i+1;j<4;j++)
    for(let k=0;k<4;k++)for(let l=k+1;l<4;l++){
      const minor=add(product(m[i][k],m[j][l]),product(m[i][l],m[j][k]).map(negate));
      if(!minor.length)continue;
      gcd=common(gcd,minor);
      if(gcd.length===1)return [];
      if(gcd.length===2)return [negate(gcd[0])];
    }
  return decompose(gcd).roots.flatMap(({interval:[x,y]})=>compare(x,y)===0n?[x]:[]);
}

// L is normalized by its first nonzero coordinate. Return the identity
// weights[0]*F + weights[1]*G = L^2 in the world homogeneous basis.
export function doublePlane(f:Equation,g:Equation){
  const a=matrix(f),b=matrix(g);
  function verify(u:Q,v:Q){
    const m=a.map((row,i)=>row.map((c,j)=>plus(times(u,c),times(v,b[i][j]))));
    const pivot=m.findIndex((row,i)=>row[i][0]!==0n);
    if(pivot<0)return;
    const scale=m[pivot][pivot],normal=m[pivot].map(x=>divide(x,scale));
    if(!m.every((row,i)=>row.every((c,j)=>compare(c,times(m[pivot][i],normal[j]))===0n)))return;
    const plane:Equation={degree:1,terms:normal.flatMap((x,i)=>x[0]?
      [{powers:normal.map((_,j)=>Number(i===j)),coefficient:encode(x)}]:[])};
    const weights=[encode(divide(u,scale)),encode(divide(v,scale))] as const;
    return {plane,weights,surface:u[0]?g:f};
  }
  // Include the member at infinity, missed by the finite parameter t.
  const endpoint=verify(zero,one)??verify(one,zero);
  if(endpoint)return endpoint;
  for(const t of candidates(a,b)){
    const match=verify(one,t);
    if(match)return match;
  }
}
