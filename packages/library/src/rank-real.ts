import {leading} from './ideal.ts';
import {plus,times,type Polynomial as P,type Rational as Q} from './polynomial.ts';
import {common,compare,decompose,divide,encode,isolatedCoordinates,negate,one,rootTest,trim,valueAt,zero,type Poly} from './roots.ts';

const degree=(powers:number[])=>powers.reduce((n,k)=>n+k,0);

// Every gradient vector coefficient parallel to a fixed rational vector
// means all the tests are polynomials in the SAME linear form. Varying
// any one coordinate with nonzero coefficient attains its entire range.
function unidirectional(polys:P[],axis:number){
  let direction:Q[]|undefined;
  for(const p of polys){
    const table=new Map<string,Q[]>();
    for(const {powers,value} of p.values())for(const [j,k] of powers.entries())if(k){
      const derivative=powers.slice();
      derivative[j]--;
      const key=derivative.join(),v=table.get(key)??Array<Q>(powers.length).fill(zero);
      v[j]=times(value,[BigInt(k),1n]);
      table.set(key,v);
    }
    for(const v of table.values()){
      if(!v[axis][0])return false;
      if(!direction)direction=v.map(x=>divide(x,v[axis]));
      else if(v.some((x,j)=>compare(x,times(direction![j],v[axis]))!==0n))return false;
    }
  }
  return true;
}

// The reduced lex basis expresses every linear leading variable as a
// polynomial in the remaining ones. Solve the residual equalities and
// open conditions on a complete real line or a projective line, then
// lift ALL coordinates in the same isolated algebraic extension.
export function realCurveWitness(equations:P[],open:P[][],count:number){
  const graph=new Map<number,P>(),closed:P[]=[];
  for(const p of equations){
    const head=leading(p);
    if(degree(head.powers)===1)graph.set(head.powers.indexOf(1),p);
    else closed.push(p);
  }
  const tests=[...closed,...open.flat()],active=new Set<number>();
  const all=[...equations,...open.flat()];
  if(all.reduce((n,p)=>n+p.size,0)>1200)return;
  for(const p of all)for(const term of p.values()){
    if(degree(term.powers)>256||term.value.some(x=>x.toString(2).length>4096))return;
    if(graph.size&&term!==leading(p)&&term.powers.some((k,i)=>k&&graph.has(i)))return;
  }
  for(const p of tests)for(const {powers} of p.values())powers.forEach((k,i)=>{if(k)active.add(i);});
  if(!active.size||[...active].some(i=>graph.has(i)))return;
  const [x,y]=active;
  const projective=active.size===2&&tests.every(p=>!p.size||[...p.values()].every(t=>degree(t.powers)===degree(leading(p).powers)));
  if(!projective&&active.size>1&&!unidirectional(tests,x))return;

  // axis=-1 denotes evaluation at the origin. Set "fixed" to one
  // in the corresponding affine coordinate chart, all other axes to 0.
  function line(axis:number,fixed=-1){
    function slice(p:P,solved=false){
      const row:Poly=[],head=solved?leading(p):undefined;
      for(const term of p.values()){
        if(term===head||term.powers.some((k,j)=>k&&j!==axis&&j!==fixed))continue;
        const k=term.powers[axis]??0;
        while(row.length<=k)row.push(zero);
        row[k]=plus(row[k],head?divide(negate(term.value),head.value):term.value);
      }
      return trim(row);
    }
    const map=Array.from({length:count},(_,i)=>graph.has(i)?slice(graph.get(i)!,true):
      i===axis?[zero,one]:i===fixed?[one]:[]);
    const rational=(x:Q)=>map.map(p=>encode(valueAt(p,x)));
    const gcd=(list:P[])=>list.reduce<Poly>((g,p)=>g.length===1?g:common(g,slice(p)),[]);
    const g=gcd(closed),excluded=open.map(gcd);
    if(g.length===1||excluded.some(h=>!h.length))return false;
    if(!g.length){
      const degree=excluded.reduce((n,h)=>n+h.length-1,0);
      if(degree>2048)throw new Error('实分支取值超出预算');
      for(let k=0;k<=degree;k++){
        const x:Q=[BigInt(k),1n];
        if(excluded.every(p=>valueAt(p,x)[0]))return rational(x);
      }
      return false;
    }
    const forbidden=excluded.map(h=>rootTest(common(g,h)));
    const {factors,roots}=decompose(g);
    const root=roots.find(({interval})=>forbidden.every(test=>!test(interval)));
    if(!root)return false;
    const [lo,hi]=root.interval;
    if(!compare(lo,hi))return rational(lo);
    return isolatedCoordinates(factors,map)(root.multiplicity,encode(lo),encode(hi))??true;
  }
  return projective?line(-1)||line(-1,x)||line(x,y):line(x);
}
