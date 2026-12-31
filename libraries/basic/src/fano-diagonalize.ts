import type {Equation,KernelPort} from '@projective3d/contracts';
import {coefficient,Ring,times,univariate as poly,type Rational as Q} from '@projective3d/library';
import {axes,FormArithmetic,pair,polynomial} from './singular-polynomial.ts';
import {Linear,tr,zero,type Mat} from './projective/dynamics-linear.ts';
import {eigenFrame} from './projective/dynamics-frame.ts';
import {modelImage} from './classic-cubics.ts';
import {diagonalLines} from './fano-diagonal.ts';
import {binaryBlocks} from './fano-blocks.ts';
import {separatedLines} from './fano-binary.ts';

const pairs=axes.flatMap(i=>axes.slice(i).map(j=>[i,j] as const));

// In degree d>=3 the Hessian of sum c_i L_i^d spans precisely four
// symmetric rank-one forms L_i L_i^T if the L_i are independent. Compute
// a basis directly from coefficients, with no numerical sampling.
function hessianSpan(e:Equation,work:Ring){
  const matrices=new Map<string,Q[]>();
  work.spend(e.terms.length*pairs.length);
  for(const {powers,coefficient:c} of e.terms){
    const value=coefficient(c);
    for(const [h,[i,j]] of pairs.entries()){
      const n=powers[i]*(powers[j]- +(i===j));
      if(!n)continue;
      const p=powers.slice();p[i]--;p[j]--;
      const key=p.join();
      let row=matrices.get(key);
      if(!row)matrices.set(key,row=Array<Q>(10).fill(poly.zero));
      row[h]=times(value,[BigInt(n),1n]);
    }
  }
  const basis:{pivot:number;row:Q[]}[]=[];
  for(const row of matrices.values()){
    for(const {pivot,row:b} of basis){
      const factor=row[pivot];
      if(factor[0])for(let j=pivot;j<10;j++)row[j]=poly.difference(row[j],times(factor,b[j]));
    }
    const pivot=row.findIndex(q=>q[0]!==0n);
    if(pivot<0)continue;
    if(basis.length===4)return;
    basis.push({pivot,row:row.map(q=>poly.divide(q,row[pivot]))});
  }
  if(basis.length!==4)return;
  return basis.map(({row})=>{
    const m=axes.map(()=>Array<string>(4).fill('0'));
    pairs.forEach(([i,j],h)=>m[i][j]=m[j][i]=poly.encode(row[h]));
    return m;
  });
}

function commonFrame(kernel:KernelPort,span:string[][][],field:FormArithmetic,e:Equation){
  const o=new Linear(kernel);
  function combination(t:number){
    return axes.map(i=>axes.map(j=>span.reduceRight((s,m)=>field.add(m[i][j],field.mul(String(t),s)),'0')));
  }
  // In the diagonalizing basis each entry is a polynomial of degree at
  // most three. Four nonvanishing and six separation conditions therefore
  // exclude at most twelve and eighteen integer choices respectively.
  const sample=(i:number)=>i%2?(i+1)/2:-i/2;
  let a:Mat|undefined;
  for(let i=0;i<=12;i++){
    const h=combination(sample(i));
    if(o.rank(h)===4){a=o.inv(h);break;}
  }
  if(!a)return;
  const endomorphisms=span.map(m=>o.mul(a,m));
  for(const [i,j] of pairs)if(i!==j){
    const [x,y]=[endomorphisms[i],endomorphisms[j]];
    if(!o.sub(o.mul(x,y),o.mul(y,x)).flat().every(zero))return;
  }
  if(e.degree===3){
    const inverse=a;
    const blocks=binaryBlocks(o,e,span,i=>o.mul(inverse,combination(sample(i))));
    if(blocks)return {blocks};
  }
  for(let i=0;i<=18;i++){
    const h=o.mul(a,combination(sample(i)));
    let p:Mat;
    try{p=eigenFrame(o,h).matrix!.entries;}
    catch{return;}
    if(!p.flat().every(z=>pair(z)[1]==='0'&&/^-?\d+(?:\/\d+)?$/.test(pair(z)[0])))return;
    if(span.every(m=>o.mul(o.mul(tr(p),m),p).every((row,r)=>row.every((z,s)=>r===s||zero(z)))))
      return {entries:p};
  }
}

export function diagonalizedLines(kernel:KernelPort,e:Equation){
  const span=hessianSpan(e,new Ring(['t']));
  if(!span)return;
  const field=new FormArithmetic(kernel),frame=commonFrame(kernel,span,field,e);
  if(!frame)return;
  if(frame.blocks)return separatedLines(kernel,frame.blocks.form,frame.blocks.entries);
  const entries=frame.entries;
  // All mixed second partials vanish identically after the substitution,
  // so the values at the new coordinate axes give *all* coefficients.
  const f=polynomial(e),terms=tr(entries).map(([x,y,z,w],i)=>({
    powers:axes.map(j=>i===j?e.degree:0),
    coefficient:field.at([x,y,z,w])(f)[0]
  }));
  if(terms.some(t=>t.coefficient==='0'))return;
  const lines=diagonalLines(kernel,{degree:e.degree,terms})!;
  const image=modelImage(kernel,{dimension:0,entries},'point');
  return lines.map(({u,v})=>({u:image(u),v:image(v)}));
}
