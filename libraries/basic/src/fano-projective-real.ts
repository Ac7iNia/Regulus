import {mathLimits,type ConstructionResult,type Equation,type KernelPort} from '@projective3d/contracts';
import {coefficient,geometryRequest,plus,quadraticPairs,rationalOrbits,Ring,times,univariate as u,
  withRingBudget,type Rational as Q} from '@projective3d/library';
import {independentFrame,pluckerFamily} from './classic-lines.ts';
import {projectedCubicConfiguration,type NodePair} from './fano-node.ts';
import {doubleNodeLines} from './fano-double-node.ts';
import {evenGraphLines,type RayChart} from './fano-conjugate-node.ts';
import {chartTrials,eliminate} from './fano-quotient.ts';
import {selectedRoot} from './fano-resolvent.ts';
import {Linear,scalar} from './projective/dynamics-linear.ts';
import {pair,rational} from './singular-polynomial.ts';

type Proof=NonNullable<ReturnType<typeof projectedCubicConfiguration>>;
const pairs=[[0,1],[0,2],[0,3],[1,2],[1,3],[2,3]];
const axes=[0,1,2,3,4,5];
const skew=axes.flatMap(i=>axes.filter(j=>j<i).map(j=>[i,j]));
const matrix=()=>axes.map(()=>axes.map(()=>u.zero));
const bound=1n<<8192n;
function checked(q:Q){
  if(q[0]<=-bound||q[0]>=bound||q[1]>=bound)throw new Error('割线投影系数超出预算');
  return q;
}

// Multiplication by the parameter modulo the monic direction polynomial.
function shift(row:Q[],f:u.Poly){
  return axes.map(i=>checked(u.difference(i?row[i-1]:u.zero,times(row[5],f[i]))));
}

// Compute A(S,T) ^ A(T,S) exactly in Q[S,T]/(f(S),f(T)). Its entries
// are skew, so only 15 coefficients per Plücker coordinate are needed.
function exterior(r:Ring,f:u.Poly,secant:Proof['secant']){
  const rows=secant.map(p=>p.map(row=>{
    let x=row.map(coefficient);
    return axes.map(()=>{r.spend(12);const y=x;x=shift(x,f);return y;});
  }));
  return pairs.map(([i,j])=>skew.map(([k,l])=>{
    let sum=u.zero;
    for(const a of axes)for(const b of axes){
      // S^a A_ia(T) T^b A_jb(S) minus its transpose.
      const x=rows[j][b][a],y=rows[i][a][b];
      r.spend(4);
      sum=checked(plus(sum,u.difference(times(x[k],y[l]),times(x[l],y[k]))));
    }
    return sum;
  }));
}

// At most C(15,2) slopes can identify two different unordered pairs:
// their sums and products cannot both agree. Screen slopes against
// rational centres of the six isolators. This only orders proposals.
// For non-singletons a centre collision need not be a true collision,
// and conversely. Acceptance always requires full rank over Q below.
function* slopes(r:Ring,roots:Proof['roots']){
  const centres=roots.map(root=>{
    if('interval' in root){
      const [a,b]=root.interval.map(coefficient);
      return [times(plus(a,b),[1n,2n]),u.zero];
    }
    const [x,y,,d]=root.disk.map(BigInt);
    return [u.divide([x,1n],[d,1n]),u.divide([y,1n],[d,1n])];
  });
  r.spend(6*centres.length+8*skew.length);
  const pairs=skew.map(([i,j])=>{
    const [x,y]=centres[i],[a,b]=centres[j];
    return [plus(x,a),plus(y,b),u.difference(times(x,a),times(y,b)),plus(times(x,b),times(y,a))];
  });
  const skipped:bigint[]=[];
  for(let k=0;k<=pairs.length*(pairs.length-1)/2;k++){
    const c=BigInt(k===0?1:k===1?0:k%2?(k+1)/2:-k/2);
    r.spend(4*pairs.length);
    const values=new Set(pairs.map(([x,y,a,b])=>
      u.encode(plus(x,times(a,[c,1n])))+','+u.encode(plus(y,times(b,[c,1n])))));
    if(values.size===pairs.length)yield c;
    else skipped.push(c);
  }
  yield* skipped;
}

