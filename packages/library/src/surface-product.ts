import type {Equation} from '@projective3d/contracts';
import {equationMemo,equationRevision} from './equation-revision.ts';
import {divideForm} from './form-factors.ts';
import {coefficient,plus,times,type Rational} from './polynomial.ts';
import {difference,divide,encode,one,zero} from './roots.ts';

// If exact division fails the top rows can still suggest a centre. A
// separate bound on the unmodified polynomial must validate this hint.
const hints=new WeakMap<ReturnType<typeof equationRevision>,Rational[]>();
export function productCentre(e:Equation){
  surfaceProduct(e);
  if(!e.frame)return hints.get(equationRevision(e));
}

// Cheap candidate for dragging a quadric times a sum of univariate
// polynomials. No factor enters a preview before division over Q checks
// the entire original form. This also handles shifts, anisotropic scales,
// non-diagonal quadrics and lower terms not used to recover the candidate.
function candidate(e:Equation,axes:number[],hint:boolean){
  const m=e.degree-2;
  const rows=new Map(e.terms.map(t=>[axes.map(i=>t.powers[i]).join(),t.coefficient]));
  function entry(x:number,y:number,z=0){
    const a=rows.get([x,y,z,e.degree-x-y-z].join());
    return a?coefficient(a):zero;
  }
  // Normalize the x^m coefficient of H to 1 in F=Q H. The rows
  // x^m Q_2 and y^m Q_2 cannot overlap because m>2.
  const xx=entry(m+2,0),xy=entry(m+1,1),xz=entry(m+1,0,1);
  const yy=entry(m,2),yz=entry(m,1,1),zz=entry(m,0,2);
  if(!xx[0]||!yy[0])return;
  const bx=divide(entry(m-1,2),yy);
  const xw=difference(entry(m+1,0),times(bx,xx));
  const yw=difference(entry(m,1),times(bx,xy));
  const zw=difference(entry(m,0,1),times(bx,xz));
  const rx=difference(entry(m,0),times(bx,xw));
  const ratio=divide(xx,yy),cross=entry(m-2,2);
  let ww=difference(rx,times(ratio,cross));
  if(m===4){
    // Here x^(m-2)y²=y^(m-2)x² receives both quadratic rows of H.
    // Eliminate both unknowns using the x^m and y^m coefficients.
    const h=divide(entry(0,m+2),yy),by=divide(entry(2,m-1),xx);
    const ry=difference(entry(0,m),times(by,yw));
    const a=times(ratio,ratio),denominator=plus(one,times(a,h));
    if(!denominator[0])return;
    ww=divide(plus(ww,times(a,ry)),denominator);
  }
  const terms:{powers:number[];coefficient:string}[]=[];
  function append(i:number,j:number,c:Rational){
    if(!c[0])return;
    const powers=[0,0,0,0];powers[axes[i]]++;powers[axes[j]]++;
    terms.push({powers,coefficient:encode(c)});
  }
  append(0,0,xx);append(0,1,xy);append(0,2,xz);append(0,3,xw);
  append(1,1,yy);append(1,2,yz);append(1,3,yw);
  append(2,2,zz);append(2,3,zw);append(3,3,ww);
  const q={degree:2,terms},remainder=divideForm(e,q);
  if(remainder?.degree===m)return [q,remainder];
  if(hint&&!(m%2)&&zz[0]){
    const y=entry(0,m+2),z=entry(0,0,m+2);
    if(y[0]&&z[0]){
      const scale:Rational=[-BigInt(m),1n];
      const shift=(axis:Rational,lead:Rational,previous:Rational)=>
        divide(times(previous,axis),times(times(scale,lead),xx));
      hints.set(equationRevision(e),[divide(bx,scale),shift(yy,y,entry(2,m-1)),shift(zz,z,entry(2,0,m-1))]);
    }
  }
}

function search(e:Equation){
  const m=e.degree-2;
  if(e.frame||m<4||e.terms.length>384||e.terms.some(t=>t.coefficient.length>256))return;
  const top=e.terms.filter(t=>!t.powers[3]);
  if(top.length>24)return;
  const mixed=top.some(t=>Math.max(...t.powers)<m);
  const first=candidate(e,[0,1,2,3],!mixed);
  if(first||!mixed)return first;
  // A mixed term may contaminate one set of coefficient rows. Try the
  // other axis pairs within a fixed budget and verify each proposal.
  for(const order of [[0,2,1,3],[1,2,0,3],[2,0,1,3]]){
    const result=candidate(e,order,false);
    if(result)return result;
  }
}

const cache=equationMemo(e=>{
  try{return search(e);}catch{return;}
},x=>x??[]);
export function surfaceProduct(e:Equation){
  if(!e.frame&&e.degree>=6)return cache(e);
}
