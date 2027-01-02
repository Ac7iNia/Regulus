import type {Equation} from '@projective3d/contracts';
import {changeVariables,coefficient,encode,factorForm,plus,times,univariate as u,
  type Polynomial as P,type Rational as Q,type Ring} from '@projective3d/library';
import {smoothReduction} from './singular-smooth.ts';
import {spaceConeEvidence} from './singular-space.ts';
import {geometricFactors,orbitStructure,type Part} from './singular-cone-factors.ts';
import {highDirection} from './singular-cone-direction.ts';
import {countReal} from './singular-resolution.ts';

type Evidence={label:string;value:string};
type Layer={factor:u.Poly;multiplicity:number;slope:u.Poly};
const bound=1n<<4096n;
function checked(f:u.Poly){
  if(f.some(([a,b])=>a>=bound||a<=-bound||b>=bound))throw new Error('切锥系数超出预算');
  return f;
}
function derivative(f:u.Poly){
  return f.slice(1).map((q,i)=>times(q,[BigInt(i+1),1n]));
}
function monic(f:u.Poly){
  return checked(u.scale(f,u.divide(u.one,f.at(-1)!)));
}
function product(r:Ring,f:u.Poly,g:u.Poly){
  r.spend(f.length*g.length);
  return checked(u.extensionProduct(f,g));
}

// Work in the square-free algebra Q[T]/(g). It need not be a field:
// division is allowed only after an extended Euclidean unit proof.
function quotient(r:Ring,a:u.Poly,b:u.Poly,g:u.Poly){
  let x=g,y=u.divRem(b,g).r,s:u.Poly=[],t:u.Poly=[u.one];
  while(y.length){
    r.spend(x.length*y.length);
    const step=u.divRem(x,y);
    [x,y]=[y,checked(step.r)];
    [s,t]=[t,checked(u.add(s,product(r,step.q,t).map(u.negate)))];
  }
  if(x.length!==1)throw new Error('截线方向重合');
  const inv=checked(u.scale(s,u.divide(u.one,x[0])));
  return checked(u.divRem(product(r,a,inv),g).r);
}

// Slice by y=1,z=h. For a root t of multiplicity m, a linear
// component has equation x=t*y+s*(z-h*y). Differentiating the
// (m-1)st x derivative yields s=-F_(x^(m-1)z)/F_(x^m).
function families(r:Ring,section:u.Poly,normal?:u.Poly){
  const layers:Layer[]=[];
  // Square-free layers alone suffice for the divisibility tests. Defer
  // real-root counts until the entire pencil passes, and avoid isolating
  // individual algebraic roots just to count their real embeddings.
  if(!section.length)throw new Error('截线包含于切锥');
  r.spend(section.length**2);
  let rest=section,repeated=u.common(section,derivative(section)),distinct=u.quotient(section,repeated);
  for(let m=1;distinct.length>1;m++){
    r.spend(distinct.length*repeated.length);
    const next=u.common(distinct,repeated);
    const factor=monic(u.quotient(distinct,next));
    distinct=next;
    repeated=u.quotient(repeated,next);
    if(factor.length===1)continue;
    for(let i=0;i<m;i++){
      r.spend(rest.length*factor.length);
      rest=u.quotient(rest,factor);
    }
    let slope:u.Poly=[];
    if(normal){
      let b=normal,a=derivative(section);
      for(let j=1;j<m;j++){a=derivative(a);b=derivative(b);}
      slope=quotient(r,b.map(u.negate),a,factor);
    }
    layers.push({factor,multiplicity:m,slope});
  }
  if(rest.length!==1)throw new Error('切向重数分层未能乘回');
  return layers;
}

function sectionAt(r:Ring,f:P,x:number,z:number,d:number,h:number){
  const section=Array<Q>(d+1).fill(u.zero),normal=section.slice();
  const powers:Q[]=[u.one];
  for(let i=1;i<=d;i++)powers.push([powers[i-1][0]*BigInt(h),1n]);
  r.spend(f.size);
  for(const {powers:p,value} of f.values()){
    const i=p[x],j=p[z]??0;
    section[i]=plus(section[i],times(value,powers[j]));
    if(j)normal[i]=plus(normal[i],times(value,[BigInt(j)*powers[j-1][0],1n]));
  }
  return {section:checked(u.trim(section)),normal:checked(u.trim(normal))};
}

