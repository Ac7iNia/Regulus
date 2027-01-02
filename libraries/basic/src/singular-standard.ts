import type {Ring} from '@projective3d/library';

// Keys compare first by increasing total degree, then by reverse
// variable order. Smaller key = local leading term. No arithmetic
// on exponents is accepted once a carry could reach another axis.
const base=4096,layer=base**3;
// The fourth exponent is determined by the total and the other three.
// Keep the original keys for plane and space germs. Even at total
// degree 4095 the packed key uses at most 48 bits.
const steps=[layer+1,layer+base,layer+base**2,layer];
export const key=(i:number)=>steps[i];
export const order=(k:number)=>Math.floor(k/layer);
const digit=(k:number,i:number)=>Math.floor(k/base**i)%base;
export const power=(k:number,i:number)=>i===3?order(k)-digit(k,0)-digit(k,1)-digit(k,2):digit(k,i);
export function lead<T>(row:Map<number,T>){
  let first=Infinity;
  for(const k of row.keys())if(k<first)first=k;
  return first;
}
export function shifted(key:number,shift:number){
  if(order(key)+order(shift)>=base)throw new Error('局部标准基中间次数超出预算');
  return key+shift;
}

type Row<T>=Map<number,T>;
type Arithmetic<T>={
  unit:T;
  mul:(x:T,y:T)=>T;
  neg:(x:T)=>T;
  inverse:(x:T)=>T;
  accumulate:(row:Row<T>,k:number,c:T)=>void;
};
type Divisor<T>={head:number;gap:number;row:Row<T>};
type Critical<T>={a:Divisor<T>;b:Divisor<T>;lcm:number};

// The complement of a zero-dimensional monomial ideal breaks into
// disjoint boxes. During projection only change the active generators
// at their actual exponents. The cost is independent of each side length.
function staircase(r:Ring,heads:number[],n:number,precision:number){
  if(heads.includes(0))return 0;
  const powers=heads.map(k=>Array.from({length:n},(_,i)=>power(k,i)));
  const bounds=Array<number>(n).fill(Infinity);
  for(const p of powers){
    const axis=p.findIndex(Boolean);
    if(axis>=0&&p.every((v,i)=>!v||i===axis))bounds[axis]=Math.min(bounds[axis],p[axis]);
  }
  if(bounds.some(v=>!Number.isFinite(v)))return;
  const mixed=powers.filter(p=>p.every((v,i)=>v<bounds[i]));
  let last=-1;
  function count(rows:number[][],i:number,top:number):number{
    r.spend(rows.length+1);
    if(!i){
      let end=bounds[0];
      for(const p of rows)end=Math.min(end,p[0]);
      if(end)last=Math.max(last,top+end-1);
      return end;
    }
    const cuts=[...new Set([0,bounds[i],...rows.map(p=>p[i])])].sort((a,b)=>a-b);
    let sum=0;
    for(let j=1;j<cuts.length;j++){
      r.spend(rows.length);
      sum+=(cuts[j]-cuts[j-1])*count(rows.filter(p=>p[i]<=cuts[j-1]),i-1,top+cuts[j]-1);
    }
    return sum;
  }
  const size=count(mixed,n-1,0);
  // If every standard monomial has degree < N-1 then
  // m^(N-1) lies in I + m^N. Nakayama gives m^(N-1) in I
  // locally, so the truncated ideal certifies the exact same length.
  if(last<precision-1)return size;
}