// On the 15 unordered pairs the sum and product determine the pair.
// Seek a single separating t=S+T+cST. Since f has simple roots, the
// powers (S-T)t^k span the skew space iff all t-values are distinct.
// Full rank proves this and expresses every wedge divided by S-T
// as a polynomial in t, without adjoining two selected roots.
function quotient(r:Ring,f:u.Poly,{secant,roots,lines}:Proof){
  const plucker=exterior(r,f,secant);
  for(const c of slopes(r,roots)){
    const powers:Q[][]=[];
    let p=matrix();
    p[1][0]=u.one;p[0][1]=u.negate(u.one);
    for(let k=0;k<=15;k++){
      powers.push(skew.map(([i,j])=>p[i][j]));
      if(k===15)break;
      r.spend(c?360:180);
      const t=p.map(row=>shift(row,f));
      const st=c?t.map((_,i)=>shift(t.map(row=>row[i]),f)):undefined;
      p=matrix();
      for(const [i,j] of skew){
        const sum=u.difference(t[i][j],t[j][i]);
        p[i][j]=checked(st?plus(sum,times(st[j][i],[c,1n])):sum);
        p[j][i]=u.negate(p[i][j]);
      }
    }
    const rows=skew.map((_,i)=>[...powers,...plucker].map(p=>p[i]));
    if(eliminate(r,rows,true).rank!==15)continue;
    const polynomial=[...rows.map(row=>u.negate(row[15])),u.one];
    const maps=plucker.map((_,i)=>u.trim(rows.map(row=>row[16+i])));
    // The diagonal has been removed by skewness. For an A2 the six
    // same-branch pairs have zero wedge and must be removed as well.
    const missing=maps.reduce((g,p)=>u.common(g,p),polynomial);
    const support=u.quotient(polynomial,missing).map(checked);
    if(support.length!==lines.length-6+1)return;
    return {f:support,maps:maps.map(p=>u.divRem(p,support).r.map(checked))};
  }
}

function realMembers(r:Ring,f:u.Poly,maps:u.Poly[],multiplicity:number,expected:number){
  r.spend(f.length**3);
  const {roots,factors}=u.decompose(f);
  if(factors.length!==1||factors[0].multiplicity!==1||roots.length!==expected)return;
  const result=[];
  const encode=u.isolatedCoordinates(factors,maps);
  for(const {interval} of roots){
    const [a,b]=interval.map(u.encode);
    const plucker=a===b?maps.map(p=>u.encode(checked(u.valueAt(p,interval[0])))):encode(1,a,b);
    if(!plucker||plucker.some(z=>z.length>mathLimits.scalar))return;
    const selected=selectedRoot(f,interval);
    const preview=maps.map(p=>Number(selected(p,true))*2**-64);
    result.push({plucker,multiplicity,preview});
  }
  return result;
}

// A nonreal slot may enter a normal line family only if the selected
// conjugate pair can be encoded and read by the ordinary kernel.
function complexMembers(r:Ring,f:u.Poly,maps:u.Poly[],multiplicity:number,real:number){
  const expected=f.length-1-real;
  if(!expected)return [];
  const parts=rationalOrbits(f,n=>r.spend(n),90000)??[f];
  const whole=parts.reduce((p,q)=>u.product(p,q),[u.one]);
  if(whole.length!==f.length||whole.some((q,i)=>u.compare(q,f[i])))return;
  const result=[];
  for(const p of parts){
    r.spend(p.length**3);
    const nonReal=p.length-1-u.decompose(p).roots.length;
    if(!nonReal)continue;
    // At most 36 unordered pairs in this projection keep the dense
    // degree-nine secant orbit inside the ordinary scalar encoding.
    const pairs=(p.length-1)*(p.length-2)/2;
    if(pairs>36)return;
    r.spend(nonReal*6*pairs**2);
    const layer={coefficients:p.map(u.encode),multiplicity,nonReal};
    const points=quadraticPairs(p,layer,maps.map(q=>u.divRem(q,p).r.map(checked)),{mode:'extended',ring:r});
    if(points.length!==nonReal)return;
    for(const {coordinates} of points)result.push({plucker:coordinates,multiplicity});
  }
  if(result.length===expected)return result;
}

