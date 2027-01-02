import {oversizedCoefficient,type Ring} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {add,divide,extensionProduct,negate,one,scale,trim,zero,type Poly} from './roots.ts';
import {interpolationQuotient,residueProduct} from './selected-quotient.ts';
import {echelon} from './trace-quotient.ts';
import {expandSection} from './form-factors-orbits.ts';

export type ConicPencil={a:P;b:P;f:Poly;scalar:Q};
const integer=(n:number):Q=>[BigInt(n),1n];
const sparse=(p:Poly)=>new Map(p.flatMap((c,i)=>c[0]?[[i,c] as const]:[]));
const derivative=(p:Poly)=>p.slice(1).map((q,i)=>times(integer(i+1),q));
function check(p:Poly){
  if(p.some(oversizedCoefficient))throw new Error('截面式束的微分系数超出预算');
  return p;
}

// F=c B^n f(A/B) has been multiplied back in the original chart.
// The very same modular section already bounds its number of factors
// by n. On its simple coordinate line, write H=A-sB in Q[s]/f.
// U=F/H is a polynomial even where B vanishes. In the power basis,
// U_j = c sum_{i>j} f_i A^(i-j-1) B^(n-i+j).
// Compute both logarithmic numerators U H_x, U H_y on the line,
// plus the transverse derivative at the base point.
export function conicSection(r:Ring,{a,b,f,scalar}:ConicPencil,v:number[],numerators:Poly[]){
  const n=f.length-1,axis=v.indexOf(1);
  if(n!==numerators.length||v.length!==2||axis<0||v[1-axis])return;
  function chart(p:P){
    const get=(i:number,j:number)=>p.get(axis?j+','+i:i+','+j)?.value??zero;
    const line=trim([get(0,0),get(1,0),get(2,0)]);
    return {line,x:derivative(line),y:trim([get(0,1),get(1,1)]),yy:times(integer(2),get(0,2))};
  }
  const A=chart(a),B=chart(b);
  function mul(x:Poly,y:Poly){
    r.spend(1+x.length*y.length);
    return check(extensionProduct(x,y));
  }
  function powers(h:ReturnType<typeof chart>){
    const p=[[one]];
    for(let i=1;i<n;i++)p.push(mul(p[i-1],h.line));
    return p.map((row,i)=>({row,value:row[0]??zero,
      dy:i?times(times(integer(i),p[i-1][0]??zero),h.y[0]??zero):zero}));
  }
  const X=powers(A),Y=powers(B).reverse();
  const products=X.map((x,i)=>({row:mul(x.row,Y[i].row),
    dy:plus(times(x.dy,Y[i].value),times(x.value,Y[i].dy))}));
  const u=products.map((_,j)=>{
    let row:Poly=[],dy=zero;
    for(let i=j+1;i<=n;i++)if(f[i][0]){
      const p=products[i-j-1],c=times(scalar,f[i]);
      r.spend(3+p.row.length*2);
      row=add(row,scale(p.row,c));
      dy=plus(dy,times(p.dy,c));
    }
    return {row:check(row),dy:check([dy])[0]};
  });
  const rows=u.map((a,j)=>{
    // -s U reduced by the monic f.
    const b=add(scale(u[n-1].row,f[j]),u[j-1]?.row.map(negate)??[]);
    const dy=plus(times(u[n-1].dy,f[j]),negate(u[j-1]?.dy??zero));
    const x=check(add(mul(a.row,A.x),mul(b,B.x))),y=check(add(mul(a.row,A.y),mul(b,B.y)));
    const yy=plus(plus(times(a.row[0]??zero,A.yy),times(b[0]??zero,B.yy)),
      plus(times(a.dy,A.y[0]??zero),times(dy,B.y[0]??zero)));
    r.spend(12+b.length+x.length+y.length);
    return {x,y,yy};
  });
  // Express the actual, ordered CRT numerators in this basis. A
  // failed or ambiguous relation cannot authorize a different order.
  const reduce=echelon(r);
  for(const h of rows)if(reduce(sparse(h.x),true))return;
  r.spend(3*n*n);
  const inverse=check(interpolationQuotient(f,[one],derivative(f)));
  const residues:Poly[]=[],jets:{y:Poly;yy:Q}[]=[];
  for(const g of numerators){
    const weights=reduce(sparse(g));
    if(!weights)return 'outside' as const;
    let y:Poly=[],yy=zero,q:Poly=[];
    for(const [i,c] of weights.entries())if(c[0]){
      r.spend(2*(rows[i].y.length+n-i)+2);
      y=add(y,scale(rows[i].y,c));
      yy=plus(yy,times(rows[i].yy,c));
      // On H(s)=0 the residues of the U_j H_x rows are the
      // coefficients of f(T)/((T-s) f'(s)) in powers of T.
      q=add(q,scale(f.slice(i+1),c));
    }
    residues.push(check(residueProduct(f,q,inverse)));
    jets.push({y:check(y),yy:check([yy])[0]});
  }
  return {residues,modulus:f,axis,jets};
}

