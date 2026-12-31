import {mathLimits} from '@projective3d/contracts';

// One slot each for triangular, orthogonal, fraction-free and polynomial
// reductions. Account for both the full key and retained data. These are
// conservative storage charges, not measurements of a particular JS heap.
export const matrixSlotBytes=mathLimits.matrixExtendedBytes/4;
const small=1n<<256n;
export const scalarStorage=(x:bigint)=>x>-small&&x<small?80:48+8*Math.ceil(x.toString(2).length/64);

// A slot is private to one algorithm. Keys and values are private snapshots,
// never caller-owned arrays. A failed computation cannot displace a valid one.
export class MatrixSnapshot<K,V>{
  private entry?:{key:K;value:V};
  private readonly equal:(a:K,b:K)=>boolean;
  constructor(equal:(a:K,b:K)=>boolean){this.equal=equal;}
  get(key:K){
    const old=this.entry;
    return old&&this.equal(key,old.key)?old.value:undefined;
  }
  save(key:K,value:V,bytes:number){
    if(Number.isSafeInteger(bytes)&&bytes>0&&bytes<=matrixSlotBytes)this.entry={key,value};
  }
}
