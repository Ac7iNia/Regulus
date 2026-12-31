import {constant,leading,type Ring} from './ideal.ts';
import {gcd,type Polynomial as P} from './polynomial.ts';
import {divide,one} from './roots.ts';

export type Sign=-1|0|1;
export type Condition=Sign|'nonzero';
export type FibreTest={row:P[];condition:Condition};

// A coefficient may vanish under specialization. Consult the lower
// dimensional sign oracle before using any degree or dividing by a pivot.
// Every queried polynomial has one fewer active variable.
export function realFibre(ring:Ring,tests:FibreTest[],sign:(p:P)=>Sign){
  const zero:P=new Map(),unit=ring.scalar();
  const plus=(a:P,b:P)=>!a.size?b:!b.size?a:ring.sum(a,b);
  const mul=(a:P,b:P)=>!a.size||!b.size?zero:a===unit?b:b===unit?a:ring.mul(a,b);
  const opposite=(a:P)=>a.size?ring.scale(a,[-1n,1n]):a;
  const minus=(a:P,b:P)=>b.size?ring.sub(a,b):a;
  const top=(a:P[])=>a.at(-1)!;
  function trim(a:P[]){
    while(a.length&&!sign(top(a)))a.pop();
    return a;
  }
  // Dividing a whole remainder by positive rational content leaves
  // its signs unchanged and keeps later pseudo-products small.
  function primitive(a:P[]){
    let content=0n,d=1n;
    for(const p of a)for(const {value:[x,y]} of p.values()){
      content=gcd(content,x);
      d=d/gcd(d,y)*y;
      if(d>=1n<<4096n)throw new Error('实根计数分母超出预算');
    }
    return !content||content===d?a:a.map(p=>p.size?ring.scale(p,[d,content]):zero);
  }
  function product(a:P[],b:P[]){
    if(!a.length||!b.length)return [];
    ring.spend(a.length*b.length);
    const out=Array<P>(a.length+b.length-1).fill(zero);
    for(let i=0;i<a.length;i++)if(a[i].size)for(let j=0;j<b.length;j++)if(b[j].size)
      out[i+j]=plus(out[i+j],mul(a[i],b[j]));
    return out;
  }
  function derivative(a:P[]){
    return a.slice(1).map((p,i)=>p.size?ring.scale(p,[BigInt(i+1),1n]):zero);
  }

  // Ordinary division by a rational leading coefficient. For parameter
  // coefficients multiply by |lead| at each step, so the remainder has
  // exactly the sign of the ordinary one throughout this branch.
  function remainder(a:P[],b:P[]){
    const r=a.slice(),lead=top(b),s=sign(lead);
    if(!s)throw new Error('实根计数遇到零主元');
    const inv=constant(lead)?divide(one,leading(lead).value):undefined;
    const scale=s===1?lead:opposite(lead);
    while(r.length>=b.length){
      const shift=r.length-b.length,c=r.pop()!;
      if(!c.size)continue;
      const q=inv?ring.scale(c,inv):s===1?c:opposite(c);
      ring.spend(r.length+1);
      for(let j=0;j<r.length;j++){
        const x=inv?r[j]:mul(r[j],scale);
        r[j]=j<shift?x:minus(x,mul(q,b[j-shift]));
      }
    }
    return primitive(trim(r));
  }

  const equal:P[][]=[],strict:P[][]=[],open:P[][]=[];
  for(const {row,condition} of tests){
    const p=trim(row.slice());
    if(p.length<2){
      const s=p.length?sign(p[0]):0;
      if(condition==='nonzero'?!s:s!==condition)return false;
    }else if(condition===0)equal.push(p);
    else if(condition==='nonzero')open.push(p);
    else strict.push(condition===1?p:p.map(opposite));
  }
  equal.sort((a,b)=>a.length-b.length);
  let f=equal.shift();
  if(!f){
    // Strict inequalities define an open set. A finite number of deleted
    // points cannot exhaust it. Unbounded intervals are decided at the
    // two infinities. Every bounded component between consecutive roots
    // contains a critical point of the product (Rolle's theorem).
    if(strict.every(p=>sign(top(p))>0)||
      strict.every(p=>sign(top(p))===(p.length%2?1:-1)))return true;
    open.length=0;
    f=derivative(strict.reduce(product));
    if(f.length<2)return false;
  }
  const pivot=f;
  if(pivot.length===2){
    const at=(p:P[])=>sign(remainder(p,pivot)[0]??zero);
    return equal.every(p=>!at(p))&&strict.every(p=>at(p)>0)&&open.every(p=>at(p)!==0);
  }
  const df=derivative(pivot);

  // Sturm-Tarski query: sum sign(q) over DISTINCT real roots of f.
  // At a root of multiplicity m the rational function f' q/f has
  // residue m q(root). Common factors and multiple roots are harmless.
  function query(q:P[]){
    let a=pivot,b=remainder(product(df,q),a),total=0;
    while(b.length){
      const same=sign(top(a))===sign(top(b));
      if(a.length%2!==b.length%2)total+=same?1:-1;
      [a,b]=[b,remainder(a,b).map(opposite)];
    }
    return total;
  }

  // Products of signs are signs of products. The following weights
  // count precisely the admissible roots, scaled by 2^strict.length:
  // nonzero q -> sign(q^2), simultaneous zeros -> 1-sign(sum q^2),
  // positive q -> sign(q)+sign(q^2).
  const guard=open.reduce(product,[unit]);
  let extra:P[]=[];
  for(const p of equal){
    const v=product(p,p);
    extra=Array.from({length:Math.max(extra.length,v.length)},(_,i)=>plus(extra[i]??zero,v[i]??zero));
  }
  function count(i:number,q:P[]):number{
    ring.spend(1);
    if(i===strict.length)return query(q)-(extra.length?query(product(q,extra)):0);
    const linear=product(q,strict[i]);
    const n=count(i+1,linear)+count(i+1,product(linear,strict[i]));
    if(!Number.isSafeInteger(n))throw new Error('实根符号条件过多');
    return n;
  }
  return count(0,product(guard,guard))>0;
}
