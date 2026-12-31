import {Ring,constant,independent,leading} from './ideal.ts';
import {accepts,type Constraint} from './research-domain.ts';
import {pullback,ratioPullback} from './research-section.ts';
import {solveIdeal} from './solutions.ts';
import {relationText,type Evidence} from './research-proof.ts';
import {intervals} from './research-interval.ts';
import {divide,negate,one,zero} from './roots.ts';
import {coefficient,type Polynomial as P} from './polynomial.ts';

type RealImage={lines:string[];evidence:Evidence[];empty?:boolean};
// A linear relation a(X)t=b(X) on the open-set ideal determines t
// off a=0. On a=b=0 we certify only finite rational output fibers, by
// returning to all original conditions in t. No limit point is assumed.
function ratioImage(r:Ring,ring:Ring,rows:Constraint[],basis:P[],skip:number,closure:P[]):RealImage|undefined{
  if(ring.names.length<2)return;
  const variable=r.names[0];
  let attempts=0;
  for(const relation of basis){
    if(!independent(relation,skip)||leading(relation).powers[skip]!==1)continue;
    let a=ring.scalar(zero),b=ring.scalar(zero);
    for(const {powers,value} of relation.values()){
      const term=ring.term(powers.slice(skip+1),value);
      if(powers[skip])a=ring.sum(a,term);else b=ring.sub(b,term);
    }
    if(constant(a))continue;
    if(++attempts>4)return;
    const exceptional=solveIdeal(new Ring(ring.names),[...closure,a,b]);
    if(!['finite','empty'].includes(exceptional.status)||exceptional.roots.length>8||
      exceptional.roots.some(q=>!q.exact||q.interval[0]!==q.interval[1]))continue;
    const A=ring.print(a),B=ring.print(b);
    const inverse=variable+' = ('+B+')/('+A+')';
    const evidence:Evidence[]=[];
    const special:string[]=[];
    for(const root of exceptional.roots){
      const t=new Ring([variable]);
      const map=[t.variable(0),...root.exact!.map(s=>t.scalar(coefficient(s)))];
      const domain=intervals(t,pullback({ring:t,map},rows));
      const point='('+ring.names.join(', ')+') = ('+root.exact!.join(', ')+')';
      if(domain.kind==='example')special.push(point);
      evidence.push({title:'零分母分支 | 检查 '+point,lines:[point,...domain.lines,...(domain.chart?.lines??[])],
        table:domain.chart?.table});
    }
    const pulled=ratioPullback(ring,rows,0,a,b);
    const conditions=new Set<string>([A+' ≠ 0']);
    const table={headers:['原条件','代回并清分母','按消元方程化简'],rows:[] as string[][]};
    let impossible=false;
    for(const [i,{p,op}] of pulled.entries()){
      const residual=ring.divide(p,closure).r;
      if(residual.size>120||p.size>120)return;
      const suffix=' '+relationText[op]+' 0',text=ring.print(residual)+suffix;
      table.rows.push([r.print(rows[i].p)+suffix,ring.print(p)+suffix,text]);
      if(constant(residual)){
        if(!accepts(op,residual.size?leading(residual).value[0]:0n))impossible=true;
      }else conditions.add(text);
    }
    evidence.unshift({title:'有理反解与例外点',lines:[
      '('+A+')*'+variable+' = '+B,A+' ≠ 0',inverse,
      '将参数代回原式, 乘分母的偶次幂保留符号.',
      '分母为零时须与消元方程同时满足',A+' = 0',B+' = 0',
      ...(!exceptional.roots.length?['该分支没有实点']:[])
    ],table});
    const lines=['满足消元方程的实点可达当且仅当属于以下任一分支',
      ...(impossible?['分母非零分支无解']:['以下条件同时成立',...conditions]),
      ...(special.length?['分母为零时另含',...special]:['分母为零时无可达点'])];
    return {lines,evidence,empty:impossible&&!special.length};
  }
}

// A polynomial inverse in the saturated ideal is necessary on the
// original open set. Substituting it into *all* original rows gives
// sufficiency as well, including strict inequalities and removable holes.
export function realImage(r:Ring,k:number,rows:Constraint[],basis:P[],skip:number):RealImage|undefined{
  try{
    if(rows.length>32||basis.reduce((s,p)=>s+p.size,0)>600)return;
    const m=skip+k,ring=new Ring(r.names.slice(k));
    const drop=(p:P)=>[...p.values()].reduce((q,t)=>
      ring.sum(q,ring.term(t.powers.slice(m),t.value)),ring.scalar(zero));
    const closure=basis.filter(p=>independent(p,m)).map(drop);
    const map:P[]=[];
    for(let i=0;i<k;i++){
      const inverse=basis.find(p=>{
        const key=leading(p).powers;
        if(key[skip+i]!==1||key.reduce((s,a)=>s+a,0)!==1)return false;
        return [...p.values()].every(t=>t.powers===key||t.powers.slice(0,m).every(a=>!a));
      });
      if(!inverse)return k===1?ratioImage(r,ring,rows,basis,skip,closure):undefined;
      const rest=new Map(inverse),pivot=leading(inverse);
      rest.delete(pivot.powers.join());
      map.push(ring.scale(drop(rest),divide(negate(one),pivot.value)));
    }
    const steps=map.map((p,i)=>r.names[i]+' = '+ring.print(p));
    const pulled=pullback({ring,map:[...map,...ring.names.map((_,i)=>ring.variable(i))]},rows);
    const conditions:string[]=[],extra:Constraint[]=[];
    const evidence:Evidence[]=[{title:'反解参数与可达性',lines:[
      '由消元基确定参数, 代回全部原式及分母条件.',...steps],table:{
        headers:['原条件','代回后','按消元方程化简'],rows:[]
      }}];
    for(const [i,{op,p}] of pulled.entries()){
      const residual=ring.divide(p,closure).r;
      const suffix=' '+relationText[op]+' 0';
      if(residual.size>120||p.size>120)return;
      const text=ring.print(residual)+suffix;
      evidence[0].table!.rows.push([r.print(rows[i].p)+suffix,ring.print(p)+suffix,text]);
      if(constant(residual)){
        if(!accepts(op,residual.size?leading(residual).value[0]:0n))
          return {lines:['回代矛盾',text],evidence,empty:true};
      }else if(!conditions.includes(text)){
        conditions.push(text);extra.push({op,p:residual});
      }
    }
    if(ring.names.length===1){
      const range=intervals(ring,[...closure.map(p=>({p,op:'=' as const})),...extra]);
      if(range.chart)evidence.push({...range.chart,title:'实轨迹判号表'});
      return {lines:['实轨迹',...range.lines],evidence,empty:range.kind==='excluded'};
    }
    const lines=conditions.length?['满足消元方程的实点可达当且仅当',...conditions]:['满足消元方程的每个实点均可达'];
    return {lines,evidence};
  }catch{/* The elimination closure remains valid without a compact inverse. */}
}
