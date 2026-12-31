import type {ConstructionDefinition as Definition,DisplayVector3 as Vec,GeometryValue,HomogeneousInput} from '@projective3d/contracts';
import {acceptsValue,fraction,plus,times,coefficient,type Rational as Q} from '@projective3d/library';
import type {SessionState} from '@projective3d/document';

const minus=(a:Q,b:Q)=>plus(a,[-b[0],b[1]]);
const over=(a:Q,b:Q)=>times(a,fraction(b[1],b[0]));
const diff=(a:Q[],b:Q[])=>a.map((x,i)=>minus(x,b[i]));
const det=(a:Q[],b:Q[],i:number,j:number)=>minus(times(a[i],b[j]),times(a[j],b[i]));
function affine(point:HomogeneousInput){
  // Limit pointer-time work. Leave radicals, complex bases and ideal
  // representatives to the ordinary intersection tool in the worker.
  if(!point.every(([r,i])=>i==='0'&&r.length<=120&&/^-?\d+(?:\/[1-9]\d*)?$/.test(r)))return;
  const w=coefficient(point[3][0]);
  if(w[0])return point.slice(0,3).map(([r])=>over(coefficient(r),w));
}
function onPart(value:GeometryValue,[n,d]:Q){
  return value.extent==='segment'?n>=0&&n<=d:value.extent!=='ray'||n>=0;
}
export function exactMeeting(first:GeometryValue,second:GeometryValue):Vec|undefined{
  if(first.approximate||second.approximate)return;
  if(first.points.length!==2||second.points.length!==2)return;
  const [a,b,c,d]=[...first.points,...second.points].map(affine);
  if(!a||!b||!c||!d)return;
  const u=diff(b,a),v=diff(d,c),delta=diff(c,a);
  for(const [i,j] of [[0,1],[1,2],[0,2]]){
    const denom=det(u,v,i,j);
    if(!denom[0])continue;
    const t=over(det(delta,v,i,j),denom),s=over(det(delta,u,i,j),denom);
    if(!onPart(first,t)||!onPart(second,s))return;
    const p=a.map((x,k)=>plus(x,times(t,u[k])));
    if(p.some((x,k)=>minus(x,plus(c[k],times(s,v[k])))[0]!==0n))return;
    const q=p.map(([n,d])=>Number(n)/Number(d)) as [number,number,number];
    return q.every(Number.isFinite)?q:undefined;
  }
}

type PrecisionHit={tool:'IntersectLines'|'Midpoint'|'PointOnLine'|'CircleCenter'|'SphereCenter'|'Foot';inputs:Definition[];position:Vec};
export function preciseSnap(state:Pick<SessionState,'definitions'|'results'>,ids:readonly string[],near:(p:Vec)=>boolean,
  previous?:{point:Definition;position:Vec},byId?:ReadonlyMap<string,Definition>):PrecisionHit|undefined{
  if(!ids.length||ids.length>2)return;
  const find=(id:string)=>byId?byId.get(id):state.definitions.find(d=>d.id===id);
  const [a,b]=ids.map(find);
  if(!a)return;
  const left=state.results.get(a.id);
  if(left?.status!=='valid'||!acceptsValue({acceptsNumeric:true},left.value))return;
  if(ids.length===1&&(a.kind==='circle'||a.kind==='sphere')){
    const position=(a.kind==='circle'?left.circle:left.sphere)?.center;
    if(position&&near(position))return {tool:a.kind==='circle'?'CircleCenter':'SphereCenter',inputs:[a],position};
    return;
  }
  if(!['segment','line'].includes(a.kind)||left.display?.length!==2)return;
  if(ids.length===2){
    if(!b||!['segment','line'].includes(b.kind))return;
    const right=state.results.get(b.id);
    if(right?.status!=='valid'||!acceptsValue({},right.value)||right.display?.length!==2)return;
    const position=exactMeeting(left.value,right.value);
    if(position&&near(position))return {tool:'IntersectLines',inputs:[a,b],position};
    return;
  }
  const [start,end]=left.display;
  const point=previous&&state.results.get(previous.point.id);
  if(previous&&(point?.status==='valid'?acceptsValue({acceptsNumeric:true},point.value):!point&&previous.point.tool.name==='Point')){
    // This projection positions a hint. The committed definition uses only
    // the point and the source line IDs and is evaluated in the kernel.
    const u=end.map((c,i)=>c-start[i]),norm=u.reduce((s,c)=>s+c*c,0);
    const t=u.reduce((s,c,i)=>s+c*(previous.position[i]-start[i]),0)/norm;
    const position=start.map((c,i)=>c+t*u[i]) as [number,number,number];
    if(Number.isFinite(t)&&near(position)&&!near(previous.position))
      return {tool:'Foot',inputs:[previous.point,a],position};
  }
  if(left.value.extent!=='segment')return;
  const position=start.map((c,i)=>c/2+end[i]/2) as [number,number,number];
  if(!near(position))return;
  if(a.tool.name==='Segment'&&a.inputs.length===2){
    const [p,q]=a.inputs.map(find);
    if(p?.kind==='point'&&q?.kind==='point')return {tool:'Midpoint',inputs:[p,q],position};
  }
  if(!left.value.realPatch)return {tool:'PointOnLine',inputs:[a],position};
}