// In Q[T]/(g) each substituted derivative of order j has degree at
// most d-j in delta. Its vanishing for d-j+1 distinct rational deltas
// proves divisibility by all the represented planes to order m. Their
// intercepts are distinct, so the sum of degrees then proves equality
// up to the already known leading coefficient. No numeric root matching.
function verify(r:Ring,f:P,x:number,z:number,d:number,h:number,layers:Layer[]){
  for(let delta=1;delta<=d;delta++){
    const {section}=sectionAt(r,f,x,z,d,h+delta);
    for(const {factor:g,multiplicity:m,slope} of layers){
      const arg=u.divRem(u.add([u.zero,u.one],u.scale(slope,[BigInt(delta),1n])),g).r;
      let current=section;
      for(let j=0;j<m&&delta<=d-j;j++){
        let v:u.Poly=[];
        for(let k=current.length-1;k>=0;k--){
          const next=u.add(product(r,v,arg),[current[k]]);
          r.spend(next.length);
          v=checked(u.divRem(next,g).r);
        }
        if(v.length)return false;
        current=derivative(current);
      }
    }
  }
  return true;
}

function expression(r:Ring,p:u.Poly){
  const row:P=new Map();
  p.forEach((value,i)=>{if(value[0])r.append(row,[i],value);});
  return row.size?r.print(row):'0';
}

// On z=0 any simple root belonging to a plane has zero second
// derivative along its tangent (F_z,-F_x). A flex can also pass this
// test. Only an exact division and a verified orbit prove the split.
function mixedPencil(r:Ring,f:P,d:number){
  const x=r.names.findIndex((_,i)=>[...f.values()].some(t=>t.powers[i]===d));
  if(x<0)return;
  const [y,z]=[0,1,2].filter(i=>i!==x);
  const {section,normal}=sectionAt(r,f,x,z,d,0),dx=derivative(section);
  r.spend(section.length**2);
  if(u.common(section,dx).length!==1)return;
  const second=Array<Q>(d-1).fill(u.zero);
  for(const {powers:p,value} of f.values())if(p[z]===2)second[p[x]]=times(value,[2n,1n]);
  const mul=(a:u.Poly,b:u.Poly)=>product(r,a,b);
  const tangent=u.add(mul(normal,u.add(mul(derivative(dx),normal),
    u.scale(mul(derivative(normal),dx),[-2n,1n]))),mul(u.trim(second),mul(dx,dx)));
  r.spend(section.length*tangent.length);
  const g=monic(u.common(section,tangent)),n=g.length-1;
  if(!n||n===d)return;
  const slope=quotient(r,normal.map(u.negate),dx,g);
  if(slope.length>2)return;
  // s(T)=a+bT gives the product g(X-aZ,Y+bZ) after homogenization.
  const X=r.sub(r.variable(x),r.scale(r.variable(z),slope[0]??u.zero));
  const Y=r.sum(r.variable(y),r.scale(r.variable(z),slope[1]??u.zero));
  let line=r.scalar(g[n]),power=r.scalar();
  for(let i=n-1;i>=0;i--){
    power=r.mul(power,Y);
    line=r.sum(r.mul(line,X),r.scale(power,g[i]));
  }
  const {q:[other],r:rem}=r.divide(f,[line]);
  if(rem.size||!other.size||d-n>1&&!smoothReduction(r,other,d-n))return;
  return geometricFactors(r,f,d,u.one,[
    {form:line,degree:n,multiplicity:1,absolute:false,structured:true},
    {form:other,degree:d-n,multiplicity:1,absolute:true}
  ]);
}

// An exceptional linear layer can be peeled before the much costlier
// multivariate rational split. A rational intercept in z=0 suggests a
// plane but proves nothing until every copy has divided the full form.
function mixedPlanes(r:Ring,f:P,d:number,x:number,y:number,z:number,layers:Layer[]){
  const parts:Part[]=[];
  let rest=f,degree=d;
  for(const {factor,slope,multiplicity} of layers){
    if(factor.length!==2||slope.length>1||multiplicity>=degree)continue;
    const form=r.sub(r.sum(r.variable(x),r.scale(r.variable(y),factor[0])),
      r.scale(r.variable(z),slope[0]??u.zero));
    let q=rest;
    for(let i=0;i<multiplicity;i++){
      const division=r.divide(q,[form]);
      if(division.r.size){q=rest;break;}
      q=division.q[0];
    }
    if(q===rest)continue;
    rest=q;
    degree-=multiplicity;
    parts.push({form,degree:1,multiplicity,absolute:true});
  }
  if(parts.length&&smoothReduction(r,rest,degree)){
    parts.push({form:rest,degree,multiplicity:1,absolute:true});
    return geometricFactors(r,f,d,u.one,parts);
  }
}

