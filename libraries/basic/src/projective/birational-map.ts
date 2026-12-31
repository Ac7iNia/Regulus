import type {HomogeneousInput} from '@projective3d/contracts';
import {certifiedBasis,changeVariables,encode,type Polynomial as P,type Ring} from '@projective3d/library';
import {cremonaData} from './cremona.ts';
import {Linear,col,fail,matrix,scalar,tr,zero,type Mat,type Row,type V} from './dynamics-linear.ts';
import {action,coefficientMatrix,decode,formDegree,identity,rational,reduce,ring,variables} from './birational-forms.ts';

type Data=NonNullable<V['birational']>;
export type Steps=Data['steps'];
type Pair=Extract<Steps[number],{forward:unknown}>;
export type Frame=readonly HomogeneousInput[];

export function steps(o:Linear,v:V):Steps{
  if(v.birational)return v.birational.steps;
  if(v.projectiveMap)return [v.projectiveMap.world];
  if(v.isoconjugation||v.cremona)return [cremonaData(v,o.kernel)];
  fail('需要 Cremona 变换或已认证的双有理变换');
}
export function reverse(o:Linear,chain:Steps):Steps{
  return [...chain].reverse().map(m=>'entries' in m?{entries:o.inv(m.entries),dimension:0}:
    'forward' in m?{frame:m.frame,forward:m.reverse,reverse:m.forward}:m);
}
export function carrier(chain:Steps):Frame{
  const data=chain.find(m=>'frame' in m);
  return data?.frame??fail('复合需要至少一个 Cremona 变换');
}
export function pair(o:Linear,[t,m,n]:readonly V[],check:boolean){
  if(m.matrix!.dimension||n.matrix!.dimension)fail('双有理坐标组须采用无量纲系数');
  const frame=t.points.map(p=>{
    if(zero(p[3]))fail('需要有限顶点');
    return o.scale([p],o.div('1',p[3]))[0] as HomogeneousInput;
  });
  if(frame.length!==(t.kind==='triangle'?3:4)||o.rank(frame)!==frame.length)fail('三角形或四面体标架退化');
  const map:Pair={frame,forward:m.matrix!,reverse:n.matrix!};
  const r=ring(frame.length),a=decode(r,map.forward.entries),b=decode(r,map.reverse.entries);
  const valid=identity(r,changeVariables(r,a,r,b))&&identity(r,changeVariables(r,b,r,a));
  if(check)return valid;
  if(!valid)fail('正逆坐标组未通过双向复合恒等验证');
  return map;
}
// A left solver for a triangular carrier must also check the fourth row.
// Otherwise the omitted world coordinate could silently project an off-plane point.
export function local(o:Linear,frame:Frame,columns:Mat){
  const b=tr(frame);
  if(frame.length===4)return o.mul(o.inv(b),columns);
  const idx=[0,1,2,3].find(j=>o.rank(b.filter((_,i)=>i!==j))===3);
  if(idx===undefined)fail('三角形标架退化');
  const x=o.solve(b.filter((_,i)=>i!==idx),columns.filter((_,i)=>i!==idx));
  if(!o.sub(o.mul(b,x),columns).flat().every(zero))fail('对象或变换不在指定的三角形载面内');
  return x;
}
export function evaluateForms(o:Linear,forms:P[],x:Row){
  if(x.every(z=>/^-?\d+(\/\d+)?$/.test(typeof z==='string'?z:z[1]==='0'?z[0]:''))){
    const source=ring(x.length),to=source.fork(['t']);
    return changeVariables(source,forms,to,x.map(z=>to.scalar(rational(z)))).map(p=>encode(p.get('0')?.value??[0n,1n]));
  }
  return forms.map(p=>{
    const terms=[...p.values()];
    if(!terms.length)return '0';
    const a=terms.map(t=>encode(t.value));
    const degree=Math.max(...terms.map(t=>t.powers.reduce((n,k)=>n+k,0)));
    const factors=terms.map(t=>t.powers.flatMap((k,j)=>Array(k).fill(x[j])));
    let z=col(a);
    for(let j=0;j<degree;j++){
      // Entrywise scaling in the exact field, using only nontrivial factors.
      z=z.map(([v],i)=>factors[i][j]===undefined?[v]:[o.dot([v],[factors[i][j]])]);
    }
    // The exact matrix ABI accepts bounded dimensions. Sum in blocks so
    // dense polynomials with more than eight terms also work over extensions.
    while(z.length>1){
      const next=[];
      for(let i=0;i<z.length;i+=8){
        const block=z.slice(i,i+8).flat();
        next.push([o.dot(block.map(()=>'1'),block)]);
      }
      z=next;
    }
    return z[0][0];
  });
}
function stepDegree(s:Steps[number]){
  return 'entries' in s?1:'weights' in s?s.weights.length-1:formDegree(decode(ring(s.frame.length),s.forward.entries));
}
export function rawDegree(chain:Steps){return chain.reduce((d,m)=>d*stepDegree(m),1);}
export function raw(o:Linear,chain:Steps){
  if(chain.length>16||rawDegree(chain)>12)fail('当前精确复合至多 16 步, 原始次数至多 12','unsupported');
  const frame=carrier(chain),r=ring(frame.length),world=tr(frame);
  let forms=variables(r);
  for(const m of chain){
    if('entries' in m)forms=action(r,local(o,frame,o.mul(m.entries,world)),forms);
    else {
      if(m.frame.length!==frame.length)fail('平面和空间变换不能混合复合');
      const change=local(o,m.frame,world);
      const a=o.identity(change)?forms:action(r,change,forms);
      const b='forward' in m?changeVariables(r,decode(r,m.forward.entries),r,a):
        m.weights.map((w,i)=>a.reduce((s,p,j)=>i===j?s:r.mul(s,p),r.scalar(rational(w))));
      forms=o.identity(change)?b:action(r,o.inv(change),b);
    }
  }
  return {r,frame,forms};
}
export function compose(o:Linear,chain:Steps):V{
  const {r,forms}=raw(o,chain);
  return {...coefficientMatrix(r,reduce(r,forms).forms),birational:{steps:chain}};
}
export function degree(o:Linear,chain:Steps){
  if(chain.length===1&&'weights' in chain[0])return chain[0].weights.length-1;
  const {r,forms}=raw(o,chain);
  return formDegree(reduce(r,forms).forms);
}
export function multiDegree(o:Linear,chain:Steps){
  // For a birational self-map of P3 the two middle projective degrees are
  // the algebraic degrees of the map and its inverse, by swapping the graph.
  const direct=degree(o,chain),inverse=carrier(chain).length===4?[degree(o,reverse(o,chain))]:[];
  return matrix([['1',String(direct),...inverse.map(String),'1']]);
}
export function isInvolution(o:Linear,chain:Steps){
  if(chain.length===1&&'weights' in chain[0])return true;
  const {r,forms}=raw(o,chain);
  if(identity(r,forms))return false;
  const f=reduce(r,forms).forms;
  return identity(r,changeVariables(r,f,r,f));
}
export function image(o:Linear,chain:Steps,p:V){
  // Evaluate the unreduced tuple. An intermediate all-zero tuple remains
  // zero, even when the composite is the identity as a rational map.
  const {frame,forms}=raw(o,chain),x=local(o,frame,col(p.coordinates!)).flat();
  const y=evaluateForms(o,forms,x);
  if(y.every(zero))fail('输入或中间像落在原始映射基集, 不自动延拓');
  return o.point(o.mul(tr(frame),col(y)).flat());
}
export function preimage(o:Linear,chain:Steps,p:V,checkOnly:boolean){
  const [m]=chain;
  if(chain.length===1&&'weights' in m){
    const x=local(o,m.frame,col(p.coordinates!)).flat();
    const count=x.filter(zero).length;
    if(checkOnly)return scalar(count===0||count===m.weights.length-1);
    if(count===m.weights.length-1)fail('该顶点的原像为例外分量上的一族点');
    if(count)fail('此点属于像闭包, 但没有实际原像');
    return image(o,chain,p);
  }
  // The rational inverse gives a necessary candidate wherever its reduced
  // tuple is nonzero. Only the forward *unreduced* tuple decides membership.
  const direct=raw(o,chain),back=raw(o,reverse(o,chain));
  const x=local(o,back.frame,col(p.coordinates!)).flat();
  const y=evaluateForms(o,reduce(back.r,back.forms).forms,x);
  const z=local(o,direct.frame,col(p.coordinates!)).flat();
  if(!y.every(zero)){
    const candidate=o.mul(tr(back.frame),col(y));
    const value=evaluateForms(o,direct.forms,local(o,direct.frame,candidate).flat());
    const ok=o.proportional(col(value),col(z));
    if(checkOnly)return scalar(ok);
    if(!ok)fail('此点属于像闭包, 但没有实际原像');
    return o.point(candidate.flat());
  }
  // Homogeneity of positive degree over C allows scaling a nonzero image
  // to the exact representative z. Solvability of F(x)=z is equivalent to
  // the ideal being proper. In particular, a base point cannot witness it.
  const {r,forms}=direct;
  const fiber=forms.map((f,i)=>r.sub(f,r.scalar(rational(z[i]))));
  const {basis}=certifiedBasis(r,fiber);
  const exists=!!r.divide(r.scalar(),basis).r.size;
  if(checkOnly)return scalar(exists);
  fail(exists?'原像存在, 逆坐标组在此没有确定的单值':'此点属于像闭包, 但没有实际原像');
}
export function affineChart(r:Ring,x:Row,index:number){
  const pivot=x.findIndex(v=>!zero(v)),axis=x.map((_,i)=>i).filter(i=>i!==pivot);
  if(pivot<0||!axis.includes(axis[index]))fail('请选择局部片, 序号从 1 开始');
  const chart=r.fork(['r','u','v'].slice(0,axis.length)),[t,...direction]=variables(chart);
  let j=0;
  const source=x.map((v,i)=>{
    const a=chart.scalar(rational(v));
    return i===pivot?a:chart.sum(a,i===axis[index]?t:chart.mul(t,direction[j++]));
  });
  return {chart,source};
}
