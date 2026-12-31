import type {LineFamilyData as Family} from '@projective3d/contracts';
import {coordinates,inner} from './lineAtlas.ts';
import type {Layer} from './lineLayers.ts';
import {klein,type Row} from './lineSpaceMath.ts';
import type {CardData} from './lineStudy.ts';

// Display only. All rows are world Plücker coordinates in 12,13,14,23,24,34 order.
const polar=([a,b,c,d,e,f]:Row)=>[f,-e,d,c,-b,a];
const valid=(p:Row)=>p.length===6&&p.every(Number.isFinite)&&p.some(x=>x!==0);
const axes=Array.from({length:6},(_,i)=>Array.from({length:6},(_,j)=>+(i===j)));
const tolerance=1e-10;

// Reorthogonalize after removing a nearly dependent condition. Scaling each
// input separately keeps the display invariant under changing representatives.
function orthogonal(rows:readonly Row[],initial:readonly Row[]=[]){
  const result:Row[]=[];
  for(const row of rows){
    const scale=Math.max(...row.map(Math.abs));
    if(!scale)continue;
    const v=row.map(x=>x/scale);
    const previous=[...initial,...result];
    for(let pass=0;pass<2;pass++)for(const u of previous){
      const d=inner(u,v);
      for(let i=0;i<v.length;i++)v[i]-=d*u[i];
    }
    const length=Math.hypot(...v);
    if(length>tolerance)result.push(v.map(x=>x/length));
    if(result.length+initial.length===row.length)break;
  }
  return result;
}
const complement=(rows:readonly Row[])=>orthogonal(axes,orthogonal(rows));

// Jacobi rotations diagonalize the restricted Klein form on at most four
// orthonormal columns. Keep the rotated columns to recover a double component
// or the two real projective roots, including a root at parameter infinity.
function diagonal(basis:Row[]){
  const vectors=basis.slice();
  for(let sweep=0;sweep<12;sweep++){
    let changed=false;
    for(let i=0;i<vectors.length;i++)for(let j=i+1;j<vectors.length;j++){
      const u=vectors[i],v=vectors[j],b=inner(u,polar(v));
      if(Math.abs(b)<1e-14)continue;
      const delta=klein(v)-klein(u);
      const t=b/(delta+(delta<0?-1:1)*Math.hypot(delta,b));
      const c=1/Math.hypot(1,t),s=t*c;
      vectors[i]=u.map((x,k)=>c*x-s*v[k]);
      vectors[j]=v.map((x,k)=>s*u[k]+c*x);
      changed=true;
    }
    if(!changed)break;
  }
  const positive:Row[]=[],negative:Row[]=[],zero:Row[]=[];
  for(const v of vectors){
    const q=klein(v);
    if(Math.abs(q)<tolerance)zero.push(v);
    else (q>0?positive:negative).push(v);
  }
  return {positive,negative,zero};
}

function planeType(basis:Row[]){
  // The columns of a skew Plücker matrix span its projective line.
  // A plane field spans three world coordinates, a star spans four.
  const lines=basis.flatMap(([a,b,c,d,e,f])=>[[0,a,b,c],[-a,0,d,e],[-b,-d,0,f],[-c,-e,-f,0]]);
  return orthogonal(lines).length===3?'field':'star';
}

export function draftSection(base:CardData,op:'span'|'meet'|'intersection',points:readonly Row[],
  families:readonly Family[]):Layer|undefined{
  if(!base.chart||base.chart.length!==5||!base.chart.every(valid)||
    base.family.type!=='special'&&base.family.type!=='complex'||!points.every(valid))return;
  const baseRows=complement(base.chart);
  if(baseRows.length!==1)return;
  const rows:Row[]=op==='meet'?points.map(polar):op==='span'?[...points]:[];
  for(const family of families){
    const preview=family.preview;
    if(!preview||family.type==='quadratic'||family.type==='empty'||family.enumerated)return;
    if(op==='intersection'){
      if(!preview.constraints.every(valid))return;
      rows.push(...preview.constraints);
    }else if(op==='span'){
      if(!preview.basis.length||!preview.basis.every(valid))return;
      // A doubled section contributes only its support to a span.
      rows.push(...family.rank===1?diagonal(orthogonal(preview.basis)).zero:preview.basis);
    }
  }
  if(!rows.length)return;
  const constraints=orthogonal([...baseRows,...op==='span'?complement(rows):rows]);
  if(constraints.length<2||constraints.length===6)return;
  const basis=orthogonal(axes,constraints);
  if(basis.length+constraints.length!==6)return;
  const {positive,negative,zero}=diagonal(basis);
  const rank=positive.length+negative.length;
  const dimension=basis.length-1-Number(rank!==0);
  if(dimension<0||!zero.length&&(!positive.length||!negative.length))return;
  const type=dimension===0?'finite':basis.length===4?'congruence':basis.length===2?'pencil':
    rank===0?planeType(basis):rank===3?'regulus':'series';
  const roots:Row[]=[];
  if(dimension===0){
    if(zero.length)roots.push(zero[0]);
    else{
      const p=positive[0],q=negative[0],a=Math.sqrt(-klein(q)),b=Math.sqrt(klein(p));
      for(const sign of [-1,1])roots.push(p.map((x,i)=>a*x+sign*b*q[i]));
    }
  }
  // At the projection center the first four coordinates vanish. Dividing
  // their roundoff residues by one another can invent a finite marker.
  const members=roots.flatMap(preview=>{
    const v=coordinates(base.chart!,preview);
    if(!v||Math.abs(v[0])<=tolerance*Math.max(...v.map(Math.abs)))return [];
    return [{preview,real:true,plucker:[],multiplicity:rank===1?2:1}];
  });
  if(!dimension&&!members.length)return;
  // Never synthesize exact coefficients from a pointer position.
  return {f:{type,dimension,rank,real:true,degenerate:rank>0&&zero.length>0,
    inertia:[positive.length,negative.length,zero.length],preview:{constraints,basis},
    constraints:[],basis:[],axes:[],members}};
}
