import {Ring,constant,leading} from './ideal.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {signCells} from './research-interval.ts';
import {divide,negate,one} from './roots.ts';
import type {Polynomial as P} from './polynomial.ts';

const sign=(v:bigint)=>v<0n?-1n:v>0n?1n:0n;
type Sign=(s:bigint[])=>bigint;
type Candidate={text:string;signs:bigint[]};
type Cut=Candidate&{row:number;branch:bigint;derivatives:bigint[]};

function radical(u:bigint,v:bigint,D:bigint,norm:bigint){
  // sign(u+v*sqrt(D)) from signs alone, norm = u^2-v^2*D.
  if(!v||!D)return u;
  if(!u||u===v)return v;
  return u*norm;
}

// A fiber contains linear and quadratic inequalities in x. Record the
// signs at every real root, and on its adjacent open intervals. All
// tests, including root order, are signs of polynomials in t alone.
export function parameterCells(r:Ring,input:Constraint[]){
  if(r.names.length!==2||input.some(c=>[...c.p.values()].some(t=>t.powers[0]>2)))return;
  if(input.length>11)throw new Error('参数分区超过预算');
  const [x,t]=r.names,ring=new Ring([t]);
  const polynomials:P[]=[],keys=new Map<string,number>();
  function register(p:P):Sign{
    if(!p.size)return ()=>0n;
    const factor=sign(leading(p).value[0]);
    if(constant(p))return ()=>factor;
    const f=ring.monic(p),key=ring.print(f);
    if(!keys.has(key)){keys.set(key,polynomials.length);polynomials.push(f);}
    const i=keys.get(key)!;
    return s=>factor*sign(s[i]);
  }
  const mul=(a:P,b:P)=>ring.mul(a,b),sub=(a:P,b:P)=>ring.sub(a,b);
  const sq=(p:P)=>mul(p,p),twice=(p:P)=>ring.scale(p,[2n,1n]);
  const wrap=(p:P)=>'('+ring.print(p)+')';
  const ratio=(numerator:P,denominator:P)=>constant(denominator)?
    ring.print(ring.scale(numerator,divide(negate(one),leading(denominator).value))):
    '-'+wrap(numerator)+'/'+wrap(denominator);
  const rows=input.map(({p,op})=>{
    const coeff:P[]=[new Map(),new Map(),new Map()];
    for(const term of p.values()){
      const [i,j]=term.powers;
      coeff[i].set(String(j),{powers:[j],value:term.value});
    }
    const [c,b,a]=coeff,D=sub(sq(b),twice(twice(mul(a,c))));
    return {a,b,c,D,A:register(a),B:register(b),C:register(c),disc:register(D),op};
  });
  const cuts:((s:bigint[])=>Cut[])[]=[];
  for(const [i,{a,b,c,D,A,B,disc}] of rows.entries()){
    if(b.size&&(!a.size||!constant(a))){
      // When a vanishes, the root is -c/b. Use b² times the value
      // and b times the derivative, restoring the sign of b below.
      const at=rows.map(q=>({
        value:register(ring.sum(sub(mul(q.a,sq(c)),mul(q.b,mul(b,c))),mul(q.c,sq(b)))),
        derivative:register(sub(mul(q.b,b),twice(mul(q.a,c))))
      }));
      const text='('+ratio(c,b)+')';
      cuts.push(s=>A(s)||!B(s)?[]:[{row:i,branch:0n,text,
        signs:at.map(q=>q.value(s)),derivatives:at.map(q=>B(s)*q.derivative(s))}]);
    }
    if(!a.size)continue;
    // At (-b ± sqrt(D))/(2a), evaluate 2a²*F and a*F' in the
    // quadratic extension. Neither a nor discriminants are divided
    // out at their zeros.
    function pair(u:P,v:P){
      const U=register(u),V=register(v),norm=register(sub(sq(u),mul(sq(v),D)));
      return (s:bigint[],branch:bigint)=>radical(U(s),branch*V(s),disc(s),norm(s));
    }
    const at=rows.map(q=>{
      const v=sub(mul(a,q.b),mul(b,q.a));
      const u=sub(twice(mul(a,sub(mul(a,q.c),mul(c,q.a)))),mul(b,v));
      return {value:pair(u,v),derivative:pair(v,q.a)};
    });
    const radicand=!b.size?ratio(c,a):undefined;
    cuts.push(s=>!A(s)||disc(s)<0n?[]:(disc(s)?[-1n,1n]:[1n]).map(branch=>({
      row:i,branch,text:radicand!==undefined?(branch*A(s)<0n?'-':'')+'sqrt('+radicand+')':
        '(-'+wrap(b)+(branch===1n?'+':'-')+'sqrt'+wrap(D)+')/(2*'+wrap(a)+')',
      signs:at.map(q=>q.value(s,branch)),derivatives:at.map(q=>A(s)*q.derivative(s,branch))
    })));
  }
  const {cells:all,names,definitions}=signCells(ring,polynomials);
  function candidates(s:bigint[]){
    const roots=cuts.flatMap(cut=>cut(s));
    function compare(left:Cut,right:Cut){
      const j=right.row,{A,B,disc}=rows[j],value=left.signs[j];
      if(!right.branch)return Number(value*B(s));
      // 2a*(x-root) = F'(x) - branch*sqrt(D).
      // F'(x)^2-D = 4a*F(x), even at repeated or coincident roots.
      return Number(A(s)*radical(left.derivatives[j],-right.branch,disc(s),A(s)*value));
    }
    roots.sort(compare);
    const unique=roots.filter((root,i)=>!i||compare(root,roots[i-1])!==0);
    const points:Candidate[]=[{text:'0',signs:rows.map(q=>q.C(s))}];
    function side(root:Cut,d:bigint,text:string){
      points.push({text,signs:root.signs.map((v,j)=>v||d*root.derivatives[j]||rows[j].A(s))});
    }
    if(unique.length)side(unique[0],-1n,unique[0].text+'-1');
    for(const [i,root] of unique.entries()){
      points.push(root);
      const next=unique[i+1];
      side(root,1n,next?'('+root.text+'+'+next.text+')/2':root.text+'+1');
    }
    return points;
  }
  const cells=all.map(c=>{
    const points=candidates(c.signs);
    const pick=(length:number)=>points.find(p=>rows.every((row,j)=>j>=length||accepts(row.op,p.signs[j])));
    return {label:c.label,sample:c.sample,pick};
  });
  return {x,t,cells,names,definitions};
}
