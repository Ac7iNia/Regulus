import {absoluteFactors,encode,times,univariate as u,type Ring,type Polynomial as P,type Rational as Q} from '@projective3d/library';
import {smoothReduction} from './singular-smooth.ts';
import {countReal} from './singular-resolution.ts';

export type Part={form:P;degree:number;multiplicity:number;absolute:boolean;structured?:boolean};
type Orbit={row:P;degree:number;modulus:u.Poly;coefficients:P[];multiplicity:number};

// Dehomogenization can erase both the lattice direction and a linear
// relation among the partials. Decide which inputs should stay in their
// original coordinates. Neither test alone certifies any component.
export function orbitStructure(r:Ring,form:P){
  const terms=[...form.values()];
  r.spend(terms.length*r.names.length);
  if(terms.length<=2)return true;
  const base=terms[0].powers,delta=terms[1].powers.map((k,i)=>k-base[i]),j=delta.findIndex(Boolean);
  if(j>=0&&terms.every(({powers:h})=>h.every((k,i)=>
    (k-base[i])*delta[j]===(h[j]-base[j])*delta[i])))return true;
  // Stop at the first nonzero third pivot. The actual reduction and
  // its exact inverse substitution belong to absoluteFactors.
  const rows:{key:string;row:P}[]=[];
  for(let i=0;i<r.names.length;i++){
    let p=r.derivative(form,i);
    for(const {key,row} of rows){
      const pivot=p.get(key);
      if(pivot)p=r.sub(p,r.scale(row,pivot.value));
    }
    if(!p.size)continue;
    if(rows.length===2)return false;
    rows.push({key:r.leading(p).powers.join(),row:r.monic(p)});
  }
  return true;
}

function homogeneous(r:Ring,form:P,d:number,multiplicity:number){
  const data=absoluteFactors(r,form);
  if(!data.complete)return;
  const factors:Orbit[]=[];
  let weight=0;
  for(const item of data.factors){
    const n=item.modulus.length-1;
    if(n<1||item.coefficients.length!==n||!item.row.size)return;
    const total=r.leading(item.row).powers.reduce((a,b)=>a+b,0);
    if(total<1||total%n)return;
    const degree=total/n;
    // Coefficients of different powers of T lie in a power basis.
    // Each must therefore be homogeneous of this same geometric degree.
    for(const p of item.coefficients){
      r.spend(p.size);
      for(const t of p.values())if(t.powers.reduce((a,b)=>a+b,0)!==degree)return;
    }
    weight+=total*item.multiplicity;
    factors.push({...item,degree,multiplicity:multiplicity*item.multiplicity});
  }
  if(weight===d)return {scalar:data.scalar,factors};
}

// If x does not divide the homogeneous form, x=1 loses no component.
// Homogenizing each affine prime to its own degree then gives every
// homogeneous prime, including when there is no pure power in the input.
function decompose(r:Ring,{form,degree:d,multiplicity,absolute,structured}:Part){
  if(!absolute&&d>1&&(structured??orbitStructure(r,form))){
    const direct=homogeneous(r,form,d,multiplicity);
    if(direct)return direct;
  }
  if(absolute||d===1||smoothReduction(r,form,d)){
    return {scalar:u.one,factors:[{row:form,degree:d,modulus:[u.zero,u.one],coefficients:[form],multiplicity}]};
  }
  const terms=[...form.values()];
  const pivot=r.names.findIndex((_,i)=>terms.some(t=>!t.powers[i]));
  if(pivot<0)return;
  const a=r.fork(r.names.filter((_,i)=>i!==pivot)),p:P=new Map();
  for(const {powers,value} of terms)a.append(p,powers.filter((_,i)=>i!==pivot),value);
  const data=absoluteFactors(a,p);
  if(!data.complete)return;
  const lift=(q:P,n:number)=>{
    const row:P=new Map();
    for(const {powers,value} of q.values()){
      const exponent=n-powers.reduce((v,k)=>v+k,0);
      if(exponent<0)throw new Error('绝对因子的齐次次数不一致');
      const h=powers.slice();
      h.splice(pivot,0,exponent);
      r.append(row,h,value);
    }
    return row;
  };
  const factors:Orbit[]=[];
  let weight=0;
  for(const item of data.factors){
    const n=item.modulus.length-1;
    const total=Math.max(...[...item.row.values()].map(t=>t.powers.reduce((v,k)=>v+k,0)));
    if(n<1||total<1||total%n||item.coefficients.length!==n)return;
    const degree=total/n;
    weight+=total*item.multiplicity;
    factors.push({row:lift(item.row,total),degree,modulus:item.modulus,
      coefficients:item.coefficients.map(q=>lift(q,degree)),multiplicity:multiplicity*item.multiplicity});
  }
  if(weight===d)return {scalar:data.scalar,factors};
}

export function geometricFactors(r:Ring,form:P,d:number,scalar:Q,parts:Part[]){
  const orbits:Orbit[]=[];
  for(const part of parts){
    const data=decompose(r,part);
    if(!data)return;
    for(let i=0;i<part.multiplicity;i++)scalar=times(scalar,data.scalar);
    orbits.push(...data.factors);
  }
  let name='T';
  while(r.names.includes(name))name+='_';
  const parameter=r.fork([name]);
  let count=0,real=0,weight=0,check=r.scalar(scalar);
  const result=[{label:'切锥常数因子',value:encode(scalar)}],seen=new Set<string>();
  for(const [i,{row,modulus,coefficients,degree,multiplicity}] of orbits.entries()){
    // Each norm is a single Q-prime. Distinct normalized norms rule out
    // duplicate geometric factors across the initial rational pieces.
    const key=r.print(r.monic(row));
    if(seen.has(key))return;
    seen.add(key);
    for(let k=0;k<multiplicity;k++)check=r.mul(check,row);
    const n=modulus.length-1,reals=countReal(modulus);
    if(reals<0||reals>n||(n-reals)%2)return;
    count+=n;
    real+=reals;
    weight+=degree*n*multiplicity;
    result.push({label:'有理因子 '+(i+1),value:r.print(row)+', 重数 '+multiplicity});
    let formula=r.print(row);
    if(n>1){
      const polynomial:P=new Map();
      modulus.forEach((v,k)=>{if(v[0])parameter.append(polynomial,[k],v);});
      formula=coefficients.flatMap((q,k)=>q.size?['('+r.print(q)+')'+(k?'*'+name+(k>1?'^'+k:''):'')]:[]).join('+')+
        ', '+parameter.print(polynomial)+' = 0';
    }
    result.push({label:'绝对因子族 '+(i+1),value:formula+', 次数 '+degree+', 重数 '+multiplicity+
      ', 实 '+reals+', 非实 '+(n-reals)});
  }
  if(weight!==d||r.sub(check,form).size)return;
  return [{label:'切锥分解',value:'有理域及复数域已分解, 复数域 '+count+' 个互异分量, 实 '+real+
    ', 非实 '+(count-real)+', 计重 '+weight},...result];
}