function linearFamilies(r:Ring,f:P,d:number,names=r.names):Evidence[]|undefined{
  const binary=r.names.length===2;
  if(!binary&&r.names.length!==3)return;
  const x=binary?0:r.names.findIndex((_,i)=>[...f.values()].some(t=>t.powers[i]===d));
  if(x<0){
    // Every coordinate vertex belongs to the cone. Only change the
    // axis when evaluation certifies a point off the cone. Write the
    // inverse shear into the reported equations, in the input basis.
    for(const [b,c] of [[1,1],[1,2],[2,1],[-1,2]]){
      r.spend(f.size);
      let v:Q=u.zero;
      for(const {powers:p,value} of f.values())
        v=plus(v,times(value,[BigInt(b)**BigInt(p[1])*BigInt(c)**BigInt(p[2]),1n]));
      if(!v[0])continue;
      const [X,Y,Z]=names,axis=r.variable(0);
      const shifted=[b,c].map((s,i)=>r.sum(r.variable(i+1),r.scale(axis,[BigInt(s),1n])));
      const [image]=changeVariables(r,[f],r,[axis,...shifted]);
      return linearFamilies(r,image,d,[X,'('+Y+' - ('+b+')*'+X+')','('+Z+' - ('+c+')*'+X+')']);
    }
    return;
  }
  const [y,z]=[0,1,2].filter(i=>i!==x);
  const [X,Y,Z]=[x,y,z].map(i=>names[i]);
  let t='T';
  while(r.names.includes(t))t+='_';
  const variable=r.fork([t]);
  for(const h of binary?[0]:[0,1,-1,2]){
    const {section,normal}=sectionAt(r,f,x,z,d,h);
    const infinity=d+1-section.length;
    if(!binary&&infinity)return;
    const layers=families(r,section,binary?undefined:normal);
    if(!binary&&!h&&names===r.names&&layers.some(q=>q.factor.length===2)&&layers.some(q=>q.factor.length>2)){
      const mixed=mixedPlanes(r,f,d,x,y,z,layers);
      if(mixed)return mixed;
    }
    if(!binary&&!verify(r,f,x,z,d,h,layers))continue;
    const count=layers.reduce((n,q)=>n+q.factor.length-1,Number(!!infinity));
    const reals=layers.map(q=>countReal(q.factor));
    const real=reals.reduce((n,v)=>n+v,Number(!!infinity));
    const weighted=layers.reduce((n,q)=>n+(q.factor.length-1)*q.multiplicity,infinity);
    if(weighted!==d)throw new Error('切向总次数核验失败');
    const unit=binary?' 条互异直线':' 个互异平面';
    const result=[
      {label:'切锥分解',value:'复数域 '+count+unit+', 实 '+real+', 非实 '+(count-real)+', 计重 '+d},
      {label:'切锥常数因子',value:encode(section.at(-1)!)},
    ];
    if(infinity)result.push({label:'无穷远方向',value:Y+' = 0, 重数 '+infinity});
    for(const [i,q] of layers.entries()){
      const label=(binary?'切线族 ':'切平面族 ')+(i+1);
      const zTerm=!q.slope.length?'':' + ('+expression(variable,q.slope)+')*'+
        (h?'('+Z+' - ('+h+')*'+Y+')':Z);
      const value=X+' = '+t+'*'+Y+zTerm+', '+expression(variable,q.factor)+' = 0, 重数 '+q.multiplicity+
        ', 实 '+reals[i]+', 非实 '+(q.factor.length-1-reals[i]);
      result.push({label,value});
    }
    return result;
  }
}

