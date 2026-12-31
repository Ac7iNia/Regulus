import type {IdealSolution} from '@projective3d/contracts';
import {extensionPolynomials,selectedField} from './equations.ts';
import type {Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {add,negate,one,scale,type Poly} from './roots.ts';

// Specialize the actual chart ideal at the selected real embedding.
// A norm would count the other coefficient fibres as well. In one free
// coordinate the ideal is principal. With two coordinates, require a
// monic graph row before eliminating either coordinate.
export function selectedLengthLayers(r:Ring,full:P[],pivot:number,selected:string[],
    solution:IdealSolution,local:(multiplicity:number)=>number|undefined){
  const {degree,supportDegree}=solution;
  if(pivot>1||!degree||!supportDegree||degree>32||full.length>80)return;
  const field=selectedField(selected);
  if(field.dimension>64||degree*field.dimension>1024)return;
  const op=extensionPolynomials(field);
  const powers=selected.map(s=>[[one],field.read(s)] as Poly[]);
  const derivative=(f:Poly[])=>f.slice(1).map((c,i)=>scale(c,[BigInt(i+1),1n]));

  // Sturm variations at the two infinities. The signs are evaluated
  // in this embedding and never using a floating approximation.
  function realRoots(f:Poly[]){
    let plus=0,minus=0,lastPlus=0,lastMinus=0;
    let a=f,b=derivative(f);
    while(a.length){
      r.spend(a.length*field.dimension);
      const sign=field.sign(a.at(-1)!);
      if(!sign)throw new Error('无穷远截线出现零首系数');
      const s=sign>0n?1:-1,t=a.length%2?s:-s;
      if(lastPlus*s<0)plus++;
      if(lastMinus*t<0)minus++;
      lastPlus=s;lastMinus=t;
      if(!b.length){
        if(a.length!==1)throw new Error('分层因子未通过无重校验');
        break;
      }
      [a,b]=[b,op.div(a,b).r.map(p=>p.map(negate))];
    }
    return minus-plus;
  }

  function specialize(row:P,variable:number){
    const result:Poly[]=[];
    for(const {powers:exponents,value} of row.values()){
      const k=exponents[variable];
      let q=[value];
      for(const [i,cache] of powers.entries()){
        const n=exponents[variable+1+i];
        if(!n)continue;
        while(cache.length<=n){
          r.spend(1+cache.at(-1)!.length*cache[1].length);
          cache.push(field.mul(cache.at(-1)!,cache[1]));
        }
        r.spend(1+q.length*cache[n].length);
        q=field.mul(q,cache[n]);
      }
      while(result.length<=k)result.push([]);
      result[k]=add(result[k],q);
    }
    return op.trim(result);
  }

  for(const axes of pivot?[[1]]:[[0,1],[1,0]]){
    const indices=[...axes,...selected.map((_,i)=>i+3)];
    const lex=r.fork(indices.map(i=>r.names[i]),'lex');
    const basis=lex.basis(full.map(p=>{
      const row:P=new Map();
      for(const t of p.values())if(!t.powers[2]&&(!pivot||!t.powers[0]))
        lex.append(row,indices.map(i=>t.powers[i]),t.value);
      return row;
    }));
    const t=axes.length-1;
    const graph=!pivot?basis.find(p=>lex.leading(p).powers.every((n,i)=>n===Number(i===0))):undefined;
    if(!pivot&&!graph)continue;
    const map:Poly[][]=axes.map(()=>[[],[one]]);
    if(graph){
      const rest=lex.sub(lex.variable(0),graph);
      if([...rest.values()].some(q=>q.powers[0]))continue;
      map[axes[0]]=specialize(rest,t);
    }
    const rows=basis.filter(p=>p!==graph).map(p=>specialize(p,t)).filter(p=>p.length);
    if(!rows.length)continue;
    // Reserve for coefficient-field Euclid and the subsequent square-free
    // layers before any potentially expensive non-rational inversion.
    r.spend(field.dimension*(degree**2+rows.reduce((n,p)=>n+p.length**2,0)));
    const f=rows.reduce((g,p)=>op.gcd(g,p),[] as Poly[]);
    if(f.length!==degree+1||rows.some(p=>op.div(p,f).r.length))continue;
    let multiple=op.gcd(f,derivative(f)),distinct=op.quotient(f,multiple);
    if(distinct.length!==supportDegree+1)continue;
    const layers:NonNullable<IdealSolution['nonRealLengthLayers']>=[];
    for(let m=1;distinct.length>1;m++){
      if(m>degree)return;
      r.spend(degree*field.dimension);
      const next=op.gcd(distinct,multiple),part=op.quotient(distinct,next);
      multiple=op.quotient(multiple,next);
      distinct=next;
      if(part.length<2)continue;
      const count=part.length-1-realRoots(part);
      if(!count)continue;
      const localMultiplicity=local(m);
      if(!localMultiplicity)return;
      layers.push({count,multiplicity:m,localMultiplicity,proof:'separator',
        coefficients:part.map(p=>field.encode(p)),
        map:map.map(p=>op.div(p,part).r.map(q=>field.encode(q)))});
    }
    return layers;
  }
}
