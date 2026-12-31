import {oversizedCoefficient,type Ring} from './ideal.ts';
import {add,type Poly} from './roots.ts';
import type {SelectedField} from './selected-field.ts';

// u + v t in K[t]/(t²-d). In particular d=-1 gives complex arithmetic
// over the selected real field. This does not require d to be a nonsquare.
export type Pair=[Poly,Poly];
export type Row=Map<string,{powers:number[];value:Poly}>;

export function evaluateRows(r:Ring,field:Pick<SelectedField,'mul'>,d:Poly,point:Pair[]){
  function checked(p:Poly){
    if(p.some(oversizedCoefficient))throw new Error('分块回代系数位长超出预算');
    return p;
  }
  function mul([a,b]:Pair,[x,y]:Pair):Pair{
    r.spend(1+(a.length+b.length)*(x.length+y.length));
    return [checked(add(field.mul(a,x),field.mul(d,field.mul(b,y)))),
      checked(add(field.mul(a,y),field.mul(b,x)))];
  }
  const powers=point.map(v=>new Map<number,Pair>([[1,v]]));
  function power(i:number,n:number):Pair{
    const known=powers[i].get(n);
    if(known)return known;
    const half=power(i,Math.floor(n/2)),square=mul(half,half);
    const value=n%2?mul(square,point[i]):square;
    powers[i].set(n,value);
    return value;
  }
  return (row:Row):Pair=>{
    let u:Poly=[],v:Poly=[];
    for(const {powers,value} of row.values()){
      let term:Pair=[value,[]];
      for(const [i,n] of powers.entries())if(n)term=mul(term,power(i,n));
      u=checked(add(u,term[0]));
      v=checked(add(v,term[1]));
    }
    return [u,v];
  };
}
