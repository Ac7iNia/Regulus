import {mathLimits} from '@projective3d/contracts';
import type {Ring} from './ideal.ts';
import type {Row} from './quadratic-values.ts';
import {encode} from './roots.ts';
import {selectedGraph} from './selected-complex.ts';

type Pair=readonly [string,string];
const one:Pair=['1','0'];

// The graph is already a relation of the verified lex basis. Evaluate
// its polynomials in exact scalar syntax when a lifted block contains a
// radical over a selected root, which is not a coefficient-field atom.
export function complexGraph(r:Ring,maps:Row[],parts:readonly (readonly string[])[]){
  const sources=parts.flat();
  const extended=sources.some(s=>s.includes('alg(extended;'))&&sources.every(s=>!/alg\((?!extended;)/.test(s));
  const dense=maps.some(row=>[...row.values()].some(t=>t.powers.some(k=>k>3)));
  const compact=sources.some(s=>/alg\(extended;([^;()]*;){4}/.test(s));
  if(extended&&(dense||compact))return selectedGraph(r,maps,parts.map(([x,y]):Pair=>[x,y]));
  function charge(n:number){
    r.spend(1+Math.ceil(n/64));
    if(n>mathLimits.scalar)throw new Error('分块代入的根式长度超出预算');
  }
  function add(a:string,b:string){
    if(a==='0')return b;
    if(b==='0')return a;
    charge(a.length+b.length+1);
    return a+'+'+b;
  }
  function mul(a:string,b:string){
    if(a==='0'||b==='0')return '0';
    if(a==='1')return b;
    if(b==='1')return a;
    if(a===b){charge(a.length+4);return '('+a+')^2';}
    charge(a.length+b.length+5);
    return '('+a+')*('+b+')';
  }
  function product([a,b]:Pair,[c,d]:Pair):Pair{
    return [add(mul(a,c),mul('-1',mul(b,d))),add(mul(b,c),mul(a,d))];
  }
  const cache=parts.map(([u,v])=>new Map<number,Pair>([[0,one],[1,[u,v]]]));
  function power(i:number,n:number):Pair{
    const known=cache[i].get(n);
    if(known)return known;
    const half=power(i,Math.floor(n/2)),square=product(half,half);
    const result=n%2?product(square,power(i,1)):square;
    cache[i].set(n,result);
    return result;
  }
  return maps.map((row):Pair=>{
    let a='0',b='0';
    for(const {powers,value:[q]} of row.values()){
      let term:Pair=[encode(q),'0'];
      powers.forEach((k,i)=>{if(k)term=product(term,power(i,k));});
      a=add(a,term[0]);b=add(b,term[1]);
    }
    return [a,b];
  });
}
