import {univariate as u,type Ring} from '@projective3d/library';
import {directionRing} from './singular-directions.ts';
import {eliminate} from './fano-quotient.ts';

type Poly=u.Poly;
type Row={weight:number;p:Poly};

// A separating element for a reduced d-dimensional Q-algebra must have
// d independent powers. The rows below are echelon vectors in Q[T]/f,
// so extracting just their pivot coordinates is injective on the span.
function separator(r:Ring,f:Poly,basis:Poly[],base?:Poly,known?:Poly){
  const d=basis.length;
  if(d===1)return {parameter:[],polynomial:[u.zero,u.one],base};
  // If every sheet is already invariant, T itself separates the
  // orbits. A new primitive element can have unnecessarily tall powers.
  if(d===f.length-1)return {parameter:[u.zero,u.one],polynomial:f,base};
  const a=directionRing(r,f);
  // A pair of distinct embeddings excludes at most d-2 choices of c.
  for(let c=0;c<=(d-2)*d*(d-1)/2;c++){
    let p:Poly=known??[];
    if(!known)for(let i=d-1;i>0;i--)p=a.reduce(u.add(basis[i],u.scale(p,[BigInt(c),1n])));
    const powers:Poly[]=[[u.one]];
    for(let k=1;k<=d;k++)powers.push(a.mul(p,powers[k-1]));
    const rows=basis.map(q=>[...powers,base??[]].map(b=>b[q.length-1]??u.zero));
    if(eliminate(r,rows,true).rank!==d){
      if(known)throw new Error('分支前缀参数未能分离');
      continue;
    }
    const polynomial=[...rows.map(row=>u.negate(row[d])),u.one];
    if(a.substitute(polynomial,p).length)throw new Error('分支不变参数未通过回代');
    const coordinate=base&&u.trim(rows.map(row=>row[d+1]));
    if(base&&u.add(a.substitute(coordinate!,p),base.map(u.negate)).length)
      throw new Error('分支基点嵌入未通过回代');
    return {parameter:p,polynomial,base:coordinate};
  }
  throw new Error('分支不变参数未能分离');
}

// In the reduced sheet algebra the coefficient of t^k has weight k
// under t -> zeta*t. After adjoining all coefficients through order k,
// the weight-zero part is exactly the algebra of prefix orbits. Its
// real embeddings count conjugation-stable orbits, even if every sheet
// representing a real branch lies over a negative transverse coordinate.
export function orbitLevels(r:Ring,f:Poly,jets:Poly[][],e:number,branches:number,parameters:Poly[],base?:Poly){
  const a=directionRing(r,f),basis:Row[]=[];
  const pivots=new Map<number,Map<number,Poly>>();
  function include(p:Poly,w:number){
    const weight=w%e,rows=pivots.get(weight)??new Map<number,Poly>();
    while(p.length){
      r.spend(p.length);
      const q=rows.get(p.length),c=p.at(-1)!;
      if(!q){
        p=a.reduce(u.scale(p,u.divide(u.one,c)));
        rows.set(p.length,p);
        pivots.set(weight,rows);
        basis.push({p,weight});
        if(basis.length>=f.length)throw new Error('分歧系数的权空间维数不一致');
        return true;
      }
      p=a.reduce(u.add(p,u.scale(q,u.negate(c))));
    }
    return false;
  }
  function adjoin(p:Poly,power:number){
    if(!include(p,power))return;
    // The old span is an algebra. Close under multiplication by the
    // new generator, including every newly inserted echelon vector.
    for(let i=1;i<basis.length;i++){
      const q=basis[i];
      include(a.mul(p,q.p),power+q.weight);
    }
  }
  include([u.one],0);
  if(base)adjoin(base,0);
  const levels=[];
  let previous:ReturnType<typeof separator>|undefined;
  for(const [k,row] of jets.entries()){
    const before=basis.length,power=k+1;
    for(const p of row)adjoin(p,power);
    if(before!==basis.length){
      const invariant=basis.filter(q=>!q.weight).map(q=>q.p);
      // A prefix before the first ramification already has a separating
      // element. A later refinement of sheets may also leave the orbit
      // algebra unchanged, in which case its coordinates remain valid.
      if(previous?.polynomial.length!==invariant.length+1)
        previous=separator(r,f,invariant,base,invariant.length===basis.length?parameters[k]:undefined);
      levels.push({power,...previous});
    }
  }
  if(basis.length!==f.length-1||levels.at(-1)?.polynomial.length!==branches+1)
    throw new Error('分支不变参数与轨道数不一致');
  return levels;
}
