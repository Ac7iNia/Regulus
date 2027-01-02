import type {Equation} from '@projective3d/contracts';
import {formEquation,planeSection} from './common-surface.ts';
import {parseEquation,selectedField} from './equations.ts';
import {extensionForms,realForm} from './form-factors-extension.ts';
import {oversizedCoefficient,type Ring} from './ideal.ts';
import type {Polynomial as P} from './polynomial.ts';
import {add,common,divide,encode,negate,one,product,rationalRoots,trim,zero,type Poly} from './roots.ts';
import {positiveRoot} from './selected-field.ts';

const axes=[0,1,2,3];
const triples=axes.map(i=>axes.filter(j=>j!==i));
const variables=axes.map(i=>axes.map(j=>Number(i===j)));
const squares=variables.map(v=>v.map(x=>2*x).join());

// A diagonal member drops to rank two only when at least two entries
// vanish for the same projective parameter (including infinity).
function separateDiagonal(f:P,g:P){
  if(f.size>4||g.size>4)return false;
  let count=0;
  const roots=new Set<string>();
  for(const key of squares){
    const a=f.get(key),b=g.get(key);
    if(!a&&!b)return false;
    count+=Number(!!a)+Number(!!b);
    roots.add(!a?'0':!b?'inf':encode(divide(a.value,b.value)));
  }
  return count===f.size+g.size&&roots.size===4;
}

// A pair of planes has Hessian rank at most two. Intersect the zero
// sets of all 3x3 minors over Q[t], including the nonprincipal ones.
// This only proposes members. Each proposed product is checked below.
function candidates(r:Ring,f:P,g:P){
  const m=axes.map(i=>{
    const a=r.derivative(f,i),b=r.derivative(g,i);
    return variables.map(v=>trim([a.get(v.join())?.value??zero,b.get(v.join())?.value??zero]));
  });
  let gcd:Poly=[];
  for(let i=0;i<4;i++)for(let j=i;j<4;j++){
    const [a,b,c]=triples[i],[x,y,z]=triples[j];
    const det=(u:number,v:number)=>add(product(m[b][u],m[c][v]),product(m[b][v],m[c][u]).map(negate));
    r.spend(128);
    const minor=add(add(product(m[a][x],det(y,z)),product(m[a][y],det(z,x))),product(m[a][z],det(x,y)));
    if(!minor.length)continue;
    if(minor.some(oversizedCoefficient))return [];
    gcd=common(gcd,minor);
    if(gcd.length===1||gcd.some(oversizedCoefficient))return [];
    // A linear gcd leaves at most one candidate. The full square
    // identity below still tests all coefficients of that member.
    if(gcd.length===2)return rationalRoots(gcd);
  }
  return gcd.length?rationalRoots(gcd):[];
}

// Complete a square using a nonzero diagonal coefficient. If all
// diagonals vanish, every real split is already rational: each variable
// then occurs in at most one of the two factors. The ordinary factor
// and projection paths handle those cases.
function planes(r:Ring,q:P,irrationalOnly:boolean):Equation[]|undefined{
  const diagonal=(p:P)=>[...p.values()].filter(t=>t.powers.includes(2))
    .sort((a,b)=>a.powers.indexOf(2)-b.powers.indexOf(2))[0];
  const pivot=diagonal(q);
  if(!pivot)return;
  const normalized=r.scale(q,divide(one,pivot.value));
  const u=r.scale(r.derivative(normalized,pivot.powers.indexOf(2)),[1n,2n]);
  const remainder=r.sub(r.mul(u,u),normalized);
  const second=diagonal(remainder);
  if(!second||second.value[0]<=0n)return;
  const k=second.value;
  if(irrationalOnly&&positiveRoot(k))return;
  const v=r.scale(r.derivative(remainder,second.powers.indexOf(2)),divide([1n,2n],k));
  if(r.sub(remainder,r.scale(r.mul(v,v),k)).size)return;
  // q / pivot = (u + sqrt(k) v)(u - sqrt(k) v). Check the actual
  // encoded factors as well, using a single selected embedding.
  // Re-enter the equation parser so detach/reopen retains the same
  // coefficient encoding, including the sign of the selected root.
  const pair=['+','-'].map(sign=>parseEquation('('+r.print(u)+')'+sign+'sqrt('+encode(k)+')*('+r.print(v)+')'));
  const member=formEquation(normalized);
  const field=extensionForms([...pair,member].flatMap(e=>e.terms.map(t=>t.coefficient)));
  if(!field.quotient(realForm(pair[0]),realForm(pair[1]))&&
    pair.every(p=>field.quotient(realForm(member),realForm(p))))return pair;
}

export function* quadricPlanePairs(r:Ring,[f,g]:P[],irrationalOnly=false){
  if(separateDiagonal(f,g))return;
  // Keep an independent second generator. This is an invertible row
  // operation on the entire ideal, not a comparison of real supports.
  for(const [p,h] of [[f,g],[g,f]]){
    const pair=planes(r,p,irrationalOnly);
    if(pair)yield {pair,surface:formEquation(h)};
  }
  for(const t of candidates(r,f,g)){
    if(!t[0]||oversizedCoefficient(t))continue;
    const pair=planes(r,r.sum(f,r.scale(g,t)),irrationalOnly);
    if(pair)yield {pair,surface:formEquation(g)};
  }
}

// A ternary quadratic is absolutely irreducible iff its symmetric
// matrix has full rank. Test over the selected field, not over the
// rational norm or the rounded coefficients of the preview.
export function smoothConic(r:Ring,plane:Equation,surface:Equation):Equation|undefined{
  const cut=planeSection([plane,surface]);
  if(!cut||cut.restriction.degree!==2)return;
  const terms=[...cut.restriction.terms].sort((a,b)=>{
    for(let i=0;i<4;i++)if(a.powers[i]!==b.powers[i])return b.powers[i]-a.powers[i];
    return 0;
  });
  if(!terms.length)return;
  const field=selectedField([...plane.terms,...terms].map(t=>t.coefficient));
  if(field.dimension!==2)return;
  const active=axes.filter(i=>terms.some(t=>t.powers[i]));
  if(active.length!==3)return;
  const m=axes.map(()=>axes.map(():Poly=>[]));
  const mul=(x:Poly,y:Poly)=>{
    r.spend(1+x.length*y.length);
    const q=field.mul(x,y);
    if(q.some(oversizedCoefficient))throw new Error('截线系数过大');
    return q;
  };
  const lead=field.read(terms[0].coefficient);
  const monic=terms.map(({powers,coefficient})=>{
    const x=field.read(coefficient),y=field.div(x,lead);
    if(y.some(oversizedCoefficient)||!field.zero(add(x,mul(y,lead).map(negate))))throw new Error('截线首一化回验失败');
    const i=powers.findIndex(Boolean),j=powers.findLastIndex(Boolean);
    m[i][j]=m[j][i]=i===j?add(x,x):x;
    return {powers,coefficient:field.encode(y)};
  });
  const [a,b,c]=active;
  const minor=(i:number,j:number)=>add(mul(m[b][i],m[c][j]),mul(m[b][j],m[c][i]).map(negate));
  const det=add(add(mul(m[a][a],minor(b,c)),mul(m[a][b],minor(c,a))),mul(m[a][c],minor(a,b)));
  if(!field.zero(det))return {degree:2,terms:monic};
}
