import {coefficient,refineNonRealDisk,times,univariate as u,type Ring,type RootDisk} from '@projective3d/library';
import {images} from './fano-isolated.ts';
import {selectedRoot} from './fano-resolvent.ts';

type Root={interval:string[]}|{disk:RootDisk};

// Q factors as L*M over C. On L=0 the gradient of Q is proportional
// to dL, and similarly for M. In the chart Q_i + t Q_j = 1 the two
// independent rows force V=Q_j to take exactly two distinct values.
// Their midpoint is rational even when conjugation exchanges L and M.
export function cuspBranches(r:Ring,f:u.Poly,roots:Root[],v:u.Poly,mul:(a:u.Poly,b:u.Poly)=>u.Poly){
  const i=v.findIndex(([c],k)=>k>0&&!!c);
  if(i<0)return;
  const square=mul(v,v);
  const mid=times(u.divide(square[i]??u.zero,v[i]),[1n,2n]);
  const g=u.add(v,[u.negate(mid)]);
  const check=mul(g,g);
  if(check.length!==1)return;
  const [n,d]=check[0],axis=n<0n?1:0;
  // Scale tiny square roots up before outward rounding to a dyadic box.
  const row=(n<0n?-n:n)<d?u.scale(g,[d,1n]):g;
  if(row.some(([a,b])=>a<=-(1n<<8192n)||a>=1n<<8192n||b>=1n<<8192n))return;
  const signs:number[]=[];
  for(const [i,root] of roots.entries()){
    let sign=0;
    if('interval' in root){
      if(axis)return;
      r.spend(6*row.length);
      const [a,b]=root.interval.map(coefficient);
      sign=Number(selectedRoot(f,[a,b])(row));
    }else{
      for(const precision of [128,256,640,1536]){
        const disk=precision===128?root.disk:refineNonRealDisk(f,root.disk,precision,r);
        if(!disk)return;
        const [a,b]=images(r,[row],disk,precision)[0][axis];
        if(a>0n||b<0n){sign=a>0n?1:-1;break;}
      }
    }
    if(!sign)return;
    // Nonreal disks are returned in adjacent conjugate pairs.
    if('disk' in root&&i%2&&sign!==(axis?-signs[i-1]:signs[i-1]))return;
    signs.push(sign);
  }
  if(signs.filter(x=>x>0).length===3)return signs;
}
