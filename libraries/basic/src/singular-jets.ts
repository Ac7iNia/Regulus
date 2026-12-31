import {fraction,plus,times,zero,type Rational as Q,type Polynomial,type Ring} from '@projective3d/library';
import {degree} from './singular-expansion.ts';

const limit=1n<<4096n;
const tall=1n<<1024n;
function gcd(a:bigint,b:bigint){
  while(b){const rem=a%b;a=b;b=rem;}
  return a<0n?-a:a;
}

// Solve F_u(U(v),v)=0 one coefficient at a time. The order-n term
// of U^i with i>=2 is independent of U_n because U(0)=0. Only
// 2 F_20 U_n remains unknown, with F_20 nonzero by pivot selection.
// The critical value F(U(v),v) determines the residual contact order.
export function criticalOrder(r:Ring,f:Polynomial,pivot:number,quadratic:Q,max:number){
  const scale=fraction(-quadratic[1],2n*quadratic[0]);
  const terms=[...f.values()].filter(t=>degree(t.powers)<=max+1).map(({powers,value})=>{
    const i=powers[pivot],j=powers[1-pivot];
    return {i,j,value,derivative:i&&!(i===2&&!j)?times(value,[BigInt(i),1n]):zero};
  });
  const powers:Q[][]=[[[1n,1n]],[]];
  function checked(q:Q){
    if(q[0]>=limit||q[0]<=-limit||q[1]>=limit)throw new Error('局部临界截面系数超出预算');
    return q;
  }
  for(let n=1;n<=max;n++){
    r.spend(n*n+terms.length);
    for(let i=2;i<=n;i++){
      let c=zero;
      for(let k=1;k<=n-i+1;k++)if(powers[1][k][0]&&powers[i-1][n-k][0])
        c=plus(c,times(powers[1][k],powers[i-1][n-k]));
      (powers[i]??=[])[n]=checked(c);
    }
    let derivative=zero,residual=zero;
    for(const {i,j,value,derivative:d} of terms){
      if(i+j>n+1||j>n)continue;
      if(d[0]){
        const c=powers[i-1][n-j];
        if(c?.[0])derivative=plus(derivative,times(d,c));
      }
      if(i+j<=n){
        const c=powers[i][n-j];
        if(c?.[0])residual=plus(residual,times(value,c));
      }
    }
    if(residual[0])return {order:n,sign:checked(residual)[0]};
    powers[1][n]=checked(times(derivative,scale));
  }
}

// Dense nonlinear changes of coordinates can leave very long tails on
// every gradient. In a small jet, close the span of independent rows
// under multiplication by the coordinate variables instead. No large
// untruncated S-polynomials or powers of the origin ideal are needed.
function quotient(r:Ring,f:Polynomial,last:number,needTau:boolean){
  const n=r.names.length,base=last+1;
  const count=n===2?(last+1)*(last+2)/2:(last+1)*(last+2)*(last+3)/6;
  if(count>512)return;
  const indices:number[]=[],keys:number[]=[];
  const encode=(x:number,y:number,z=0)=>x+base*(y+base*z);
  let top=0;
  for(let d=0;d<=last;d++){
    if(d===last)top=keys.length;
    for(let z=0;z<=(n===2?0:d);z++)for(let y=0;y<=d-z;y++){
      const k=encode(d-y-z,y,z);
      indices[k]=keys.length;
      keys.push(k);
    }
  }
  const shifts=Array.from({length:n},(_,i)=>keys.slice(0,top).map(k=>indices[k+base**i]));
  const empty=()=>Array<bigint>(count).fill(0n);
  const gradient=shifts.map(empty),equation=empty();
  const terms=[...f.values()].filter(t=>degree(t.powers)<=last+1);
  r.spend(terms.length);
  let denominator=1n;
  for(const {value:[,d]} of terms)if(denominator%d){
    denominator=fraction(denominator,d)[0]*d;
    if(denominator>=limit)throw new Error('局部截断分母超出预算');
  }
  for(const {powers:p,value:[a,b]} of terms){
    const value=a*(denominator/b),d=degree(p);
    if(value>=limit||value<=-limit)throw new Error('局部截断系数超出预算');
    const k=encode(p[0],p[1],p[2]);
    if(d<=last)equation[indices[k]]=value;
    for(let i=0;i<n;i++)if(p[i])gradient[i][indices[k-base**i]]=value*BigInt(p[i]);
  }
  const rows:(bigint[]|undefined)[]=[],pending:number[]=[];
  let rank=0,topRank=0;
  function primitive(row:bigint[],start:number){
    let g=0n;
    for(let j=start;j<count&&g!==1n;j++)if(row[j])g=gcd(g,row[j]);
    if(g>1n)for(let j=start;j<count;j++)if(row[j])row[j]/=g;
    for(let j=start;j<count;j++)if(row[j]>=limit||row[j]<=-limit)throw new Error('局部截断主元超出预算');
  }
  function insert(row:bigint[],start=0){
    for(let i=start;i<count;i++){
      const x=row[i];
      if(!x)continue;
      const pivot=rows[i];
      if(!pivot){
        primitive(row,i);
        rows[i]=row;
        rank++;
        if(i<top)pending.push(i);
        else topRank++;
        return;
      }
      const y=pivot[i],g=gcd(x,y),a=y/g,b=x/g;
      row[i]=0n;
      r.spend(count-i);
      let trim=false;
      for(let j=i+1;j<count;j++){
        const v=row[j]*a-pivot[j]*b;
        row[j]=v;
        if(v>tall||v< -tall)trim=true;
      }
      if(trim)primitive(row,i+1);
    }
  }
  function complete(){
    for(let j=0;j<pending.length;j++){
      const i=pending[j],row=rows[i]!;
      for(const shift of shifts){
        const next=empty();
        r.spend(top-i);
        for(let t=i;t<top;t++)if(row[t])next[shift[t]]=row[t];
        insert(next,shift[i]);
      }
    }
    pending.length=0;
  }
  for(const row of gradient)insert(row);
  complete();
  // The span consists of ideal elements by construction. Conversely
  // it contains the generators and is closed under every variable.
  // A full final layer gives m^last=m^(last+1), hence m^last=0 in
  // the local quotient by Nakayama. Lower ranks alone are inconclusive.
  if(topRank!==count-top)return {missing:count-top-topRank};
  const milnor=count-rank;
  if(!needTau)return {milnor};
  insert(equation);
  complete();
  return {milnor,tjurina:count-rank};
}

export function denseLengths(r:Ring,f:Polynomial,m:number,needTau:boolean){
  const n=r.names.length;
  if(n!==2&&n!==3)return;
  const max=n===2?30:12;
  // Start just beyond the socle of a degree-m ordinary singularity.
  // Use the last-layer deficit only to choose the next jet size. A
  // separate exact closure test at that size remains mandatory.
  for(let last=Math.max(4,n*(m-2)+1);last<=max;){
    const result=quotient(r,f,last,needTau);
    if(!result)return;
    if(result.missing===undefined)return result;
    if(last===max)return;
    const step=m===2||result.missing>4?n:result.missing===1?1:2;
    last=Math.min(max,last+step);
  }
}
