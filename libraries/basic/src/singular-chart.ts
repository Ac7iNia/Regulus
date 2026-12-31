import type {HomogeneousInput} from '@projective3d/contracts';
import {affineChart,coefficient,CoefficientField,selectedField,univariate as u,zero,type Ring,type Polynomial as P} from '@projective3d/library';
import {pair,rational,type Complex} from './singular-polynomial.ts';
import {degree} from './singular-expansion.ts';

// Repeated synthetic division by T-a gives the Taylor coefficients, also
// when a is not rational. Test both parts in the selected embedding. The
// univariate residue representation is local to this one coordinate.
export function axisLeading(r:Ring,f:u.Poly,a:Complex,start=1){
  if(a[0]==='0'&&a[1]==='0'){
    const k=f.findIndex((q,i)=>i>=start&&q[0]!==0n);
    if(k>=start)return {k,sign:f[k][0]};
    return;
  }
  const field=a.every(s=>rational.test(s))?undefined:selectedField(a);
  const mul=(x:u.Poly,y:u.Poly)=>field?field.mul(x,y):u.product(x,y);
  const sign=(x:u.Poly)=>field?field.sign(x):x[0]?.[0]??0n;
  const [x,y]=a.map(s=>field?field.read(s):u.trim([coefficient(s)]));
  type Value=[u.Poly,u.Poly];
  const terms:Value[]=f.map(q=>[u.trim([q]),[]]);
  const bound=1n<<4096n;
  for(let k=0;k<terms.length;k++){
    for(let j=terms.length-1;j>k;j--){
      const [v,w]=terms[j],[p,q]=terms[j-1];
      r.spend(1+(v.length+w.length)*(x.length+y.length));
      const row:Value=[u.add(p,u.add(mul(v,x),u.scale(mul(w,y),[-1n,1n]))),u.add(q,u.add(mul(v,y),mul(w,x)))];
      if(row.some(z=>z.some(([s,t])=>s>=bound||s<=-bound||t>=bound)))throw new Error('局部展开系数超出预算');
      terms[j-1]=row;
    }
    if(k<start)continue;
    const [re,im]=terms[k],s=sign(re);
    if(s||sign(im))return {k,sign:s};
  }
}

// When a mixed polynomial belongs to Q[M_i(t_i)], take the square-free
// defining polynomial of the selected root as local coordinate. It has
// nonzero derivative there. Each division remainder must be independent
// of t_i, so a mixed term not descending to this subring cannot slip in.
function composedChart(ring:Ring,f:P,center:Complex[]){
  if(center.some(x=>x[1]!=='0')||center.every(x=>rational.test(x[0])))return;
  for(const [i,[a]] of center.entries()){
    if(a==='0')continue;
    let polynomial:u.Poly;
    if(rational.test(a))polynomial=[u.negate(coefficient(a)),u.one];
    else{
      const field=selectedField([a]);
      if(!(field instanceof CoefficientField))return;
      const value=field.read(a);
      if(!field.zero(u.add(value,[zero,u.negate(u.one)])))return;
      polynomial=field.f;
    }
    const coordinate:P=new Map(),expanded:P=new Map();
    polynomial.forEach((q,k)=>ring.append(coordinate,ring.names.map((_,j)=>i===j?k:0),q));
    for(let k=0;f.size;k++){
      const {q,r}=ring.divide(f,[coordinate]);
      for(const t of r.values()){
        if(t.powers[i])return;
        const powers=t.powers.slice();
        powers[i]=k;
        ring.append(expanded,powers,t.value);
      }
      f=q[0];
    }
    f=expanded;
  }
  return {ring,form:f,real:true};
}

// More generally, along a coordinate axis the germ may be
// phi(t) + sum x_i^m_i U_i(t,x). Verify that all mixed monomials belong
// to the indicated power ideal and that each U_i is a unit at the chosen
// point. The coordinate rescalings can depend on every variable: their
// Jacobian at x=0 is diagonal with nonzero entries.
function units(r:Ring,f:P,center:Complex[]){
  const active=center.flatMap(([a,b],i)=>a==='0'&&b==='0'?[]:[i]);
  if(active.length>1)return;
  const t=active[0]??0,others=r.names.map((_,i)=>i).filter(i=>i!==t);
  const rows=r.names.map(():u.Poly=>[]);
  const powers=r.names.map(()=>Infinity);
  for(const term of f.values()){
    const used=others.filter(i=>term.powers[i]>0);
    if(used.length>1)continue;
    const i=used[0]??t,n=term.powers[i];
    if(i!==t){
      if(n>powers[i])continue;
      if(n<powers[i]){rows[i]=[];powers[i]=n;}
    }
    const k=term.powers[t];
    while(rows[i].length<=k)rows[i].push(zero);
    rows[i][k]=term.value;
  }
  for(const term of f.values()){
    if(others.some(i=>term.powers[i]!==0)&&!others.some(i=>term.powers[i]>=powers[i]))return;
  }
  return rows.map((row,i)=>{
    if(i===t)return axisLeading(r,row,center[t]);
    const value=axisLeading(r,row,center[t],0);
    if(value?.k===0)return {k:powers[i],sign:value.sign};
  });
}

// For F=sum f_i(t_i), f_i(a_i+v)-f_i(a_i) is a power times a unit.
// Taking a local root of the unit after removing its sign gives analytic
// coordinates. Keep the real sign, even when a_i is an algebraic conjugate.
// This changes neither local multiplicity nor Milnor and Tjurina numbers.
export function separableChart(r:Ring,forms:P[],point:HomogeneousInput){
  const p=point.map(pair);
  const pivot=p.findLastIndex(([a,b])=>a==='1'&&b==='0');
  if(pivot<0)return;
  const chart=affineChart(r,forms,r.variable(pivot));
  let ring=chart.ring,f=chart.forms[0],center=p.filter((_,i)=>i!==pivot);
  if(forms.length===2){
    const j=chart.forms.findIndex(a=>a.size&&[...a.values()].every(t=>degree(t.powers)<=1));
    if(j<0)return;
    const a=chart.forms[j],axis=ring.leading(a).powers.indexOf(1);
    if(axis<0)return;
    const restricted=ring.divide(chart.forms[1-j],[a]).r;
    ring=ring.fork(ring.names.filter((_,i)=>i!==axis));
    center=center.filter((_,i)=>i!==axis);
    f=new Map();
    for(const t of restricted.values())ring.append(f,t.powers.filter((_,i)=>i!==axis),t.value);
  }
  const axes=ring.names.map(():u.Poly=>[]);
  let mixed=false;
  for(const {powers,value} of f.values()){
    const i=powers.findIndex(n=>n!==0);
    if(i<0)continue;
    const k=powers[i];
    if(k!==degree(powers)){mixed=true;break;}
    while(axes[i].length<=k)axes[i].push(zero);
    axes[i][k]=value;
  }
  const real=p.every(z=>z[1]==='0');
  const normalized:P=new Map();
  const leaders=mixed?units(ring,f,center):axes.map((axis,i)=>axisLeading(ring,axis,center[i]));
  if(!leaders)return composedChart(ring,f,center);
  for(const [i,term] of leaders.entries()){
    if(!term||term.k<2)return composedChart(ring,f,center);
    // Over C a nonzero unit has a root of either chosen normalization.
    // Use opposite signs in the binary model. Its real count is discarded.
    const negative=real?term.sign<0n:i===0;
    ring.append(normalized,ring.names.map((_,j)=>j===i?term.k:0),negative?[-1n,1n]:u.one);
  }
  return {ring,form:normalized,real};
}