// A failed split in the chosen pencils is inconclusive. Retain the
// defining ideal, and state the coefficient field of any lesser proof.
export function coneEvidence(r:Ring,forms:P[],d:number):Evidence[]{
  const unknown=[{label:'切锥分解',value:'未认证'}];
  if(forms.length===2&&r.names.length===3)try{
    const i=forms.findIndex(f=>f.size&&[...f.values()].every(t=>t.powers.includes(1)&&
      t.powers.reduce((a,b)=>a+b,0)===1));
    if(i<0)return spaceConeEvidence(r,forms,d)??unknown;
    const plane=forms[i],axis=r.leading(plane).powers.indexOf(1);
    const ring=r.fork(r.names.filter((_,j)=>j!==axis));
    const restriction=r.divide(forms[1-i],[plane]).r;
    const row:P=new Map();
    for(const {powers:p,value} of restriction.values()){
      if(p[axis]||p.reduce((a,b)=>a+b,0)!==d)return unknown;
      ring.append(row,p.filter((_,j)=>j!==axis),value);
    }
    if(!row.size)return unknown;
    return [{label:'切锥载平面',value:r.print(plane)+' = 0'},...coneEvidence(ring,[row],d)];
  }catch{return unknown;}
  if(forms.length>2&&r.names.length===3)try{return spaceConeEvidence(r,forms,d)??unknown;}
  catch{return unknown;}
  if(forms.length!==1||r.names.length<2||r.names.length>4||d<1)return unknown;
  const [f]=forms;
  if(!f.size||[...f.values()].some(t=>t.powers.length!==r.names.length||
    t.powers.reduce((a,b)=>a+b,0)!==d))return unknown;
  let structured=false;
  try{
    structured=r.names.length>=3&&orbitStructure(r,f);
    const early=!structured&&d>16&&smoothReduction(r,f,d);
    if(!early&&!structured&&r.names.length===3&&d>16)try{
      const direction=r.optional(32768,()=>highDirection(r,f,d));
      if(direction)return direction;
    }catch{ /* A rational high-multiplicity direction need not exist. */ }
    if(!early&&!structured&&r.names.length===3&&d>2)try{
      const mixed=mixedPencil(r,f,d);
      if(mixed)return mixed;
    }catch{ /* Failure of a proposed pencil does not preclude the original certificates. */ }
    const smooth=early||d<=16&&(!structured||d===2)&&smoothReduction(r,f,d);
    if(smooth)return [
      {label:'切锥分解',value:'有理域及复数域不可约'},
      {label:'光滑约化',value:'模 '+smooth.prime+('compression' in smooth?
        ', 偏导指数除以 '+smooth.compression+', 齐次倍式满秩 '+smooth.rank:
        ', 消去 '+smooth.axis+', 两个 '+smooth.degree+' 次齐次结式互素')},
    ];
    const split=linearFamilies(r,f,d);
    if(split)return split;
  }catch{ /* Independent rational factorization may still certify a split. */ }
  if(structured)try{
    const full=geometricFactors(r,f,d,u.one,[{form:f,degree:d,multiplicity:1,absolute:false,structured}]);
    if(full)return full;
  }catch{ /* A rational split may still be available. */ }
  try{
    const input:Equation={degree:d,terms:[...f.values()].map(({powers,value})=>({
      powers:[...powers,...Array(4-powers.length).fill(0)],coefficient:encode(value)
    }))};
    const {factors,scalar,complete}=factorForm(input);
    const parts:Part[]=[];
    const result=[{label:'切锥分解',value:'有理域 '+(complete?'不可约因子':'部分分解')+', 复数域未认证'},
      {label:'切锥常数因子',value:scalar}];
    for(const [i,q] of factors.entries()){
      const part:P=new Map();
      for(const t of q.equation.terms)r.append(part,t.powers.slice(0,r.names.length),coefficient(t.coefficient));
      parts.push({form:part,degree:q.equation.degree,multiplicity:q.multiplicity,absolute:q.proof?.absolute===true});
      result.push({label:'有理因子 '+(i+1),value:r.print(part)+', 重数 '+q.multiplicity});
    }
    try{
      const full=r.optional(1024,()=>geometricFactors(r,f,d,coefficient(scalar),parts));
      if(full)return full;
    }catch{ /* Keep the rational certificate even when the extension exhausts its budget. */ }
    return !complete&&factors.length<=1?unknown:result;
  }catch{return unknown;}
}
