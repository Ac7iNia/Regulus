import {changeVariables} from './ag-change.ts';
import type {Ring} from './ideal.ts';
import type {Polynomial as P,Rational as Q} from './polynomial.ts';
import {zero} from './roots.ts';

// The coefficient rows of the first derivatives cut out directions
// along which a form is constant. For a cone with one vertex their
// kernel is one-dimensional. Work only with exact linear forms.
function vertex(r:Ring,p:P){
  const coefficients=new Map<string,P>();
  for(let i=0;i<4;i++){
    const axis=r.variable(i);
    for(const [key,{value}] of r.derivative(p,i)){
      const row=coefficients.get(key)??new Map();
      coefficients.set(key,r.sum(row,r.scale(axis,value)));
    }
  }
  const basis=r.basis([...coefficients.values()]);
  if(basis.length!==3)return;
  return r.names.map((_,i)=>r.divide(r.variable(i),basis).r.values().next().value?.value??zero);
}

const degree=(p:P)=>p.values().next().value!.powers.reduce((a,b)=>a+b,0);
function directional(r:Ring,p:P,axis:Q[]){
  let next:P=new Map();
  for(const [i,q] of axis.entries())if(q[0])next=r.sum(next,r.scale(r.derivative(p,i),q));
  return next;
}

function polar(r:Ring,p:P,axis:Q[]){
  const n=degree(p);
  for(let k=1;k<n;k++){
    const next=directional(r,p,axis);
    if(!next.size)return next;
    p=r.monic(next);
  }
  return p;
}

// Two cone vertices U,V on a quadric Q provide Q_U and Q_V. The
// opposite polars of the cones at V,U supply two more linear forms.
// For example C^m-B D^(m-1) and A^(m-1) C-B^m on BC-AD yield the
// coordinates B,C. This is just a chart proposal, not a primeness
// test. Check both changes of variables before returning any result.
export function polarChart(r:Ring,rows:P[]){
  if(!rows.some(p=>degree(p)===2)||rows.some(p=>degree(p)>64))return;
  // A twisted cubic has three quadratic rows. Two cones can still
  // supply the axes, with the remaining quadric supplying the pairing.
  const quadrics=rows.every(p=>degree(p)===2);
  const cones:{p:P;axis:Q[]}[]=[];
  for(const p of rows)if(quadrics||degree(p)>2){
    const axis=vertex(r,p);
    if(axis)cones.push({p,axis});
    if(cones.length===2)break;
  }
  if(cones.length!==2)return;
  const [{p:f,axis:u},{p:g,axis:v}]=cones;
  const quadric=rows.find(p=>degree(p)===2&&p!==f&&p!==g);
  if(!quadric)return;
  return checkedChart(r,rows,[polar(r,quadric,v),polar(r,f,v),polar(r,g,u),polar(r,quadric,u)]);
}

// A pure power has a linear polar at any coordinate where it is
// nonzero. Mixed inputs may also yield a proposal, never a certificate.
function axisPolar(r:Ring,p:P){
  if(!p.size)return p;
  const i=r.leading(p).powers.findIndex(Boolean);
  const n=degree(p);
  for(let k=1;k<n&&p.size;k++)p=r.monic(r.derivative(p,i));
  return p;
}

// For the minors F=A C^k-B^(k+1), G=A D^k-C B^k and a multiple
// of H=B D^k-C^(k+1), the cone vertices of F and H give the D
// and A directions. Polarize G at D to get A, then differentiate
// F,G along A to get C^k,D^k. Projecting F to A=0 gives B^(k+1).
export function minorChart(r:Ring,rows:P[]){
  if(rows.length!==3||rows.some(p=>!p.size))return;
  const [a,b,h]=rows.slice().sort((x,y)=>degree(x)-degree(y));
  if(degree(a)<3||degree(a)!==degree(b)||degree(b)>=degree(h))return;
  const v=vertex(r,h);
  if(!v)return;
  const first=vertex(r,a),u=first??vertex(r,b);
  if(!u)return;
  const [f,g]=first?[a,b]:[b,a];
  const x=polar(r,g,u);
  if(!x.size)return;
  // Project along v, not along the leading variable of x. The latter
  // would change B whenever the two coordinates share a world axis.
  const dx=directional(r,x,v),df=directional(r,f,v);
  if(!dx.size)return;
  const y=axisPolar(r,r.sub(r.mul(dx,f),r.mul(x,df)));
  const z=axisPolar(r,df),w=axisPolar(r,directional(r,g,v));
  return checkedChart(r,rows,[x,y,z,w]);
}

function checkedChart(r:Ring,rows:P[],inverse:P[]){
  if(inverse.some(p=>!p.size||degree(p)!==1))return;
  const matrix:P[][]=[];
  const basis=r.basis(inverse,matrix);
  if(basis.length!==4||basis.some((p,i)=>r.sub(p,r.variable(i)).size))return;
  const forward=matrix.map(row=>row.reduce((p,q,i)=>r.sum(p,r.mul(q,r.variable(i))),new Map() as P));
  if(changeVariables(r,forward,r,inverse).some((p,i)=>r.sub(p,r.variable(i)).size))return;
  const transformed=changeVariables(r,rows,r,forward);
  if(changeVariables(r,transformed,r,inverse).some((p,i)=>r.sub(p,rows[i]).size))return;
  return {transformed,forward,inverse};
}
