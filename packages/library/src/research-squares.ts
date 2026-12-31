import {Ring} from './ideal.ts';
import {plus,times,type Rational as Q,type Polynomial as P} from './polynomial.ts';
import {compare,divide,encode,negate,zero} from './roots.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {checkedPoint} from './research-affine.ts';
import type {Decision} from './research-real.ts';

function fixedSquare(p:P){
  const terms=[...p.values()],t=terms.find(t=>t.powers.includes(2));
  if(!t||t.powers.reduce((a,b)=>a+b,0)!==2||
    terms.some(u=>u!==t&&u.powers.some(Boolean)))return;
  const c=terms.find(u=>u!==t)?.value??zero;
  return {axis:t.powers.indexOf(2),value:divide(negate(c),t.value)};
}
function root(n:bigint){
  if(!n)return 0n;
  let x=1n<<BigInt(Math.ceil(n.toString(2).length/2));
  while(x*x>n)x=(x+n/x)/2n;
  return x*x===n?x:undefined;
}
function rationalRoot([a,b]:Q):Q|undefined{
  const x=root(a),y=root(b);
  return x!==undefined&&y!==undefined?[x,y]:undefined;
}

// Separable equations x_i²=q_i need not generate an extension of degree
// 2^n. Even for dependent radicals the sign of A+B√q follows from their
// individual signs and, only when opposite, the sign of A²-qB².
export function fixedSquares(r:Ring,rows:Constraint[]):Decision|undefined{
  const n=r.names.length,squares=new Map<number,Q>();
  for(const row of rows)if(row.op==='='){
    const square=fixedSquare(row.p);
    if(!square)continue;
    const {axis,value}=square,old=squares.get(axis);
    if(value[0]<0n||old&&compare(old,value)!==0n)return {kind:'excluded',lines:['平方约束矛盾']};
    squares.set(axis,value);
  }
  if(squares.size!==n)return;
  let fuel=60000;
  const q=r.names.map((_,i)=>squares.get(i)!);
  const signs=Array<bigint>(n).fill(1n);
  const work=new Ring(r.names);
  function reduce(p:P){
    const result:P=new Map();
    for(const t of p.values()){
      let c=t.value;
      const powers=t.powers.map((k,i)=>{
        for(let m=2;m<=k;m+=2){
          c=times(c,q[i]);
          if(c.some(v=>v.toString(2).length>4096))throw new Error('平方代入系数过大');
        }
        return k%2;
      });
      const key=powers.join();
      const value=plus(result.get(key)?.value??zero,c);
      if(value[0])result.set(key,{value,powers});else result.delete(key);
    }
    return result;
  }
  function sign(p:P):bigint{
    fuel-=p.size+1;
    if(fuel<0)throw new Error('平方约束判号超出预算');
    if(!p.size)return 0n;
    const variable=[...p.values()].find(t=>t.powers.includes(1));
    if(!variable){
      const c=[...p.values()][0].value[0];
      return c<0n?-1n:1n;
    }
    const j=variable.powers.indexOf(1),a:P=new Map(),b:P=new Map();
    for(const [key,t] of p)if(!t.powers[j])a.set(key,t);
    else{
      const powers=t.powers.slice();powers[j]=0;
      b.set(powers.join(),{powers,value:t.value});
    }
    const sa=sign(a),sb=sign(b)*signs[j];
    if(!sa)return sb;
    if(!sb||sa===sb)return sa;
    const norm=work.sub(work.mul(a,a),work.scale(work.mul(b,b),q[j]));
    return sa*sign(reduce(norm));
  }
  const tests=rows.map(c=>{
    const p=reduce(c.p);
    let last=-1;
    for(const t of p.values())last=Math.max(last,t.powers.lastIndexOf(1));
    return {p,last,op:c.op};
  });
  function visit(k:number):boolean{
    if(!tests.every(({last,p,op})=>last!==k-1||accepts(op,sign(p))))return false;
    if(k===n)return true;
    for(const s of q[k][0]?[1n,-1n]:[0n]){
      signs[k]=s;
      if(visit(k+1))return true;
    }
    return false;
  }
  if(!visit(0))return {kind:'excluded',lines:['全部实平方根组合都不满足条件']};
  const values=q.map((v,i)=>{
    const x=rationalRoot(v);
    return x&&signs[i]<0n?negate(x):x;
  });
  if(values.every(v=>v!==undefined))return checkedPoint(r,rows,values);
  const coordinates=r.names.map((_,i)=>values[i]?encode(values[i]):(signs[i]<0n?'-':'')+'sqrt('+encode(q[i])+')');
  const witness=r.names.map((name,i)=>name+' = '+coordinates[i]);
  return {kind:'example',lines:witness,witness,coordinates,signs:tests.map(test=>sign(test.p))};
}
