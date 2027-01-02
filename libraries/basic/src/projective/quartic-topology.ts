import type {GeometryValue,KernelPort} from '@projective3d/contracts';
import {coefficient,univariate as u,worldEquation} from '@projective3d/library';
import {quarticSection} from '../twisted-cubic/asymptote.ts';
import type {Direction} from '../curve-diagnostics.ts';
import {pencil,type Pencil} from './quartics-pencil.ts';
import {indices,real,requireThat,type Row} from './quartics-field.ts';

export type RealTopology={
  realCones:number;
  projective:number;
  distribution?:number[][];
  bounded?:number;
  unbounded?:number;
};

// When there are four real singular parameters, the projective locus
// is empty iff one open interval of the pencil contains a definite form.
// Inertia is constant on each such interval. The unbounded intervals join
// through infinity unless infinity is itself a singular parameter.
function projective(p:Pencil,knownPoint:boolean):RealTopology{
  const f=u.trim(p.d.map(x=>{
    const a=real(x);
    requireThat(a&&/^-?\d+(?:\/\d+)?$/.test(a),'需要有理判别式');
    return coefficient(a);
  }));
  const {roots}=u.decompose(f);
  const realCones=roots.length+Number(f.length<5);
  requireThat([0,2,4].includes(realCones),'未能核实实锥面数量');
  if(realCones===2)return {realCones,projective:1};
  if(realCones===0||knownPoint)return {realCones,projective:2};
  const samples:Row[]=roots.slice(1).map(({interval:[lo]},i)=>{
    const hi=roots[i].interval[1];
    requireThat(u.compare(hi,lo)<=0n,'实根区间未分离');
    return ['1',u.encode(u.midpoint(hi,lo))];
  });
  if(f.length===5)samples.push(['0','1']);
  else samples.push(['1',u.encode(u.difference(roots[0].interval[0],u.one))],
    ['1',u.encode(u.difference(roots.at(-1)!.interval[1],u.negate(u.one)))]);
  for(const pair of samples){
    const s=p.member(pair).quadratic?.inertia;
    requireThat(s&&s[2]===0,'正则成员惯性未认证');
    if(!s[0]||!s[1])return {realCones,projective:0,distribution:[],bounded:0,unbounded:0};
  }
  return {realCones,projective:2};
}

// In the diagonal frame the nonnegative squared coordinates form a
// segment. At the two endpoints exactly one coordinate vanishes. Signs
// of those two coordinates can change along a connected component.
// The ratio of the other two coordinates has constant, opposite signs
// on the two ovals. Test signs by the exact inertia of diag(1,x,0,0).
function splitOvals(p:Pencil,v:GeometryValue,dirs:Direction[]){
  const {k}=p,{brackets,h}=p.frame();
  const positive=(x:Row[number])=>{
    const s=k.call('QuadricForm',[],['1',x,...Array(8).fill('0')]).quadratic?.inertia;
    requireThat(s&&s[2]===2,'分支符号未认证');
    return s[0]===2||s[1]===2;
  };
  const fixed=indices.filter(i=>{
    const [a,b,c]=indices.filter(j=>j!==i);
    return new Set([brackets[a][b],brackets[b][c],brackets[c][a]].map(positive)).size!==1;
  });
  requireThat(fixed.length===2,'实分支坐标未认证');
  const at=quarticSection(v.equations!.map(worldEquation)),inverse=k.mat('MatrixInverse',h);
  const result:number[][]=[[],[]];
  for(const d of dirs){
    const x=d.index&&at(d.index-1);
    requireThat(x,'实方向坐标未认证');
    const y=k.apply(inverse,x.coordinates);
    result[Number(positive(k.mul(y[fixed[0]],y[fixed[1]])))].push(d.multiplicity);
  }
  return result;
}

export function realTopology(v:GeometryValue,kernel:KernelPort,directions?:Direction[]):RealTopology{
  requireThat(v.ellipticQuartic&&v.equations?.length===2,'需要实椭圆四次曲线');
  const p=pencil(kernel,v.quarticBasis?{...v,quarticBasis:undefined}:v);
  p.smooth();
  const dirs=directions?.filter(d=>d.real);
  const t=projective(p,!!dirs?.length);
  if(!dirs||!t.projective)return t;
  t.unbounded=dirs.length;
  let parts:number[][];
  if(t.projective===1)parts=[dirs.map(d=>d.multiplicity)];
  else{
    // Each odd loop has odd real intersection length with a plane,
    // each oval even length. Often parity alone fixes the unordered split.
    const candidates=new Map<string,number[][]>();
    for(let mask=0;mask<1<<dirs.length;mask++){
      const pair:number[][]=[[],[]];
      dirs.forEach((d,i)=>pair[(mask>>i)&1].push(d.multiplicity));
      if(!pair.every(a=>a.reduce((s,m)=>s+m,0)%2===Number(!t.realCones)))continue;
      for(const a of pair)a.sort((a,b)=>b-a);
      pair.sort((a,b)=>a.join('').localeCompare(b.join('')));
      candidates.set(JSON.stringify(pair),pair);
    }
    if(!candidates.size)return t;
    if(candidates.size===1)parts=[...candidates.values()][0];
    else try{parts=splitOvals(p,v,dirs);}catch{return t;}
  }
  t.distribution=parts;
  t.bounded=parts.filter(a=>!a.length).length;
  return t;
}