// If a split chart reached the shared work limit, reconstruct the same
// order as chartLines/resolveQuotient. The first separating trial must
// distinguish *all* lines visible in the open chart, including lines
// owned by earlier pivots. Only then filter by the first nonzero minor.
function splitOrder(kernel:KernelPort,r:Ring,e:Equation,members:NonNullable<ReturnType<typeof realMembers>>){
  if(members.some(m=>!m.plucker.every(z=>rational.test(z))))return;
  const frame=independentFrame(kernel,e);
  const inv=frame&&new Linear(kernel).inv(frame).map(row=>row.map(z=>coefficient(pair(z)[0])));
  const exterior=inv&&pairs.map(([i,j])=>pairs.map(([a,b])=>
    checked(u.difference(times(inv[i][a],inv[j][b]),times(inv[i][b],inv[j][a])))));
  r.spend(members.length*(exterior?84:12));
  const data=members.map(({plucker,multiplicity})=>{
    const world=plucker.map(coefficient),first=world.find(q=>q[0]);
    if(!first)throw new Error('割线投影的外积为零');
    const local=exterior?.map(row=>checked(row.reduce((s,q,i)=>plus(s,times(q,world[i])),u.zero)))??world;
    return {local,owner:local.findIndex(q=>q[0]),member:{multiplicity,
      plucker:world.map(q=>[u.encode(checked(u.divide(q,first))),'0'] as const)}};
  });
  const result=[];
  for(const [h,[i,j]] of pairs.entries()){
    const owned=data.filter(p=>p.owner===h);
    if(owned.length<=1){if(owned.length)result.push(owned[0].member);continue;}
    const [k,l]=[0,1,2,3].filter(t=>t!==i&&t!==j);
    const visible=data.filter(p=>p.local[h][0]);
    r.spend(4*visible.length);
    const points=visible.map(({local})=>{
      const minor=(a:number,b:number)=>checked(u.divide(local[pairs.findIndex(([i,j])=>
        i===Math.min(a,b)&&j===Math.max(a,b))],a<b?local[h]:u.negate(local[h])));
      return [minor(k,j),minor(i,k),minor(l,j),minor(i,l)];
    });
    for(const trial of chartTrials){
      r.spend(9*points.length);
      const values=points.map(p=>checked(u.valueAt(p,[BigInt(trial),1n])));
      if(new Set(values.map(u.encode)).size!==visible.length)continue;
      const sorted=visible.map((p,i)=>({...p,t:values[i]})).filter(p=>p.owner===h)
        .sort((a,b)=>u.compare(a.t,b.t)<0n?-1:1);
      result.push(...sorted.map(p=>p.member));
      break;
    }
  }
  if(result.length===data.length)return result;
}

function family(kernel:KernelPort,r:Ring,e:Equation,proof:Proof,all:boolean){
  const f=proof.polynomial.map(coefficient);
  if(f.length!==7||u.compare(f[6],u.one))return;
  const a=proof.node.map(coefficient),b=proof.directions.map(p=>p.map(coefficient));
  const rays=pairs.map(([i,j])=>u.add(u.scale(b[j],a[i]),u.scale(b[i],u.negate(a[j]))).map(checked));
  const real=proof.lines.filter(l=>l.real),count=real.filter(l=>l.indices.length===1).length;
  const m=proof.lines[0].multiplicity;
  const through=realMembers(r,f,rays,m,count);
  if(!through)return;
  const q=quotient(r,f,proof);
  if(!q)return;
  const away=realMembers(r,q.f,q.maps,1,real.length-count);
  if(!away)return;
  const first=all?complexMembers(r,f,rays,m,count):[];
  if(!first)return;
  const second=all?complexMembers(r,q.f,q.maps,1,real.length-count):[];
  if(!second)return;
  return assemble(kernel,r,e,[...through,...away],[...first,...second],proof.lines.length);
}

