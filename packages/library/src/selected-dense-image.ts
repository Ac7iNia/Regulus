import {mathLimits} from '@projective3d/contracts';
import {integerRoot,trim,type Interval,type Poly} from './roots.ts';
import {powerBounds} from './selected-field.ts';
import {residueField} from './form-factors-residue.ts';

const bits=192n,unit=1n<<bits;
const magnitude=(x:bigint)=>x<0n?-x:x;
function eligible(f:Poly,g:Poly){
  const n=f.length-1,m=g.length-1;
  return n<=64&&m>=2&&n*m>mathLimits.extendedJoinedDegreeLimit&&n%m===0;
}

// A map in Q[X]/f must work on every simple component. A simple
// F_p-root of f lifts to Q_p. Its image solves the monic p-integral
// equation g, so it is integral and reduces to an F_p-root of g.
export function incompatibleImage(f:Poly,g:Poly){
  if(!eligible(f,g))return false;
  return obstructsFullImage(f,g);
}
export function obstructsFullImage(f:Poly,g:Poly){
  for(const p of [2,3,5,7,11,13,17,19,23,29,31,37]){
    const {residue}=residueField(p,{left:0});
    function root(poly:Poly,simple:boolean){
      const coefficients=poly.map(residue);
      if(coefficients.includes(undefined))return;
      for(let x=0;x<p;x++){
        let v=0,d=0;
        for(let i=coefficients.length-1;i>=0;i--){
          d=(d*x+v)%p;
          v=(v*x+coefficients[i]!)%p;
        }
        if(!v&&(!simple||d))return true;
      }
      return false;
    }
    if(root(g,false)===false&&root(f,true))return true;
  }
  return false;
}

// Fixed PSLQ proposal for P(x)=y Q(x) on the two chosen real branches.
// Neither the approximate residual nor this small search space decides
// equality. The caller independently verifies the rational map over Q.
export function denseImageProposal(f:Poly,g:Poly,main:Interval,child:Interval){
  if(!eligible(f,g))return;
  const x=powerBounds(f,main,bits)[1][0];
  if(magnitude(x)>16n*unit||magnitude(x)<unit>>16n)return;
  const y=powerBounds(g,child,bits)[1][0];
  if(magnitude(y)>unit<<20n||magnitude(y)<unit>>64n)return;
  // Only the fixed eleven columns 1,...,x^7,y,xy,x²y are admitted.
  const values=[unit];
  for(let i=1;i<8;i++)values.push(values[i-1]*x/unit);
  for(let i=0;i<3;i++)values.push(values[i]*y/unit);
  const row=relationRow(values,768);
  if(!row)return;
  const p=trim(row.slice(0,8).map(v=>[v,1n]));
  const q=trim(row.slice(8).map(v=>[-v,1n]));
  return p.length&&q.length?{p,q}:undefined;
}

// A relation is only a bounded proposal. The caller supplies either the
// original rational-function columns or a trace-centered subfield basis.
export function relationRow(values:bigint[],steps:number){
  const size=values.length;
  if(size<2||size>20||!values.at(-1))return;
  const norms=Array<bigint>(size);
  for(let i=size-1,s=0n;i>=0;i--){
    s+=values[i]*values[i];
    norms[i]=integerRoot(s);
  }
  const h=values.map((a,i)=>values.slice(0,-1).map((b,j)=>i<j?0n:
    i===j?norms[j+1]*unit/norms[j]:-a*b*unit/(norms[j]*norms[j+1])));
  // Keep the integer coefficients in rows. Each value is the dot
  // product of its row with the original, unmodified dyadic samples.
  const rows=values.map((_,i)=>values.map((_,j):bigint=>i===j?1n:0n));
  function reduce(i:number,j:number){
    const p=h[i][j],q=h[j][j];
    if(!q)return false;
    if(2n*magnitude(p)<magnitude(q))return true;
    const t=(2n*p+((p<0n)!==(q<0n)?-q:q))/(2n*q);
    if(magnitude(t)>=1n<<24n)return false;
    for(let k=0;k<=j;k++){
      h[i][k]-=t*h[j][k];
      if(magnitude(h[i][k])>=1n<<256n)return false;
    }
    values[j]+=t*values[i];
    for(let k=0;k<size;k++){
      rows[j][k]+=t*rows[i][k];
      if(magnitude(rows[j][k])>=1n<<48n)return false;
    }
    return true;
  }
  for(let i=1;i<size;i++)for(let j=i-1;j>=0;j--)if(!reduce(i,j))return;
  const weights=values.map((_,i)=>6n**BigInt(i)*5n**BigInt(size-1-i));
  for(let step=0;step<steps;step++){
    const index=values.findIndex(v=>magnitude(v)<1n<<48n);
    if(index!==-1){
      const row=rows[index];
      if(row.some(v=>magnitude(v)>=1n<<15n))return;
      return row;
    }
    // Interchange neighboring rows, then rotate the affected columns
    // to restore lower triangular form. All controls use integer scales.
    let j=0;
    for(let i=1;i<size-1;i++)if(magnitude(h[i][i])*weights[i]>magnitude(h[j][j])*weights[j])j=i;
    [h[j],h[j+1]]=[h[j+1],h[j]];
    [rows[j],rows[j+1]]=[rows[j+1],rows[j]];
    [values[j],values[j+1]]=[values[j+1],values[j]];
    if(j<size-2){
      const a=h[j][j],b=h[j][j+1],r=integerRoot(a*a+b*b);
      if(!r)return;
      for(let i=j;i<size;i++){
        const u=h[i][j],v=h[i][j+1];
        h[i][j]=(u*a+v*b)/r;
        h[i][j+1]=(v*a-u*b)/r;
      }
    }
    for(let i=j+1;i<size;i++)for(let k=Math.min(i-1,j+1);k>=0;k--)if(!reduce(i,k))return;
  }
}
