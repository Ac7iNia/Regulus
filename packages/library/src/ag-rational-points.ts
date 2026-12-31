import {constant,univariate,type Ring} from './ideal.ts';
import {changeVariables} from './ag-change.ts';
import {encode,one,rationalRoots,zero} from './roots.ts';
import type {Polynomial as P,Rational} from './polynomial.ts';

// Optional witnesses for a locus already known to be finite. Missing
// rational witnesses never prove emptiness or determine a total degree.
export function finiteRationalPoints(r:Ring,forms:P[],projective:boolean):string[][]{
  const n=r.names.length,points:string[][]=[];
  if(n>4||forms.length>16||forms.some(f=>f.size>64))return points;
  const lex=r.fork(r.names,'lex');
  const values=r.names.map(()=>zero);
  let visits=0;
  function visit(axis:number,rows:P[]){
    if(++visits>48||points.length>=16)return;
    if(axis<0){
      const check=changeVariables(r,forms,lex,values.map(q=>lex.scalar(q)));
      if(check.every(p=>!p.size))points.push(values.map(encode));
      return;
    }
    const variables=values.map((q,i)=>i<=axis?lex.variable(i):lex.scalar(q));
    const basis=lex.basis(changeVariables(lex,rows,lex,variables));
    if(basis.some(constant))return;
    // In lex order, after fixing the last axes, the remaining rightmost
    // variable has a univariate relation on every nonempty finite fibre.
    const f=basis.find(p=>[...p.values()].every(t=>t.powers.every((k,i)=>!k||i===axis)));
    if(!f)return;
    const poly=univariate(f,axis);
    if(poly.length>9)return;
    const bits=poly.reduce((s,q)=>s+q[0].toString(2).length+q[1].toString(2).length,0);
    if(bits>512)return;
    lex.spend(poly.length*poly.length*bits);
    let roots:Rational[];
    try{roots=rationalRoots(poly);}
    catch(error){
      // An isolation limit can leave a residual degree. Never catch the
      // shared request meter or a failed algebraic identity here.
      if(error instanceof Error&&/实根隔离/.test(error.message))return;
      throw error;
    }
    for(const root of roots){
      values[axis]=root;
      visit(axis-1,basis);
    }
  }
  if(projective){
    // Disjoint strata, normalized at the last nonzero coordinate.
    for(let pivot=n-1;pivot>=0;pivot--){
      values.fill(zero);
      values[pivot]=one;
      visit(pivot-1,forms);
    }
  }else visit(n-1,forms);
  return points;
}