function assemble(kernel:KernelPort,r:Ring,e:Equation,real:NonNullable<ReturnType<typeof realMembers>>,
  complex:NonNullable<ReturnType<typeof complexMembers>>,total:number){
  const members=[...real,...complex];
  const ordered=real.length===total?splitOrder(kernel,r,e,real):undefined;
  if(JSON.stringify(ordered??members).length>mathLimits.requestBytes)return;
  for(const member of complex){
    r.spend(Math.ceil(JSON.stringify(member).length/64));
    if(kernel.evaluate(geometryRequest('PluckerLine',[],member.plucker)).status!=='exact')return;
  }
  const result=pluckerFamily(kernel,ordered??members);
  if(result.status==='valid'&&result.value.lineFamily!.members.every((m,i)=>m.real===(i<real.length)))return result;
}

type DoubleGroups=NonNullable<ReturnType<typeof doubleNodeLines>>;
// Write each verified world minor in the basis 1,t,t²,t³ and alpha
// times these four columns. A lift then needs just the quartic and the
// original quadratic radical, not the 28 pairs of an octic.
function complexRays(r:Ring,g:u.Poly,maps:u.Poly[],{f,t,alpha,d,real}:RayChart){
  const mul=(a:u.Poly,b:u.Poly)=>{
    r.spend(1+a.length*b.length);
    return u.divRem(u.product(a,b),g).r.map(checked);
  };
  const powers=[[u.one],t,mul(t,t)];
  powers.push(mul(t,powers[2]));
  const cols=[...powers,...powers.map(p=>mul(p,alpha)),...maps];
  const rows=Array.from({length:8},(_,i)=>cols.map(p=>p[i]??u.zero));
  if(eliminate(r,rows,true).rank!==8)return;
  const coords=[0,4].flatMap(start=>maps.map((_,j)=>u.trim(rows.slice(start,start+4).map(x=>x[8+j]))));
  const imaginary=d[0]<0n;
  const [n,b]=imaginary?u.negate(d):d;
  const x=u.integerRoot(n),y=u.integerRoot(b),square=x*x===n&&y*y===b;
  if(square)for(let j=6;j<12;j++)coords[j]=u.scale(coords[j],[x,y]).map(checked);
  const throughRealCuts=imaginary?realMembers(r,f,coords,2,real):[];
  const others=complexMembers(r,f,coords,2,real);
  if(!throughRealCuts||!others)return;
  const radical=square?'':'sqrt('+u.encode([n,b])+')*';
  function combine(x:string,y:string,sign:number){
    if(y==='0')return x;
    const term=radical?'('+radical+'('+y+'))':y;
    return x==='0'?(sign>0?term:'-('+term+')'):'('+x+')'+(sign>0?'+':'-')+'('+term+')';
  }
  return [...throughRealCuts,...others].flatMap(({plucker})=>[-1,1].map(sign=>{
    const result=maps.map((_,i)=>{
      const [a,b]=pair(plucker[i]),[c,d]=pair(plucker[i+6]);
      const re=imaginary?combine(a,d,-sign):combine(a,c,sign);
      const im=imaginary?combine(b,c,sign):combine(b,d,sign);
      if(re.length>mathLimits.scalar||im.length>mathLimits.scalar)throw new Error('双结点直线坐标超过长度预算');
      return [re,im] as const;
    });
    return {plucker:result,multiplicity:2};
  }));
}
function doubleReserve(groups:DoubleGroups,all:boolean){
  // The conjugate-node real lift costs 2*2³+9³+7³=1088. Even if
  // every line is real, the two irrational nodes preclude splitOrder.
  if(groups.some(g=>g.ray))return !all||groups.every(g=>g.real===g.f.length-1)?1088:24000;
  // Real extraction costs sum d^3=609, plus six ordering trials by
  // pivot if every line is rational. Two rational cuts and a conjugate
  // pair need only quadratic orbits after removing the rational roots.
  if(groups.every(g=>g.real===g.f.length-1))return 6000;
  if(!all)return 1024;
  const cuts=groups.find(g=>g.f.length===5)!;
  if(cuts.real===2&&u.decompose(cuts.f).roots.every(t=>!u.compare(...t.interval)))return 4096;
  return 80000;
}
function doubleFamily(kernel:KernelPort,r:Ring,e:Equation,groups:DoubleGroups,all:boolean){
  const real=[],complex=[];
  const conjugate=groups.some(g=>g.ray);
  for(const {f,maps,multiplicity,real:count,ray} of groups){
    const a=realMembers(r,f,maps,multiplicity,count);
    if(!a)return;
    real.push(...a);
    if(!all||count===f.length-1)continue;
    if(ray){
      const rays=complexRays(r,f,maps,ray);
      if(rays?.length!==8-count)return;
      complex.push(...rays);
      continue;
    }
    if(conjugate&&f.length===7){
      const lines=evenGraphLines(r,f,maps,6-count);
      if(lines){complex.push(...lines);continue;}
    }
    let remaining=f,n=count;
    for(const {interval:[x,y]} of u.decompose(f).roots)if(!u.compare(x,y)){
      remaining=u.quotient(remaining,[u.negate(x),u.one]);
      n--;
    }
    const b=complexMembers(r,remaining,maps,multiplicity,n);
    if(!b)return;
    complex.push(...b);
  }
  return assemble(kernel,r,e,real,complex,16);
}

