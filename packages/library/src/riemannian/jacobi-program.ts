import type {JetProgram} from '../numeric/jet-program.ts';
import type {FlowChart} from './flow-types.ts';
import {FlowTape} from './flows-tape.ts';

type Slots=readonly number[];
const cache=new WeakMap<FlowChart,Map<string,JetProgram>>();

// B(z)=-Gamma(v,z), A=B(v). Differentiate once when building the tape.
// From P=J'-B(J) we get -R(J,v)v = A_x J + B(B(J)) - (dB/dt) J.
// At a chart boundary only vectors are pushed forward, never J'.
export function jacobiProgram(c:FlowChart,columns:number,scalar:boolean){
  const key=scalar?'scalar':String(columns);
  let tapes=cache.get(c);
  if(!tapes)cache.set(c,tapes=new Map());
  const hit=tapes.get(key);
  if(hit)return hit;
  const t=new FlowTape(),n=c.n,x=t.locals(n),v=t.locals(n,n);
  const block=(i:number)=>t.locals(n,n*i);
  const B=(z:Slots)=>t.inline(c.transport,[...x,...v,...z]).slice(-n);
  const A=t.inline(c.geodesic,[...x,...v]).slice(n);
  const rhs=[...v,...A,...B(block(2))];
  const count=n===3&&!c.implicit?2:1;
  if(count===2)rhs.push(...B(block(3)));
  const pair=(a:Slots,b:Slots)=>a.map((z,i)=>t.add(z,b[i]));
  function tidal(j:Slots){
    const b=B(j),bb=B(b);
    return A.map((a,k)=>{
      const dx=t.dot(j,x.map((_,i)=>t.partial(a,i)));
      const dt=t.add(t.dot(v,x.map((_,i)=>t.partial(b[k],i))),
        t.dot(A,v.map((_,i)=>t.partial(b[k],n+i))));
      return t.sub(t.add(dx,bb[k]),dt);
    });
  }
  // Goldman K = grad(F)^T adj(Hess F) grad(F) / |grad F|^4.
  function gaussian(){
    const f=t.inline(c.implicit!,x)[0],g=x.map((_,i)=>t.partial(f,i));
    const h=g.map(a=>x.map((_,i)=>t.partial(a,i))),q=t.dot(g,g);
    const cof=x.map((_,i)=>x.map((_,j)=>{
      const a=(i+1)%3,b=(i+2)%3,r=(j+1)%3,s=(j+2)%3;
      return t.sub(t.mul(h[a][r],h[b][s]),t.mul(h[a][s],h[b][r]));
    }));
    return t.div(t.dot(g,cof.map(row=>t.dot(row,g))),t.mul(q,q));
  }
  if(scalar){
    const [j,p]=block(3);
    // In two dimensions tr(-R(.,v)v)=-K |v|^2, including non-unit speed.
    const k=c.implicit?t.neg(t.mul(gaussian(),t.dot(v,v))):x.reduce((s,_,i)=>
      t.add(s,tidal(x.map((_,r)=>i===r?t.one:t.zero))[i]),t.zero);
    rhs.push(p,t.mul(k,j));
    if(n===3)rhs.push(t.zero);
  }else for(let col=0;col<columns;col++){
    const index=count+2+2*col,j=block(index),p=block(index+1);
    const force=c.implicit?(()=>{
      const k=gaussian(),vv=t.dot(v,v),vj=t.dot(v,j);
      return j.map((a,i)=>t.mul(k,t.sub(t.mul(vj,v[i]),t.mul(vv,a))));
    })():tidal(j);
    rhs.push(...pair(p,B(j)),...pair(force,B(p)));
  }
  const program=t.program(rhs,1,1,c.metric.mode);
  tapes.set(key,program);
  return program;
}