// Mora's weak normal form in the local ring at zero. If reduction would
// increase ecart (highest degree minus initial order), remember the
// current dividend for this reduction only. Using that extra divisor
// corresponds to multiplying the original dividend by a local unit.
export function localBasis<T>(r:Ring,n:number,a:Arithmetic<T>,precision=Infinity,module=false){
  if(n!==2&&n!==3&&n!==4)throw new Error('局部坐标数须为 2, 3 或 4');
  if(module&&n!==4)throw new Error('局部变形模须在三个坐标上计算');
  // For a free module of rank two the last digit is a component
  // marker. It enters the local order but can never be multiplied.
  const divides=(a:number,b:number)=>a<=b&&power(a,0)<=power(b,0)&&power(a,1)<=power(b,1)&&
    power(a,2)<=power(b,2)&&(n<4||(module?power(a,3)===power(b,3):power(a,3)<=power(b,3)));
  const basis:Divisor<T>[]=[],pending:Critical<T>[]=[];
  function inspect(row:Row<T>){
    let head=Infinity,last=0;
    for(const k of row.keys()){
      if(k<head)head=k;
      if(k>last)last=k;
    }
    return {head,gap:order(last)-order(head)};
  }
  function normalize(row:Row<T>):Divisor<T>{
    const info=inspect(row),pivot=row.get(info.head)!;
    // A monomial times a unit generates precisely the monomial ideal
    // in this localization, even if that unit has zeros elsewhere.
    if(row.size===1||[...row.keys()].every(k=>divides(info.head,k)))
      return {head:info.head,gap:0,row:new Map([[info.head,a.unit]])};
    if(pivot!==a.unit){
      const scale=a.inverse(pivot);
      for(const [k,c] of row)row.set(k,k===info.head?a.unit:a.mul(c,scale));
    }
    return {...info,row};
  }
  function tail(row:Row<T>,g:Divisor<T>,lcm:number,scale:T){
    r.spend(g.row.size);
    const shift=lcm-g.head;
    for(const [k,c] of g.row)if(k!==g.head&&order(k)+order(shift)<precision)
      a.accumulate(row,shifted(k,shift),a.mul(c,scale));
  }
  function reduce(input:Row<T>){
    const row=new Map(input),allowed=basis.slice();
    if(precision!==Infinity)for(const k of row.keys())if(order(k)>=precision)row.delete(k);
    // Strip known monomial multiples before computing ecart. An
    // independent high power should not raise the ecart of a shorter
    // subsystem or force all intermediate orders to be enumerated.
    for(const g of basis)if(g.row.size===1){
      r.spend(row.size);
      for(const k of row.keys())if(divides(g.head,k))row.delete(k);
    }
    while(row.size){
      r.spend(row.size+allowed.length);
      const {head,gap}=inspect(row);
      let reducer:Divisor<T>|undefined;
      for(const g of allowed)if(divides(g.head,head)&&(!reducer||g.gap<reducer.gap||
        g.gap===reducer.gap&&g.row.size<reducer.row.size))reducer=g;
      if(!reducer)break;
      if(reducer.gap>gap)allowed.push(normalize(new Map(row)));
      const factor=a.neg(row.get(head)!);
      row.delete(head);
      tail(row,reducer,head,factor);
    }
    return row;
  }
  function insert(input:Row<T>){
    const remainder=reduce(input);
    if(!remainder.size)return;
    const b=normalize(remainder);
    r.spend(basis.length+1);
    for(const g of basis){
      if(module&&power(g.head,3)!==power(b.head,3))continue;
      let gcd=0;
      for(let i=0;i<n;i++)gcd+=Math.min(power(g.head,i),power(b.head,i))*key(i);
      // Coprime leading monomials give the standard product syzygy,
      // whose remaining summands are strictly later in the local order.
      // Tails in another component invalidate the product criterion.
      if(!module&&!gcd)continue;
      // In the truncated ring every S-pair involving a generator
      // of m^N vanishes modulo m^N, without enumerating its powers.
      if(order(g.head-gcd)+order(b.head)>=precision)continue;
      pending.push({a:g,b,lcm:shifted(g.head-gcd,b.head)});
    }
    basis.push(b);
  }
  function include(input:Row<T>[]){
    for(const row of input)if(row.size)insert(row);
    while(pending.length){
      const pair=pending.pop()!;
      const s:Row<T>=new Map();
      tail(s,pair.a,pair.lcm,a.unit);
      tail(s,pair.b,pair.lcm,a.neg(a.unit));
      insert(s);
    }
  }
  function length(){
    if(!module)return staircase(r,basis.map(g=>g.head),n,precision);
    let total=0;
    for(const i of [0,1]){
      const heads=basis.filter(g=>power(g.head,3)===i).map(g=>g.head-i*key(3));
      const size=staircase(r,heads,3,precision-i);
      if(size===undefined)return;
      total+=size;
    }
    return total;
  }
  // Once the finite staircase certifies m^(N-1)=0, exact normal
  // forms in that quotient need neither Mora unit multiples nor the
  // top layer of the jet. The principal ideal generated by f is the
  // smallest linear span of its class closed under all coordinates.
  function lengthAfter(f:Row<T>){
    if(module||!Number.isFinite(precision))return;
    const size=length();
    if(size===undefined)return;
    const last=precision-2,span=new Map<number,Row<T>>();
    function insertClass(row:Row<T>){
      const reduced:Row<T>=new Map();
      while(row.size){
        r.spend(row.size+basis.length);
        const k=lead(row),c=row.get(k)!;
        row.delete(k);
        if(order(k)>last)break;
        const divisor=basis.find(g=>divides(g.head,k));
        if(divisor){
          const shift=k-divisor.head,scale=a.neg(c);
          r.spend(divisor.row.size);
          for(const [l,d] of divisor.row)if(l!==divisor.head&&order(l)+order(shift)<=last)
            a.accumulate(row,shifted(l,shift),a.mul(scale,d));
        }else reduced.set(k,c);
      }
      while(reduced.size){
        r.spend(reduced.size);
        const k=lead(reduced),c=reduced.get(k)!,pivot=span.get(k);
        reduced.delete(k);
        if(!pivot){
          if(reduced.size){
            const scale=a.inverse(c);
            for(const [l,d] of reduced)reduced.set(l,a.mul(d,scale));
          }
          reduced.set(k,a.unit);
          span.set(k,reduced);
          return;
        }
        r.spend(pivot.size);
        const scale=a.neg(c);
        for(const [l,d] of pivot)if(l!==k)a.accumulate(reduced,l,a.mul(scale,d));
      }
    }
    insertClass(new Map(f));
    // Map iteration visits appended rows. Every new pivot is a distinct
    // standard monomial, so the closure takes at most 'size' iterations.
    for(const row of span.values())for(let i=0;i<n;i++){
      const next:Row<T>=new Map();
      for(const [k,c] of row)if(order(k)<last)next.set(shifted(k,key(i)),c);
      insertClass(next);
    }
    return size-span.size;
  }
  function initial(){
    if(module||precision!==Infinity)throw new Error('切锥需要完整局部标准基');
    return basis.map(({head,row})=>new Map([...row].filter(([k])=>order(k)===order(head))));
  }
  // A one-dimensional monomial degeneration has one generic length
  // per coordinate axis. Localize at each axis by dropping that power.
  // Any unbounded slice witnesses dimension greater than one.
  function curveMultiplicity(){
    if(module||n!==3||precision!==Infinity)return;
    let m=0;
    for(let i=0;i<3;i++){
      const [j,k]=[0,1,2].filter(v=>v!==i);
      const heads=basis.map(({head})=>key(0)*power(head,j)+key(1)*power(head,k));
      const size=staircase(r,heads,2,Infinity);
      if(size===undefined)return;
      m+=size;
    }
    return m||undefined;
  }
  return {include,reduce,length,lengthAfter,initial,curveMultiplicity};
}

// With mu already certified, reduce (f,df) directly. Each proposed
// truncation is accepted only after the Nakayama staircase check.
export function planeTjurina<T>(r:Ring,m:number,a:Arithmetic<T>,generators:Row<T>[]){
  for(let precision=2*m+1;precision<=3*m+1;precision+=Math.ceil(m/2)){
    const jet=localBasis(r,2,a,precision);
    jet.include(generators);
    const tau=jet.length();
    if(tau!==undefined)return tau;
  }
}