export function withCubicProjection(kernel:KernelPort,e:Equation,query:string,legacy:()=>ConstructionResult){
  if(e.degree!==3)return legacy();
  return withRingBudget<ConstructionResult>(()=>{
    const r=new Ring(['s','t']);
    let proof,groups;
    const pair:NodePair={nodes:[]};
    try{
      proof=r.optional(470000,()=>projectedCubicConfiguration(kernel,e,undefined,pair));
      if(!proof&&pair.nodes.length===2)
        groups=r.optional(390000,()=>doubleNodeLines(r,e,pair));
    }
    catch(error){
      if(!(error instanceof Error)||error.constructor!==Error||!error.message.includes('预算'))throw error;
    }
    if(!proof&&!groups)return legacy();
    if(query==='FanoNonRealCount')return {status:'valid',display:[],value:scalar(proof?
      proof.lines.filter(l=>!l.real).length:groups!.reduce((n,g)=>n+g.f.length-1-g.real,0))};
    // Keep established member indices on successful inputs. A dense
    // affine chart must not consume the remaining projection allowance.
    const all=query==='FanoLines';
    let original;
    try{
      const split=proof?.roots.every(root=>'interval' in root&&root.interval[0]===root.interval[1]);
      // With six rational directions there is no orbit factorisation
      // or conjugate lift. All centre comparisons are exact, so just
      // one rank computation is needed even after many collisions.
      original=r.optional(groups?doubleReserve(groups,all):split?40000:all?180000:80000,legacy);
      if(original.status!=='unsupported')return original;
    }catch(error){
      if(!(error instanceof Error)||error instanceof RangeError||error instanceof TypeError||
          error instanceof ReferenceError||error instanceof SyntaxError)throw error;
      original={status:'unsupported' as const,reason:error.message};
    }
    return (proof?family(kernel,r,e,proof,all):doubleFamily(kernel,r,e,groups!,all))??original;
  });
}
