import type {Equation,GeometryValue,KernelPort} from '@projective3d/contracts';
import {withRingBudget} from '@projective3d/library';
import {normCubicFamily,type NormWitness} from './fano-norm.ts';
import {conjugateCandidate,equalCandidate,meetingCandidate} from './fano-interval.ts';

const uncertain='无法在当前隔离精度下证明三次曲面的直线关联';

// Away from x=z=0 the surface is a conic bundle with five simple
// discriminant roots. A singular point would make the determinant and
// its derivative vanish. At infinity the leading coefficient is nonzero,
// and along x=z=0 the two transverse derivatives are b w² and a y².
// Thus the cubic is smooth. Every line on it has exactly ten neighbours:
// the residual conics in its pencil have discriminant of degree five;
// a repeated root or a double line would give a singular point.
// Consequently ten candidates after rigorous exclusion certify ten
// incidences. No overlap of intervals alone is taken as equality.
function certify(kernel:KernelPort,e:Equation){
  if(e.degree!==3||e.terms.length>20||new Set(e.terms.map(t=>t.powers.join(','))).size!==e.terms.length||
    e.terms.some(t=>t.powers.length!==4||t.powers.some(n=>!Number.isInteger(n)||n<0)||
      t.powers.reduce((a,b)=>a+b,0)!==3||!/^[-]?\d+(?:\/[1-9]\d*)?$/.test(t.coefficient)))throw new Error(uncertain);
  const lines:NormWitness[]=[];
  const result=withRingBudget(()=>normCubicFamily(kernel,e,lines));
  if(result?.status!=='valid'||lines.length!==27)throw new Error(uncertain);
  const members=result.value.lineFamily!.members;
  const graph=lines.map(():number[]=>[]);
  const chart=(i:number)=>i===0?0:i<=10?1:2;
  for(let i=0;i<27;i++)for(let j=0;j<i;j++){
    const a=lines[i].boxes,b=lines[j].boxes;
    if(chart(i)===chart(j)&&equalCandidate(a,b))throw new Error(uncertain);
    if(meetingCandidate(a,b)){graph[i].push(j);graph[j].push(i);}
  }
  if(graph.some(row=>row.length!==10))throw new Error(uncertain);
  // The 27 mutually distinct lines exhaust the smooth cubic. Conjugation
  // preserves the real pencil and the fixed pivot of each chart.
  const conjugate=lines.map(({boxes},i)=>{
    const matches=lines.flatMap((l,j)=>chart(i)===chart(j)&&conjugateCandidate(boxes,l.boxes)?[j]:[]);
    if(matches.length!==1)throw new Error(uncertain);
    return matches[0];
  });
  if(conjugate.some((j,i)=>conjugate[j]!==i||graph[i].some(k=>!graph[j].includes(conjugate[k]))))throw new Error(uncertain);
  // Any two meeting lines span a plane. The third residual line meets
  // both, so uniqueness of the common neighbour proves coplanarity even
  // for concurrent triples (Eckardt points).
  const triangles:number[][]=[];
  for(let i=0;i<27;i++)for(let j=0;j<i;j++){
    const common=graph[i].filter(k=>graph[j].includes(k)),meet=graph[i].includes(j);
    if(common.length!==(meet?1:5))throw new Error(uncertain);
    if(meet&&common[0]<j)triangles.push([common[0],j,i]);
  }
  if(triangles.length!==45||triangles.some(([i,j,k])=>i===0?k>10:i>10||j<=10))throw new Error(uncertain);
  return {members,lines,graph,triangles,conjugate};
}

export type NormConfiguration=ReturnType<typeof certify>;
// Only the latest proof is retained for each kernel. Its full serialized
// source is the key, allowing deep copies of the equation to share work.
const cache=new WeakMap<KernelPort,{key:string;proof:NormConfiguration}>();
function immutable(value:unknown){
  if(!value||typeof value!=='object'||Object.isFrozen(value))return;
  Object.freeze(value);
  for(const entry of Object.values(value))immutable(entry);
}
export function normProof(kernel:KernelPort,e:Equation){
  const key=JSON.stringify(e),known=cache.get(kernel);
  if(known?.key===key)return known.proof;
  const proof=certify(kernel,e);
  immutable(proof);
  cache.set(kernel,{key,proof});
  return proof;
}

// A structured clone or reopened document must give the same proof.
// Treat the equation as a hint and verify the entire published line set.
export function normConfiguration(kernel:KernelPort,input:GeometryValue){
  if(!input.fanoSource)return;
  const family=input.lineFamily;
  if(input.kind!=='lineFamily'||input.approximate||input.precision&&input.precision.tier!=='exact'||
     !family?.enumerated||family.type!=='finite'||family.members.length!==27||
     family.members.some(l=>l.multiplicity!==1))throw new Error(uncertain);
  const proof=normProof(kernel,input.fanoSource);
  const keys=new Set(family.members.map(m=>JSON.stringify(m.plucker)));
  if(keys.size!==27||proof.members.some(m=>!keys.has(JSON.stringify(m.plucker))))throw new Error(uncertain);
  return proof;
}