// The original lift inserts a monomial when its Wronskian first
// becomes nonzero, and erases it on cancellation. Determine that bit
// exactly, usually from the constant term alone.
type Pair=[Poly,Poly];
function nonzero(r:Ring,terms:Pair[]){
  const length=Math.max(...terms.map(([a,b])=>a.length+b.length-1));
  for(let k=1;k<length;k++){
    let c=zero;
    for(const [a,b] of terms){
      const lo=Math.max(0,k-b.length+1),hi=Math.min(a.length-1,k);
      r.spend(2+Math.max(0,hi-lo+1));
      for(let i=lo;i<=hi;i++)if(2*i!==k&&a[i][0]&&b[k-i][0])
        c=plus(c,times(integer(k-2*i),times(a[i],b[k-i])));
    }
    if(oversizedCoefficient(c))throw new Error('截面式束的微分系数超出预算');
    if(c[0])return true;
  }
  return false;
}

// For G=F H_x/H, K=F H_y/H the second Euler layer has coefficients
// G_x, G_y+K_x and K_y. Closedness gives the middle coefficient as
// 2 K_x + (G F_y - K F_x)/F at the regular base point.
export function conicEuler(r:Ring,f:P,v:number[],line:Poly,numerators:Poly[],
    {axis,jets}:Exclude<ReturnType<typeof conicSection>,undefined|'outside'>){
  const source=expandSection(r,f,v,2),df=numerators.at(-1)!,fy=jets.at(-1)!.y;
  return numerators.map<P[]>((g,index)=>{
    if(g===df)return source.map((layer,k)=>{
      const row:P=new Map();
      if(k)for(const {powers,poly} of layer.values())if(poly[0][0])
        r.append(row,powers,times(integer(k),poly[0]));
      return row;
    });
    const {y,yy}=jets[index],first:P=new Map(),second:P=new Map();
    const next:{degree:number;h:Poly}[]=[];
    for(const {powers} of source[1].values()){
      const degree=powers[axis],h=degree?g:y;
      if(h[0]?.[0])r.append(first,powers,h[0]);
      if(h.length)next.push({degree,h});
    }
    const order=new Map<number,Pair[]>();
    for(const {powers,poly} of source[1].values())for(const {degree,h} of next){
      const key=powers[axis]+degree,pairs=order.get(key)??[];
      pairs.push([poly,h]);
      if(nonzero(r,pairs))order.set(key,pairs);
      else order.delete(key);
    }
    // Each second-layer product 2 F_2 g occurs once. A cancellation
    // here yields a zero coefficient and cannot be reinserted later.
    for(const {powers} of source[2].values())if(!order.has(powers[axis]))order.set(powers[axis],[]);
    r.spend(10);
    const delta=plus(times(g[0]??zero,fy[0]??zero),negate(times(y[0]??zero,df[0]??zero)));
    const values=check([yy,plus(times(integer(2),y[1]??zero),divide(delta,line[0])),g[1]??zero]);
    for(const k of order.keys())if(values[k][0])r.append(second,axis?[2-k,k]:[k,2-k],values[k]);
    return [new Map(),first,second];
  });
}
