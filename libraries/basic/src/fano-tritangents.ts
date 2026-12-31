import type {ConstructionResult,ExactComplexInput as Z,GeometryValue,HomogeneousInput as H,KernelPort} from '@projective3d/contracts';
import {normProof,type NormConfiguration} from './fano-incidence.ts';
import {pair} from './singular-polynomial.ts';

const negative=(s:string)=>s==='0'?'0':'-('+s+')';
const add=(a:string,b:string)=>a==='0'?b:b==='0'?a:'('+a+')+('+b+')';
const sub=(a:string,b:string)=>a==='0'?negative(b):b==='0'?a:'('+a+')-('+b+')';
const mul=(a:string,b:string)=>a==='0'||b==='0'?'0':a==='1'?b:b==='1'?a:'('+a+')*('+b+')';
const value=(a:string,b:string):Z=>b==='0'?a:[a,b];
function product(x:Z,y:Z){
  const [a,b]=pair(x),[c,d]=pair(y);
  return value(sub(mul(a,c),mul(b,d)),add(mul(a,d),mul(b,c)));
}
function sum(x:Z,y:Z){
  const [a,b]=pair(x),[c,d]=pair(y);
  return value(add(a,c),add(b,d));
}
const homogeneous=(row:readonly Z[])=>row as H;
const realPart=(row:H)=>homogeneous(row.map(z=>pair(z)[0]));
const width=(p:H)=>Math.max(...p.flat().map(s=>s.length));

// A triangle through the axis lies in Z - m r X = 0. For the remaining
// triangles a fibre direction (0,1,0,t) and a section (1,a,0,c),(0,b,m,d)
// have a triangular 3x3 minor with determinant ±m. The unique plane is
// (ta-c) X - t Y + (tb-d)/m Z + W = 0. It contains the other section by
// the unique-neighbour proof. Choose the shorter equivalent expression.
function tritangent(proof:NormConfiguration,triangle:number[]){
  const [i,j,k]=triangle,{lines,conjugate}=proof;
  const real=triangle.every(h=>triangle.includes(conjugate[h]));
  function plane(world:H){
    // The fixed unit coefficient is real in local coordinates. A
    // conjugation-stable triangle therefore has a real covector, not
    // merely a complex multiple of one. The change of frame is real.
    return real?realPart(world):world;
  }
  function basis(points:H[]){
    // Taking the real parts preserves the same nonzero triangular minor
    // in local coordinates (for the axis triangle use Y,W,X).
    return real?points.map(realPart):points;
  }
  if(i===0)return {coordinates:plane(lines[j].fibre!.axisPlane),
    points:basis([...lines[0].world,lines[j].world[1]]),real,preview:[...lines[0].preview,lines[j].preview[1]]};
  const t=lines[i].fibre!.t;
  const candidate=(index:number)=>{
    const {world,graph}=lines[index],[y,w]=graph!;
    const coordinates=plane(homogeneous(y.map((q,i)=>sum(product(t,q),w[i]))));
    return {coordinates,points:basis([...world,lines[i].world[0]]),real,preview:[...lines[index].preview,lines[i].preview[0]]};
  };
  const a=candidate(j),b=candidate(k);
  return width(a.coordinates)<=width(b.coordinates)?a:b;
}

const cache=new WeakMap<NormConfiguration,ReturnType<typeof tritangent>[]>();
function triangles(proof:NormConfiguration){
  const known=cache.get(proof);
  if(known)return known;
  const planes=proof.triangles.map(t=>tritangent(proof,t));
  if(planes.some(p=>width(p.coordinates)>131072))throw new Error('三重切平面的精确系数超出预算');
  cache.set(proof,planes);
  return planes;
}

export function normPlanes(proof:NormConfiguration){
  return triangles(proof).map(p=>structuredClone(p.coordinates));
}

export function exactPlaneItem(input:GeometryValue,index:number){
  const item=input.list?.items[index],row=input.planeFamily?.[index];
  if(input.kind!=='list'||input.list?.element!=='matrix'||!row||item?.kind!=='matrix'||
     item.matrix?.dimension!==0||[input,item].some(v=>v.approximate||v.precision&&v.precision.tier!=='exact')||
     JSON.stringify(row.map(x=>[x]))!==JSON.stringify(item.matrix.entries))
    throw new Error('需要与平面列表一致的精确矩阵');
  return item;
}

// Reconstruct the exact ordered basis after transfer, verifying both the
// list item and the named covector. The basis avoids a compositum solely
// to perform Gaussian elimination on the expanded covector.
export function normMemberPlane(kernel:KernelPort,input:GeometryValue,index:number):ConstructionResult{
  exactPlaneItem(input,index);
  if(!input.fanoSource)throw new Error('无法核验三重切平面的来源');
  const proof=normProof(kernel,input.fanoSource);
  const p=triangles(proof)[index];
  if(!p||JSON.stringify(p.coordinates)!==JSON.stringify(input.planeFamily?.[index]))
    throw new Error('三重切平面的精确系数与原构型不符');
  const value:GeometryValue={kind:'plane',...structuredClone({coordinates:p.coordinates,points:p.points})};
  if(!p.real)return {status:'valid',value,display:null,displayReason:'non-real'};
  if(p.points.every(row=>row[3]==='0'))return {status:'valid',value,display:null,displayReason:'only-at-infinity'};
  // This affine patch is solely for display. It does not enter the
  // conjugation test or the proof of independence of the exact basis.
  const [a,...other]=[...p.preview].sort((u,v)=>Math.abs(v[3])-Math.abs(u[3]));
  type V=[number,number,number];
  const origin=a.slice(0,3).map(x=>x/a[3]) as V;
  const display=[origin];
  for(const v of other){
    const direction=origin.map((x,i)=>v[i]-x*v[3]),n=Math.hypot(...direction);
    display.push(origin.map((x,i)=>x+direction[i]/n) as V);
  }
  if(display.flat().some(x=>!Number.isFinite(x)||Math.abs(x)>1e8))
    return {status:'valid',value,display:null,displayReason:'view-patch-unavailable'};
  return {status:'valid',value,display,fullPlaneOnly:true};
}
