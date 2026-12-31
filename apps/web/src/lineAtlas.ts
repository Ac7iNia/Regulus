import type {LineFamilyData as Family} from '@projective3d/contracts';
import type {CardData} from './lineStudy.ts';
import type {Row,Dot} from './lineSpaceMath.ts';
export type Candidate={owner:string;id:string;args:string[];p:Row};
export const sum=(basis:readonly Row[],coeff:Row)=>basis[0].map((_,j)=>basis.reduce((v,r,i)=>v+r[j]*coeff[i],0));
export const inner=(a:Row,b:Row)=>a.reduce((v,x,i)=>v+x*b[i],0);
export const mix=(a:Row,b:Row,t:number)=>a.map((x,i)=>x+(b[i]-x)*t);
export const cycle=(a:number)=>a-Math.floor(a);
export const det=(a:Row,b:Row)=>a[0]*b[1]-a[1]*b[0];
export const angle=(p:Row)=>cycle(Math.atan2(p[1],p[0])/Math.PI);
export const pair=(u:number)=>[Math.cos(Math.PI*u),Math.sin(Math.PI*u)];
export const integers=(p:Row)=>{
  const m=Math.max(...p.map(Math.abs));
  return p.map(x=>Math.round(x/m*4096));
};
export const fraction=(a:Row,b:Row,c:Row,d:Row)=>det(a,c)*det(b,d)/(det(a,d)*det(b,c));
// A chart from a worker reply is immutable. Each sampled curve uses the same
// column elimination hundreds of times. Replay just the row operations on
// each display vector, keeping membership decisions in the exact worker.
type Pivot={swap:number;divisor:number;factors:Row};
const pivots=new WeakMap<readonly Row[],Pivot[]>();
function factor(cols:readonly Row[]){
  const n=cols.length;
  const m=cols[0].map((_,j)=>cols.map(c=>c[j]));
  const steps:Pivot[]=[];
  for(let i=0;i<n;i++){
    let k=i;
    for(let j=i+1;j<m.length;j++)if(Math.abs(m[j][i])>Math.abs(m[k][i]))k=j;
    [m[i],m[k]]=[m[k],m[i]];
    const d=m[i][i];if(!d)return;
    steps.push({swap:k,divisor:d,factors:m.map(r=>r[i])});
    m[i]=m[i].map(x=>x/d);
    for(let j=0;j<m.length;j++)if(i!==j)m[j]=m[j].map((x,z)=>x-m[j][i]*m[i][z]);
  }
  pivots.set(cols,steps);
  return steps;
}
export function coordinates(cols:readonly Row[],p:Row){
  if(!cols.length||cols.length>p.length||cols[0].length!==p.length)return;
  const steps=pivots.get(cols)??factor(cols);
  if(!steps)return;
  const out=p.slice();
  for(let i=0;i<steps.length;i++){
    const {swap,divisor,factors}=steps[i];
    const x=out[swap]/divisor;
    out[swap]=out[i];out[i]=x;
    for(let j=0;j<out.length;j++)if(i!==j)out[j]-=factors[j]*x;
  }
  out.length=cols.length;
  return out.every(Number.isFinite)?out:undefined;
}
export function chartOf(c:CardData){
  const f=c.family;
  return c.chart??(f.type==='field'||f.type==='star'?f.preview?.basis:undefined);
}
export function decode(c:CardData,p:Row){
  const cols=chartOf(c),k=cols&&coordinates(cols,p);
  if(!k)return;
  const [a,b,d,e]=k;
  if(c.family.type==='regulus')return [Math.abs(a)>Math.abs(d)?[a,b]:[b,d]];
  if(c.family.type==='pencil')return [[a,b]];
  if(c.family.type==='congruence')return [a*a+d*d>b*b+e*e?[a,d]:[b,e],a*a+b*b>d*d+e*e?[a,b]:[d,e]];
  if(c.family.type==='star'||c.family.type==='field')return d?[[a/d,b/d]]:undefined;
  return a?[[b/a,d/a,e/a]]:undefined;
}
export function rebase(a:Row,b:Row,c:Row){
  const u=det(b,c),v=det(a,b);
  if(!u||!v||!det(a,c))return;
  // The projectivity sending 0,1,infinity to the three supplied members.
  const basis=[a.map(x=>x*u),c.map(x=>x*v)];
  return {apply:(p:Row)=>sum(basis,p),inverse:(p:Row)=>[det(p,basis[1]),det(basis[0],p)]};
}
export function weights(kind:Family['type'],args:Row){
  const [x,y,t,z]=args;
  switch(kind){
    case 'regulus':return [x*x,x*y,y*y];
    case 'pencil':return [x,y];
    case 'congruence':return [x*t,x*z,y*t,y*z];
    case 'special':return [1,x,y,t,x*y];
    case 'complex':return [1,x,y,t,t*t-x*x-y*y];
    default:return [x,y,1];
  }
}
export function candidate(c:CardData,args:number[],slot=0):Candidate{
  const type=c.family.type;
  const id=type==='regulus'||type==='pencil'?'RingMember':type==='congruence'?'GridMember':
    type==='complex'||type==='special'?'ComplexMember':'PlaneMember';
  const fixed=args.map(a=>Number(a.toFixed(5)));
  return {owner:c.id,id,args:[...fixed,...id==='ComplexMember'?[slot]:[]].map(String),p:sum(chartOf(c)!,weights(type,fixed))};
}
export const atPoint=(p:Row):Dot=>({x:p[0],y:p[1],z:p[2]});
export const pointAt=(p:Dot)=>[p.x,p.y,p.z];
export function inChart(c:CardData,p:Row){
  const v=decode(c,p)?.[0];
  return v?.length===3&&v.every(Number.isFinite)?atPoint(v):undefined;
}
// An additional linear constraint on a general complex restricts to
// a(t²-x²-y²)+bx+cy+dt+e. In a singular chart the last term is axy.
export function chartEquations(base:CardData,f:Family){
  if(!base.chart)return [];
  const equations:number[][]=[];
  for(const row of f.preview?.constraints??[]){
    const r=base.chart.map(col=>inner(col,row));
    const scale=Math.max(...r.map(Math.abs));
    if(scale<1e-11*Math.max(...row.map(Math.abs))*Math.max(...base.chart.flat().map(Math.abs))||!scale)continue;
    const v=r.map(x=>x/scale);
    // Remove components of preceding equations for numerical plotting only.
    for(const u of equations){
      const k=inner(u,v)/inner(u,u);v.forEach((x,i)=>v[i]=x-k*u[i]);
    }
    const norm=Math.hypot(...v);
    if(norm>1e-8)equations.push(v.map(x=>x/norm));
  }
  return equations;
}
